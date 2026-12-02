# Landscape Pulse Controller Design

## Intent

Redesign the phone controller around a thumb-first landscape layout while preserving
existing host gameplay, Socket.IO/WebRTC transport, mappings, and haptics.

## Goals

- Add a shared `newControls` feature path without removing existing pads.
- Render a 800x360-reference controller that scales from container and safe-area sizes.
- Add a floating left stick and right action arc in default or mirrored hand mode.
- Keep the existing input frame and add an optional 1-byte `gesture`.
- Accept host ability/HUD state and expose distinct ready, pressed, cooldown, charging,
  locked, disabled, held, and rejected states.
- Make pointer handling single-surface, ref-driven, and compatible with multi-touch.
- Validate geometry and gesture/stick behavior with focused unit tests.

## Non-goals

- No host gameplay changes.
- No automatic replacement of game rules or controller mappings.
- No heavy dependency or reimplementation of the existing transport.
- No promise of device-level haptic support where iOS/Android APIs do not expose it.

## Existing contracts

The controller already sends `InputFrame` through Socket.IO and RTC, has a
`ControllerProfile` registry/mapping data, host HUD messages, and `triggerTactile`.
The new shell will continue to send `lx`, `ly`, `rx`, `ry`, `buttons`, `seq`, and `t`.
Gesture is an optional byte in the frame; when encoded in the existing binary format,
it will use a backward-compatible trailing byte and decoder validation will distinguish
the legacy 12/18-byte frames from extended frames.

## Approaches considered

1. **Shared-shell migration (selected):** Add reusable controls geometry, hit testing,
   gestures, stick math, and rendering components, then route each existing
   `ControllerProfile` through a profile loader behind `newControls`. Keep old pads
   untouched as the flag-off fallback.
2. **Immediate rewrite:** Replace all game pads at once. This is rejected because it
   couples transport, mapping, and UI migrations and removes fallback parity.

## Architecture

### Feature flag

`newControls` is enabled when `VITE_NEW_CONTROLS` is true, `?newControls=1` is present,
or local storage has `pulse-arena:new-controls=true`. `?newControls=0` and local storage
false can disable it. Existing pads remain the default.

### Module

`apps/controller/src/controls/` contains the canvas components plus pure:

- `geometry.ts`: scale, safe areas, arc centers, mirroring, edge/zone layout, validation.
- `hitTest.ts`: nearest-center hit testing, overlap handling, edge guard, hysteresis.
- `gestures.ts`: tap, hold, flick, and charge state machines.
- `stickMath.ts`: deadzone, response curve, normalized axes, optional 8-way snap.

### Rendering

`ControlsSurface` owns pointer events and pointer-to-control records. DOM updates use
refs and CSS transforms for stick/press states; React state is limited to host ability
and HUD updates at 15 Hz or less.

The right cluster positions use offsets from the hand corner and recomputes on resize.
Unused slots remain absent and do not reflow. The left stick is floating at touch-down;
an idle ghost stick marks the default anchor.

### Profile JSON

One JSON file per existing/new mode is loaded by a validating loader. Existing
`ControllerProfile` values map to profile JSON IDs so old profile names remain intact.
Each profile defines active slots, labels/glyph overrides, stick behavior, gestures,
mirroring preference, size preference, and optional extra slots.

### Host state

The shared event types gain `AbilityStatePayload` and `ControllerAbilityStatePayload`.
The host sender remains host-owned and emits on changes/at 15 Hz for timers. The phone
defaults to ready while no state has arrived.

## Assumed product calls

- Default size is 1.0; allowed range is 0.85-1.30.
- Labels show for the first three matches per game, then follow the settings toggle.
- The pause control is 36 dp visually and 48 dp as a hit target.
- Flick defaults to four/five? The spec defines 1-8 clockwise directions from up.
- The first migration target is `arena-shooter`; later profiles switch independently.
- iOS haptic support remains best-effort through the existing tactile utility.
- Legacy host/server code is not modified to invent ability data if it lacks host state.

## Validation

Vitest unit coverage will include geometry at all named viewports, safe areas,
mirroring, hit/hysteresis behavior, gesture classification, stick math, and release-all.
Existing Playwright infrastructure will be used for touch E2E as it becomes available.
