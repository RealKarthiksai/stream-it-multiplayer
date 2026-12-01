# Pulse Arena — Phase 1 Architecture

## Overview

Pulse Arena is a LAN-first local multiplayer prototype where a laptop runs both the authoritative game server and the shared-screen Phaser 3 arena, while players join through their mobile web browsers by scanning a dynamically generated QR code.

```text
+----------------------- Laptop (0.0.0.0:3000) -----------------------+
|                                                                      |
|  Express HTTP Server                                                 |
|   ├── /                -> Host React + Phaser 3 App (apps/host)      |
|   ├── /join/:roomCode  -> Mobile Controller App (apps/controller)    |
|   └── /api/*           -> Health, Network Interfaces, Room Lookup    |
|                                                                      |
|  Socket.IO Real-Time Server                                          |
|   ├── RoomManager      -> 6-char room codes, host tokens, QR URLs    |
|   ├── PlayerRegistry   -> 1-16 slots, colors, reconnect tokens       |
|   └── ArenaSimulation  -> Drift-compensated ~35Hz authoritative tick |
+----------------------------------------------------------------------+
         ^                                            ^
         | WebSocket (game:state @ ~35Hz)             | WebSocket (player:input)
         v                                            v
+-----------------+                        +-------------------------+
| Laptop Browser  |                        | Smartphones (1..16)     |
| Fixed 1200x720  |                        | Portrait Web Controller |
| Phaser 3 Arena  |                        | Pointer Virtual Stick   |
+-----------------+                        +-------------------------+
```

## Key Engineering Guarantees

1. **Authoritative Server State**: Phones transmit movement intention vectors (`dx`, `dy`, `seq`, `sentAt`) rather than coordinates. The server validates payloads with Zod, clamps vector magnitude to `<= 1.0`, integrates movement at a consistent simulation rate (`TICK_RATE = 35`), and clamps characters inside arena boundaries (`1200 x 720`, padding `36`, player radius `22`).
2. **Strict Player Ownership**: `player:input` resolves the active player strictly from `socket.id` on the server. A phone cannot manipulate another player's character even by forging event fields.
3. **LAN Discovery & Safe QR Generation**: `server/networking/networkDiscovery.ts` enumerates IPv4 adapters, rejects loopback (`127.0.0.1`) and unspecified (`0.0.0.0`) addresses, ranks private RFC1918 Wi-Fi/Ethernet adapters ahead of virtual/link-local interfaces, and generates offline PNG DataURL QR codes pointing to `http://<LAN_IP>:3000/join/<ROOM_CODE>`.
4. **Reconnection & Disconnect Safety**: Each joined player receives an opaque `reconnectToken` persisted in browser `sessionStorage` scoped to `roomCode`. Refreshing a mobile controller tab or briefly dropping Wi-Fi restores the same player ID, color, and position without creating duplicates. On disconnect, blur, visibility change, or pointer cancellation, velocity resets to zero immediately.
5. **Offline Local Execution**: Fonts (`@fontsource/*`), QR images, React, Phaser 3, and Socket.IO client assets are bundled and served locally by Express with zero external CDN or cloud dependencies.
6. **Extensible Boundaries**: Shared schemas/types (`shared/`), room lifecycle (`server/rooms/`), player identity (`server/players/`), simulation rules (`server/game/`), host rendering (`apps/host/src/game/`), and mobile controller input (`apps/controller/`) are isolated so Phase 2+ mini-games can swap `ArenaSimulation` and `ArenaScene` without rewriting networking or QR room management.
