# BTC TWAP Signal — Setup & AI Preview Guide

Full-stack **BTCUSDT 5-Minute & 15-Minute** directional monitoring terminal (`server.ts` backend + `index.html` / `src/client.ts` frontend).

You can download this repository from GitHub and run it directly inside **any AI coding tool's live preview** (Google AI Studio, Replit, Claude Code, Cursor, etc.) **without paying for or configuring external hosting**.

---

## 1. Files Included in This Project

Download the entire repository as a ZIP (or import the GitHub repo URL directly). Make sure all of these files are present:

- `index.html`
- `server.ts`
- `src/client.ts`
- `package.json`
- `tsconfig.json`
- `vite.config.ts`
- `metadata.json`
- `.env.example`

> **Note:** Do not run `vite` or `vite preview` alone — this app uses `server.ts` (Express + Vite middleware on port `3000`) to power all `/api/*` monitoring endpoints.

---

## 2. Universal Prompt (Copy & Paste into Any AI)

After uploading or importing all files into **Google AI Studio**, **Replit**, **Claude Code**, or **Cursor**, copy and send this exact prompt:

> **Prompt to send:**
>
> *"Read and understand all files in this repository without rewriting or changing the existing UI, features, or backend logic. This is a full-stack TypeScript app where `server.ts` serves both the Express `/api/*` routes and the Vite frontend on port `3000` (`npm run dev`). Install all dependencies (`npm install`), verify there are no TypeScript/build errors, and start the dev server using `npm run dev` (`tsx server.ts`) so I can use the full working website inside the live preview window."*

---

## 3. Step-by-Step by Platform (No External Hosting Needed)

### A. Google AI Studio
1. Open **Google AI Studio Build** and create a new app (or import from GitHub).
2. Upload all files from this repository into the workspace (keep folder paths like `src/client.ts`).
3. Paste the **Universal Prompt** above in the chat.
4. Once AI Studio starts the server, use the website directly inside the **AI Studio Preview** pane.
5. *(Optional)* Click **Publish** in Google AI Studio anytime if you also want a shareable public URL.

### B. Replit
1. Click **Create Repl → Import from GitHub** (or upload the downloaded files).
2. Paste the **Universal Prompt** above into **Replit Agent / Assistant**.
3. Replit will install packages, run `npm run dev` (`tsx server.ts` on port `3000`), and open the live **Webview** preview tab automatically.

### C. Claude Code / Cursor / Local Computer
1. Extract the downloaded GitHub folder and open it in **Claude Code**, **Cursor**, or your terminal (requires **Node.js v20+**).
2. Either paste the **Universal Prompt** above to Claude Code/Cursor, **or** run these two commands yourself:
   ```bash
   npm install
   npm run dev
   ```
3. Open `http://localhost:3000` in your browser (or inside the IDE preview panel).

---

## 4. Production Build Commands (If Hosting Later)

If you ever decide to deploy on a Node.js server (Render, Railway, Fly.io, VPS):

```bash
npm install
npm run build
npm start
```

- Listens on `PORT` (defaults to `3000`).
- Plain static hosts like GitHub Pages cannot run `server.ts`.

---

## 5. How to Use the Terminal in Preview

1. On the overview page, choose **5-Minute**, **15-Minute**, or **RUN BOTH (5M + 15M)**.
2. Inside the terminal dashboard, everything starts in **Standby** — nothing runs until you tap **Start** (or **Start Both**).
3. You can switch between **5-Minute**, **15-Minute**, and **Both (5m + 15m)** tabs anytime without stopping active runs, or control each timeframe independently.
4. Each active system automatically stops after **20 minutes** (tap **Start** again to resume), or stops immediately when you tap **Stop** or close the tab.
