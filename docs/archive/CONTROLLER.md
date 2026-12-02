# Pulse Arena Phone Controller

## Feature flag

Enable the landscape controls with:

- `?newControls=1`
- `localStorage["pulse-arena:new-controls"]="true"`
- `VITE_NEW_CONTROLS=true`

Use `?newControls=0` or local storage `"false"` to force the old pads. The flag only
changes phone rendering and input routing; gameplay remains host-authoritative.

## Units and geometry

The reference layout is 800x360 CSS pixels. The scale is:

`clamp(min(viewportWidth, viewportHeight) / 360, 0.85, 1.3) * sizeSetting`

Right-side slot centers derive from the right/bottom corner, safe-area insets, and
the mirrored transform. The main button is 96 dp. Arc buttons are 60 dp on a
120 dp radius around the main center. Unused slots remain absent and do not reflow.

## Profile JSON

Profiles live in `apps/controller/src/controls/profiles/<profile>.json`.

```json
{
  "id": "arena-shooter",
  "slots": [
    { "slot": "main", "role": "primary", "label": "Fire", "glyph": "fist", "bit": 0 }
  ],
  "stick": { "mode": "free", "deadzone": 0.12, "snap8": false },
  "gestures": [],
  "mirror": false,
  "sizeSetting": 1
}
```

Add an ID to `shared/game/controllerProfiles.ts` and add a JSON entry to
`profileLoader.ts`. Slot positions are fixed; the loader only controls whether a slot
is drawn and how it is labeled.

## Ability states

Hosts send `controller:ability-state` with a slot, state, remaining time, and optional
percentage. Supported states are `ready`, `cooldown`, `charging`, `locked`, `disabled`,
and `held`. No message is received: the phone renders every button as ready.

## Input

The controller sends the existing unified input frame with `lx`, `ly`, `rx`, `ry`,
`buttons`, `seq`, and `t`. An optional 1-byte gesture is appended as 13/19 bytes:

- `1-8`: flick direction clockwise from up
- `9`: charge-start
- `10`: charge-release

## Haptics

Pointer-down calls the existing tactile utility synchronously. iOS haptics remain
browser/Safari dependent and can vary by iOS version and user settings.

## Known limitations

- Host-generated timer/cooldown state is derived only where the existing HUD exposes
  that data; otherwise the sender reports ready.
- Manual Android Chrome, iPhone Safari, and tablet device verification remains
  required for physical haptic and safe-area behavior.
