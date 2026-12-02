# Workspace-complete phase gate report

Date: 2026-12-02

## Gate decision

**Blocked for release and real-world acceptance claims.** The repository contains
the implementation foundations for Phases 1–6, but the current workspace checks
fail and external user, device, and deployment evidence has not been collected.
“Implemented” below describes repository artifacts only.

## Workspace verification

Each command was run independently so a failure in one check did not hide the
outcome of another:

| Command | Result | Observed outcome |
| --- | --- | --- |
| `npm run typecheck` | **PASS** | TypeScript reports no diagnostics. |
| `npm test -- --maxWorkers=1` | **PASS** | 36 test files passed; 143 tests passed. |
| `npm run test:load` | **PARTIAL / FAILED ASSERTION** | 16/16 clients joined and moved; p95 input-to-snapshot latency measured 228 ms, above the simulated 50 ms target. |
| `npm run build` | **PASS** | Vite client build and server TypeScript compilation succeeded. |

These are observed repository blockers, not evidence that real-world criteria
passed. The earlier Task 9 report records the same categories of blockers.

## Metrics and external evidence

`npx tsx scripts/metrics.ts --input tests/fixtures/telemetry-sample.jsonl`
completed successfully. These values describe the checked-in **two-session
fixture only**; they are synthetic test input, not observed product usage:

| Metric | Fixture output | External/product result |
| --- | ---: | --- |
| Time to first play (median) | 6,000 ms | **NOT-RUN / BLOCKED** — no observed sessions |
| Join success rate | 50.0% | **NOT-RUN / BLOCKED** — no observed sessions |
| Match completion rate | 50.0% | **NOT-RUN / BLOCKED** — no observed sessions |
| Rematches per session | 2.50 | **NOT-RUN / BLOCKED** — no observed sessions |
| North-star rematch-five rate | 50.0% | **NOT-RUN / BLOCKED** — no observed sessions |
| Recorded sessions in fixture | 2 | Not a product-user count |
| Unprompted crew replay | Not measured by this fixture | **NOT-RUN / BLOCKED** — requires an external crew experiment |

Real-device status: **NOT-RUN / UNVERIFIED**. No iPhone Safari or Android Chrome
physical-device matrix was exercised for this report. Public relay/TURN/domain
reachability, real-group preference, venue, streamer, and pricing metrics are
also **NOT-RUN / BLOCKED** pending deployment and human-run experiments.

## Phase status

The six phases below are the product phases numbered 1–6 in `ROADMAP.md`; Phase 0
is the separate baseline/recovery phase. Status describes local implementation
separately from gates that require working checks or outside evidence.

| Phase | Repository status | Verification and remaining gate |
| --- | --- | --- |
| 1. Scope and privacy | **IMPLEMENTED** | Local telemetry and metric tooling exist; fixture values above are not user metrics. Workspace implementation is verified locally; actual usage metrics are **UNVERIFIED / NOT-RUN**. |
| 2. Remote connection | **IMPLEMENTED** | Local signaling/relay foundations exist, including credential validation. Public relay, TURN, domain, and reachability are **UNVERIFIED / NOT-RUN** and deployment is **BLOCKED** pending a provider and credentials. |
| 3. Mobile and input | **IMPLEMENTED** | PWA and input foundations exist. Physical-device install, orientation, browser, and haptic behavior are **UNVERIFIED / NOT-RUN**. |
| 4. Server and persistence | **IMPLEMENTED** | Local modularity and persistence foundations exist. Typecheck, tests, and build pass locally; the simulated 16-client latency assertion remains above target and production/multi-host behavior is **UNVERIFIED**. |
| 5. Flagship game | **IMPLEMENTED** | Mega Arena and bake-off scaffolding exist; no winner is established. The eight-real-group bake-off is **UNVERIFIED / NOT-RUN** and blocked pending participants. |
| 6. Retention and business foundations | **IMPLEMENTED** | Local recap, crew, clip, venue, and entitlement foundations exist. Unprompted crew replay and venue, streamer, and pricing results are **UNVERIFIED / NOT-RUN** and blocked pending external experiments. |

## Next gates

1. Resolve the current typecheck, test, load-test, and build blockers, then rerun
   all four workspace checks.
2. Select and deploy a public relay/TURN configuration before making remote
   availability claims.
3. Run and record the Android Chrome and iPhone Safari device matrix.
4. Conduct the required eight-group bake-off before selecting a flagship winner.
5. Collect consented session and later-week crew-replay observations; run venue,
   streamer, and pricing experiments before reporting those metrics.

## Merge-harden pass (brief `merge-harden-oss-games`, 2026-12-02)

### P1 merge

`party-redesign` now holds both lines of work: the redesign commit, a `--no-ff`
merge of `phase-workspace-complete-2026-12-02`, and a post-merge fix. `main` was
fast-forwarded to it. Local gate after the merge: typecheck PASS, `npm test`
36 files / 144 tests PASS, build PASS, `scripts/check-file-size.ts` exit 0.
Server check: `/join` 200 and `/api/health` 200 JSON over HTTPS.

### P2 load latency: cause read from the code (no load run in this pass)

The user asked for no live load run, so the 228 ms p95 above was not re-measured.

What the code shows:

- Every successful `player:action` (each shot or dash) called `emitRoomUpdated`,
  which broadcasts the full `RoomPublicState` to the host and every phone at once.
  The tick loop did the same whenever `combatChanged` was true. A player below full
  ammo regains one every 600 ms, so with 16 players firing, `combatChanged` is true
  on most ticks, and every shot added another broadcast on top.
- That payload always carried `qrDataUrl`, a base64 PNG of several KB that only
  changes when the join URL changes, so 17 sockets received the same QR image many
  times per second during play.

What changed:

- `server/app.ts`: actions now set `room.publicStateDirty`. The tick loop sends one
  `room:updated` per room per tick when `combatChanged` or the dirty flag is set
  (`emitCombatUpdate`). Lobby and phase changes still use the full `emitRoomUpdated`.
- `server/rooms/RoomManager.ts`: `toPublicState(room, { includeQr: false })` leaves
  out `qrDataUrl` for those combat updates; `ManagedRoom.publicStateDirty` added.
- `shared/types/index.ts`: `RoomPublicState.qrDataUrl` is optional; absent means
  "unchanged".
- `apps/host/src/App.tsx`: the host keeps the previous QR when an update omits it.
- `tests/load/load-16-clients.ts`: prints an extra breakdown line with event-loop
  delay p99/max (`perf_hooks.monitorEventLoopDelay`) and the count of `room:updated`
  that one phone receives during the input phase.

Limit: the load harness sends only `player:input` (no shots), and its players start
at full ammo, so this fix does not explain the 228 ms measured by that harness. The
new breakdown line decides the next step when the user runs `npm run test:load`:
event-loop max over 100 ms means profile it (`node --prof`); srvWait p95 under 35 ms
with high netWait means harness contention (move the clients to a child process);
tickInterval p95 over 40 ms means the tick loop drifts. The threshold stays at 50 ms.

### P3-P8 summary and follow-ups

- Rate limits are per gameplay event over a 5 s window at twice the peak legitimate rate
  (pad_state 600, input 600, action 150, ping_report 20, rtc:ice 100), so gyro plus the
  60 Hz pad stream on the Socket.IO fallback is never dropped and a post-stall TCP burst
  passes; floods stay capped per socket.
- The port-fallback test flake came from binding port 0: a parallel test's outbound
  socket often held `port + 1`. The test now picks a free pair below the ephemeral range.
- P5 (UI smoke tests) was skipped by the user. P6-P8 done; Pixel Wheels fetch verified
  (sha256 OK, exe found). Manual checks are in `docs/TESTING.md`.
- Follow-ups (non-goals here): host launcher UI for library games, relay/TURN deploy, real
  playtests and device matrix, a 16-phone load run on the target PC, Electron packaging of
  the bridges and `games/`, splitting RoomManager/PlayerRegistry/ArenaSimulation/ArenaScene,
  air-fried branch, worktree cleanup.
