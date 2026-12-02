# Phone controller

## Join and play

Open the host's room QR/link in a current mobile browser. Join the room and keep
the tab available while playing. The browser controller is a web app; no native
controller installation is required. The PWA shell may be installed where the
browser supports it, but installation is optional.

The active game selects the controller profile. The controller sends input frames
to the host; game state and player authority remain server-side. Leaving uses the
in-app Leave action so the room and reconnect state can be cleaned up correctly.

## Layout and device behavior

- The primary game controls are designed for landscape play; the app provides an
  orientation/fullscreen affordance where supported and a safe fallback when it is
  not.
- The layout accounts for dynamic viewport height, safe-area insets, touch
  cancellation, and edge navigation zones.
- Touch, Gamepad API, and keyboard input share the same input-frame abstraction.
- Haptics and orientation/fullscreen APIs are best-effort browser capabilities.
  Unsupported or denied browser APIs must not prevent normal input.

## Connection and recovery

The status indicator reports checking, direct, relay, or blocked states. Direct and
local LAN connections depend on host reachability and network policy. A failed
public path does not prove that the local fallback is unavailable; when both devices
share a network, try Advanced/offline LAN mode.

The controller stores a random guest identity and session-scoped reconnect
information locally to restore a player's slot after a refresh or short disconnect.
Do not treat this as an online account.

## Verification boundary

Automated tests cover input adapters and navigation guards. Android Chrome, iPhone
Safari, tablet, PWA installation, orientation locking, and physical haptic behavior
have not been certified on real devices. See [Onboarding](ONBOARDING.md) for local
setup and [Roadmap](../ROADMAP.md) for acceptance gates.
