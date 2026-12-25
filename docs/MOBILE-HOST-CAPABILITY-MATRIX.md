# Mobile Host Capability Matrix

Phase 1 classification: which games can run as a **phone host** (phone runs the host page, simulation and canvas) and which stay **laptop-or-cloud-only**.

Baseline facts from this repo:

- The host is a browser app (`apps/host`). Phaser games use `Phaser.AUTO` (WebGL first, Canvas 2D fallback). Sword Duel uses Three.js `WebGLRenderer` (WebGL only). See `docs/RENDERER-MATRIX.md`.
- All game art is procedural. There are no external textures or model fetches.
- The host simulation runs in the page. A backgrounded mobile tab can be throttled or frozen, and mobile browsers can drop the WebGL context. Every phone-host mode is therefore **foreground-only**.
- The phone-host UI is not built or tested yet. "Capable" below means the renderer and assets can run on a phone; it is not a device-tested claim.
- `sessionId`, game state and host identity must survive a switch between phone modes (see `apps/controller/src/mode/phoneModeMachine.ts`).

## Classification legend

- `mobile-host-capable`: no hard blocker on a modern phone browser. Needs a phone-host layout, foreground lock and device testing.
- `laptop-or-cloud-only`: needs a desktop/cloud host (native window, multi-window, or heavy resources).

## Games from `GAME_CATALOG` (`shared/types/index.ts`)

| Game ID | Class | Renderer | WebGL / Canvas requirement | Est. workload | Orientation | Touch support | Foreground-only | Fallback |
|---|---|---|---|---|---|---|---|---|
| `duel-1v1` | `mobile-host-capable` | Phaser 3 (`Phaser.AUTO`) | WebGL, Canvas 2D fallback | Low: 2 players, 35 Hz, few entities | Landscape (recommended) | Canvas is draw-only today. Touch as **controller** works. Host menus/console need touch targets checked. | Yes: tab must stay in front. | Normal phone play (phone as controller, laptop host) or laptop/cloud host |
| `quad-clash` | `mobile-host-capable` | Phaser 3 (`Phaser.AUTO`) | WebGL, Canvas 2D fallback | Low–medium: 4 players, 35 Hz, pillars + projectiles | Landscape | Same as above | Yes | Normal phone play or laptop/cloud host |
| `octo-scramble` | `mobile-host-capable` | Phaser 3 (`Phaser.AUTO`) | WebGL, Canvas 2D fallback | Medium: up to 8 players, bouncing discs, 35 Hz | Landscape | Same as above | Yes | Normal phone play or laptop/cloud host |
| `mega-arena` | `mobile-host-capable` (caveat) | Phaser 3 (`Phaser.AUTO`) | WebGL preferred; Canvas 2D fallback | Medium–high: up to 16 players, shrinking ring, 35 Hz | Landscape | Same as above | Yes | Normal phone play or laptop/cloud host; use laptop for 16 players if frame rate drops |
| `pulse-sumo` | `mobile-host-capable` | Phaser 3 (`Phaser.AUTO`) | WebGL, Canvas 2D fallback | Medium: up to 8 players, shockwaves + power-ups | Landscape | Same as above | Yes | Normal phone play or laptop/cloud host |
| `jetpack-rumble` | `mobile-host-capable` (caveat) | Phaser 3 (`Phaser.AUTO`) | WebGL preferred; Canvas 2D fallback | High: up to 8 players, 360° aim, 8 guns, crates, 3-minute clock | Landscape | Same as above | Yes | Normal phone play or laptop/cloud host |
| `sword-duel` | `mobile-host-capable` (WebGL only) | Three.js `WebGLRenderer` | **WebGL only**; no Canvas 2D fallback | Medium–high: 3D rigs at 60 Hz, no asset loads | Landscape | Same as above | Yes. Also loses WebGL context faster when backgrounded. | Normal phone play (phone is motion controller, laptop host) or laptop/cloud host |

Notes:

- No phone-host layout exists yet. `apps/host/src/styles.css` is written for desktop sizes and needs a responsive pass before phone hosting.
- There is no Screen Orientation lock on iOS Safari. The UI must still work if the phone stays portrait.
- A phone host plus the same phone as player means one device runs the sim and the input UI. That is the `phone_host_controller` mode in the state machine.

## `labs/external-games/`

Per `labs/external-games/README.md`, this folder holds no game. It holds two unwired UI files: `apps/controller/GamepadBridgePad.tsx` (phone gamepad pad) and `apps/host/components/GamepadBridgeMonitor.tsx` (host dashboard). Neither is compiled or tested.

| Item | Class | Renderer | WebGL / Canvas requirement | Est. workload | Orientation | Touch support | Foreground-only | Fallback |
|---|---|---|---|---|---|---|---|---|
| `GamepadBridgeMonitor` (host dashboard) | `laptop-or-cloud-only` | DOM/CSS/React | None | Low, but tied to the desktop gamepad bridge and external games | Desktop landscape | Not a phone surface | n/a | Laptop host |
| `GamepadBridgePad` (phone pad) | Not a game (phone-side controller UI) | DOM/CSS/React | None | Low | Portrait or landscape | Built for touch | n/a | `ControlsSurface` with `pro-gamepad` profile |
| External process games, e.g. `pixelwheels` (`games/manifest.json`) | `laptop-or-cloud-only` | Native libGDX OpenGL window | No browser canvas; native window | n/a on phone | Desktop | n/a | n/a | Laptop host with the virtual gamepad bridge |

## Summary

- 6 Phaser arena games: `mobile-host-capable` with WebGL and Canvas 2D fallback. Landscape, foreground-only.
- 1 Three.js game (`sword-duel`): `mobile-host-capable` on WebGL devices only. Landscape, foreground-only, 60 Hz.
- `labs/external-games/` and external-process library games: `laptop-or-cloud-only`.
- Every phone-host mode keeps a fallback: phone as normal controller against a laptop/cloud host, or laptop/cloud hosting.
