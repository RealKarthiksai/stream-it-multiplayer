# Google Cast Feasibility Report

Purpose: show that a host can hand a running session to a Cast device so a TV shows the display stream, without changing Project 1 WebRTC signaling.

## 1. Supported sender browsers and devices

| Platform | Supported |
|---|---|
| Chrome desktop (Windows, macOS, Linux) | Yes. Full Cast SDK and `Presentation API`. |
| Edge desktop (Chromium) | Yes. Full Cast SDK. |
| Chrome on Android | Yes. Cast SDK works in the mobile browser. |
| iOS Safari / iOS Chrome / any iOS browser | **No.** Chrome Web sender SDK and `RTCPeerConnection`-based display stream are not supported for this flow on iOS. Fall back to `/display/:sessionId` or HDMI. |
| Firefox (desktop or Android) | **No.** Cast sender SDK is not supported. Fall back to `/display/:sessionId` or HDMI. |

Fallback for every unsupported sender: open the display page at `/display/:sessionId` in a browser on the TV (if the TV has one), or connect the laptop by HDMI.

## 2. Google Cast Developer Console registration

1. Register a **Publisher / Developer account** in the Google Cast Developer Console.
2. Create an application of type **Custom Receiver**.
3. Set the **Receiver Application URL** to an HTTPS URL, for example `https://<host-origin>/cast/receiver.html`.
   - The URL must be public HTTPS with a valid TLS certificate. The Cast device fetches it from the internet, so a LAN-only `http://` host is not reachable.
4. Record the **App ID** (8-character hex, for example `1A2B3C4D`). The sender passes it to `cast.framework.CastContext.getInstance().setOptions({ receiverApplicationId: '<appId>' })`.
5. During development only, register the **Cast device serial number** in the console so the unpublished App ID can run on that device. Without this step, only the default media receiver works.

## 3. Receiver transport and codec support

Two receiver options were compared.

| Option | Transport | Codec | Fit |
|---|---|---|---|
| **A. Custom Web Receiver + WebRTC** | Receiver runs `RTCPeerConnection` in the Cast browser and joins `/session-signal` with the `display` join token. Media goes host → receiver over WebRTC (or TURN relay), not over the Cast channel. | H.264 and VP8 (WebRTC baseline). Cast hardware decodes H.264 and VP8. | Reuses Project 1 signaling and transport. No new media path. |
| **B. Cast media channel only** | Custom namespace messages carry only small JSON. Large media over the Cast media channel is not practical. | Media receiver expects HTTP media URLs (progressive/HLS), not live WebRTC. | Would need a separate HTTP/HLS stream server. Rejected. |

**Codec check:** H.264 is supported on all Cast devices. VP8 is supported on Cast hardware. VP9 and AV1 support varies by device, so use H.264 for the host stream when possible.

**Constraint:** a Custom Web Receiver runs in the Cast runtime (Chromium-based). It can open WebSocket/Socket.IO to `/session-signal` and create `RTCPeerConnection`, but it cannot run arbitrary extensions. The receiver page must be served over HTTPS and must allow the host origin's signaling endpoint.

## 4. Chosen design

Send a short-lived `display` join token and the `sessionId` to the Custom Web Receiver over the Cast custom message namespace. The receiver then connects to Project 1 WebRTC signaling itself.

Flow:
1. Host mints a short-lived token: `POST /api/sessions/:sessionId/tokens` with `{ role: 'display', ttlSeconds: <short>, deviceLabel: 'Cast TV' }` (see `shared/session/protocol.ts`, `MintJoinTokenRequestSchema`).
2. Host starts a Cast session to the Custom Receiver App ID.
3. Host sends a custom namespace message containing `{ sessionId, displayToken, signalUrl }` (token is short-lived, scoped to `display`, single session).
4. Receiver opens Socket.IO to `/session-signal`, authenticates with the token as role `display`, sends `signal:display-ready` (`status: 'display-ready'`).
5. Host and receiver exchange `offer` / `answer` / `ice` over `/session-signal` (existing `SignalingMessageSchema`). Host sends its captured MediaStream track (from `canvas.captureStream` or `getDisplayMedia`) to the receiver.
6. Receiver renders the remote stream full screen.

Why this design:
- No new media transport. It reuses Project 1 WebRTC, tokens, `/session-signal`, TURN credentials, and telemetry.
- The Cast message channel carries only small control data (sessionId + short-lived token), so no media codec limits apply to the Cast channel.
- The display token is short-lived and role-scoped, so a leaked Cast message is low risk. Revoke with `POST /api/sessions/:sessionId/revoke`.

Caveats to verify on real hardware:
- The receiver must be reachable from the Cast device to the signaling HTTP/Socket.IO endpoint. A laptop-hosted LAN server (`http://192.168.x.x`) will not be reachable from a Cast device that only allows HTTPS or public origins. This needs a public HTTPS origin or a tunnel.
- Mode of token pass: custom namespace message (simple) vs launch URL with a short query token. A query token can leak in logs. The custom namespace message is preferred.

## 5. Status and honest scope

**Google Cast is NOT implemented in this repo.** No Cast sender SDK code, no Cast receiver page, no custom namespace message handler, and no Developer Console App ID exist in the codebase.

This document is a feasibility report only. Cast must not be claimed as working until it is tested on real Cast hardware (Chromium browser + physical Chromecast/Android TV device) with:
- App ID registered and device serial registered (dev),
- HTTPS receiver URL reachable from the device,
- a real WebRTC offer/answer over `/session-signal` to the receiver on the same LAN,
- playback of an H.264 host stream.

Until then:
- Unsupported senders (iOS, Firefox) fall back to `/display/:sessionId`.
- Any sender can fall back to HDMI.
- `/display/:sessionId` is the target fallback route. It is a protocol role today; no HTTP route exists in the repo yet.

## References

- `shared/session/protocol.ts` — roles, `MintJoinTokenRequestSchema`, `SignalingMessageSchema`.
- `docs/SESSION-PROTOCOL.md` — REST endpoints, `/session-signal` contract, token model.
- `docs/RENDERER-MATRIX.md` — capture method per renderer.
