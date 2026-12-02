# Pulse Arena architecture

## System overview

Pulse Arena is a host-authoritative multiplayer application. A laptop runs the
Node.js service, host display, and game simulation. Phones use a browser controller
and send input intent; they do not choose player identity or submit authoritative
positions.

```text
 Host display (React / Phaser)                 Phone controller (PWA / React)
              |                                         |
              +----------- Socket.IO / signaling -------+
                                |
                    Node.js + Express service
                    - rooms and player registry
                    - validated input and simulation
                    - reconnect/session handling
                    - HTTP assets and connection routes
                       /             |             \
                 RoomStore       telemetry       game loop
                (SQLite)       (local JSONL)   (35 Hz arena)
```

The host and controller share typed event contracts and Zod schemas under `shared/`.
The server validates event payloads, enforces packet/rate limits, and associates
input with the connected socket's player. The current mode catalog enables only
`mega-arena`; external process/game integrations are isolated in `labs/external-games/`.

## Runtime boundaries

- **Host UI:** `apps/host/` presents the lobby, room status, shared arena, session
  recap, and local venue/audience foundations.
- **Phone UI:** `apps/controller/` provides room joining, controller profiles,
  touch/gamepad/keyboard input adapters, PWA shell, and mobile navigation guards.
- **Shared contracts:** `shared/events/`, `shared/schemas/`, `shared/types/`, and
  `shared/relay/` define typed protocol, validation, mode configuration, and relay
  contracts.
- **Application service:** `server/app.ts` composes Express, Socket.IO, HTTP,
  signaling, rooms, sessions, telemetry, stores, and the simulation.
- **Server modules:** `server/rooms/`, `players/`, `sessions/`, `signaling/`,
  `scheduler/`, `security/`, `telemetry/`, and `crews/` isolate responsibilities.
- **Transport:** Socket.IO handles room/control/signaling and the local fallback.
  WebRTC peer support exists; its default ICE server list is empty. Relay/TURN
  integration is an adapter boundary, not a deployed public service.

## Authority and state

The server owns room membership, player identity, accepted input, and simulation
state. The arena tick is configured at 35 Hz. A room supports up to 16 players.
Reconnect tokens and guest identity support recovery without creating duplicate
players. Room state is persisted through the `RoomStore` interface with memory and
SQLite implementations; session and crew foundations remain local to the host.

## Data and privacy

- The default data directory is the application root; `PULSE_DATA_DIR` can relocate
  runtime files. The service writes operational logs, SQLite room data, and a local
  telemetry JSONL log.
- Telemetry event fields are allowlisted. Names, IPs, room codes, and third-party
  analytics identifiers are excluded. The client opt-out prevents events from being
  emitted or persisted.
- No cloud account, public database, or analytics vendor is required for local play.

## Network and deployment boundary

The server binds to `0.0.0.0`. The default HTTP port is `3000`; HTTPS is enabled by
default on `3443` when available. `PORT`, `HTTPS_PORT`, `DISABLE_HTTPS=1`, and
`DEFAULT_PROTOCOL` configure local startup. Check the actual startup output and
Connection Doctor rather than assuming a LAN address or protocol.

The architecture keeps the local LAN path available. Public HTTPS, relay hosting,
TURN credentials, production scaling, and public reachability have not been
verified. See [Onboarding](docs/ONBOARDING.md) and the [roadmap](ROADMAP.md) for
current limitations and next gates.
