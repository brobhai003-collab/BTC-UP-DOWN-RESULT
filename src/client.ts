(function () {
  'use strict';

  type TimeframeMode = '5m' | '15m';
  type ViewMode = TimeframeMode | 'both';

  const UP_SVG =
    '<svg class="dir-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 19V5M5 12l7-7 7 7"/></svg>';
  const DOWN_SVG =
    '<svg class="dir-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 5v14M19 12l-7 7-7-7"/></svg>';

  interface SignalData {
    triggered: boolean;
    direction: 'UP' | 'DOWN' | null;
    price: number | null;
    diff: number | null;
  }

  interface StreamSnapshot {
    mode: TimeframeMode;
    intervalLabel: string;
    sessionRemainingSec: number;
    expiresAt: number;
    window: { rangeLabel: string; endMs: number };
    target: number | null;
    livePrice: number | null;
    livePriceDiff: number | null;
    livePricePct: number | null;
    liveAvg: number | null;
    liveAvgDiff: number | null;
    signals: { s1: SignalData; s2: SignalData };
    finalResult: {
      id: number;
      settledAtMs: number;
      rangeLabel: string;
      direction: 'UP' | 'DOWN' | 'DATA MISS';
      startValue: number | null;
      endValue: number | null;
      diff: number | null;
    } | null;
  }

  interface MonitorStateResponse {
    status: 'connected' | 'connecting' | 'error';
    errorMessage: string | null;
    serverNow: number;
    latencyMs: number | null;
    livePrice: number | null;
    liveAvg: number | null;
    modes: Record<TimeframeMode, { active: boolean; expiresAt: number; expired: boolean }>;
    streams: Partial<Record<TimeframeMode, StreamSnapshot>>;
  }

  interface StartStopResponse {
    token?: string;
    serverNow?: number;
    modes: Record<TimeframeMode, { active: boolean; expiresAt: number }>;
  }

  function getPanelRefs(mode: TimeframeMode) {
    const g = (id: string) => document.getElementById(`${id}-${mode}`) as HTMLElement;
    return {
      panel: g('panel'),
      dot: g('panel-dot'),
      statusText: g('panel-status'),
      sessionText: g('panel-session'),
      toggleBtn: g('toggle') as HTMLButtonElement,
      windowRange: g('window-range'),
      countdownTimer: g('countdown-timer'),
      intervalLabel: g('interval-label'),
      targetTwap: g('target-twap'),
      finalCard: g('final-result-card'),
      finalBadge: g('final-result-badge'),
      finalWindowRange: g('final-window-range'),
      nextWinCountdown: g('next-window-countdown'),
      dismissFinalBtn: g('dismiss-final-btn') as HTMLButtonElement,
      finalStartTwap: g('final-start-twap'),
      finalEndTwap: g('final-end-twap'),
      finalDiff: g('final-diff'),
      livePrice: g('live-price'),
      livePriceDiff: g('live-price-diff'),
      liveTwap: g('live-twap'),
      liveTwapDiff: g('live-twap-diff'),
      sig1Status: g('signal-1-status'),
      sig1Badge: g('signal-1-dir-badge'),
      sig1Price: g('signal-1-price'),
      sig1Diff: g('signal-1-diff'),
      sig2Status: g('signal-2-status'),
      sig2Badge: g('signal-2-dir-badge'),
      sig2Price: g('signal-2-price'),
      sig2Diff: g('signal-2-diff'),
    };
  }

  const el = {
    brandLink: document.getElementById('brand-link') as HTMLAnchorElement,
    landingNav: document.getElementById('landing-nav') as HTMLElement,
    headerEnterBtn: document.getElementById('header-enter-btn') as HTMLButtonElement,
    headerBackBtn: document.getElementById('header-back-btn') as HTMLButtonElement,
    headerStatusPill: document.getElementById('header-status-pill') as HTMLElement,
    connectionDot: document.getElementById('connection-dot') as HTMLElement,
    connectionLabel: document.getElementById('connection-label') as HTMLElement,
    mainContent: document.getElementById('main-content') as HTMLElement,
    landingView: document.getElementById('landing-view') as HTMLElement,
    enterBtn: document.getElementById('enter-btn') as HTMLButtonElement,
    enter5mBtn: document.getElementById('enter-5m-btn') as HTMLButtonElement,
    enter15mBtn: document.getElementById('enter-15m-btn') as HTMLButtonElement,
    enterBothBtn: document.getElementById('enter-both-btn') as HTMLButtonElement,
    enterBtnBottom: document.getElementById('enter-btn-bottom') as HTMLButtonElement,
    dashboardView: document.getElementById('dashboard-view') as HTMLElement,
    modeSubtitle: document.getElementById('mode-subtitle') as HTMLElement,
    modeTab5m: document.getElementById('mode-tab-5m') as HTMLButtonElement,
    modeTab15m: document.getElementById('mode-tab-15m') as HTMLButtonElement,
    modeTabBoth: document.getElementById('mode-tab-both') as HTMLButtonElement,
    noticeBanner: document.getElementById('notice-banner') as HTMLElement,
    noticeMessage: document.getElementById('notice-message') as HTMLElement,
    errorBanner: document.getElementById('error-banner') as HTMLElement,
    errorMessage: document.getElementById('error-message') as HTMLElement,
    enginesContainer: document.getElementById('engines-container') as HTMLElement,
    bottomBar: document.getElementById('bottom-status-bar') as HTMLElement,
    lastUpdate: document.getElementById('last-update') as HTMLElement,
    apiStatus: document.getElementById('api-status') as HTMLElement,
    sessionTimer: document.getElementById('session-timer') as HTMLElement,
    toggleBtn: document.getElementById('toggle-btn') as HTMLButtonElement,
  };

  const panels: Record<TimeframeMode, ReturnType<typeof getPanelRefs>> = {
    '5m': getPanelRefs('5m'),
    '15m': getPanelRefs('15m'),
  };

  interface ClientModeState {
    active: boolean;
    expiresAt: number;
    windowEndMs: number;
    dismissedFinalId: number | null;
    expiredNotice: boolean;
  }

  const modeState: Record<TimeframeMode, ClientModeState> = {
    '5m': { active: false, expiresAt: 0, windowEndMs: 0, dismissedFinalId: null, expiredNotice: false },
    '15m': { active: false, expiresAt: 0, windowEndMs: 0, dismissedFinalId: null, expiredNotice: false },
  };

  let viewMode: ViewMode = 'both';
  let sessionToken: string | null = null;
  let clockOffsetMs = 0;
  let feedState: 'idle' | 'connecting' | 'connected' | 'error' | 'expired' = 'idle';
  let abortCtrl: AbortController | null = null;
  let pollTimer: number | null = null;
  let cdInterval: number | null = null;

  function anyActive(): boolean {
    return modeState['5m'].active || modeState['15m'].active;
  }

  function modeTitle(mode: ViewMode): string {
    if (mode === 'both') return 'Dual (5m + 15m)';
    return mode === '15m' ? '15-Minute' : '5-Minute';
  }

  function fmtUSD(v: number | null): string {
    if (v === null || Number.isNaN(v)) return '--';
    return '$' + v.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }

  function fmtDiff(v: number | null): string {
    if (v === null || Number.isNaN(v)) return '--';
    return `${v >= 0 ? '+' : '-'}$${Math.abs(v).toLocaleString('en-US', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    })}`;
  }

  function fmtMMSS(sec: number): string {
    const s = Math.max(0, Math.floor(sec));
    return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
  }

  function fmtISTClock(utcMs: number): string {
    const d = new Date(utcMs + 19800000);
    const h24 = d.getUTCHours();
    const ap = h24 >= 12 ? 'PM' : 'AM';
    const hh = String(h24 % 12 || 12).padStart(2, '0');
    const mm = String(d.getUTCMinutes()).padStart(2, '0');
    const ss = String(d.getUTCSeconds()).padStart(2, '0');
    return `${hh}:${mm}:${ss} ${ap} IST`;
  }

  function renderSignal(
    st: HTMLElement,
    bg: HTMLElement,
    pr: HTMLElement,
    df: HTMLElement,
    sig: SignalData
  ) {
    if (!sig.triggered || !sig.direction) {
      st.className = 'status-badge status-badge--waiting';
      st.textContent = 'Waiting';
      bg.className = 'dir-badge dir-badge--waiting';
      bg.innerHTML = '<span>--</span>';
      pr.textContent = '--';
      pr.className = 'signal-metric-val text-muted tabular-nums';
      df.textContent = '--';
      df.className = 'signal-metric-val text-muted tabular-nums';
      return;
    }
    const up = sig.direction === 'UP';
    st.className = `status-badge ${up ? 'status-badge--up' : 'status-badge--down'}`;
    st.textContent = 'Triggered';
    bg.className = `dir-badge ${up ? 'dir-badge--up' : 'dir-badge--down'}`;
    bg.innerHTML = `${up ? UP_SVG : DOWN_SVG}<span>${sig.direction}</span>`;
    pr.textContent = fmtUSD(sig.price);
    pr.className = 'signal-metric-val text-white tabular-nums';
    df.textContent = fmtDiff(sig.diff);
    df.className = `signal-metric-val tabular-nums ${up ? 'text-up' : 'text-down'}`;
  }

  function resetPanel(mode: TimeframeMode) {
    const p = panels[mode];
    const st = modeState[mode];
    st.windowEndMs = 0;
    st.dismissedFinalId = null;

    p.windowRange.textContent = '--:-- -- – --:-- -- IST';
    p.countdownTimer.textContent = '--:--';
    p.intervalLabel.textContent = mode === '15m' ? '15m Interval' : '5m Interval';
    p.targetTwap.textContent = '--';
    p.livePrice.textContent = '--';
    p.livePriceDiff.textContent = '--';
    p.livePriceDiff.className = 'delta-lg text-muted tabular-nums';
    p.liveTwap.textContent = '--';
    p.liveTwapDiff.textContent = '--';
    p.liveTwapDiff.className = 'delta-lg text-muted tabular-nums';
    p.finalCard.hidden = true;

    const emptySig: SignalData = { triggered: false, direction: null, price: null, diff: null };
    renderSignal(p.sig1Status, p.sig1Badge, p.sig1Price, p.sig1Diff, emptySig);
    renderSignal(p.sig2Status, p.sig2Badge, p.sig2Price, p.sig2Diff, emptySig);
  }

  function updateViewLayout() {
    const is5m = viewMode === '5m';
    const is15m = viewMode === '15m';
    const isBoth = viewMode === 'both';

    el.modeTab5m.classList.toggle('is-active', is5m);
    el.modeTab15m.classList.toggle('is-active', is15m);
    el.modeTabBoth.classList.toggle('is-active', isBoth);

    el.modeTab5m.setAttribute('aria-selected', String(is5m));
    el.modeTab15m.setAttribute('aria-selected', String(is15m));
    el.modeTabBoth.setAttribute('aria-selected', String(isBoth));

    panels['5m'].panel.hidden = is15m;
    panels['15m'].panel.hidden = is5m;

    el.enginesContainer.classList.toggle('is-dual', isBoth);
    el.mainContent.classList.toggle('is-dual', isBoth && !el.dashboardView.hidden);

    updateControlsUI();
  }

  function updateControlsUI() {
    for (const mode of ['5m', '15m'] as TimeframeMode[]) {
      const p = panels[mode];
      const st = modeState[mode];
      p.dot.className = 'status-dot';
      if (st.active) {
        if (feedState === 'connected') {
          p.dot.classList.add('is-connected');
          p.statusText.textContent = 'Running';
        } else if (feedState === 'error') {
          p.dot.classList.add('is-error');
          p.statusText.textContent = 'Reconnecting';
        } else {
          p.dot.classList.add('is-connecting');
          p.statusText.textContent = 'Connecting';
        }
        p.toggleBtn.textContent = 'Stop';
        p.toggleBtn.className = 'btn-toggle-sm btn-toggle--stop';
      } else {
        p.dot.classList.add('is-idle');
        p.statusText.textContent = st.expiredNotice ? 'Session Ended' : 'Standby';
        p.sessionText.textContent = st.expiredNotice ? '00:00 (Tap Start)' : '20:00 max';
        p.toggleBtn.textContent = 'Start';
        p.toggleBtn.className = 'btn-toggle-sm btn-toggle--start';
      }
    }

    const r5 = modeState['5m'].active ? 'RUNNING' : modeState['5m'].expiredNotice ? 'ENDED' : 'STANDBY';
    const r15 = modeState['15m'].active ? 'RUNNING' : modeState['15m'].expiredNotice ? 'ENDED' : 'STANDBY';
    el.modeSubtitle.textContent = `5-Minute: ${r5}  ·  15-Minute: ${r15}`;

    const viewRunning =
      viewMode === 'both'
        ? modeState['5m'].active || modeState['15m'].active
        : modeState[viewMode].active;

    if (viewMode === 'both') {
      if (viewRunning) {
        el.toggleBtn.textContent =
          modeState['5m'].active && modeState['15m'].active ? 'Stop Both' : 'Stop All';
        el.toggleBtn.className = 'btn-toggle btn-toggle--stop';
      } else {
        el.toggleBtn.textContent = 'Start Both';
        el.toggleBtn.className = 'btn-toggle btn-toggle--start';
      }
    } else if (viewRunning) {
      el.toggleBtn.textContent = `Stop ${viewMode}`;
      el.toggleBtn.className = 'btn-toggle btn-toggle--stop';
    } else {
      el.toggleBtn.textContent = `Start ${viewMode}`;
      el.toggleBtn.className = 'btn-toggle btn-toggle--start';
    }
  }

  function setConnUI(
    state: 'connected' | 'connecting' | 'error' | 'expired' | 'idle',
    text?: string
  ) {
    feedState = state;
    el.connectionDot.className = 'status-dot';
    if (state === 'connected') {
      el.connectionDot.classList.add('is-connected');
      el.connectionLabel.textContent = 'Connected';
      el.errorBanner.hidden = true;
    } else if (state === 'connecting') {
      el.connectionDot.classList.add('is-connecting');
      el.connectionLabel.textContent = 'Connecting...';
    } else if (state === 'error') {
      el.connectionDot.classList.add('is-error');
      el.connectionLabel.textContent = 'Reconnecting';
    } else if (state === 'expired') {
      el.connectionDot.classList.add('is-idle');
      el.connectionLabel.textContent = 'Session Ended';
    } else {
      el.connectionDot.classList.add('is-idle');
      el.connectionLabel.textContent = 'Standby';
    }
    if (text) el.apiStatus.textContent = text;
    updateControlsUI();
  }

  function updateLocalTimers() {
    if (!anyActive()) return;
    const estNow = Date.now() + clockOffsetMs;
    const expiredLocally: TimeframeMode[] = [];
    let minSessionRemain = Infinity;

    for (const mode of ['5m', '15m'] as TimeframeMode[]) {
      const st = modeState[mode];
      const p = panels[mode];
      if (!st.active) continue;

      if (st.expiresAt > 0 && estNow >= st.expiresAt) {
        expiredLocally.push(mode);
        continue;
      }

      if (st.windowEndMs > 0) {
        p.countdownTimer.textContent = fmtMMSS(Math.max(0, Math.ceil((st.windowEndMs - estNow) / 1000)));
      }
      if (st.expiresAt > 0) {
        const remSec = Math.max(0, Math.ceil((st.expiresAt - estNow) / 1000));
        minSessionRemain = Math.min(minSessionRemain, remSec);
        p.sessionText.textContent = `${fmtMMSS(remSec)} left`;
      }
    }

    if (minSessionRemain !== Infinity) {
      el.sessionTimer.textContent = `${fmtMMSS(minSessionRemain)} left`;
    }

    if (expiredLocally.length > 0) {
      const stopTarget: ViewMode = expiredLocally.length === 2 ? 'both' : expiredLocally[0];
      void stopModes(
        stopTarget,
        'expired',
        `20-minute session limit reached for ${modeTitle(stopTarget)}. Tap Start to resume viewing live results.`
      );
    }
  }

  function applyModeSnapshot(mode: TimeframeMode, snap: StreamSnapshot, serverNow: number) {
    const p = panels[mode];
    const st = modeState[mode];
    st.windowEndMs = snap.window.endMs;
    st.expiresAt = snap.expiresAt;

    p.intervalLabel.textContent = snap.intervalLabel;
    p.windowRange.textContent = snap.window.rangeLabel;
    p.targetTwap.textContent = snap.target !== null ? fmtUSD(snap.target) : 'Fetching...';

    p.livePrice.textContent = fmtUSD(snap.livePrice);
    p.liveTwap.textContent = fmtUSD(snap.liveAvg);

    if (snap.livePriceDiff !== null && snap.livePricePct !== null) {
      const up = snap.livePriceDiff >= 0;
      const pctStr = `${snap.livePricePct >= 0 ? '+' : ''}${snap.livePricePct.toFixed(2)}%`;
      p.livePriceDiff.textContent = `${fmtDiff(snap.livePriceDiff)} (${pctStr})`;
      p.livePriceDiff.className = `delta-lg tabular-nums ${up ? 'text-up' : 'text-down'}`;
    } else {
      p.livePriceDiff.textContent = '--';
      p.livePriceDiff.className = 'delta-lg text-muted tabular-nums';
    }

    if (snap.liveAvgDiff !== null) {
      const up = snap.liveAvgDiff >= 0;
      p.liveTwapDiff.textContent = fmtDiff(snap.liveAvgDiff);
      p.liveTwapDiff.className = `delta-lg tabular-nums ${up ? 'text-up' : 'text-down'}`;
    } else {
      p.liveTwapDiff.textContent = '--';
      p.liveTwapDiff.className = 'delta-lg text-muted tabular-nums';
    }

    renderSignal(p.sig1Status, p.sig1Badge, p.sig1Price, p.sig1Diff, snap.signals.s1);
    renderSignal(p.sig2Status, p.sig2Badge, p.sig2Price, p.sig2Diff, snap.signals.s2);

    if (snap.finalResult && snap.finalResult.id !== st.dismissedFinalId) {
      const f = snap.finalResult;
      if (f.direction === 'DATA MISS') {
        p.finalCard.className = 'final-card';
        p.finalBadge.className = 'dir-badge dir-badge--sm dir-badge--waiting';
        p.finalBadge.innerHTML = '<span>DATA MISS</span>';
        p.finalDiff.textContent = '--';
        p.finalDiff.className = 'headline-md text-muted tabular-nums';
      } else {
        const up = f.direction === 'UP';
        p.finalCard.className = `final-card ${up ? 'is-up' : 'is-down'}`;
        p.finalBadge.className = `dir-badge dir-badge--sm ${up ? 'dir-badge--up' : 'dir-badge--down'}`;
        p.finalBadge.innerHTML = `${up ? UP_SVG : DOWN_SVG}<span>${f.direction}</span>`;
        p.finalDiff.textContent = fmtDiff(f.diff);
        p.finalDiff.className = `headline-md tabular-nums ${up ? 'text-up' : 'text-down'}`;
      }
      p.finalStartTwap.textContent = fmtUSD(f.startValue);
      p.finalEndTwap.textContent = fmtUSD(f.endValue);
      p.finalWindowRange.textContent = `(${f.rangeLabel})`;
      const remain = Math.max(0, Math.ceil((20000 - (serverNow - f.settledAtMs)) / 1000));
      p.nextWinCountdown.textContent = `Clearing in ${remain}s`;
      p.finalCard.hidden = false;
    } else {
      p.finalCard.hidden = true;
    }
  }

  function applyState(data: MonitorStateResponse) {
    clockOffsetMs = data.serverNow - Date.now();
    const expiredNotes: string[] = [];

    for (const mode of ['5m', '15m'] as TimeframeMode[]) {
      const serverMode = data.modes[mode];
      const st = modeState[mode];
      if (!serverMode.active && st.active) {
        st.active = false;
        st.expiresAt = 0;
        st.expiredNotice = serverMode.expired;
        resetPanel(mode);
        if (serverMode.expired) {
          expiredNotes.push(modeTitle(mode));
        }
      } else if (serverMode.active) {
        st.active = true;
        st.expiresAt = serverMode.expiresAt;
        st.expiredNotice = false;
        const snap = data.streams[mode];
        if (snap) {
          applyModeSnapshot(mode, snap, data.serverNow);
        }
      }
    }

    if (expiredNotes.length > 0) {
      el.noticeMessage.textContent = `20-minute session limit reached for ${expiredNotes.join(' and ')}. Tap Start to resume viewing live results.`;
      el.noticeBanner.hidden = false;
    }

    el.lastUpdate.textContent = fmtISTClock(data.serverNow);
    const latPart = data.latencyMs !== null ? ` • ${data.latencyMs}ms` : '';

    if (!anyActive()) {
      stopTimersAndAbort();
      sessionToken = null;
      setConnUI('expired', 'Session Limit (20m)');
      el.sessionTimer.textContent = '00:00 (Tap Start)';
      return;
    }

    if (data.status === 'connected') {
      setConnUI('connected', `Live Market Stream${latPart}`);
    } else if (data.status === 'error') {
      setConnUI('error', 'Reconnecting • 2s retry');
      el.errorMessage.textContent =
        data.errorMessage || 'Market data feed temporarily unreachable — retrying...';
      el.errorBanner.hidden = false;
    } else {
      setConnUI('connecting', 'Connecting to live stream...');
    }

    updateLocalTimers();
  }

  function stopTimersAndAbort() {
    if (abortCtrl) {
      abortCtrl.abort();
      abortCtrl = null;
    }
    if (pollTimer !== null) {
      window.clearTimeout(pollTimer);
      pollTimer = null;
    }
    if (cdInterval !== null) {
      window.clearInterval(cdInterval);
      cdInterval = null;
    }
  }

  function queuePoll(delayMs: number) {
    if (!anyActive()) return;
    if (pollTimer !== null) window.clearTimeout(pollTimer);
    pollTimer = window.setTimeout(() => {
      void pollOnce();
    }, delayMs);
  }

  async function pollOnce() {
    if (!anyActive() || !sessionToken) return;
    try {
      const res = await fetch('/api/monitor/state', {
        method: 'GET',
        headers: { Authorization: `Bearer ${sessionToken}` },
        cache: 'no-store',
        signal: abortCtrl ? abortCtrl.signal : undefined,
      });

      if (res.status === 401) {
        const body = (await res.json().catch(() => ({}))) as { code?: string; message?: string };
        const reason = body.code === 'SESSION_EXPIRED' ? 'expired' : 'manual';
        await stopModes('both', reason, body.message, false);
        return;
      }

      if (!res.ok) {
        throw new Error(`HTTP ${res.status}`);
      }

      const data = (await res.json()) as MonitorStateResponse;
      if (!anyActive()) return;
      applyState(data);
      if (anyActive()) queuePoll(1000);
    } catch (err) {
      if (!anyActive() || (err instanceof Error && err.name === 'AbortError')) return;
      setConnUI('error', 'Reconnecting • 2s retry');
      el.errorMessage.textContent = 'Connection interrupted — retrying automatically in 2s...';
      el.errorBanner.hidden = false;
      queuePoll(2000);
    }
  }

  async function startModes(target: ViewMode) {
    const wasAnyActive = anyActive();
    const toActivate: TimeframeMode[] = target === 'both' ? ['5m', '15m'] : [target];
    for (const m of toActivate) {
      modeState[m].active = true;
      modeState[m].expiredNotice = false;
      panels[m].finalCard.hidden = true;
    }

    el.noticeBanner.hidden = true;
    el.errorBanner.hidden = true;
    if (!wasAnyActive) {
      setConnUI('connecting', `Starting ${modeTitle(target)} session...`);
      abortCtrl = new AbortController();
    } else {
      updateControlsUI();
    }

    try {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (sessionToken) {
        headers.Authorization = `Bearer ${sessionToken}`;
      }

      const res = await fetch('/api/session/start', {
        method: 'POST',
        headers,
        body: JSON.stringify({ mode: target }),
        signal: abortCtrl ? abortCtrl.signal : undefined,
      });

      if (!res.ok) {
        throw new Error(`HTTP ${res.status}`);
      }

      const payload = (await res.json()) as StartStopResponse;
      if (payload.token) sessionToken = payload.token;
      if (payload.serverNow) clockOffsetMs = payload.serverNow - Date.now();

      for (const m of ['5m', '15m'] as TimeframeMode[]) {
        modeState[m].active = payload.modes[m].active;
        modeState[m].expiresAt = payload.modes[m].expiresAt;
      }

      if (!anyActive()) return;

      if (cdInterval === null) {
        cdInterval = window.setInterval(updateLocalTimers, 250);
      }
      updateLocalTimers();
      updateControlsUI();

      if (!wasAnyActive || pollTimer !== null) {
        if (pollTimer !== null) window.clearTimeout(pollTimer);
        await pollOnce();
      }
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') return;
      for (const m of toActivate) {
        if (!wasAnyActive || !modeState[m].expiresAt) {
          modeState[m].active = false;
        }
      }
      if (!anyActive()) {
        stopTimersAndAbort();
        sessionToken = null;
        setConnUI('error', 'Unable to start');
      } else {
        updateControlsUI();
      }
      el.errorMessage.textContent = 'Unable to initialize monitoring session. Please try again.';
      el.errorBanner.hidden = false;
    }
  }

  async function stopModes(
    target: ViewMode,
    reason: 'manual' | 'expired' | 'unload' = 'manual',
    customNotice?: string,
    notifyServer = true
  ) {
    const tokenToNotify = sessionToken;
    const toStop: TimeframeMode[] = target === 'both' ? ['5m', '15m'] : [target];

    for (const m of toStop) {
      modeState[m].active = false;
      modeState[m].expiresAt = 0;
      modeState[m].expiredNotice = reason === 'expired';
    }

    const stillActive = anyActive();
    if (!stillActive) {
      stopTimersAndAbort();
      sessionToken = null;
    }

    if (notifyServer && tokenToNotify) {
      if (reason === 'unload' && navigator.sendBeacon) {
        const blob = new Blob([JSON.stringify({ token: tokenToNotify, mode: target })], {
          type: 'application/json',
        });
        navigator.sendBeacon('/api/session/stop', blob);
      } else {
        void fetch('/api/session/stop', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${tokenToNotify}`,
          },
          body: JSON.stringify({ mode: target }),
          keepalive: true,
        }).catch(() => {});
      }
    }

    if (reason === 'unload') return;

    for (const m of toStop) {
      resetPanel(m);
    }

    if (!stillActive) {
      el.errorBanner.hidden = true;
      el.lastUpdate.textContent = '--:--:-- -- IST';
      if (reason === 'expired') {
        setConnUI('expired', 'Session Limit (20m)');
        el.sessionTimer.textContent = '00:00 (Tap Start)';
      } else {
        setConnUI('idle', 'Stopped');
        el.sessionTimer.textContent = '20:00 max';
      }
    } else {
      updateControlsUI();
      updateLocalTimers();
    }

    if (reason === 'expired') {
      el.noticeMessage.textContent =
        customNotice ||
        `20-minute session limit reached for ${modeTitle(target)}. Tap Start to resume viewing live results.`;
    } else {
      el.noticeMessage.textContent =
        customNotice ||
        `${modeTitle(target)} monitoring stopped. Tap Start whenever you want to begin tracking.`;
    }
    el.noticeBanner.hidden = false;
  }

  function switchView(mode: ViewMode) {
    if (viewMode === mode) return;
    viewMode = mode;
    updateViewLayout();
  }

  function enterTerminal(mode: ViewMode = viewMode) {
    viewMode = mode;
    el.landingView.hidden = true;
    el.landingNav.hidden = true;
    el.headerEnterBtn.hidden = true;
    el.headerBackBtn.hidden = false;
    el.headerStatusPill.hidden = false;
    el.dashboardView.hidden = false;
    el.bottomBar.hidden = false;

    if (!anyActive()) {
      resetPanel('5m');
      resetPanel('15m');
      setConnUI('idle', 'Standby');
      el.sessionTimer.textContent = '20:00 max';
      el.noticeMessage.textContent = `${modeTitle(viewMode)} terminal in standby. Tap Start below to begin live tracking.`;
      el.noticeBanner.hidden = false;
      el.errorBanner.hidden = true;
    }

    updateViewLayout();
    window.scrollTo({ top: 0, behavior: 'instant' });
  }

  function backToOverview() {
    if (anyActive()) {
      void stopModes('both', 'manual');
    }
    el.mainContent.classList.remove('is-dual');
    el.dashboardView.hidden = true;
    el.bottomBar.hidden = true;
    el.headerBackBtn.hidden = true;
    el.headerStatusPill.hidden = true;
    el.landingNav.hidden = false;
    el.headerEnterBtn.hidden = false;
    el.landingView.hidden = false;
    window.scrollTo({ top: 0, behavior: 'instant' });
  }

  el.headerEnterBtn.addEventListener('click', () => enterTerminal('both'));
  el.enterBtn.addEventListener('click', () => enterTerminal('both'));
  el.enter5mBtn.addEventListener('click', () => enterTerminal('5m'));
  el.enter15mBtn.addEventListener('click', () => enterTerminal('15m'));
  el.enterBothBtn.addEventListener('click', () => enterTerminal('both'));
  el.enterBtnBottom.addEventListener('click', () => enterTerminal('both'));

  el.modeTab5m.addEventListener('click', () => switchView('5m'));
  el.modeTab15m.addEventListener('click', () => switchView('15m'));
  el.modeTabBoth.addEventListener('click', () => switchView('both'));

  el.headerBackBtn.addEventListener('click', backToOverview);
  el.brandLink.addEventListener('click', (e) => {
    if (el.landingView.hidden) {
      e.preventDefault();
      backToOverview();
    }
  });

  panels['5m'].toggleBtn.addEventListener('click', () => {
    if (modeState['5m'].active) {
      void stopModes('5m', 'manual');
    } else {
      void startModes('5m');
    }
  });

  panels['15m'].toggleBtn.addEventListener('click', () => {
    if (modeState['15m'].active) {
      void stopModes('15m', 'manual');
    } else {
      void startModes('15m');
    }
  });

  el.toggleBtn.addEventListener('click', () => {
    if (viewMode === 'both') {
      if (anyActive()) {
        void stopModes('both', 'manual');
      } else {
        void startModes('both');
      }
    } else if (modeState[viewMode].active) {
      void stopModes(viewMode, 'manual');
    } else {
      void startModes(viewMode);
    }
  });

  panels['5m'].dismissFinalBtn.addEventListener('click', () => {
    modeState['5m'].dismissedFinalId = Date.now();
    panels['5m'].finalCard.hidden = true;
  });

  panels['15m'].dismissFinalBtn.addEventListener('click', () => {
    modeState['15m'].dismissedFinalId = Date.now();
    panels['15m'].finalCard.hidden = true;
  });

  window.addEventListener('pagehide', () => {
    if (anyActive()) void stopModes('both', 'unload');
  });
  window.addEventListener('beforeunload', () => {
    if (anyActive()) void stopModes('both', 'unload');
  });
})();
