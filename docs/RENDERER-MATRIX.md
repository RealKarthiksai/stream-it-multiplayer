# Renderer Matrix

Every game/mode in the repo, its renderer, and how a capture path can get its frames.

**Key facts from the code:**
- No `canvas.captureStream()` call exists in the repo yet. `apps/host/src/utils/highlightRecorder.ts` only records a stream it is given (`MediaRecorder` WebM VP9) and exports a PNG card from a 2D canvas (`toDataURL`).
- No `getDisplayMedia` call exists in the repo yet.
- No `/display/:sessionId` route exists in the repo yet. `display` is a protocol role only (`shared/session/protocol.ts`, `/session-signal`).

## Games from `GAME_CATALOG` (`shared/types/index.ts`)

| Game ID | Name | Renderer | File path | Capture method | CORS taint | Audio |
|---|---|---|---|---|---|---|
| `duel-1v1` | Duel 1v1 | Phaser 3, `Phaser.AUTO` (WebGL, Canvas 2D fallback) | `apps/host/src/components/ArenaCanvas.tsx` + `apps/host/src/game/ArenaScene.ts` | `game.canvas.captureStream(targetFps)` (not wired), else `getDisplayMedia` fallback | None. All drawing is procedural. No external images/textures loaded. | Host SFX via WebAudio (`apps/host/src/audio/Sfx.ts`). No game-specific audio track. |
| `quad-clash` | Quad Clash | Phaser 3 (`Phaser.AUTO`) | same as above | same as above | None. Procedural. | same as above |
| `octo-scramble` | Octo Scramble | Phaser 3 (`Phaser.AUTO`) | same as above | same as above | None. Procedural. | same as above |
| `mega-arena` | Mega Arena | Phaser 3 (`Phaser.AUTO`) | same as above | same as above | None. Procedural. | same as above |
| `pulse-sumo` | Pulse Sumo | Phaser 3 (`Phaser.AUTO`) | same as above | same as above | None. Procedural. | same as above |
| `jetpack-rumble` | Jetpack Rumble | Phaser 3 (`Phaser.AUTO`) | same as above | same as above | None. Procedural. | same as above |
| `sword-duel` | Sword Duel | Three.js `WebGLRenderer` (WebGL only) | `apps/host/src/components/SwordDuelCanvas.tsx` + `apps/host/src/sword/*` | `renderer.domElement.captureStream(targetFps)` (not wired), else `getDisplayMedia` fallback if WebGL context fails | None. All geometry/materials are procedural (`createArena`, `createWarriorRig`). | WebAudio synth (`apps/host/src/sword/AudioManager.ts`). No asset fetches. |

Notes:
- Phaser uses `type: Phaser.AUTO`: WebGL first. If WebGL is unavailable, Phaser falls back to Canvas 2D. `captureStream` works on both.
- `SwordDuelCanvas` sets `preserveDrawingBuffer` to default (false). In WebGL, `captureStream` still works, but a screenshot via `toDataURL` may be blank unless `preserveDrawingBuffer: true` is set.
- A canvas holds one `captureStream` per canvas. Phaser keeps one `sharedGame` for the page, so one stream covers all six arena games.
- Audio from WebAudio (`AudioContext`) is not part of the canvas stream. A combined stream must add an audio track via `AudioContext.createMediaStreamDestination()` (not implemented).

## Library / embedded games

| Item | Renderer | File path | Capture method | CORS taint | Audio |
|---|---|---|---|---|---|
| `WebEmbeddedAdapter` | Same-origin `<iframe>` running the game page (renderer depends on the page) | `apps/host/src/library/WebEmbeddedAdapter.ts` | Not supported directly (iframe content cannot be captured with `canvas.captureStream`). Use `getDisplayMedia` fallback, or ask the embedded game to expose its own canvas/stream via `postMessage`. | None for same-origin by design (`resolveSameOrigin` enforces same origin). | Not supported by the adapter. It sends only `library:launch/input/haptic/camera` messages. |

## External / native games

| Item | Renderer | File path | Capture method | CORS taint | Audio |
|---|---|---|---|---|---|
| `pixelwheels` (libGDX Java desktop process) | Native OpenGL window (libGDX), not a browser canvas | `games/manifest.json` (`integration_type: external-process`), `games/pixelwheels/mapping.json`, `apps/host/src/components/LibraryLauncher.tsx`, server in `server/library` | Native helper needed (OS window capture) or `getDisplayMedia` fallback. No canvas exists. | N/A (no DOM/WebGL canvas) | Native game audio. Not captured by any browser stream. |
| `labs/external-games/apps/controller/GamepadBridgePad.tsx` | DOM/React (phone gamepad UI) | `labs/external-games/apps/controller/GamepadBridgePad.tsx` | Not a game renderer. Not compiled or tested (see `labs/external-games/README.md`). | N/A | None |
| `labs/external-games/apps/host/components/GamepadBridgeMonitor.tsx` | DOM/CSS/React dashboard | `labs/external-games/apps/host/components/GamepadBridgeMonitor.tsx` | Not a game renderer. Not compiled or tested. | N/A | None |

## Host UI shells (not games)

| Item | Renderer | File path | Capture relevance |
|---|---|---|---|
| Landing, library, lobby, menus, overlays | DOM/CSS/React + `motion` | `apps/host/src/App.tsx`, `apps/host/src/components/*`, `apps/host/src/styles.css` | DOM, so not capturable by `canvas.captureStream`. Use `getDisplayMedia` if menus must be shown in a stream. |

## Summary per capture method

| Capture method | Applies to |
|---|---|
| `canvas.captureStream(targetFps)` | Phaser arenas (6 games, one shared canvas), Sword Duel (Three.js WebGL canvas) |
| `getDisplayMedia` fallback | DOM shells, `WebEmbeddedAdapter` iframe games, native external games (`pixelwheels`), or any canvas whose `captureStream` is missing/fails |
| Native helper | `pixelwheels` (external process window capture) |
| Unsupported | DOM-only dashboards (`GamepadBridgeMonitor`), native game audio |
