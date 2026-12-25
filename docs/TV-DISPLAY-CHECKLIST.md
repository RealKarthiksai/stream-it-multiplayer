# TV Display Manual Test Checklist

Use this checklist to verify TV Display output across laptop host OSes (Windows, macOS, Linux) and at least one real TV, smart-TV browser, or hardware receiver device before treating any profile or receiver path as production-ready.

---

## 0. Pre-flight Setup

- [ ] Build or run the server (`npm run build && npm start` or `npm run dev`).
- [ ] Open the host UI on the laptop (`http://localhost:3000` or `https://localhost:3443`).
- [ ] Confirm existing laptop gameplay works identically when **TV DISPLAY** is never opened:
  - [ ] Start a room, join 1+ phone controller (or bot), launch a match, verify gameplay and end-of-match flow behave normally.
- [ ] Verify the **TV DISPLAY** toggle button in the top bar opens and closes `<TvDisplayPanel />` cleanly, and closing the modal during an active WebRTC cast does **not** interrupt the stream.

---

## 1. WebRTC TV Mode — Core Flow & Error Handling

### 1.1 No-canvas & fallback capture path
- [ ] In the Lobby (before an arena `<canvas>` is mounted), open **TV DISPLAY** and click **Send to TV (WebRTC)**.
- [ ] Confirm a clear error message explains no active game canvas is mounted and the **Use Screen/Window Capture (Fallback)** button appears.
- [ ] Click **Use Screen/Window Capture (Fallback)** and **cancel / deny** the browser screen-picker prompt:
  - [ ] Confirm `PERMISSION_DENIED` explanation is shown.
  - [ ] Confirm the local game/lobby stays responsive and keeps running without crashing.
- [ ] Click **Use Screen/Window Capture (Fallback)** again and select a window/tab/screen:
  - [ ] Confirm adapter status transitions `idle` -> `capturing` -> `waiting-display` and generates `/display/:sessionId#token=...`.

### 1.2 Direct canvas capture path (Phaser 2D & Three.js 3D)
- [ ] Launch a Phaser 2D game (e.g., `duel-1v1` or `jetpack-rumble`), open **TV DISPLAY**, and click **Send to TV (WebRTC)**.
  - [ ] Confirm status reaches `waiting-display` and displays the shareable `/display/:sessionId#token=...` URL with **Copy** and **Open** buttons.
- [ ] Click **Open** (or copy URL to the TV browser).
  - [ ] Confirm status transitions `waiting-display` -> `connecting` -> `connected`.
  - [ ] Confirm the display URL strips `#token=...` from the browser address bar immediately on load.
- [ ] Repeat with `sword-duel` (Three.js WebGL `<canvas>`):
  - [ ] Confirm `canvas.captureStream` captures WebGL frames smoothly or, if tainted/unsupported on a driver, surfaces `CAPTURE_TAINTED` / `CAPTURE_UNSUPPORTED` and offers **Use Screen/Window Capture (Fallback)**.

### 1.3 Quality Profiles & Live Diagnostics
- [ ] Verify the profile selector offers `low` (`720p30`), `balanced` (`720p60`), and `high` (`1080p60`) with the label: *"initial test profiles; benchmark on target hardware"*.
- [ ] Switch quality profiles while streaming and confirm no crash or freeze.
- [ ] Verify live WebRTC Diagnostics populate every ~2s:
  - [ ] `rttMs`
  - [ ] `availableOutgoingBitrateBps`
  - [ ] `targetBitrateBps`
  - [ ] `framesSent`
  - [ ] `framesDropped`
  - [ ] `packetsLost`
  - [ ] `jitterMs`
  - [ ] `selectedCandidateType` (`host`, `srflx`, `prflx`, or `relay`)
  - [ ] `codec` (check whether `H264` or `VP8` was negotiated)
- [ ] Confirm the explicit note is visible: `getStats()` RTT measures network round-trip time only, not full input-to-display latency.
- [ ] Click **Stop Casting**:
  - [ ] Confirm status returns to `idle`, `/display/:sessionId` shows session ended (`session-closed`), and local laptop gameplay remains unaffected.

---

## 2. HDMI / External Display Mode

- [ ] Verify exact instruction copy: *"Connect HDMI, choose Extend or Duplicate in your OS if needed, then click Launch TV Display."*
- [ ] Click **Launch TV Display**:
  - [ ] Confirm `/display/hdmi?room=<ROOMCODE>` opens in a new tab/window.
  - [ ] Confirm `/display/hdmi` shows the HDMI / local-mirror ready instructions, room code badge, and **Enter Fullscreen** button **without** opening a WebRTC session, requesting TURN credentials, or showing a missing-token error.
- [ ] Confirm the UI explicitly states that web JavaScript cannot change OS display settings or force monitor placement.
- [ ] Drag the window (or host arena window in Extend mode) to the external display, click **Enter Fullscreen**, and verify phone controllers continue controlling the game at low latency.

---

## 3. Google Cast Gate & Fallback

- [ ] With default config (`VITE_CAST_APP_ID` unset / Cast SDK not loaded):
  - [ ] Confirm **no** Google Cast button is rendered.
  - [ ] Confirm the fallback note explains Cast requires Chrome/Edge + a registered HTTPS Custom Web Receiver (`VITE_CAST_APP_ID`) and that iOS/unsupported browsers use `/display/:sessionId` or HDMI.
- [ ] *(Optional, only when testing a registered HTTPS receiver)*: Load Cast sender SDK + set `VITE_CAST_APP_ID`, verify the **Cast to TV** button renders and launches the receiver flow.

---

## 4. Platform Matrix

### 4.1 Windows Laptop (Windows 10/11)
- [ ] **Chrome (Desktop)**
  - [ ] WebRTC canvas capture (`duel-1v1` and `sword-duel`) streams to TV display.
  - [ ] `getDisplayMedia` fallback works and recovers cleanly on **Cancel** (`PERMISSION_DENIED`).
  - [ ] HDMI **Extend** (`Win + P` -> Extend) + drag window + **Enter Fullscreen** works.
  - [ ] HDMI **Duplicate** (`Win + P` -> Duplicate) mirrors cleanly with active phone controllers.
- [ ] **Microsoft Edge (Desktop)**
  - [ ] WebRTC canvas capture & `getDisplayMedia` fallback both work.
  - [ ] Hardware H.264 / VP8 codec negotiation verified in Diagnostics (`codec`, `framesDropped`).

### 4.2 macOS Laptop
- [ ] **Chrome (macOS)**
  - [ ] WebRTC canvas capture works without Screen Recording permission.
  - [ ] Screen/Window Fallback prompts macOS Screen Recording permission; denying permission shows `PERMISSION_DENIED` explanation and keeps game running.
  - [ ] HDMI Extend / Mirror via System Settings -> Displays + **Enter Fullscreen** works.
- [ ] **Safari (macOS)**
  - [ ] WebRTC canvas capture (`canvas.captureStream`) or fallback tested; H.264/VP8 playback verified on receiver.
  - [ ] Cast section shows unsupported/fallback note (no Cast button).

### 4.3 Linux Laptop
- [ ] **Chrome / Chromium (Linux — X11 & Wayland)**
  - [ ] WebRTC canvas capture streams cleanly.
  - [ ] On Wayland, verify PipeWire portal screen/window picker works for Screen/Window Capture Fallback and handles cancel (`PERMISSION_DENIED`) cleanly.
  - [ ] HDMI Extend / Mirror via desktop display settings + `/display/hdmi` fullscreen works.
- [ ] **Firefox (Linux)**
  - [ ] WebRTC canvas capture & `getDisplayMedia` fallback tested.
  - [ ] Cast section shows unsupported/fallback note (no Cast button).

---

## 5. Real TV / Receiver Device Verification

Test at least **one** real TV or external receiver device on the same LAN (and optionally over relay/TURN):

- [ ] **Target device tested**: ______________________ *(e.g. Android TV / Google TV browser, LG webOS / Samsung Tizen browser, Apple TV / HDMI-connected mini PC, or Cast Custom Receiver)*
- [ ] **Connection method**: `[ ] /display/:sessionId#token=...`  `[ ] HDMI`  `[ ] HTTPS Cast Receiver`
- [ ] Record observed metrics on target hardware for each profile (replace initial hypotheses if needed):
  - [ ] `low` (720p30): `rttMs` ____ ms | `framesDropped` ____ | `selectedCandidateType` ____ | `codec` ____
  - [ ] `balanced` (720p60): `rttMs` ____ ms | `framesDropped` ____ | `selectedCandidateType` ____ | `codec` ____
  - [ ] `high` (1080p60): `rttMs` ____ ms | `framesDropped` ____ | `selectedCandidateType` ____ | `codec` ____
- [ ] Verify Screen Wake Lock / TV sleep behavior during a 10+ minute session.
- [ ] Verify temporary Wi-Fi blip recovers via `reconnecting` -> `connected` (or clean `Stop Casting` reset).
