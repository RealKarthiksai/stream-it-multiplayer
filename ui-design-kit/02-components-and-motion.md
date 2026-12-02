# 02 — Components and Motion

Keep the semantic visual language aligned across both products while implementing components inside each app when their runtime or interaction requirements differ.

## Shared component vocabulary

- **Shell and screen:** warm plastic frame, inset paper screen, and optional hinge line.
- **Buttons and toggles:** clear labels, 44px minimum touch target where practical, tactile pressed state, visible keyboard focus.
- **Status and players:** text plus status light; player marker uses player color and a readable name.
- **Cards and shelves:** consistent corner shape, border, shadow, selected state, and spacing.
- **Room and game metadata:** readable room code, concise monospace values, compact pixel labels used only for decoration.
- **Overlays:** compact system panels with one obvious primary action and a clear return path.

## Motion

- Button feedback: about 120ms.
- Menu and card changes: about 160–220ms.
- Screen transitions: about 220–320ms.
- Keep motion out of continuous joystick, gyro, and game-input loops.
- Respect `prefers-reduced-motion`; animation must never delay an action.

## Game and controller surfaces

- Preserve the gameplay scene and control geometry. Apply the system to the frame, HUD, labels, settings, and interaction states around them.
- Keep phone controls visually separated and easy to reach; do not add decorative content beneath active touch targets.
- Preserve controller profiles, haptics, gyro controls, onboarding, pause behavior, and player color identity.

## Sound

Optional UI cues use original synthesized tones or properly licensed assets. Start muted, provide a visible sound toggle, and never play a tone on continuous input.
