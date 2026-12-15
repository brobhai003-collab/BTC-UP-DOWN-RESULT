import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import type { Request, Response, NextFunction } from 'express';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const IS_PROD = process.env.NODE_ENV === 'production';

const SESSION_SECRET = process.env.SESSION_SECRET || crypto.randomBytes(32).toString('hex');
const SESSION_MAX_MS = 20 * 60 * 1000;
const SESSION_STALE_MS = 15 * 1000;

const SYMBOL = 'BTCUSDT';
const APIS = [
  'https://api.binance.com/api/v3',
  'https://data-api.binance.vision/api/v3',
  'https://api1.binance.com/api/v3',
];
const IST_OFFSET_MS = (5 * 60 + 30) * 60 * 1000;

type TimeframeMode = '5m' | '15m';
type StartModeParam = TimeframeMode | 'both';

interface ModeSessionState {
  active: boolean;
  startedAt: number;
  expiresAt: number;
  expiredNotice: boolean;
}

interface SessionRecord {
  id: string;
  modes: Record<TimeframeMode, ModeSessionState>;
  lastSeenAt: number;
}

interface SignalSnapshot {
  triggered: boolean;
  direction: 'UP' | 'DOWN' | null;
  price: number | null;
  diff: number | null;
}

interface FinalSnapshot {
  id: number;
  settledAtMs: number;
  rangeLabel: string;
  direction: 'UP' | 'DOWN' | 'DATA MISS';
  startValue: number | null;
  endValue: number | null;
  diff: number | null;
}

interface EngineWindowState {
  mode: TimeframeMode;
  windowMinutes: number;
  trig1OffsetMs: number;
  trig2OffsetMs: number;
  initialized: boolean;
  startMs: number;
  endMs: number;
  trig1Ms: number;
  trig2Ms: number;
  target: number | null;
  sig1: SignalSnapshot;
  sig2: SignalSnapshot;
  settling: boolean;
  finalResult: FinalSnapshot | null;
}

const activeSessions = new Map<string, SessionRecord>();
const rateBuckets = new Map<string, { count: number; resetAt: number }>();

let workingApi: string | null = null;
let lastLatencyMs: number | null = null;
let engineRunning = false;
let enginePollTimer: ReturnType<typeof setTimeout> | null = null;
let engineAbortCtrl: AbortController | null = null;

let feedStatus: 'connected' | 'connecting' | 'error' = 'connecting';
let feedErrorMessage: string | null = null;
let latestLivePrice: number | null = null;
let latestLiveAvg: number | null = null;

function createEmptyModeSession(): ModeSessionState {
  return { active: false, startedAt: 0, expiresAt: 0, expiredNotice: false };
}

function createEmptyEngine(mode: TimeframeMode): EngineWindowState {
  const is15m = mode === '15m';
  return {
    mode,
    windowMinutes: is15m ? 15 : 5,
    trig1OffsetMs: is15m ? 5 * 60 * 1000 : 150 * 1000,
    trig2OffsetMs: is15m ? 3 * 60 * 1000 : 120 * 1000,
    initialized: false,
    startMs: 0,
    endMs: 0,
    trig1Ms: 0,
    trig2Ms: 0,
    target: null,
    sig1: { triggered: false, direction: null, price: null, diff: null },
    sig2: { triggered: false, direction: null, price: null, diff: null },
    settling: false,
    finalResult: null,
  };
}

const engines: Record<TimeframeMode, EngineWindowState> = {
  '5m': createEmptyEngine('5m'),
  '15m': createEmptyEngine('15m'),
};

function signSessionId(id: string): string {
  const sig = crypto.createHmac('sha256', SESSION_SECRET).update(id).digest('hex');
  return `${id}.${sig}`;
}

function verifyToken(token: string): SessionRecord | null {
  const dotIdx = token.indexOf('.');
  if (dotIdx <= 0) return null;
  const id = token.slice(0, dotIdx);
  const sig = token.slice(dotIdx + 1);
  if (!id || !sig) return null;

  const expected = crypto.createHmac('sha256', SESSION_SECRET).update(id).digest('hex');
  const sigBuf = Buffer.from(sig, 'utf8');
  const expBuf = Buffer.from(expected, 'utf8');
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return null;
  }

  return activeSessions.get(id) || null;
}

function extractBearerToken(req: Request): string {
  const auth = req.headers.authorization;
  return typeof auth === 'string' && auth.startsWith('Bearer ') ? auth.slice(7).trim() : '';
}

function hasActiveMode(mode: TimeframeMode): boolean {
  for (const sess of activeSessions.values()) {
    if (sess.modes[mode].active) return true;
  }
  return false;
}

function expireSessionModes(sess: SessionRecord, nowMs: number): boolean {
  let anyExpired = false;
  for (const mode of ['5m', '15m'] as TimeframeMode[]) {
    const ms = sess.modes[mode];
    if (ms.active && nowMs >= ms.expiresAt) {
      ms.active = false;
      ms.expiresAt = 0;
      ms.expiredNotice = true;
      anyExpired = true;
    }
  }
  return anyExpired;
}

function pruneSessions(nowMs = Date.now()): number {
  for (const [id, sess] of activeSessions.entries()) {
    expireSessionModes(sess, nowMs);
    const hasAny = sess.modes['5m'].active || sess.modes['15m'].active;
    if (!hasAny || nowMs - sess.lastSeenAt > SESSION_STALE_MS) {
      activeSessions.delete(id);
    }
  }
  if (!hasActiveMode('5m') && engines['5m'].initialized) {
    engines['5m'] = createEmptyEngine('5m');
  }
  if (!hasActiveMode('15m') && engines['15m'].initialized) {
    engines['15m'] = createEmptyEngine('15m');
  }
  if (activeSessions.size === 0 && engineRunning) {
    stopEngine();
  }
  return activeSessions.size;
}

function getClientIp(req: Request): string {
  const fwd = req.headers['x-forwarded-for'];
  if (typeof fwd === 'string' && fwd.length > 0) {
    return fwd.split(',')[0].trim();
  }
  return req.ip || 'unknown';
}

function createRateLimiter(maxRequests: number, windowMs: number) {
  return (req: Request, res: Response, next: NextFunction): void => {
    const key = `${req.path}:${getClientIp(req)}`;
    const now = Date.now();
    const entry = rateBuckets.get(key);
    if (!entry || now >= entry.resetAt) {
      rateBuckets.set(key, { count: 1, resetAt: now + windowMs });
      next();
      return;
    }
    entry.count += 1;
    if (entry.count > maxRequests) {
      res.status(429).json({ error: 'Too many requests. Please wait briefly.' });
      return;
    }
    next();
  };
}

function toISTParts(utcMs: number) {
  const d = new Date(utcMs + IST_OFFSET_MS);
  return {
    year: d.getUTCFullYear(),
    month: d.getUTCMonth(),
    day: d.getUTCDate(),
    hours24: d.getUTCHours(),
    minutes: d.getUTCMinutes(),
    seconds: d.getUTCSeconds(),
  };
}

function formatISTTime(utcMs: number): string {
  const p = toISTParts(utcMs);
  const ampm = p.hours24 >= 12 ? 'PM' : 'AM';
  const h12 = p.hours24 % 12 || 12;
  return `${String(h12).padStart(2, '0')}:${String(p.minutes).padStart(2, '0')} ${ampm}`;
}

function formatWindowRange(startMs: number, endMs: number): string {
  return `${formatISTTime(startMs)} – ${formatISTTime(endMs)} IST`;
}

function getWindow(windowMinutes: number, nowMs = Date.now()): { startMs: number; endMs: number } {
  const p = toISTParts(nowMs);
  const m = Math.floor(p.minutes / windowMinutes) * windowMinutes;
  let startMs = Date.UTC(p.year, p.month, p.day, p.hours24, m, 0, 0) - IST_OFFSET_MS;
  let endMs = startMs + windowMinutes * 60 * 1000;
  if (nowMs >= endMs) {
    startMs = endMs;
    endMs = startMs + windowMinutes * 60 * 1000;
  }
  return { startMs, endMs };
}

async function fetchWithTimeout(url: string, timeoutMs: number, parentSignal: AbortSignal | null) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  const onAbort = () => ctrl.abort();
  if (parentSignal) {
    if (parentSignal.aborted) {
      clearTimeout(timer);
      throw new DOMException('Aborted', 'AbortError');
    }
    parentSignal.addEventListener('abort', onAbort, { once: true });
  }
  try {
    return await fetch(url, { method: 'GET', cache: 'no-store', signal: ctrl.signal });
  } finally {
    clearTimeout(timer);
    if (parentSignal) parentSignal.removeEventListener('abort', onAbort);
  }
}

async function getApi(signal: AbortSignal | null): Promise<string | null> {
  if (workingApi) return workingApi;
  for (const base of APIS) {
    if (!engineRunning) throw new DOMException('Stopped', 'AbortError');
    try {
      const t0 = performance.now();
      const res = await fetchWithTimeout(`${base}/ticker/price?symbol=${SYMBOL}`, 5000, signal);
      if (res.ok) {
        lastLatencyMs = Math.round(performance.now() - t0);
        workingApi = base;
        return base;
      }
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError' && !engineRunning) throw err;
    }
  }
  return null;
}

async function fetchKlines(
  startMs: number | null,
  endMs: number | null,
  limit: number,
  signal: AbortSignal | null
): Promise<unknown[][]> {
  let base = await getApi(signal);
  if (!base) throw new Error('Feed unreachable');

  const makeUrl = (b: string) => {
    const q = new URLSearchParams({ symbol: SYMBOL, interval: '1s', limit: String(limit) });
    if (startMs !== null) q.set('startTime', String(startMs));
    if (endMs !== null) q.set('endTime', String(endMs));
    return `${b}/klines?${q.toString()}`;
  };

  try {
    const t0 = performance.now();
    const res = await fetchWithTimeout(makeUrl(base), 8000, signal);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = (await res.json()) as unknown[][];
    lastLatencyMs = Math.round(performance.now() - t0);
    return data;
  } catch (err) {
    if (err instanceof Error && err.name === 'AbortError' && !engineRunning) throw err;
    workingApi = null;
    base = await getApi(signal);
    if (!base) throw new Error('Feed unreachable');
    const t0 = performance.now();
    const res = await fetchWithTimeout(makeUrl(base), 8000, signal);
    if (!res.ok) {
      workingApi = null;
      throw new Error(`HTTP ${res.status}`);
    }
    const data = (await res.json()) as unknown[][];
    lastLatencyMs = Math.round(performance.now() - t0);
    return data;
  }
}

async function getTwap60s(endMs: number, signal: AbortSignal | null): Promise<number | null> {
  const candles = await fetchKlines(endMs - 60000, endMs - 1000, 60, signal);
  if (!Array.isArray(candles) || candles.length === 0) return null;
  let sum = 0;
  for (let i = 0; i < candles.length; i += 1) {
    sum += parseFloat(String(candles[i][4]));
  }
  return sum / candles.length;
}

async function getLive(signal: AbortSignal | null): Promise<{ live: number; twap: number }> {
  const candles = await fetchKlines(null, null, 65, signal);
  if (!Array.isArray(candles) || candles.length === 0) {
    throw new Error('Empty feed');
  }
  const live = parseFloat(String(candles[candles.length - 1][4]));
  const closedStart = Math.max(0, candles.length - 61);
  const closedEnd = Math.max(closedStart, candles.length - 1);
  const closed = candles.slice(closedStart, closedEnd);
  let twap = live;
  if (closed.length > 0) {
    let sum = 0;
    for (let i = 0; i < closed.length; i += 1) {
      sum += parseFloat(String(closed[i][4]));
    }
    twap = sum / closed.length;
  }
  return { live, twap };
}

async function setupEngineWindow(
  engine: EngineWindowState,
  startMs: number,
  endMs: number,
  signal: AbortSignal | null
) {
  engine.initialized = true;
  engine.startMs = startMs;
  engine.endMs = endMs;
  engine.trig1Ms = endMs - engine.trig1OffsetMs;
  engine.trig2Ms = endMs - engine.trig2OffsetMs;
  engine.target = null;
  engine.sig1 = { triggered: false, direction: null, price: null, diff: null };
  engine.sig2 = { triggered: false, direction: null, price: null, diff: null };
  engine.settling = false;

  const target = await getTwap60s(startMs, signal);
  if (!engineRunning) return;
  engine.target = target;
}

function queueEngineTick(delayMs: number) {
  if (!engineRunning) return;
  if (enginePollTimer) clearTimeout(enginePollTimer);
  enginePollTimer = setTimeout(() => {
    void runEngineTick();
  }, delayMs);
}

async function runEngineTick() {
  if (!engineRunning) return;
  if (pruneSessions() === 0) return;

  const signal = engineAbortCtrl ? engineAbortCtrl.signal : null;
  const activeModes: TimeframeMode[] = (['5m', '15m'] as TimeframeMode[]).filter((m) =>
    hasActiveMode(m)
  );
  if (activeModes.length === 0) return;

  try {
    const nowMs = Date.now();

    const uninitialized = activeModes
      .map((m) => engines[m])
      .filter((eng) => !eng.initialized);

    if (uninitialized.length > 0) {
      await Promise.all(
        uninitialized.map((eng) => {
          const w = getWindow(eng.windowMinutes, nowMs);
          return setupEngineWindow(eng, w.startMs, w.endMs, signal);
        })
      );
      if (!engineRunning) return;
    }

    const endedEngines = activeModes
      .map((m) => engines[m])
      .filter((eng) => nowMs >= eng.endMs && !eng.settling);

    if (endedEngines.length > 0) {
      for (const eng of endedEngines) eng.settling = true;

      await new Promise((r) => setTimeout(r, 1000));
      if (!engineRunning) return;

      await Promise.all(
        endedEngines.map(async (eng) => {
          const endedStart = eng.startMs;
          const endedEnd = eng.endMs;
          const endedTarget = eng.target;
          const endTwap = await getTwap60s(endedEnd, signal);
          if (!engineRunning) return;

          if (endedTarget !== null && endTwap !== null) {
            const diff = endTwap - endedTarget;
            eng.finalResult = {
              id: endedEnd,
              settledAtMs: Date.now(),
              rangeLabel: formatWindowRange(endedStart, endedEnd),
              direction: diff >= 0 ? 'UP' : 'DOWN',
              startValue: endedTarget,
              endValue: endTwap,
              diff,
            };
          } else {
            eng.finalResult = {
              id: endedEnd,
              settledAtMs: Date.now(),
              rangeLabel: formatWindowRange(endedStart, endedEnd),
              direction: 'DATA MISS',
              startValue: endedTarget,
              endValue: endTwap,
              diff: null,
            };
          }

          const nextWin = getWindow(eng.windowMinutes, Date.now());
          await setupEngineWindow(eng, nextWin.startMs, nextWin.endMs, signal);
        })
      );
      if (!engineRunning) return;
    }

    const missingTargets = activeModes
      .map((m) => engines[m])
      .filter((eng) => eng.target === null);

    if (missingTargets.length > 0) {
      await Promise.all(
        missingTargets.map(async (eng) => {
          const target = await getTwap60s(eng.startMs, signal);
          if (!engineRunning) return;
          eng.target = target;
        })
      );
      if (!engineRunning) return;
    }

    const { live, twap } = await getLive(signal);
    if (!engineRunning) return;

    feedStatus = 'connected';
    feedErrorMessage = null;
    latestLivePrice = live;
    latestLiveAvg = twap;

    const evalMs = Date.now();
    for (const mode of activeModes) {
      const eng = engines[mode];
      if (eng.target !== null && evalMs >= eng.trig1Ms) {
        const diffLive = live - eng.target;
        const dir: 'UP' | 'DOWN' = diffLive >= 0 ? 'UP' : 'DOWN';

        if (!eng.sig1.triggered) {
          eng.sig1 = { triggered: true, direction: dir, price: live, diff: diffLive };
        }
        if (!eng.sig2.triggered && evalMs >= eng.trig2Ms) {
          eng.sig2 = { triggered: true, direction: dir, price: live, diff: diffLive };
        }
      }
    }

    queueEngineTick(1000);
  } catch (err) {
    if (!engineRunning || (err instanceof Error && err.name === 'AbortError')) return;
    for (const mode of activeModes) {
      engines[mode].settling = false;
    }
    feedStatus = 'error';
    feedErrorMessage = 'Market data feed temporarily unavailable — retrying...';
    queueEngineTick(2000);
  }
}

async function ensureEngineStarted() {
  if (engineRunning) return;
  engineRunning = true;
  workingApi = null;
  lastLatencyMs = null;
  feedStatus = 'connecting';
  feedErrorMessage = null;
  latestLivePrice = null;
  latestLiveAvg = null;
  engineAbortCtrl = new AbortController();

  try {
    const api = await getApi(engineAbortCtrl.signal);
    if (!engineRunning) return;
    if (!api) {
      feedStatus = 'error';
      feedErrorMessage = 'Market data feed unreachable — retrying...';
      queueEngineTick(2000);
      return;
    }
    await runEngineTick();
  } catch (err) {
    if (!engineRunning || (err instanceof Error && err.name === 'AbortError')) return;
    feedStatus = 'error';
    feedErrorMessage = 'Unable to connect to market stream — retrying...';
    queueEngineTick(2000);
  }
}

function stopEngine() {
  engineRunning = false;
  if (engineAbortCtrl) {
    engineAbortCtrl.abort();
    engineAbortCtrl = null;
  }
  if (enginePollTimer) {
    clearTimeout(enginePollTimer);
    enginePollTimer = null;
  }
  workingApi = null;
  lastLatencyMs = null;
  feedStatus = 'connecting';
  feedErrorMessage = null;
  latestLivePrice = null;
  latestLiveAvg = null;
  engines['5m'] = createEmptyEngine('5m');
  engines['15m'] = createEmptyEngine('15m');
}

function buildModeSnapshot(mode: TimeframeMode, sessMode: ModeSessionState, now: number) {
  const eng = engines[mode];
  const livePriceDiff =
    latestLivePrice !== null && eng.target !== null ? latestLivePrice - eng.target : null;
  const livePricePct =
    livePriceDiff !== null && eng.target !== null && eng.target !== 0
      ? (livePriceDiff / eng.target) * 100
      : null;
  const liveAvgDiff =
    latestLiveAvg !== null && eng.target !== null ? latestLiveAvg - eng.target : null;

  let visibleFinal: FinalSnapshot | null = null;
  if (
    eng.finalResult &&
    eng.finalResult.settledAtMs >= sessMode.startedAt &&
    now - eng.finalResult.settledAtMs <= 20 * 1000
  ) {
    visibleFinal = eng.finalResult;
  }

  return {
    mode,
    intervalLabel: `${eng.windowMinutes}m Interval`,
    sessionRemainingSec: Math.max(0, Math.ceil((sessMode.expiresAt - now) / 1000)),
    expiresAt: sessMode.expiresAt,
    window: {
      rangeLabel: eng.startMs ? formatWindowRange(eng.startMs, eng.endMs) : '--:-- -- – --:-- -- IST',
      endMs: eng.endMs,
    },
    target: eng.target,
    livePrice: latestLivePrice,
    livePriceDiff,
    livePricePct,
    liveAvg: latestLiveAvg,
    liveAvgDiff,
    signals: {
      s1: eng.sig1,
      s2: eng.sig2,
    },
    finalResult: visibleFinal,
  };
}

setInterval(() => {
  pruneSessions();
  const now = Date.now();
  for (const [k, b] of rateBuckets.entries()) {
    if (now >= b.resetAt) rateBuckets.delete(k);
  }
}, 5000);

async function bootstrap() {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '4kb' }));

  app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    if (req.path.startsWith('/api/')) {
      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
    }
    next();
  });

  const startLimiter = createRateLimiter(30, 60 * 1000);
  const pollLimiter = createRateLimiter(150, 60 * 1000);

  app.post('/api/session/start', startLimiter, (req, res) => {
    const rawMode = req.body && typeof req.body.mode === 'string' ? req.body.mode : '5m';
    if (rawMode !== '5m' && rawMode !== '15m' && rawMode !== 'both') {
      res.status(400).json({ error: 'Invalid timeframe mode.' });
      return;
    }

    const startMode: StartModeParam = rawMode;
    const now = Date.now();
    pruneSessions(now);

    const existingToken = extractBearerToken(req);
    let sess = existingToken ? verifyToken(existingToken) : null;
    let token = existingToken;

    if (!sess) {
      const id = crypto.randomBytes(16).toString('hex');
      sess = {
        id,
        modes: {
          '5m': createEmptyModeSession(),
          '15m': createEmptyModeSession(),
        },
        lastSeenAt: now,
      };
      activeSessions.set(id, sess);
      token = signSessionId(id);
    }

    sess.lastSeenAt = now;
    const targetModes: TimeframeMode[] = startMode === 'both' ? ['5m', '15m'] : [startMode];

    for (const m of targetModes) {
      sess.modes[m] = {
        active: true,
        startedAt: now,
        expiresAt: now + SESSION_MAX_MS,
        expiredNotice: false,
      };
      const eng = engines[m];
      if (!eng.initialized) {
        const w = getWindow(eng.windowMinutes, now);
        eng.startMs = w.startMs;
        eng.endMs = w.endMs;
        eng.trig1Ms = w.endMs - eng.trig1OffsetMs;
        eng.trig2Ms = w.endMs - eng.trig2OffsetMs;
      }
    }

    if (engineRunning) {
      queueEngineTick(50);
    } else {
      void ensureEngineStarted();
    }

    res.json({
      token,
      serverNow: now,
      modes: {
        '5m': { active: sess.modes['5m'].active, expiresAt: sess.modes['5m'].expiresAt },
        '15m': { active: sess.modes['15m'].active, expiresAt: sess.modes['15m'].expiresAt },
      },
    });
  });

  app.post('/api/session/stop', (req, res) => {
    let rawToken = extractBearerToken(req);
    if (!rawToken && req.body && typeof req.body.token === 'string') {
      rawToken = req.body.token.trim();
    }

    const rawMode = req.body && typeof req.body.mode === 'string' ? req.body.mode : 'both';
    const stopMode: StartModeParam =
      rawMode === '5m' || rawMode === '15m' || rawMode === 'both' ? rawMode : 'both';

    let remaining = {
      '5m': { active: false, expiresAt: 0 },
      '15m': { active: false, expiresAt: 0 },
    };

    if (rawToken) {
      const sess = verifyToken(rawToken);
      if (sess) {
        if (stopMode === 'both') {
          activeSessions.delete(sess.id);
        } else {
          sess.modes[stopMode] = createEmptyModeSession();
          if (!sess.modes['5m'].active && !sess.modes['15m'].active) {
            activeSessions.delete(sess.id);
          } else {
            remaining = {
              '5m': { active: sess.modes['5m'].active, expiresAt: sess.modes['5m'].expiresAt },
              '15m': { active: sess.modes['15m'].active, expiresAt: sess.modes['15m'].expiresAt },
            };
          }
        }
      }
    }

    pruneSessions();
    res.json({ ok: true, modes: remaining });
  });

  app.get('/api/monitor/state', pollLimiter, (req, res) => {
    const token = extractBearerToken(req);
    if (!token) {
      res.status(401).json({ code: 'UNAUTHORIZED', message: 'Active session required.' });
      return;
    }

    const sess = verifyToken(token);
    if (!sess) {
      res.status(401).json({ code: 'SESSION_INVALID', message: 'Session ended. Tap Start to begin.' });
      return;
    }

    const now = Date.now();
    expireSessionModes(sess, now);
    sess.lastSeenAt = now;

    const active5m = sess.modes['5m'].active;
    const active15m = sess.modes['15m'].active;

    if (!active5m && !active15m) {
      const wasExpired = sess.modes['5m'].expiredNotice || sess.modes['15m'].expiredNotice;
      activeSessions.delete(sess.id);
      pruneSessions(now);
      res.status(401).json({
        code: wasExpired ? 'SESSION_EXPIRED' : 'SESSION_INVALID',
        message: wasExpired
          ? '20-minute session limit reached. Tap Start to resume viewing live results.'
          : 'Session ended. Tap Start to begin.',
      });
      return;
    }

    pruneSessions(now);
    if (!engineRunning) {
      void ensureEngineStarted();
    }

    const expired5m = sess.modes['5m'].expiredNotice;
    const expired15m = sess.modes['15m'].expiredNotice;
    sess.modes['5m'].expiredNotice = false;
    sess.modes['15m'].expiredNotice = false;

    const streams: Record<string, ReturnType<typeof buildModeSnapshot>> = {};
    if (active5m) streams['5m'] = buildModeSnapshot('5m', sess.modes['5m'], now);
    if (active15m) streams['15m'] = buildModeSnapshot('15m', sess.modes['15m'], now);

    res.json({
      status: feedStatus,
      errorMessage: feedErrorMessage,
      serverNow: now,
      latencyMs: lastLatencyMs,
      livePrice: latestLivePrice,
      liveAvg: latestLiveAvg,
      modes: {
        '5m': { active: active5m, expiresAt: sess.modes['5m'].expiresAt, expired: expired5m },
        '15m': { active: active15m, expiresAt: sess.modes['15m'].expiresAt, expired: expired15m },
      },
      streams,
    });
  });

  if (!IS_PROD) {
    const { createServer } = await import('vite');
    const vite = await createServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.use((_req, res) => {
      const indexFile = path.join(distDir, 'index.html');
      if (fs.existsSync(indexFile)) {
        res.sendFile(indexFile);
      } else {
        res.status(404).send('Build output not found.');
      }
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Server listening on http://0.0.0.0:${PORT}`);
  });
}

void bootstrap();
