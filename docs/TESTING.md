# Manual test checklist

Run these by hand. Each phase of the `merge-harden-oss-games` brief adds a section.
Unless a step says otherwise, start from a fresh build: `npm run build`, then
`npm start`. The server prints the LAN URLs. HTTPS is on 3443 and HTTP on 3000;
if a port is busy the server binds the next free one and logs `PORT_FALLBACK`.

## P1: Merge of party-redesign and phase-workspace-complete

Related files: `apps/host/src/App.tsx`, `apps/controller/src/App.tsx`,
`apps/controller/src/components/DualSensePad.tsx`,
`apps/host/src/components/ArenaCanvas.tsx`, `shared/design/pocket-era.css`,
`apps/*/src/styles.css`, `server/app.ts`.

- [ ] **Gate.** Run `npm run typecheck && npm test && npm run build && npx tsx scripts/check-file-size.ts`.
  Expected: every command exits 0, and vitest reports 36 files / 144 tests passed.
- [ ] **Server health.** On the host PC, open `https://127.0.0.1:3443/api/health`.
  Expected: JSON with `"ok":true`. From another device it returns 403 (loopback only).
- [ ] **Host console screen.** Open `https://<LAN-IP>:3443/host`.
  Expected: the console screen loads with the Pocket Era light palette (cream shell,
  dark screen) and the redesign doodles, with no console errors. A room is created
  automatically and the join QR shows.
- [ ] **Landing screen.** Open `/host?showcase`.
  Expected: the landing hero with its GSAP animation and the redesign visuals.
- [ ] **Games and room screens.** From the console, open the games list, pick Mega
  Arena and open its room.
  Expected: the spec card shows `ROUNDS` with `<score limit> PTS`, and the room
  code and QR show.
- [ ] **Phone join screen.** Scan the QR, or open `/join/<code>` on a phone.
  Expected: the join screen, nickname input and join button. No loadout picker
  (it was removed in the merge).
- [ ] **Phone waiting screen.** Join with a name.
  Expected: the waiting screen with your name and colour. The host roster shows the player.
- [ ] **Controller screen (Mega Arena).** Start the game from the host.
  Expected: the controls surface (stick plus main/dash buttons) appears. The stick
  moves your player on the host, `main` fires and `s1` dashes, and the left-handed
  and button-size settings (SETTINGS) mirror or scale the controls.
- [ ] **Legacy pad toggle.** Tap TOUCH/CLASSIC in the controller header.
  Expected: the DualSense pad and the classic layout each render and drive the
  player. (Both are removed in P4; this only checks that the merge did not break them.)
- [ ] **Connection status and telemetry.** Turn the phone's Wi-Fi off and on during a match.
  Expected: the status indicator shows the drop and reconnect, and the player
  keeps the same slot and colour.
- [ ] **Branches.** Run `git log --oneline -1 main` and `git log --oneline -1 party-redesign`.
  Expected: the same commit.

## P2: Input latency under load

Related files: `tests/load/load-16-clients.ts`, `server/app.ts`
(`emitRoomUpdated`, `emitCombatUpdate`, `runSimulationTick`, `handlePlayerAction`),
`server/rooms/RoomManager.ts` (`toPublicState`), `shared/types/index.ts`
(`RoomPublicState.qrDataUrl`), `apps/host/src/App.tsx` (`room:updated` handler),
`docs/GATE-REPORT.md`.

- [ ] **16-phone load target.** Run `npm run test:load` three times in a row.
  Expected: every run ends with
  `PASS: 16-client load test succeeded and met p95 < 50ms input-to-snapshot target.`
  Copy the `total:`, `breakdown:` and `eventLoop (input phase):` lines of each run
  into `docs/GATE-REPORT.md` under "P2 load latency".
- [ ] **If a run fails,** read the breakdown lines:
  - `room:updated to one player during input` above 10: the per-tick room broadcast is still too frequent.
  - `eventLoop ... max` above 100 ms: something blocks the loop. Profile with
    `node --prof --import tsx tests/load/load-16-clients.ts`, then
    `node --prof-process isolate-*.log`.
  - `srvWait p95` under 35 ms but total p95 high: harness contention (the 16
    clients share the server's process).
  - `tickInterval p95` above 40 ms: the tick loop drifts.
- [ ] **QR stays during play.** Host a room, join 2+ phones, start a match, and
  fire repeatedly for 30 s.
  Expected: the host's QR (room panel and QR modal) never blanks or flickers. Phone
  HP and ammo readouts update within about one tick of each shot or hit.
- [ ] **Match end.** Play until someone reaches the score limit.
  Expected: every phone switches to the ended phase, and the host shows the winner
  and still shows the QR.

## P3: Security (tokens, CORS, rate limits, LAN-only CA)

Related files: `server/security/tokens.ts`, `server/security/originPolicy.ts`,
`server/security/RateLimiter.ts`, `server/networking/safeHandlers.ts`
(`createSocketRateLimits`, `createSafeOn`), `server/signaling/attachSignaling.ts`,
`server/networking/tlsCertManager.ts`, `server/app.ts` (io options, WebRTC
`onPacket`/`onFrame`), `server/rooms/RoomManager.ts`, `apps/relay/src/signaling.ts`.

- [ ] **Certificates moved out of the repo.** Start the server once.
  Expected: new certificates in `%LOCALAPPDATA%\PulseArena\certs` (Windows) or
  `~/.pulse-arena/certs` (other OS), unless `PULSE_CERT_DIR` is set. The old
  repo `.certs/` folder is no longer used and can be deleted by hand.
- [ ] **LAN-only CA.** Run
  `openssl x509 -in "%LOCALAPPDATA%\PulseArena\certs\pulse-arena-ca.crt" -noout -subject -ext nameConstraints`.
  Expected: the subject ends `CN=Pulse Arena Local Root CA (LAN-only)` and the
  critical name constraints list `IP:10.0.0.0/255.0.0.0`, `IP:172.16.0.0/255.240.0.0`,
  `IP:192.168.0.0/255.255.0.0`, `IP:169.254.0.0/255.255.0.0`, `IP:127.0.0.0/255.0.0.0`,
  `DNS:localhost`, `DNS:local`.
- [ ] **Leaf verifies against the CA.** Run
  `openssl verify -CAfile pulse-arena-ca.crt pulse-arena-server.crt` in that folder.
  Expected: `pulse-arena-server.crt: OK`. `openssl x509 -in pulse-arena-server.crt -noout -ext subjectAltName`
  lists `DNS:localhost`, `IP Address:127.0.0.1` and your private LAN IPv4 addresses,
  and no IPv6 address.
- [ ] **Key file permissions.** Run `icacls "%LOCALAPPDATA%\PulseArena\certs\pulse-arena-ca.key"`
  (and the same for `pulse-arena-server.key`).
  Expected: a single entry, `<your user>:(F)`, and no inherited entries. If the
  server log shows `TLS_KEY_ACL_WARN`, the ACL could not be set; the server still runs.
- [ ] **Re-trust on iOS.** The CA was regenerated, so the old trust no longer
  applies. On the iPhone, remove the old "Pulse Arena Local Root CA" profile
  (Settings > General > VPN & Device Management). Open `https://<LAN-IP>:3443/trust`,
  download the new CA, install the profile, then enable it under Settings > General >
  About > Certificate Trust Settings.
  Expected: `https://<LAN-IP>:3443/join/<code>` opens without a certificate warning.
- [ ] **Re-trust on Android.** Remove the old CA (Settings > Security > Encryption &
  credentials > User credentials). Open `/trust`, download `ca.crt` and install it as
  a CA certificate.
  Expected: Chrome opens `https://<LAN-IP>:3443/join/<code>` with no warning.
- [ ] **CORS: foreign origin refused.** Run
  `curl -sk -o /dev/null -w "%{http_code}\n" -H "Origin: https://evil.example" "https://127.0.0.1:3443/socket.io/?EIO=4&transport=polling"`.
  Expected: `403`.
- [ ] **CORS: own origin allowed.** Run
  `curl -sk -H "Origin: https://127.0.0.1:3443" "https://127.0.0.1:3443/socket.io/?EIO=4&transport=polling"`.
  Expected: HTTP 200 and a body starting `0{"sid"`. The same request without an
  Origin header (Node clients) also returns 200.
- [ ] **CORS: phones over the LAN IP.** Join from a phone at `https://<LAN-IP>:3443/join/<code>`
  and on plain HTTP at `http://<LAN-IP>:3000/join/<code>`.
  Expected: both join and move. Origin and Host match, so the guard allows them.
- [ ] **CORS: extra origins.** Start with `PULSE_ALLOWED_ORIGINS=https://example.test`
  and repeat the curl with `-H "Origin: https://example.test"`.
  Expected: 200. Other foreign origins still get 403.
- [ ] **Rate limit: input flood.** From a Node script, join a room with
  `socket.io-client` and emit `player:input` 300 times within one second.
  Expected: about 120 are applied and the rest are dropped; acked events get
  `{ ok: false, code: 'RATE_LIMITED' }`. Other phones in the room keep moving smoothly.
- [ ] **Rate limit: room and join flood.** From one socket, emit `host:create_room`
  (or `player:join`) 6 times within 10 s.
  Expected: the first 5 succeed, the 6th acks `RATE_LIMITED`. A new socket can still
  create or join straight away (limits are per socket).
- [ ] **Rate limit: normal play is untouched.** Play a full match with 4 phones, both
  over WebRTC and with WebRTC blocked (Socket.IO fallback).
  Expected: no stutter and no `RATE_LIMITED` acks. If gyro steering plus the pad
  stream ever exceeds 120 events/s on the fallback path, inputs will feel sticky;
  report it.
- [ ] **Host reclaim.** Reload the host page during a lobby.
  Expected: the host reclaims the same room (the token compare is now constant-time).
  A `host:reclaim_room` with a wrong `hostToken` is refused.

## P4: God-file split and legacy controller removal

Related files: `server/app.ts` (composition only), `server/http/{routes,httpsSetup}.ts`,
`server/sockets/{context,hostHandlers,consoleHandlers,playerHandlers,rtcHandlers}.ts`,
`server/game/simulationLoop.ts`, `apps/host/src/App.tsx`,
`apps/host/src/hooks/useHostSocket.ts`, `apps/host/src/components/{HostHeader,LobbyPanel,PlayerRoster}.tsx`,
`apps/controller/src/App.tsx`, `apps/controller/src/hooks/{useControllerSocket,useRtcInput}.ts`,
`apps/controller/src/components/{JoinScreen,WaitingScreen}.tsx`,
`apps/controller/src/controls/{ControlsSurface.tsx,profileLoader.ts}`.

- [ ] **Gate.** Run `npm run typecheck && npm test && npm run build && npx tsx scripts/check-file-size.ts`.
  Expected: all exit 0; vitest reports 143 tests (the `isNewControlsEnabled` flag test
  was removed with the flag). `server/app.ts` and both `App.tsx` files no longer appear
  in the check-file-size warnings. Known flake: `multiplayerServer.test.ts > falls back to
  the next free port` sometimes fails when a parallel test holds `port + 1`; rerun.
- [ ] **Server routes unchanged.** `/host`, `/join/<code>`, `/trust`, `/api/tls/status`,
  `/api/tls/ca.crt` and (loopback) `/api/health` all respond as before.
- [ ] **Host screens.** Open `/host`: header nav (CONSOLE HOME, ALL CARDS, ARENA, STAGE),
  SFX toggle, QR toggle, NEW, START, REMATCH, PAUSE and HOME behave as before. Lobby: room
  code, COPY URL, QR, adapter picker + REFRESH, manual IP, HTTPS/HTTP toggle. Roster:
  +AI BOT / -BOT, seat bays with ping, START MATCH. Arena: player strip, canvas, end card.
  Expected: no console errors and no visual change from before the split.
- [ ] **Host keyboard.** In the console view use arrows, Enter and Escape (and Escape in
  play to open the quick menu). Expected: same navigation as before.
- [ ] **Host reload.** Reload `/host` mid-lobby. Expected: the same room is reclaimed.
- [ ] **Phone join and waiting.** Join from a phone. Expected: join screen (no doodle
  cursor), then the waiting screen with your color badge, name and LEAVE ROOM. After a
  match ends, VOTE REMATCH works once.
- [ ] **ControlsSurface pad (only pad now).** Start a match.
  Expected: only the ControlsSurface pad shows (no DualSense pad, no classic joystick, no
  TOUCH/CLASSIC toggle). Stick moves the player. Holding the main button fires
  repeatedly (every 240 ms) until release; the s1 button dashes; a flick gesture dashes.
  Buttons give haptic feedback. SETTINGS, GYRO (on HTTPS), LOCK and LEAVE work.
  When eliminated, the respawn banner shows.
- [ ] **Phone keyboard/gamepad.** On a desktop browser as controller: WASD/arrows move,
  Space/J fires, Shift/K dashes; a connected gamepad drives the pad.
- [ ] **WebRTC path.** The HUD shows `UDP <n>ms` once the data channel opens, and the host
  roster shows the phone's ping in the lobby.
