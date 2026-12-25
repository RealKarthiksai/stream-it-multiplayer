# Pulse Arena Session & Signaling Protocol (v1.0.0)

This document defines the session-control architecture, REST API, Socket.IO `/session-signal` contract, security model, privacy-minimized WebRTC telemetry schema, and failure handling behavior for protocol version `1.0.0` (`SESSION_PROTOCOL_VERSION = '1.0.0'` in [shared/session/protocol.ts](../shared/session/protocol.ts)).

---

## 1. Service Ownership & Boundaries

The session-control layer separates control-plane state, WebRTC signaling, credential minting, and media/data transport:

| Responsibility | Owner | Notes |
|---|---|---|
| **Session state & lifecycle** | Session Control Service (`server/sessionControl/`) | Owns session creation, expiration (`ttl`), host/device registry, active controller slot, pairing codes, and token revocation. |
| **Signaling** | Socket.IO `/session-signal` namespace | Relays Zod-validated SDP/ICE/readiness messages (`SignalingMessageSchema`) between authenticated devices inside the same `sessionId`. Never forwards cross-session traffic. |
| **Token & ICE credential generation** | Token helper (`server/security/tokens.ts`) + `TurnCredentialService` (`server/sessionControl/TurnCredentialService.ts`) | Mints role-scoped join tokens and time-limited coturn HMAC-SHA1 REST credentials. Static TURN secrets never leave the server. |
| **Presence & observability** | Heartbeat handler + `SessionMetrics` (`server/sessionControl/SessionMetrics.ts`) | Tracks device liveness, reconnect counts, ICE state distributions, and structured correlation-ID logs scrubbed with `scrubLogValue`. |
| **Peer transport** | WebRTC (`RTCPeerConnection`) + TURN relay (`coturn`) / WebSocket fallback | Media and low-latency input travel peer-to-peer (or via coturn relay when NAT traversal requires it), using `supportedTransports`: `webrtc`, `turn-relay`, `websocket`. |

---

## 2. REST Endpoints (`/api/sessions/*`)

All request payloads are validated against Zod schemas in [shared/session/protocol.ts](../shared/session/protocol.ts). Sensitive responses use `Cache-Control: no-store`.

### `POST /api/sessions` — Create session
Creates a new session and returns the `sessionId`, host credential/token, and initial pairing code.

- **Auth**: Requires `PULSE_SESSION_CREATOR_SECRET` (verified in constant time with `tokensEqual`). In non-production (`NODE_ENV !== 'production'`), `PULSE_ALLOW_DEV_CREATOR=1` permits local creation without a secret.
- **Request schema** (`CreateSessionRequestSchema`):
  ```json
  {
    "gameId": "mega-arena",
    "hostType": "laptop",
    "supportedTransports": ["webrtc", "turn-relay", "websocket"]
  }
  ```
  - `hostType`: `'laptop' | 'cloud' | 'phone'`
  - `supportedTransports`: non-empty array (max 8) of `'webrtc' | 'turn-relay' | 'websocket'`

### `GET /api/sessions/:sessionId` — Inspect session state
Returns non-secret session metadata (active devices, roles, host presence, supported transports, expiry).

- **Auth**: Valid session token for `:sessionId`. Never returns raw join tokens, pairing secrets, or TURN shared secrets.

### `POST /api/sessions/:sessionId/tokens` — Mint role-scoped join token
Allows the session host to mint a short-lived, role-scoped token (e.g., for a QR join link).

- **Auth**: Host-role session token for `:sessionId`.
- **Request schema** (`MintJoinTokenRequestSchema`):
  ```json
  {
    "role": "controller",
    "ttlSeconds": 300,
    "deviceLabel": "Phone 1"
  }
  ```
  - `role`: `'display' | 'controller' | 'observer'` (`host` cannot be minted as a join token)
  - `ttlSeconds` (optional): integer `30..3600`
  - `deviceLabel` (optional): string `1..64`

### `POST /api/sessions/pair` — Exchange pairing code
Exchanges a human-entered or QR-scanned pairing code for a role-scoped join token bound to a newly assigned `deviceId`.

- **Auth**: Valid, unexpired pairing code (rate-limited).
- **Request schema** (`ExchangePairingCodeRequestSchema`):
  ```json
  {
    "pairingCode": "ABC123",
    "role": "controller",
    "deviceLabel": "Pixel 8"
  }
  ```
  - `role`: `'display' | 'controller' | 'observer'`

### `GET /api/sessions/:sessionId/ice` (or `POST /api/sessions/:sessionId/ice`) — Issue ICE / TURN credentials
Calls `TurnCredentialService.issueCredentials({ sessionId, deviceId })` to return short-lived `iceServers` for WebRTC peer setup.

- **Auth**: Valid non-revoked session token for `:sessionId`.
- **Behavior**:
  - When `PULSE_TURN_URLS` is set, `PULSE_TURN_SHARED_SECRET` is mandatory; missing it throws `TurnCredentialError('TURN_SECRET_MISSING')` and increments `SessionMetrics.recordTurnRefused()`.
  - Returns STUN entries plus ephemeral TURN entries (`username = "${expiresAt}:${sessionId}:${deviceId}"`, `credential = base64(HMAC-SHA1(secret, username))`), `ttlSeconds` (default `300`), `expiresAt`, `devMode: false`, `turnConfigured: true`.
  - Without `PULSE_TURN_URLS`, falls back to STUN-only (`turnConfigured: false`, and `devMode: true` with a warning when `PULSE_ICE_DEV_MODE=1` or `NODE_ENV !== 'production'`).

### `POST /api/sessions/:sessionId/heartbeat` — Device presence heartbeat
Refreshes device liveness so idle/reconnecting devices are distinguished from gone hosts or stale peers.

- **Auth**: Valid device token for `:sessionId`.
- **Request schema** (`HeartbeatRequestSchema`):
  ```json
  {
    "deviceId": "dev-123",
    "sessionId": "sess-123",
    "timestamp": 1765983304000
  }
  ```

### `POST /api/sessions/:sessionId/revoke` — Revoke device or token
Revokes an active device or issued token immediately and closes its signaling access.

- **Auth**: Host-role session token for `:sessionId`.
- **Request schema** (`RevokeDeviceRequestSchema`):
  ```json
  {
    "deviceId": "dev-123",
    "tokenId": "tok-456"
  }
  ```
  - At least one of `deviceId` or `tokenId` is required.

### `POST /api/sessions/:sessionId/telemetry` — Submit WebRTC stats report
Accepts privacy-minimized `RTCPeerConnection.getStats()` aggregates validated by `ClientTelemetryReportSchema` and recorded via `SessionMetrics.recordTelemetry()`.

### `DELETE /api/sessions/:sessionId` — Close session
Host-initiated session teardown. Invalidates all session tokens, closes signaling rooms, and broadcasts session closure to connected devices.

---

## 3. Socket.IO `/session-signal` Contract

Signaling runs on the dedicated Socket.IO namespace `/session-signal`.

### Connection & Handshake Guards
1. **Origin guard**: Enforced via `createOriginGuard(parseAllowedOrigins(process.env.PULSE_ALLOWED_ORIGINS))` in `server/security/originPolicy.ts` (same-host origins and configured `PULSE_ALLOWED_ORIGINS` are permitted; browser cross-site origins are rejected).
2. **TLS enforcement**: When `PULSE_REQUIRE_TLS=1`, non-TLS signaling connections are rejected.
3. **Token authentication**: Socket handshake binds the connection to `{ sessionId, deviceId, role }`. Invalid, expired, or revoked tokens are rejected (`SessionMetrics.recordAuthFailure()`).
4. **Payload & rate limits**: Enforced per socket (`safeHandlers`), keeping SDP/ICE payloads bounded (`sdp` max `65536` chars, `candidate` max `4096` chars).

### Common Envelope (`signalingBaseShape`)
Every message in `SignalingMessageSchema` includes:
- `protocolVersion`: literal `'1.0.0'`
- `sessionId`: string (`1..128`), must match the socket's authenticated `sessionId` (mismatches are blocked and counted by `SessionMetrics.recordCrossSessionBlocked()`)
- `senderDeviceId`: string (`1..128`), verified against the socket's authenticated `deviceId`
- `targetRole` (optional): `'host' | 'display' | 'controller' | 'observer'`
- `targetDeviceId` (optional): string (`1..128`)

### Message Types (`SignalingMessageSchema` discriminated union on `type`)

| `type` | Additional Fields | Purpose |
|---|---|---|
| `offer` | `sdp` (string, `1..65536`) | WebRTC SDP offer from initiator to target peer. |
| `answer` | `sdp` (string, `1..65536`) | WebRTC SDP answer in response to an offer. |
| `ice` | `candidate` (string, `1..4096`), `sdpMid` (`string \| null \| undefined`), `sdpMLineIndex` (`number \| null \| undefined`) | Trickle ICE candidate exchange. |
| `ice-restart` | *(base fields only)* | Requests ICE restart when network path degrades or fails (`SessionMetrics.recordIceRestart()`). |
| `ready` | `status`: `'host-ready' \| 'display-ready'`, `streamMetadata?`: `Record<string, unknown>` | Signals peer readiness and optional stream capability metadata. |
| `controller-test` | `action` (string `1..64`), `seq` (int `>= 0`), `timestamp` (finite number) | Lightweight round-trip / input path verification event. |

---

## 4. Role-Scoped Token & Pairing Code Security Model

1. **Roles (`SessionRoleSchema`)**:
   - `host`: Authoritative session owner; can mint join tokens, revoke devices/tokens, close the session, and manage streams.
   - `display`: Renders the game/video stream (`display-ready`).
   - `controller`: Sends player/gamepad input (`controller-test` and runtime controls).
   - `observer`: Read-only/spectator participant; cannot claim controller input or host privileges.
2. **Privilege separation**:
   - `JoinRoleSchema` excludes `host` (`'display' | 'controller' | 'observer'`). Neither token minting nor pairing code exchange can escalate a peer to `host`.
   - Creator authentication separates **session creation** (`PULSE_SESSION_CREATOR_SECRET`) from **session participation** (per-session tokens).
3. **Constant-time verification**:
   - Secret and token checks use `tokensEqual(a, b)` in [server/security/tokens.ts](../server/security/tokens.ts), which SHA-256 hashes both operands before calling `crypto.timingSafeEqual` to avoid length-oracle leaks.
4. **Short-lived credentials**:
   - Join tokens have bounded TTLs (`30..3600` seconds).
   - TURN credentials minted by `TurnCredentialService` expire in `PULSE_TURN_TTL_SECONDS` (default `300` seconds) and are scoped to `${expiresAt}:${sessionId}:${deviceId}` via HMAC-SHA1.
5. **Log scrubbing**:
   - Every structured log entry in `SessionMetrics.log()` passes through `scrubLogValue` ([shared/session/protocol.ts](../shared/session/protocol.ts)), which replaces values under keys matching `/(token|credential|password|secret)/i` with `'[redacted]'` and rewrites `a=candidate:...` and `c=...` SDP lines to `a=candidate:[redacted]` and `c=[redacted]`.

---

## 5. `RTCPeerConnection.getStats()` Privacy-Minimized Telemetry Schema

Clients extract aggregate transport metrics from `RTCPeerConnection.getStats()` and submit them using `ClientTelemetryReportSchema` ([shared/session/protocol.ts](../shared/session/protocol.ts)). The schema is `.strict()`, rejecting any extra fields so raw IP addresses, host/srflx candidate strings, SDP payloads, and tokens cannot be transmitted.

| Field | Type / Constraint | Description |
|---|---|---|
| `protocolVersion` | `'1.0.0'` | Must match `SESSION_PROTOCOL_VERSION`. |
| `sessionId` | `string (1..128)` | Session identifier. |
| `deviceId` | `string (1..128)` | Authenticated device identifier. |
| `role` | `'host' \| 'display' \| 'controller' \| 'observer'` | Device's session role. |
| `iceState` | `'new' \| 'checking' \| 'connected' \| 'completed' \| 'disconnected' \| 'failed' \| 'closed' \| 'unknown'` | Current `iceConnectionState` / `connectionState` summary. |
| `selectedCandidateType` | `'host' \| 'srflx' \| 'prflx' \| 'relay' \| 'unknown'` | Candidate category from the active `candidate-pair` local candidate (no IP/port). |
| `transportProtocol` | `'udp' \| 'tcp' \| 'tls' \| 'unknown'` | Active transport protocol on the selected candidate pair. |
| `rttMs` | `number (0..60000)` | Current round-trip time in milliseconds. |
| `packetsLost` | `int (>= 0)` | Cumulative lost packets observed on the peer connection. |
| `jitterMs` | `number (0..60000)` | Jitter in milliseconds. |
| `bytesSent` | `int (>= 0)` | Cumulative bytes sent. |
| `bytesReceived` | `int (>= 0)` | Cumulative bytes received. |
| `reconnectCount` | `int (>= 0)` | Number of ICE/signaling reconnects for this peer session. |
| `connectionDurationMs` | `number (>= 0)` | Duration the peer connection has been active. |
| `timestamp` | `number` (finite) | Client epoch timestamp (ms) when stats were sampled. |

`SessionMetrics.recordTelemetry()` aggregates `iceStates`, `selectedCandidateTypes`, and `connectionDurationsMs` (`min`, `avg`, `max`, `count`) in memory and logs at `debug` level after scrubbing.

---

## 6. Failure Handling Matrix

| Failure Scenario | Detection | Server & Protocol Action | Client Recovery Behavior |
|---|---|---|---|
| **Host disappears** | Host socket disconnects and heartbeat times out without reconnect within grace window. | Marks host offline; notifies connected `display` / `controller` / `observer` peers and transitions session to degraded/expired state if host does not return. | Display/controllers pause active input, show host-disconnected status, and either await host return or exit cleanly once session expires. |
| **Expired session** | Current time exceeds session TTL or idle expiry sweep runs. | Rejects REST calls and `/session-signal` joins with expired-session error; purges session state and invalidates outstanding tokens and pairing codes. | Clears cached session token/state and prompts user to create or scan a new session. |
| **Duplicate controller** | Second device attempts to join/claim an occupied exclusive controller slot (or reconnects with same `deviceId`). | If same `deviceId` with valid token: replaces stale socket binding without duplicating device. If distinct device violates single-controller policy: rejects/conflicts or enforces host-defined arbitration without overwriting active slot silently. | New device receives conflict rejection; existing controller continues uninterrupted unless host explicitly revokes/transfers control. |
| **Invalid or revoked token** | `tokensEqual` fails, token signature/TTL is invalid, or `deviceId`/`tokenId` is in the revocation list. | Rejects HTTP request (`401`/`403`) or refuses `/session-signal` connection; increments `SessionMetrics.recordAuthFailure()`; disconnects any active socket matching the revoked `deviceId`/`tokenId`. | Stops reconnect loop immediately (no retry storm), purges stored token, and requires fresh pairing/token minting. |
| **ICE timeout or failure** | `iceState` reaches `'failed'` or `'disconnected'` beyond threshold, or initial ICE gathering/connectivity stalls. | Accepts `ice-restart` signaling messages (`SessionMetrics.recordIceRestart()`); issues fresh ephemeral TURN credentials on `/api/sessions/:sessionId/ice` if near TTL expiry; records `iceStates` telemetry. | Refreshes ICE servers if TURN credential expired, sends `{ type: 'ice-restart' }` + new `offer` with `iceRestart: true`, and falls back to `turn-relay` or `websocket` transport per `supportedTransports`. |
| **WS reconnect without ghost devices** | Device socket drops transiently and reconnects with its existing `deviceId` and valid token. | Rebinds the authenticated `deviceId` to the new socket ID, cleans up the superseded socket mapping, increments `SessionMetrics.recordReconnect()`, and preserves role/slot without adding a second device entry. | Re-attaches to `/session-signal` with existing `deviceId` + token and re-syncs peer state if needed (`ready` / `ice-restart`). |
| **Session close** | Host calls `DELETE /api/sessions/:sessionId` or explicit close control event. | Immediately terminates session, revokes all session tokens, broadcasts closure to `/session-signal` room, closes sockets, and stops accepting heartbeats/offers. | Tears down `RTCPeerConnection`, stops telemetry/heartbeat timers, and returns to lobby/join screen. |
