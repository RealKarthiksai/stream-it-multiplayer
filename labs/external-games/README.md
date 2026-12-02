# External games laboratory

The launcher, bridges, manifest and their tests moved back into the main tree
(`server/library`, `server/bridge`, `shared/library`, `games/`, `scripts/`); see
DECISIONS.md item 3.

What is left here is UI that is not wired into the apps:

- `apps/controller/GamepadBridgePad.tsx`: the old phone pad for native games. Phones now use
  ControlsSurface with the `pro-gamepad` profile instead.
- `apps/host/components/GamepadBridgeMonitor.tsx`: a host view of the virtual pads. A host
  launcher UI for library games is a follow-up.

These files are not compiled or tested.
