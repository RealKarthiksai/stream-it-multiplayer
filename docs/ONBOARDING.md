# Developer and host onboarding

## Requirements

- Node.js 22.13 or newer and npm. The SQLite room store imports `node:sqlite`;
  Node 22.13 is the first 22.x release where it does not require an experimental flag.
- For a phone session, a laptop and phones that can reach the same local network,
  unless a deployed remote relay is provided separately.

## Install and run locally

```sh
npm ci
npm run dev
```

> **Current verification blocker:** the production build fails because the host and
> controller stylesheets import the missing `shared/design/pocket-era.css`. The
> development server has not been verified to render the UI with that import
> unresolved. Treat the application UI as unverified until the stylesheet path is
> fixed.

Open the host URL printed by the server. Create a room and use its join link or QR
code on a phone. Keep the host process running for the whole session.

The production-style local path is:

```sh
npm ci
npm run build
npm start
```

The server defaults to HTTP port `3000` and HTTPS port `3443`; `PORT` and
`HTTPS_PORT` can override them. HTTPS is enabled by default when configured. Use the
startup URL and the Connection Doctor's result instead of assuming a particular
address. For a local-only HTTP troubleshooting run, set `DISABLE_HTTPS=1` before
starting the server. `PULSE_DATA_DIR` selects the local data directory.

## Joining a room

1. Start the host and create a room.
2. Scan the displayed QR code or open the join URL on the phone.
3. Follow the join screen and use the controller shown for the selected game.
4. If the connection is blocked, confirm both devices can reach the host and check
   the host firewall and Wi-Fi client isolation settings.
5. Use the controller's Advanced/offline LAN option when a relay path is unavailable
   and both devices share a local network.

No public relay deployment or physical-device compatibility is implied by these
instructions. Browser support, certificate behavior, and network policies vary.

## Development checks

```sh
npm run typecheck
npm run test:unit
npm run test:integration
npm run build
npx tsx scripts/check-file-size.ts
```

The repository currently has known baseline typecheck, test, and build failures.
See the [Task 9 verification report](../.superpowers/sdd/task-9-report.md) for the
actual results observed while preparing these docs; do not treat a listed command as
evidence that it passes.
