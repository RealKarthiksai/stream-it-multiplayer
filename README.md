# PULSE ARENA — Local Multiplayer Game + Smartphone QR Controller (Phase 1)

A local Wi-Fi multiplayer shared-screen arena game where a laptop runs both the authoritative server and the fixed-camera Phaser 3 arena, and up to **16 players** join in seconds through their smartphone web browsers by scanning a QR code — **no native mobile app installation required**.

## Features Implemented (Phase 1)

- **Laptop Host & Shared Arena (`apps/host/`)**:
  - Arcade lobby displaying game title, Create Room button, 6-character room code, scannable LAN QR code, live player roster with assigned colors & online/offline status, and game lifecycle controls (`Start Game`, `Restart`, `End Game`, `Back to Lobby`).
  - Fixed-camera `1200x720` Phaser 3 shared arena showing all players simultaneously with floating name badges, directional facing indicators, movement trails, and strict wall boundaries.
  - Network interface selector + manual IP fallback + LAN troubleshooting guide.
- **Smartphone Web Controller (`apps/controller/`)**:
  - Portrait-first mobile web flow: **Join Screen** -> **Waiting Screen** (assigned color & status) -> **Virtual Joystick Controller**.
  - Pointer-event multitouch-safe virtual analog stick with `touch-action: none` and `overscroll-behavior: none` to prevent accidental page scrolling, plus immediate zero-velocity stop on release, cancel, blur, or tab switch.
  - Session-scoped `reconnectToken` restores the player's identity, color, and arena position on page refresh or temporary Wi-Fi drop without creating duplicate players.
- **Authoritative Local Server (`server/`)**:
  - Express + Socket.IO bound to `0.0.0.0:3000` (configurable via `PORT`).
  - Automatic non-loopback IPv4 LAN interface discovery (never emits `localhost` or `127.0.0.1` in QR URLs).
  - Zod payload validation, server-side speed/boundary clamping, strict socket-to-player input ownership, 16-player capacity cap, and drift-compensated ~35 Hz authoritative simulation tick.
  - Self-hosted fonts, QR generation, and bundled client assets — runs completely locally without cloud dependencies or external internet access once clients load the page.

## Requirements

- **Node.js** 20+ (verified on Node v26.13.1 / npm 11.20.0)
- Laptop and smartphones connected to the **same local Wi-Fi network** (or mobile hotspot)

## Installation & Startup Commands

```bash
# 1. Install dependencies
npm install

# 2. Build frontend (host + controller) and backend TypeScript bundles
npm run build

# 3. Start the production server on 0.0.0.0:3000
npm start
```

For hot-reloading development mode (single server serving Vite middleware + Socket.IO on port 3000):

```bash
npm run dev
```

To use a different port:

```powershell
# Windows PowerShell
$env:PORT=4000; npm start
```

```bash
# macOS / Linux
PORT=4000 npm start
```

## How to Connect Smartphones to the Laptop

1. Ensure the **laptop** and all **smartphones** are on the **exact same Wi-Fi network** (turn off mobile data or VPNs on phones if they interfere with local LAN routing).
2. Run `npm run build && npm start` (or `npm run dev`).
3. Open the host URL printed in the terminal (e.g. `http://192.168.29.158:3000`) in your laptop browser.
4. Confirm the **Host LAN Network Adapter** dropdown in the lobby matches your Wi-Fi IPv4 address (e.g. `192.168.x.x`). If a virtual adapter (WSL, Hyper-V, VPN, Bluetooth) was selected, pick your Wi-Fi adapter or enter the IP manually and click **Use IP**.
5. Have players point their smartphone cameras at the **QR code** on the laptop screen and tap the link (`http://<LAN_IP>:3000/join/<ROOM_CODE>`).
6. Each player enters a nickname and taps **Join Game**.
7. Once players appear in the roster, click **Start Game** (or **Launch Arena**) on the laptop.
8. Players steer their characters using the touch joystick; click **Restart**, **End Game**, or **Back to Lobby** anytime from the top host bar.

### Troubleshooting Phone Connections

- **Phone browser times out / spins indefinitely**:
  - **Windows Firewall**: Ensure Windows Defender Firewall allows inbound TCP traffic on port `3000` (and Node.js) for your **Private** network profile, and ensure your Wi-Fi connection in Windows Settings is marked **Private** (not **Public**).
  - **AP / Client Isolation**: Some public, campus, hotel, or guest Wi-Fi networks block peer-to-peer traffic between devices on the same SSID. Use a home Wi-Fi router or a phone/laptop hotspot without client isolation.
  - **Wrong Adapter Selected**: Check `ipconfig` (Windows) or `ifconfig` (macOS/Linux) and choose your active Wi-Fi `192.168.x.x` / `10.x.x.x` address in the host UI dropdown.

## Testing & Verification Commands

```bash
# TypeScript type-checking
npm run typecheck

# Unit & Socket.IO integration tests
npm test

# Automated 16-client simulated load test + latency benchmark
npm run test:load
```

## Project Structure

```text
├── apps/
│   ├── host/           # Laptop Host UI (React) & Shared Arena (Phaser 3)
│   └── controller/     # Smartphone Web Controller (React + VirtualJoystick)
├── server/
│   ├── rooms/          # RoomManager (6-char codes, host auth, QR refresh)
│   ├── players/        # PlayerRegistry (1-16 slots, colors, reconnect tokens)
│   ├── networking/     # LAN IPv4 discovery, QR generator, structured logger
│   ├── game/           # Authoritative ArenaSimulation
│   ├── app.ts          # Express + Socket.IO server & tick loop
│   └── index.ts        # CLI entrypoint
├── shared/
│   ├── schemas/        # Zod payload validation schemas
│   ├── events/         # Typed Socket.IO event contracts
│   ├── game/           # Shared arena spawn formation math
│   └── types/          # Shared constants & public state types
├── tests/
│   ├── unit/           # Unit tests (schemas, discovery, registry, sim, rooms)
│   ├── integration/    # End-to-end Socket.IO server tests
│   └── load/           # 16-client concurrent load & latency benchmark
└── docs/
    ├── architecture.md # System architecture & Phase 2 extension notes
    └── evidence/       # Screenshots, multi-device recording, server logs
```
