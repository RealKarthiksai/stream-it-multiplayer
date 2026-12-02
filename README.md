# Pulse Arena

Pulse Arena is a host-authoritative multiplayer game with a shared-screen host
application and browser-based phone controllers. The current enabled candidate is
Mega Arena; public networking and real-device acceptance are not claimed.

## Start here

- [Roadmap and implementation status](ROADMAP.md)
- [Product and engineering decisions](DECISIONS.md)
- [System architecture](ARCHITECTURE.md)
- [Developer and host onboarding](docs/ONBOARDING.md)
- [Phone controller guide](docs/PHONE.md)

## Local development

Requirements: Node.js 22.13+ and npm (`server/rooms/SqliteRoomStore.ts` uses
`node:sqlite`, which is available without an experimental flag starting in Node 22.13).

> **Current verification blocker:** `npm run build` fails because both app
> stylesheets import the missing `shared/design/pocket-era.css`. The development
> server command below has not been verified to render the UI while that import is
> unresolved. See the [Task 9 report](.superpowers/sdd/task-9-report.md).

```sh
npm ci
npm run dev
```

For the production-style local path, run `npm run build` followed by `npm start`.
The server reports the URL and connection status; ports can be configured through
`PORT` and `HTTPS_PORT`. See [Onboarding](docs/ONBOARDING.md) before joining from a
phone.

## Checks

```sh
npm run typecheck
npm run test:unit
npm run test:integration
npm run build
npx tsx scripts/check-file-size.ts
```

Known baseline failures are recorded in
[the Task 9 report](.superpowers/sdd/task-9-report.md). CI runs the same checks, but
its presence does not imply they currently pass.
