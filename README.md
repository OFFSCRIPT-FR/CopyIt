<p align="center">
  <img src="./public/logo.png" alt="CopyIt Logo" width="80" />
</p>

# CopyIt

**100% local, zero-budget website cloner** built with Node.js, Express, and Playwright. Captures complex Awwwards-tier front-ends—including Three.js `.glb`/`.gltf` 3D scenes, custom GLSL shaders, `.wasm` decoders (Draco/KTX2/Rapier), GSAP ScrollTrigger timelines, custom fonts, and streaming media—into a dual-folder `.zip` archive ready for both instant offline playback and AI-assisted Next.js refactoring.

> **Live Cloned Demos:** [Lusion 3D](https://copyit-demo.vercel.app/) · [Bruno Simon 3D](https://vercel.app) | **Updates & Community:** [Telegram (@bruhcodee)](https://t.me)

---

## Features

- **Full Network & WebGL Capture:** Intercepts stylesheets, ES modules, fonts, `.glb`/`.gltf`/`.bin`, `.ktx2`, `.wasm`, `.glsl`, `.mp4`, and Web Workers (`new Worker(...)` and `blob:` workers) directly to disk with minimal RAM overhead.
- **Fine-Grained Scroll & Hover Sweep:** Steps down pages in `200px` increments (supporting `window`, Lenis, Locomotive Scroll, and nested scroll containers) and sweeps `<nav>` / header interactive elements to trigger lazy-loaded chunks.
- **Visible Browser (Headful) Mode:** Open a real Chromium window to solve Cloudflare/login gates or wait for intro scenes, then click **Start Capture Now** from the web UI.
- **Zero-CORS Offline Runtime Interceptor:** Injects `_clone/runtime-interceptor.js` and worker shims (`_clone/worker-shim.js`, `_clone/worker-shim.mjs`) backed by `_clone/manifest.json` so dynamic `fetch()`, `XHR`, `importScripts()`, and SPA `history.pushState` routes work offline.
- **Dual-Folder `.zip` Export:** Every download includes:
  - `SKILL.md` — Website-as-a-Skill design & motion package (extracted color palette, font families, CSS variables, detected stack, and AI build instructions).
  - `AGENT_INSTRUCTIONS.md` — Quick guide to the captured static build, Next.js App Router scaffold, and `TOUR.md` / `CLAUDE.md`.
  - `1-exact-static/` — 100% pixel-exact static clone with `start.bat`, `start.sh` (auto-incrementing port on `EADDRINUSE`), and `vercel.json`.
  - `2-nextjs-app/` — Runnable Next.js TypeScript App Router scaffold (`reactStrictMode: false`, Cheerio-split `.tsx` components, `RuntimeBoot.tsx`, `app/layout.tsx` + `app/page.tsx`, `app/globals.css`, and `public/`).

---

## Download for Windows (`.exe`)

No Node.js, Git, or terminal setup required—100% of compute runs locally on your PC using your installed Google Chrome or Microsoft Edge:

- **[Download `CopyIt-Setup.exe` (Windows x64)](https://github.com/OFFSCRIPT-FR/CopyIt-/releases/latest)** — Official NSIS installer with custom save directory, instant splash screen, Skill Studio, and zero Chromium downloads.

---

## Quick Start (Developer / Source)

### Prerequisites
- **Node.js** `>= 18.0.0`

### Installation & Run

```bash
# 1. Install dependencies
npm install

# 2. Install Playwright's Chromium browser
npx playwright install chromium

# 3. Start the local server
npm start
```

Open **http://127.0.0.1:3000** in your browser.

---

## Using the Downloaded `.zip`

### Option 1: Run the 1:1 Static Clone (`1-exact-static/`)
- **Windows:** Extract the `.zip` and double-click `1-exact-static/start.bat`.
- **macOS / Linux:** Run `bash 1-exact-static/start.sh`.
- **Vercel Deploy:** Run `npx vercel --prod` inside `1-exact-static/` (already pre-configured with `vercel.json` MIME headers for `.wasm`, `.glb`, `.ktx2`, and `.woff2`).

### Option 2: Refactor in Next.js (`2-nextjs-app/`)
```bash
cd 2-nextjs-app
npm install
npm run dev
```
Open `SKILL.md` or `2-nextjs-app/CLAUDE.md` in your AI coding editor (Antigravity, Claude Code, Cursor) to refactor the split TSX components, animations, or WebGL canvases into idiomatic React/Tailwind/R3F code.

---

## Project Structure

```text
├── public/                     # Local Liquid Glass web UI (index.html, styles.css, app.js, logo.png)
├── src/
│   ├── crawler/                # Browser launcher, network interceptor, scroll & hover sweep
│   ├── rewriter/               # HTML, CSS, JS/GLTF, and runtime/worker shim generators
│   ├── packager/               # Dual-folder zip builder, Next.js exporter, offline launchers
│   ├── server/                 # Express API, single-concurrency job queue, local preview router
│   └── utils/                  # URL normalization, path builder, MIME type mappings
├── LICENSE                     # MIT License
└── package.json
```

---

## Educational Use & Disclaimer

CopyIt is intended strictly for **educational study, front-end/WebGL engineering research, accessibility auditing, and personal archival backups**. Always respect the intellectual property, copyrights, trademarks, and terms of service of website owners—do not republish, redistribute, or claim someone else's captured designs or proprietary assets as your own.

## License

[MIT](./LICENSE)
