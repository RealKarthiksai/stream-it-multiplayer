# Pulse Arena

Pulse Arena is a host-authoritative party game for one shared screen. The host PC shows
the arena; every player joins from a phone browser by QR code and uses it as the
controller. The built-in mode is Mega Arena. The host can also launch a free,
open-source PC game (Pixel Wheels) and the phones become its gamepads.

- [Roadmap and status](ROADMAP.md), [decisions](DECISIONS.md), [architecture](ARCHITECTURE.md)
- [Onboarding](docs/ONBOARDING.md), [phone guide](docs/PHONE.md),
  [manual test checklist](docs/TESTING.md), [gate report](docs/GATE-REPORT.md)

## Quick start

Requirements: Node.js 22.13+ (the room store uses `node:sqlite`) and npm.

```sh
npm ci
npm run build
npm start
```

Open `http://localhost:3000/host` on the host PC and create a room. Phones on the same
Wi-Fi scan the QR code or open the printed LAN URL (`https://<LAN-IP>:3443/join/<code>`).
For development with hot reload, run `npm run dev` instead of build and start.

## Ports and environment

| Variable | Default | Effect |
|---|---|---|
| `PORT` | `3000` | HTTP port. The next free port is used if it is busy, unless `STRICT_PORT=1`. |
| `HTTPS_PORT` | `3443` | HTTPS port for phones (needed for motion sensors). |
| `DISABLE_HTTPS` | unset | `1` turns the HTTPS listener off. |
| `DEFAULT_PROTOCOL` | `https` when HTTPS runs | Protocol used in join links and QR codes (`http` or `https`). |
| `PULSE_DATA_DIR` | repo root | Where `rooms/`, `telemetry/` and `games/local.json` are kept. |
| `PULSE_CERT_DIR` | `%LOCALAPPDATA%\PulseArena\certs` (Windows), else `~/.pulse-arena/certs` | Local CA and server certificate. |
| `PULSE_ALLOWED_ORIGINS` | unset | Comma list of extra browser origins allowed to open a socket. Same-host origins are always allowed. |
| `PULSE_EXTERNAL_GAMES` | on | `0` switches the external-games launcher off. |

## HTTPS on phones (one-time trust)

The server creates a local CA that is limited to private LAN addresses
("Pulse Arena Local Root CA (LAN-only)"). Each phone trusts it once:

1. Open `http://<LAN-IP>:3000/trust` on the phone and download the CA certificate
   (also served at `/api/tls/ca.crt`).
2. iOS: install the profile in Settings > General > VPN & Device Management, then turn it
   on in Settings > General > About > Certificate Trust Settings.
   Android: Settings > Security > Encryption & credentials > Install a certificate > CA.
3. Open `https://<LAN-IP>:3443/join/<code>`; there is no warning.

If a phone trusted an older Pulse Arena CA (before the LAN-only CA), remove the old one and
repeat these steps once.

## External games launcher

Phones drive a native PC game through virtual Xbox 360 pads, one per phone, on the same
shared screen. Only free games with redistributable code are listed in
`games/manifest.json`; downloads are pinned by sha256 and never committed.

| Game | Licence | Source | Players | Fetch |
|---|---|---|---|---|
| Pixel Wheels 1.0.1 (top-down kart racing) | GPL-3.0-or-later / Apache-2.0 code, CC BY-SA 4.0 assets | [agateau/pixelwheels](https://github.com/agateau/pixelwheels) | 1-4, one zooming camera | `npm run games:fetch -- pixelwheels` |

Setup on the Windows host PC:

1. Install [ViGEmBus v1.22.0](https://github.com/nefarius/ViGEmBus/releases/tag/v1.22.0)
   and Python 3 with `pip install vgamepad`. Without them the launcher runs in
   monitor-only mode and no pad reaches the game. XInput exposes at most 4 pads.
2. `npm run games:fetch -- pixelwheels` downloads to `games/downloads/` (gitignored), checks
   size and sha256 before extracting, and records the exe in `games/local.json`.
3. If Python is not on PATH, set `"python"` in `games/local.json`
   (see `games/local.example.json`).
4. From the host screen on this PC, the host sends `host:library_launch` with
   `libraryId: "pixelwheels"`. Joined phones switch to a gamepad (stick, A, B, X, Y, START).
   Button mapping lives in `games/pixelwheels/mapping.json`.

## Scripts

| Command | What it does |
|---|---|
| `npm run dev` | Server with Vite dev middleware and reload. |
| `npm run build` | Builds the client (Vite) and the server (tsc) into `dist/`. |
| `npm start` | Runs the built server. |
| `npm run typecheck` | `tsc --noEmit` over apps, server, shared and tests. |
| `npm test` | All vitest tests. |
| `npm run test:unit` / `npm run test:integration` | One test folder. |
| `npm run test:load` | 16 simulated phones; passes when input p95 is under 50 ms. |
| `npm run games:fetch` | Fetches the pinned external games (all, or the ids given after `--`). |
| `npm run desktop:start` / `npm run desktop:pack` | Electron shell, run or packaged. |

The gate used for every change: `npm run typecheck && npm test && npm run build && npx tsx scripts/check-file-size.ts`.
