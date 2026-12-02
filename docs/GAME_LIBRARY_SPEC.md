# TASK: Integrate an open-source game library into Pulse Arena, with a phone haptics system and per-game optimization

> Status: external-game code is retained for isolated research under `labs/external-games/`.
> It is excluded from default runtime and desktop builds and is not supported as a product path.

## Context
Pulse Arena is a local Wi-Fi party console. A laptop or big screen is the host display. Players' phone browsers are zero-install controllers. The stack is React/TypeScript for the host and controller apps, Socket.IO on port 3000 (50Hz input), Phaser 3 for the 35Hz arena modes, a Windows ViGEmBus/vgamepad bridge for external games, and a shared/ package for types and layouts.

Goal: add a library of third-party open-source games, launched from a console-style shell, played with phone controllers on ONE shared screen (no permanent split-screen), with per-game controller layouts, haptics, and performance tuning.

## Ground rules
- Verify before building. For every repo, clone it, confirm it builds, and record language, engine, license, last commit date, max players, input methods, and camera model in `labs/external-games/games/manifest.json`. If a repo fails to build or is dead, mark it `reference-only` and continue. Do not stop.
- Do not rewrite game logic unless a phase requires it. Prefer adapters over forks. If you must patch a game, keep patches as `.patch` files in `labs/external-games/games/<id>/patches/`.
- GPL/native games run as SEPARATE PROCESSES only. Never link them into the host bundle.
- Make reasonable assumptions, list them at the end, and keep going. Ask nothing unless blocked.
- Everything must work on plain LAN, with no internet.

## Phase 0: Audit and manifest
Create `labs/external-games/games/manifest.json` with one entry per game: `id, name, source_url, language, engine, license, integration_type, min_players, max_players, input_modes, camera_mode, controller_profile, haptic_profile, status`.
Classify each game into exactly one integration type:
- `web-embedded`: runs in the host browser (iframe or canvas). Input injected via a virtual Gamepad API polyfill or synthetic key events.
- `external-process`: native binary launched and supervised by the host service. Input via virtual gamepads (ViGEm on Windows, uinput on Linux) or per-player virtual keyboard clusters when the game has no gamepad support.
- `reference-only`: not integrated. Studied for ideas, code, or netcode patterns.

## Phase 1: Game Integration Layer (shared/)
Define a `GameAdapter` interface under `labs/external-games/shared/`: `id, capabilities, launch(players), onInput(frame), onHaptic(playerId, eventId), setCamera?(state), teardown()`.
Define a unified input frame: `{ playerId, seq, t, axes: {lx, ly, rx, ry}, buttons: bitmask(16), gyro?: {x,y,z} }`. Pack it into a binary 12-byte payload.
Build three adapters under the lab directory: `WebEmbeddedAdapter`, `ExternalProcessAdapter` (spawn, supervise, restart on crash, focus and fullscreen the window, kill on exit), and `VirtualPadAdapter` (ViGEm/uinput plus keyboard-cluster fallback with a per-game key map).
Add a per-game mapping profile (`games/<id>/mapping.json`): phone control, then virtual button or key, with deadzone and curve settings.

## Phase 2: Transport (low latency)
- Add a WebRTC DataChannel (`ordered:false, maxRetransmits:0`) for input, signaled over the existing Socket.IO connection. Keep Socket.IO as the fallback and for lobby and control messages.
- Send input on change plus a 60Hz heartbeat cap, aligned to `requestAnimationFrame`. Never send idle frames.
- Add sequence numbers, drop stale frames, and measure RTT. Show per-player ping in the host lobby.
- Keep the existing sessionStorage reconnect tokens so a refreshed phone reclaims its slot.
- Target: p95 input-to-host under 25ms on a decent 5GHz Wi-Fi router.

## Phase 3: Controller app (phone)
Build a `ControllerProfile` registry that picks the layout automatically from the active game:
- Layouts: PlatformerPad (stick + jump + run/action), KartPad (steer + gas/brake + item + drift), BrawlerPad (reuse SmashPad), FlightPad (stick + fire + boost + roll), PartyPad (stick + 2 buttons), XboxPad (existing).
- Touch hardening: `touch-action:none`, `user-select:none`, block context menu and pull-to-refresh, `viewport-fit=cover`, pointer events with multi-touch, a floating stick anchored at first touch, and button hit areas of at least 48px.
- Request Screen Wake Lock on connect and re-acquire on `visibilitychange`.
- Request fullscreen and lock to landscape where supported (Android). On iOS, show a rotate hint.
- Optional gyro steering (KartPad, FlightPad). It requires HTTPS, so add a local HTTPS mode (mkcert or a self-signed flow) and make the QR link use `https://`. Request `DeviceOrientationEvent.requestPermission()` on iOS from a user tap. Provide a stick fallback.

## Phase 4: Haptics system
Build `HapticsService` on the controller:
- Capability detection: `navigator.vibrate` (Android Chrome/Firefox). iOS Safari does not support it, so use the best-effort fallback: a hidden `<input type="checkbox" switch>` toggle triggered inside a user gesture (light tick on newer iOS), plus an audio click and a screen flash. Never depend on iOS haptics.
- The first user tap must unlock vibration. Add a "Tap to enable haptics" step in the join flow.
- The host sends `{type:'haptic', playerId, eventId, intensity}` events. The phone maps `eventId` to a pattern in `shared/haptics.ts`.
- Throttle to at most 20 events per second per phone. Cancel lower-priority patterns when a higher-priority one arrives. Add a settings toggle with an intensity multiplier.
- Core patterns (ms; arrays alternate vibrate/pause):
  - tap: [8]
  - confirm: [15]
  - hit_light: [12]
  - hit_heavy: [40]
  - hit_taken: [25,20,25]
  - success: [30,40,30]
  - fail: [60,40,60]
  - ko: [80,40,120]
  - countdown_tick: [10]
  - go: [40]
- Provide a loopable `rumble(intensity)` using short pulses to fake continuous rumble.

## Phase 5: Per-game integration and optimization
Implement in priority order. For each game provide: adapter, mapping, controller profile, haptic map, performance settings, and a smoke test.

1. **TheXTech** (C++, GPL-3.0): external-process. Run as a Windows/Linux binary with virtual gamepads, 1-4 players on one screen using its own shared-camera or co-op mode (verify the setting). PlatformerPad. Haptics: jump [8], land [15], coin [6], stomp [20], power-up [30,30,30], damage [40], death [50,30,80]. Performance: windowed-fullscreen, VSync on, cap at the game's native rate.
2. **Moondust Project** (C++, GPL-3.0): same approach as TheXTech. Use it as the second platformer option or for level tooling.
3. **SRB2Kart** (C/C++, GPL-2.0): external-process. Virtual gamepads. KartPad with optional gyro steering and auto-accelerate. Use its split-screen only for 1-2 players, and prefer a shared-screen battle mode if available. Haptics: drift loop rumble(0.3), boost [40], item_hit [60,30,60], item_get [15], bump [20], finish [30,40,30,40,80]. Performance: lowest-cost renderer, 720p internal resolution, uncapped input polling.
4. **TUSSLE / Universal Smash System** (Python+pygame, GPL-3.0): external-process or native port. Virtual gamepads, BrawlerPad. Haptics scaled to damage: hit_light [12], hit_heavy [40], hit_taken scaled with damage percent, ko [80,40,120]. Performance: lock 60 FPS, pre-load sprites, run in its own process with high priority.
5. **Alpha Squadron** (three.js): web-embedded. Extend it to 2-4 ships on one screen using a shared camera. FlightPad with optional gyro. Haptics: fire pulse [5] (throttled to 15 per second), hit [25], low-hull warning [30,200,30,200], explosion [60,30,100]. Performance: instanced meshes, object pooling for bullets, cap devicePixelRatio at 1.5, fixed timestep.
6. **Not So Super Smash Bros** (Phaser + socket.io): web-embedded. Study its phone-controller flow and merge any useful lobby or input code. Do not duplicate what Pulse Arena already does.
7. **rollback-networking** (browser, Mario Bros-style): reference-only for netcode. Evaluate whether host-authoritative prediction with a short rollback window improves feel in the platformer mode.
8. **MultiplayerPlatformer** (Java, MIT) and **multiplayer-mario** (JS, MIT): reference or web port. Use them as a base for a same-direction open-world prototype (Phase 6).
9. **Flappy Race** and the itch.io Godot party games and Bomberman clones: export to HTML5 where possible and run web-embedded, otherwise run natively. PartyPad. Haptics: place_bomb [15], explosion_near [50], pickup [10], elimination [60,40,100].
10. **Open Galaxy** (Unity): external-process, Windows only. It has native Xbox controller support, so use the virtual gamepad. FlightPad. Performance: lowest quality preset, 1080p cap.
11. **MarioKartClone_Systems, MicroKart, YAMKC, Super Smash Profs**: keyboard-only games. Use the virtual keyboard cluster adapter with per-player key maps. Limit these to 2 players unless the source is patched to accept gamepads. Low priority.
12. **Reference-only** (do not integrate): SWEndor, TIE Fighter Forever, Tides of War, robochefs, Wrathskeller, Second Floor Smash. Extract ideas only.

## Phase 6: Shared-camera tether and same-direction mode (new original mode)
Implement a host-authoritative shared camera with a tether limit, dynamic zoom (min/max), and damped follow. Compute direction agreement from each player's normalized move vector (dot product). When agreement passes a threshold for a grace window of 300-500ms, stream in the next world chunks from a deterministic seeded generator. Start 2D top-down. Support 2-4 players with majority-threshold and rotating-leader options.

## Phase 7: Console shell
Build a launcher with a game library (cover art placeholders, player count filter), a phone-as-remote menu (the first phone navigates the menu), per-game controller preview, player-to-slot assignment, a rematch flow, and a crash-safe return to the shell when a game exits. Package with Electron or Tauri.

## Performance budgets
- Host: 60 FPS for the shell and 60Hz games, with host CPU under 40% while a game runs on a mid-range laptop.
- Phone: no frame drops, battery-friendly (no continuous vibration, throttled haptics, wake lock released on idle).
- Input latency: p95 under 25ms.
- Cold start from the shell to in-game: under 5 seconds for web games and under 10 seconds for native games.

## Testing and acceptance
- Unit tests for packet encode/decode, mapping profiles, and haptics throttling.
- An automated 4-virtual-phone test that joins, plays 60 seconds, drops Wi-Fi, and reconnects.
- A manual device matrix: one Android Chrome phone, one iPhone Safari, one tablet.
- Each game: launch, 2+ players, pause, exit, and relaunch with no orphan processes.

## Deliverables
1. `labs/external-games/games/manifest.json` and an integration status table (working, partial, reference-only).
2. The adapters, controller profiles, and `HapticsService`.
3. Per-game mapping and haptic JSON files.
4. A `docs/INTEGRATION.md` explaining how to add a new game in under 30 minutes.
5. A final report listing assumptions, games that failed to build, and known limitations (especially iOS haptics).
