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
