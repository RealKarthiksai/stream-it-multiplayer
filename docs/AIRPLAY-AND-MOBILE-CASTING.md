# AirPlay and Mobile Casting

Purpose: describe how a phone user can get the host display onto a TV, and state clearly what the web app can and cannot do.

## 1. iOS AirPlay (system Screen Mirroring)

AirPlay is an operating-system feature, not a web API. The real flow:

1. The iPhone/iPad and the Apple TV (or AirPlay-enabled TV) are on the **same Wi-Fi network**.
2. The user opens **Control Center** on iOS.
3. The user taps **Screen Mirroring**.
4. The user picks the Apple TV / AirPlay TV from the list.
5. The whole phone screen is mirrored. The TV shows the host page or the controller page, whichever is on screen.

The page is not told which device was picked and gets no stream handle. The mirror is the full phone screen, including status bars and other apps.

## 2. No generic JavaScript AirPlay API

There is **no** generic JavaScript API to:

- discover AirPlay devices on the network,
- start or stop an AirPlay session,
- send media to an arbitrary receiver as a web page,
- control an AirPlay receiver.

`RemotePlayback` only works for video elements with an AirPlay route and does not apply to a live canvas or DOM host. WebKit's `x-webkit-airplay` attribute is an HTML media hint, not device discovery. The app must not claim it can pick or control an AirPlay TV.

What the app can do: show a short "How to AirPlay" hint (same Wi-Fi, Control Center, Screen Mirroring) and let the user continue. Nothing more.

## 3. Cast and other TVs

- **Google Cast**: only on supported sender browsers (Chrome/Edge desktop, Chrome on Android). It is a feasibility report only today (`docs/GOOGLE-CAST-FEASIBILITY.md`). Not implemented.
- **iOS Safari and Firefox**: no Cast sender support.
- **Fallback for every non-AirPlay TV** (or when Cast is not wired):
  - Open `/display/:sessionId` in a browser on the TV, if the TV has one.
  - Or connect the laptop/phone by **HDMI** (phone needs a Lightning/USB-C to HDMI adapter).
  - Or use the phone's built-in screen mirroring (Miracast / Smart View / built-in cast) as a system feature, outside the app.
- `/display/:sessionId` is currently a protocol role (`display` in `shared/session/protocol.ts`). No HTTP route exists in the repo yet. Treat it as the target fallback route.

## 4. Native iOS wrapper (future, separate project)

A native iOS app could add things the web page cannot: AirPlay route picker (`AVRoutePickerView`), `AVPlayer` external playback for media, or a dedicated display view. That is **out of scope** for the web app and phone-host work. It needs:

- its own Apple Developer setup and review of App Store rules,
- its own transport/signaling integration with Session Protocol v1,
- its own project, build and release process.

Do not add a native wrapper to the current web app.

## 5. Status

- AirPlay Screen Mirroring: works today as a pure iOS system feature. No code needed; show the hint only.
- Google Cast: feasibility report only, not implemented.
- `/display/:sessionId`: protocol role only, no route yet.
- Native iOS wrapper: not started, separate future project.
