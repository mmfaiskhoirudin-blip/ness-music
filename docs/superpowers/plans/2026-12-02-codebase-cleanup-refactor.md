# NESS Music Codebase Cleanup, Riff Coexistence & Modularization Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use `superpowers:subagent-driven-development` (recommended) or `superpowers:executing-plans` to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Eliminate dead legacy Riff bloat, guarantee 100% side-by-side coexistence while `Riff.exe` stays installed/running on port `38472`, kill residual background timers, and decompose the largest monoliths (`server.js` & `bento-app.js`) into cohesive, testable modules with zero regressions to audio matching, real-time synced lyrics, Liquid Glass UI, or user data.

**Architecture:** Execute strictly in 7 risk-ordered phases where every single phase ships a green, runnable, verified app. Start by hardening the build/CI safety net and isolating NESS onto its own synchronous port (`38479` via `--ness-port`), then strip provably dead files/deps/timers, then prune legacy Riff DOM/CSS behind null-safety guards, and finally extract self-contained domain modules from `src/server/server.js` and `src/renderer/bento-app.js` without altering battle-tested audio/lyrics invariants.

**Tech Stack:** Electron 41 (CommonJS main + preload + browser renderer), Node.js 22+ (`node:test`), Express (`web-server.js`), Vanilla JS/CSS (Liquid Glass + WebGL fBm), Playwright Electron E2E, GitHub Actions.

**Forensic Baseline (Measured 2026-12-02 on `commit 2d9fa6d`):**
- Total source footprint: `57` files in `src/` = **`120,406` lines** (`5.53 MB`), plus dead `vendor/` (`5.08 MB`, `0` refs) and `9` unused `devDependencies`.
- Largest monoliths: `styles.css` (`20,887` lines, `6,159` `!important`), `server.js` (`15,871` lines, `90` routes, `267` functions, `307` empty catches), `ui.js` (`11,500` lines), `bento-app.js` (`8,547` lines), `bento.css` (`8,317` lines, `716` `!important`), `library.js` (`6,898` lines), `index.html` (`4,957` lines).
- Port coexistence exposure: **`38` occurrences** of hardcoded `38472` across `src/`; `bento-app.js` patches `window.fetch` only at `<script>` #23 of `23`, causing early boot scripts to hit `Riff.exe:38472` with `403 Forbidden`.
- Live packaged `NESS.exe` baseline: `781.4 MB` WS / `588.7 MB` Private (`4` processes), `%LOCALAPPDATA%\NESS` = `285.24 MB`, `app.asar` = `12.27 MB`.

## Global Constraints

1. **Riff Coexistence Sacred**: NEVER uninstall, stop, or alter `Riff.exe` or `%APPDATA%\Riff` / `%LOCALAPPDATA%\Riff`. NESS must launch and operate with `0` console/HTTP errors even while `Riff.exe` actively listens on `127.0.0.1:38472`.
2. **User Data Protection**: NEVER delete, overwrite, or `git add` `src/storage.json`. `%APPDATA%\NESS\storage.json` (`InterMood` = `188` tracks) must stay untouched; all Playwright/Electron tests MUST use isolated `--user-data-dir` and `RIFF_DATA_DIR` in scratch directories.
3. **Storage Key Compatibility**: Keep existing `localStorage` key names (`devsize_playlists`, `devsize_favorites`, `devsize_history`, `riff_*`) intact so existing user playlists, settings, and pinned audio overrides never reset on upgrade.
4. **Audio, Lyrics & Visual Invariants**: Preserve multi-hop source switching (`userSelected: true`), anti-remix/homoglyph/cinematic guards (`stream-matcher.js`), `computeLyricsTimeScale` (scale `1.0` on regular tracks, scaled only on `isVariantFallback`), Auto-LRU cache protection (`explicitOffline` & `userSelected`), Liquid Glass visuals (Dark & Light), Dynamic Island, Queue drag-and-drop, and Sing Mode.
5. **Verification Gate**: Every task ends with `npm run build`, `npm test`, and `node --test scripts/stream-guard.test.js` passing (`0` failures). Tasks touching `server.js`, `audio.js`, `bento-app.js`, or CSS MUST additionally run real-time 52s+ Playwright E2E (`ness-lyric-audio-audit`) + visual screenshot critique (`ui-craft`).

## Review Focus

The five failure modes most likely to bite during refactoring — each pinned by an explicit test in its owning task:
1. **Riff.exe Active Port Hijack (`127.0.0.1:38472`)**: Early renderer scripts firing `/api/*` before `bento-app.js` loads hit `Riff.exe` instead of NESS -> `403` or wrong server data. *(Pinned in Task 2)*
2. **Null-Dereference Crash After Legacy DOM Pruning**: Removing `#sidebar`, `#playbar`, `#right-panel`, `#tv-karaoke`, or `#view-discover` breaks legacy `el.*.classList` or `.addEventListener` calls in `ui.js`/`lyrics.js`/`audio.js`. *(Pinned in Task 5)*
3. **Shared State Drift After `server.js` Extraction**: Extracted route modules reading stale copies of `trackMetadataIndex`, `streamUrlCache`, or `ACTIVE_PORT` instead of live references from `context.js`. *(Pinned in Task 6)*
4. **Silent Regression on Multi-Hop Switching or Synced Lyrics**: Extracting `lyrics-service.js` or `bento-lyrics.js` breaks `lyricsReqSeq` race guards, `-45s` acoustic aligner clamp, or `Vacation`/`L!!!!ght` source switching. *(Pinned in Task 6 & Task 7)*
5. **CSS Cascade Regression on Light Mode or Native Detail Views**: Pruning `styles.css` accidentally removes a shared utility class (`.modal-backdrop`, `.m3-group`, `.track-row`, `.settings-section`) still used by Bento Settings, Playlist Detail, or Search. *(Pinned in Task 5)*

---

## Target File Structure (After All 7 Tasks)

```text
NESS/
├── .github/workflows/ci.yml                 # [Task 1] Automated build + unit tests on push/PR
├── package.json                             # [Task 3, 7] Pruned 9 unused devDeps; v1.0.1 bump
├── scripts/
│   ├── build-check.js                       # [Task 1] Validates ALL src/**/*.js + HTML asset refs
│   ├── port-isolation.test.js               # [Task 2] Sync port resolution & Riff coexistence tests
│   └── server-routes-contract.test.js       # [Task 6] Contract tests for extracted server modules
├── src/
│   ├── main/
│   │   ├── main.js                          # [Task 2] Passes --ness-port=<port> in additionalArguments
│   │   └── preload.js                       # [Task 2] Exposes synchronous electronAPI.serverPort
│   ├── server/
│   │   ├── server.js                        # [Task 2, 6] Slimmed router + core stream engine (~9k lines)
│   │   ├── context.js                       # [Task 6] Live shared state/helpers bag for route modules
│   │   └── routes/
│   │       ├── importers.js                 # [Task 6] Spotify/Apple/Yandex/Playlist/TikTok/VK imports
│   │       ├── discovery.js                 # [Task 6] Home feed, trending, charts, vibe, albums/playlists
│   │       ├── spotify-oauth.js             # [Task 6] OAuth callback, token refresh, Spotify library
│   │       ├── download-encode.js           # [Task 6] Track download, FFmpeg encode, tmp file
│   │       ├── lastfm-translate.js          # [Task 6] Last.fm scrobbler & translate/i18n batch
│   │       └── lyrics-service.js            # [Task 6] Lyrics direct, options, acoustic align, custom
│   └── renderer/
│       ├── index.html                       # [Task 5] Dead Riff chrome removed; live views/modals kept
│       ├── styles.css                       # [Task 5] 786+ dead legacy Riff rules pruned
│       ├── bento.css                        # [Task 5] Consolidated selectors, reduced !important noise
│       ├── bento-app.js                     # [Task 7] Lean orchestrator (~4.5k lines)
│       └── modules/
│           ├── state.js                     # [Task 2, 5] Sync serverPort init + nessApiUrl/nessAuthHeaders
│           ├── bento-lyrics.js              # [Task 7] Extracted 60fps spring lyrics + align controller
│           ├── bento-marquee.js             # [Task 7] Extracted 3-row Album Wall controller
│           ├── bento-discovery.js           # [Task 7] Extracted Home feed, Mixes & Quick Picks
│           └── bento-island-bridge.js       # [Task 7] Extracted In-App & OS Dynamic Island bridge
└── [DELETED] vendor/, src/renderer/welcome.html, 6 unreferenced assets
```

---

### Task 1: Harden Build Validator & Add GitHub Actions CI

**Files:**
- Modify: `scripts/build-check.js:1-82`
- Create: `.github/workflows/ci.yml`
- Modify: `package.json:21` (include `scripts/stream-guard.test.js` in `npm test`!)

**Interfaces:**
- Produces: `npm run build` validates **100%** of `src/**/*.js` via `node --check` AND verifies every local `<script src="...">` and `<link rel="stylesheet" href="...">` in `src/renderer/index.html` and `src/renderer/island.html` exists on disk.

- [ ] **Step 1: Expand `scripts/build-check.js`**
  Replace the hardcoded 25-file `jsFilesToCheck` array with recursive discovery of all `.js` files under `src/` plus root entrypoints (`web-server.js`, `library-tools.js`, `search-text.js`), excluding `*.test.js`. Add an HTML asset integrity check parsing local `<script src>` and `<link href>` paths in `src/renderer/index.html` and `src/renderer/island.html` (ignoring `http://`, `https://`, `data:`) and failing non-zero if any target file is missing.

- [ ] **Step 2: Include `scripts/stream-guard.test.js` in `package.json` `scripts.test`**
  Update `"test"` script so a single `npm test` executes all test suites including `scripts/stream-guard.test.js`.

- [ ] **Step 3: Create `.github/workflows/ci.yml`**
  Trigger on `push` (`main`) and `pull_request` on `windows-latest` with Node `22`: run `npm ci`, `npm run build`, and `npm test`.

- [ ] **Step 4: Verify**
  Run: `npm run build; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }; npm test`
  Expected: All ~44+ JS modules syntax-validated, HTML links verified, `53/53` tests pass.

- [ ] **Step 5: Commit**
  Commit `scripts/build-check.js`, `package.json`, `.github/workflows/ci.yml` with message `"chore: validate all src JS modules and add GitHub Actions CI"`.

---

### Task 2: Dedicated NESS Port & Zero-Collision Riff Coexistence

**Files:**
- Modify: `src/server/server.js:20`
- Modify: `src/main/cli.js:15`
- Modify: `src/main/main.js:433-436`
- Modify: `src/main/preload.js:4-13`
- Modify: `src/renderer/web-shim.js:190-202`
- Modify: `src/renderer/modules/state.js`
- Modify: `src/renderer/modules/ui.js:255-262` and remaining `38472` call sites in `modules/audio.js`, `modules/library.js`, `modules/lyrics.js`, `modules/utils.js`, `modules/bento-devices.js`, `modules/bento-offline.js`, `bento-app.js`
- Create: `scripts/port-isolation.test.js`

**Interfaces:**
- Produces:
  - `src/server/server.js`: default `PORT = 38479` (isolated from `Riff.exe` on `38472`).
  - `src/main/preload.js`: synchronous `window.electronAPI.serverPort` (parsed from `--ness-port=<number>` in `process.argv`, falling back to `0`).
  - `src/renderer/modules/state.js`: `window.getNessServerPort() -> number`, `window.nessApiUrl(pathnameAndQuery: string) -> string`, `window.nessAuthHeaders(extra?: object) -> object`.

- [ ] **Step 1: Write failing test `scripts/port-isolation.test.js`**
  Assert:
  1. `server.js` default `PORT` is `38479` (not `38472`).
  2. No renderer module under `src/renderer/modules/` (excluding explicit legacy redirect guard if kept) hardcodes `:38472` or `|| 38472`.
  3. `parseNessPortFromArgv(['--riff-token=abc', '--ness-port=49123']) === 49123` and returns `38479` when absent.

- [ ] **Step 2: Run test to verify failure**
  Run: `node --test scripts/port-isolation.test.js`
  Expected: FAIL (currently `PORT = 38472` and 29 renderer fallbacks exist).

- [ ] **Step 3: Implement synchronous port plumbing & dedicated port `38479`**
  1. In `src/server/server.js:20`, `src/main/cli.js:15`, `src/renderer/web-shim.js:196`: change default port from `38472` to `38479`.
  2. In `src/main/main.js:434`: pass `additionalArguments: ['--riff-token=' + getServerToken(), '--ness-port=' + serverPort]` (and same in `islandWindow` if applicable).
  3. In `src/main/preload.js`: expose `serverPort` synchronously by reading `--ness-port=` from `process.argv`.
  4. In `src/renderer/modules/state.js`: initialize `state.serverPort` synchronously from `window.electronAPI.serverPort || 38479` and expose `window.getNessServerPort`, `window.nessApiUrl`, `window.nessAuthHeaders`.
  5. Update `ui.js:258` (`serverPort: window.getNessServerPort()`) and migrate all `state.serverPort || 38472` sites across `modules/audio.js`, `modules/library.js`, `modules/lyrics.js`, `modules/ui.js`, `modules/utils.js`, `modules/bento-devices.js`, `modules/bento-offline.js`, and `bento-app.js` to use `window.getNessServerPort()` / `window.nessApiUrl()`.

- [ ] **Step 4: Verify side-by-side coexistence**
  Run: `npm run build; npm test; node --test scripts/port-isolation.test.js`
  Then run a quick Playwright boot check while a dummy HTTP listener (or user's live `Riff.exe`) holds `127.0.0.1:38472`: assert NESS binds `38479`, `0` requests ever hit `38472`, and `0` console/page errors occur.

- [ ] **Step 5: Commit**
  Commit with `"fix: isolate NESS on dedicated port 38479 with synchronous preload port binding for Riff coexistence"`.

---

### Task 3: Remove Dead Bloat (`vendor/`, `welcome.html`, Dead Assets, Unused `devDependencies`)

**Files:**
- Delete: `vendor/` (`5.08 MB`, 8 files — Monaco Editor, `0` refs)
- Delete: `src/renderer/welcome.html` (`1,518` lines, `0` refs)
- Delete: `assets/deezer-icon.png`, `assets/heartm.png`, `assets/ness-logo.svg`, `assets/spotify-to-riff.png`, `assets/trayTemplate.png`, `assets/trayTemplate@2x.png`
- Modify: `package.json` (remove 9 unused `devDependencies`: `@types/express`, `@types/node`, `@types/react`, `@types/react-dom`, `autoprefixer`, `esbuild`, `tailwindcss`, `tsx`, `typescript`)

- [ ] **Step 1: Pre-deletion reference check**
  Run a recursive grep across `src/`, `scripts/`, `package.json`, `web-server.js` confirming `0` code references to `vendor/`, `welcome.html`, and the 6 dead asset filenames.

- [ ] **Step 2: Delete dead files & prune `package.json` `devDependencies`**
  Delete the verified dead files/directory, remove the 9 unused `devDependencies` from `package.json`, and run `npm install` to clean `package-lock.json` and `node_modules`.

- [ ] **Step 3: Verify build & tests**
  Run: `npm run build; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }; npm test`
  Expected: PASS with `0` missing file errors and dramatically cleaner dependency tree.

- [ ] **Step 4: Commit**
  Commit with `"chore: remove unused vendor Monaco editor, legacy welcome.html, dead assets, and phantom devDependencies"`.

---

### Task 4: Eliminate Residual Legacy Background Timers

**Files:**
- Modify: `src/renderer/modules/audio.js:485-502` and `src/renderer/modules/audio.js:4285`
- Modify: `src/renderer/modules/visualizer.js:1404-1418`
- Modify: `src/renderer/modules/lyrics.js:3330-3342` (verify `tvkOutputInterval` only runs while TVK open)

**Interfaces:**
- Produces: Zero high-frequency legacy polling timers running while NESS is idle in Bento mode (`audio.js:4285` `700ms` legacy `.np-queue-panel` poller disabled in `bento-mode`; `audio.js:485` `100ms` loudness watcher starts only on `play` when normalization is ON and clears on `pause`/`ended`; `visualizer.js:1417` `30s` stop-the-world `window.gc()` timer removed in favor of blur/hidden-only GC throttled to 5 min).

- [ ] **Step 1: Guard legacy `.np-queue-panel` 700ms timer (`audio.js:4285`)**
  Skip starting `setInterval(() => refresh(false), 700)` when `document.body.classList.contains('bento-mode')` (Bento has its own event-driven `#view-queue`).

- [ ] **Step 2: Make loudness normalization watcher play-driven (`audio.js:485-502`)**
  Wrap the `100ms` interval in `startLevelWatcher()` / `stopLevelWatcher()` hooked to `el.nativeAudio` `play` / `pause` / `ended` events and the normalization setting toggle, so idle CPU wakeups drop to `0`.

- [ ] **Step 3: Remove 30-second forced GC stutters (`visualizer.js:1417`)**
  Remove the unconditional `setInterval(triggerRendererMemoryTrim, 30 * 1000)` that caused stop-the-world GC pauses during active listening/scrolling; keep blur-triggered trim with a 60s minimum cooldown.

- [ ] **Step 4: Verify**
  Run: `npm run build; npm test` plus a quick Playwright playback check confirming audio normalization still adjusts gain when enabled and `Queue` view still updates cleanly.

- [ ] **Step 5: Commit**
  Commit with `"perf: eliminate idle legacy queue poller, play-gate loudness watcher, and remove 30s forced GC pauses"`.

---

### Task 5: Safe Legacy Riff DOM & CSS Pruning (`index.html`, `styles.css`, `bento.css`)

**Files:**
- Modify: `src/renderer/modules/state.js`, `ui.js`, `audio.js`, `audioeditor.js`, `lyrics.js`, `library.js`, `artist.js`, `theme.js`, `visualizer.js`, `app.js` (null-safety pre-pass)
- Modify: `src/renderer/index.html` (remove dead legacy Riff chrome; keep all live mounted views & modals)
- Modify: `src/renderer/styles.css` (prune `786+` dead legacy Riff selector blocks)
- Modify: `src/renderer/bento.css` (consolidate duplicated overrides)

**Safety Boundary — DOM Elements That MUST BE KEPT in `index.html`:**
- Live mounted views moved/hosted by Bento: `#view-playlist-detail`, `#view-album`, `#view-artist`, `#view-favorites`, `#view-local`, `#view-search`, `#view-settings`
- Live background & media layers: `#custom-bg`, `#cover-bg`, `#native-audio`
- Live modals & overlays: `#cache-modal`, `#audio-settings-modal`, `#rename-track-modal`, `#artist-bio-modal`, `#save-preset-modal`, `#delete-preset-modal`, `#delete-playlist-modal`, `#lang-restart-modal`, `#mesh-customizer-modal`, `#tools-install-modal`, `#rename-preset-modal`, `#create-playlist-modal`, `#spotify-import-modal`, `#apple-import-modal`, `#link-import-modal`, `#add-to-playlist-modal`, `#clear-offline-modal`, `#track-art-modal`, `#shortcuts-modal`, `#download-modal`, `#custom-lyrics-modal`, `#update-modal`, `#sync-mode-overlay`, `#lastfm-modal`, `#i18n-loading-overlay`, `#toast-container`, `#lossless-warn-badge`, `#offline-mode-modal`, `#duplicate-track-modal`

**Dead Legacy Riff DOM Blocks Safe to Remove After Step 1 Null-Guards:**
- `#titlebar`, `.top-nav`, `#sidebar`, `#right-panel`, `#playbar`, `#tv-karaoke` (240 lines), `#particles-bg-canvas`, `#ambient-glow-backdrop`, `#backdrop-blur-layer`, `#crt-overlay`, `#grain-overlay`, `.riff-orbit-stage`, `.spotify-promo-text`, `#css-editor`, `#tg-easter-meme`, `#bg-mesh-a`, `#bg-mesh-b`

- [ ] **Step 1: Null-safety pre-pass across renderer modules**
  Audit every single reference from `legacyRefMap` (`sidebar`, `playbar`, `right-panel`, `tv-karaoke`, `view-discover`, `particles-bg-canvas`, `tg-easter-meme`) and ensure `el.*` access is strictly guarded (`if (el.playbar) ...`).

- [ ] **Step 2: Prune dead legacy Riff HTML blocks from `src/renderer/index.html`**
  Remove only the verified dead blocks listed above while keeping `#app-layout` wrapper minimal for the live mounted views (`#view-playlist-detail`, `#view-album`, `#view-artist`, `#view-favorites`, `#view-search`, `#view-settings`) and all modals. Measure DOM node drop (`~6,580` -> `~4,200` idle nodes).

- [ ] **Step 3: Prune dead legacy Riff CSS blocks from `src/renderer/styles.css`**
  Write a CSS AST/brace-aware pruning script in `scratch/` that removes rules whose **every** selector targets removed legacy roots (`.titlebar`, `.top-nav`, `#sidebar`, `.sidebar*`, `.classic-sidebar`, `#playbar`, `.playbar*`, `#right-panel`, `.right-panel*`, `#tv-karaoke`, `.tv-karaoke*`, `.tvk-*`, `body.mini*`, `.np-*`, `.squiggly-*`, `#view-discover`, `.tg-pat-meme`, `#tg-easter-meme`) while preserving 100% of shared rules (`.modal-backdrop`, `.m3-*`, `.setting-*`, `.track-row*`, `.playlist-*`, `.album-*`, `.artist-*`, `.search-*`, `:root`).

- [ ] **Step 4: Consolidate duplicate rules in `src/renderer/bento.css`**
  Merge duplicate selector blocks (`.bento-media-card`, `.playlist-detail-header`, `#cover-bg`) into single authoritative blocks with clear comments.

- [ ] **Step 5: Full Visual & Functional Verification (`ui-craft` + E2E)**
  Run `npm run build; npm test`, launch Playwright E2E, capture & inspect screenshots via `read_file` for:
  - Dashboard `1440×900` (Dark + Light), Compact `1024×720`, Playlist `InterMood`, Queue, Sing Mode, Search, Audio Picker, and Settings (all 11 tabs).
  - Assert **`0` console errors, `0` page errors**, and measure updated idle DOM nodes, CSS rules, and RAM via `scratch/ram-probe.js`.

- [ ] **Step 6: Commit**
  Commit with `"refactor: prune dead legacy Riff DOM, CSS rules, and consolidate bento.css"`.

---

### Task 6: Modularize `src/server/server.js` Into Clean Domain Route Modules

**Files:**
- Create: `src/server/context.js`
- Create: `src/server/routes/importers.js`
- Create: `src/server/routes/discovery.js`
- Create: `src/server/routes/spotify-oauth.js`
- Create: `src/server/routes/download-encode.js`
- Create: `src/server/routes/lastfm-translate.js`
- Create: `src/server/routes/lyrics-service.js`
- Modify: `src/server/server.js` (wire route modules via `context.js`; keep `handleStreamInfo`, `handleLocalTrack`, `handleAudioProxy`, `cacheResolvedStreamToDisk` intact)
- Create: `scripts/server-routes-contract.test.js`

**Interfaces:**
- `src/server/context.js`: exports `createServerContext(deps)` returning a live-getter facade (`getActivePort()`, `getTrackMetadataIndex()`, `caches`, `dirs`, `helpers`) so extracted modules never close over stale primitives.
- Each route module exports `create<Domain>Handlers(ctx)` returning named handler functions (`handleSpotifyImport`, `handleAppleImport`, ..., `buildHomeFeed`, `handleTrending`, ..., `handleLyrics`, `handleLyricsOptions`, `handleLyricsAlign`, ...).

- [ ] **Step 1: Write route contract test `scripts/server-routes-contract.test.js`**
  Verify each extracted module loads cleanly with a mock `ctx`, exposes its exact handler signatures, and handles invalid inputs safely without throwing uncaught exceptions.

- [ ] **Step 2: Create `src/server/context.js` and extract Wave 1 (Low-Risk Leaf Domains)**
  Extract in order, running `npm run build && npm test` after each file:
  1. `src/server/routes/lastfm-translate.js` (`L13152–13332`, `L14092–14200`)
  2. `src/server/routes/spotify-oauth.js` (`L12718–13151`)
  3. `src/server/routes/importers.js` (`L11118–12717`)
  4. `src/server/routes/download-encode.js` (`L8397–9374`)
  5. `src/server/routes/discovery.js` (`L4807–5650`, `L13333–14091`, `L14340–14435`)

- [ ] **Step 3: Extract Wave 2 (`src/server/routes/lyrics-service.js`)**
  Extract `fetchLyricsDirect`, `handleLyrics`, `handleLyricsOptions`, `handleLyricsAlign`, `handleSaveCustomLyrics` (`L9375–11090`), keeping every LRCLIB, Apple TTML, YT Music, third-party `Artist - Title` extraction, and DSP acoustic aligner invariant bit-for-bit identical.

- [ ] **Step 4: Full Real-Time Audio & Lyrics Verification (`ness-lyric-audio-audit`)**
  Run `npm run build`, `npm test`, `node --test scripts/server-routes-contract.test.js`, AND full `scratch/e2e-opt1-full-audit.js` (multi-hop `Vacation`, `L!!!!ght`, Spotify/YT/SC search, 2× 52s+ unskipped real-time lyric passes + 4 cross-genre tracks).

- [ ] **Step 5: Commit**
  Commit Wave 1 & Wave 2 cleanly with `"refactor(server): extract domain route modules from server.js monolith"`.

---

### Task 7: Modularize `src/renderer/bento-app.js` & Publish Release `v1.0.1`

**Files:**
- Create: `src/renderer/modules/bento-lyrics.js`
- Create: `src/renderer/modules/bento-marquee.js`
- Create: `src/renderer/modules/bento-discovery.js`
- Create: `src/renderer/modules/bento-island-bridge.js`
- Modify: `src/renderer/index.html` (load the 4 extracted modules cleanly before `bento-app.js`)
- Modify: `src/renderer/bento-app.js` (delegate to the 4 controllers, shrinking `8,547` -> `~4,500` lines)
- Modify: `package.json` (bump `"version": "1.0.1"`)

**Interfaces:**
- Follow the exact existing IIFE + `window.Ness<Module> = { init(deps), ... }` pattern already proven by `bento-devices.js`, `bento-media-pickers.js`, `bento-sing-mode.js`, and `bento-offline.js`.

- [ ] **Step 1: Extract the 4 Bento UI controllers one by one**
  Extract `bento-island-bridge.js`, `bento-marquee.js`, `bento-discovery.js`, and `bento-lyrics.js`, registering each `<script>` in `index.html` right before `bento-app.js` and validating `npm run build` after each extraction.

- [ ] **Step 2: Run Full Regression, Coexistence, RAM & Visual Audit**
  1. Verify `%APPDATA%\NESS\storage.json` (`InterMood` === `188`) and `src/storage.json` (`0` playlists, unstaged).
  2. Run `npm run build` and `npm test` (all unit + contract + port-isolation tests pass).
  3. Run full real-time Playwright E2E (`Vacation` multi-hop, `L!!!!ght`, Spotify/YT/SC search, 2× 52s+ unskipped lyrics, 4 cross-genre tracks, Devices/Cast, all 11 Settings tabs, `0` console/page errors — **even with `Riff.exe` running on `38472`**).
  4. Run `scratch/ram-probe.js` to confirm idle/playlist RAM & DOM/CSS metrics improved further vs our `781 MB` WS / `588 MB` Priv baseline.
  5. Inspect Desktop (`1440×900` Dark & Light), Compact (`1024×720`), Playlist, Queue, Sing Mode, and Settings screenshots via `read_file`.

- [ ] **Step 3: Build & Publish GitHub Release `v1.0.1`**
  Bump `"version"` to `"1.0.1"` in `package.json`, run `npm run dist:win` -> produces `dist/NESS-Setup-1.0.1.exe` + `dist/latest.yml`, commit & push `origin main`, and publish Release `v1.0.1` (`gh release create v1.0.1 "dist/NESS-Setup-1.0.1.exe" "dist/latest.yml" --title "NESS Music v1.0.1" ...`) so `electron-updater` can auto-update existing `v1.0.0` installs.

---

## Execution Checkpoints Summary

| Phase | Fokus | Risiko | Manfaat Nyata |
|---|---|---|---|
| **Task 1** | Full JS build validator + GitHub Actions CI | Sangat Rendah | Mencegah syntax error & broken script link lolos ke build |
| **Task 2** | Dedicated port `38479` + sync preload port | Rendah | **100% bebas bentrok dengan `Riff.exe` (`38472`)**, 0 error 403 saat boot |
| **Task 3** | Hapus `vendor/`, `welcome.html`, 6 dead assets, 9 unused `devDeps` | Sangat Rendah | Repo -`5.1 MB`, build installer bersih tanpa 60 warning duplikat |
| **Task 4** | Matikan timer legacy `700ms`, play-gate `100ms`, buang GC paksa `30s` | Rendah | Idle CPU wakeup turun, scroll/musik bebas micro-stutter tiap 30 detik |
| **Task 5** | Null-guard + buang DOM & `786+` CSS mati Riff lama | Sedang | DOM idle turun ~35%, `styles.css` jauh lebih ramping, konflik `!important` berkurang |
| **Task 6** | Pecah `server.js` (`15.8k` baris) jadi 6 modul domain | Sedang | Maintenance & debugging 10× lebih aman tanpa nyenggol mesin stream inti |
| **Task 7** | Pecah `bento-app.js` (`8.5k` baris) + rilis `v1.0.1` | Sedang | Frontend modular konsisten + auto-updater jalan nyata ke `v1.0.1` |
