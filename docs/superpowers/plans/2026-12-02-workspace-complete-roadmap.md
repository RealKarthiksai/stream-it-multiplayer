# Workspace-Complete Pulse Arena Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task.

**Goal:** Complete every repository-implementable part of the approved Phase 0–6 roadmap and report external gates honestly.

**Architecture:** Preserve the current Express/Socket.IO/React/Phaser/Vite/TypeScript application, first protecting the dirty baseline. Add explicit mode and telemetry configuration, quarantine native launch code, introduce relay/persistence interfaces, split server responsibilities behind tests, and build retention foundations around the existing Mega Arena candidate.

**Tech Stack:** Node.js, TypeScript, Express 5, Socket.IO 4, React 19, Phaser 3, Vite 6, Vitest 3, Zod 3, SQLite or Node-compatible persistence, GitHub Actions.

**Spec:** `docs/superpowers/specs/2026-12-02-workspace-complete-roadmap-design.md`

## Global Constraints

- Preserve all existing dirty and unmerged work through recovery commits before destructive cleanup.
- Do not claim public deployment, physical-device, 8-group playtest, venue pilot, or business evidence without external execution.
- Keep offline LAN mode available and make cloud/HTTPS onboarding the future default architecture without removing a working LAN fallback.
- Store no names, IP addresses, emails, or third-party analytics identifiers; use random session and device IDs.
- External native games and process bridges must be excluded from default builds.
- Keep modules near existing responsibilities and split files above 500 lines when touched.
- Use TDD, characterization tests before server refactors, and focused Vitest/Playwright coverage.
- Mark provider-specific relay implementation behind an adapter interface until deployment credentials exist.
- Preserve type safety and existing room behavior.

## Review Focus

- Dirty baseline loss: verify recovery commit and tag do not lose untracked or deleted work.
- Opt-out/privacy: telemetry disabled by the opt-out setting must emit and persist zero event records.
- Invalid network input: malformed, unknown, oversized, or bursty messages must be dropped and counted.
- Disconnected hosts/players: reconnect and room TTL behavior must preserve identity without accepting stale authority.
- Mobile navigation: Leave, popstate guards, 100dvh, touch controls, and edge zones must not cause accidental navigation.
- The implementation owns tests for these conditions in Tasks 1, 3, 4, 5, and 7.

---

### Task 1: Protect the baseline and record the audit

**Files:**
- Modify: `docs/AUDIT.md`
- Create: `docs/RECOVERY.md`
- Create: `scripts/check-file-size.ts`

**Interfaces:**
- Produces: a committed `party-redesign` recovery state and an exact baseline commit/tag record.
- Produces: `checkLargeFiles(root, limit)` exported from `scripts/check-file-size.ts`, returning files above `500` lines.

- [ ] **Step 1: Review dirty and untracked recovery scope**

Run: `git --no-pager status --short && git --no-pager diff --stat && git --no-pager diff --cached --stat`
Expected: output identifies every modified, deleted, and untracked path before the commit.

- [ ] **Step 2: Create the recovery commit**

Run:
```bash
git add -A
git diff --cached --stat
git diff --cached --check
git commit -m "chore: recover party redesign work for phase zero"
```
Expected: commit succeeds and includes the audit and all dirty working files. Do not use `git add -A` if it would include secrets or generated artifacts; verify the staged list first.

- [ ] **Step 3: Create the baseline tag**

Run: `git tag pre-focus-2026-12`
Expected: tag is a named, committed baseline pointer.

- [ ] **Step 4: Write recovery evidence**

In `docs/RECOVERY.md`, record:
- recovery commit hash
- baseline tag
- main worktree branch
- `air-fried` worktree commit and branch
- salvage decisions for the worktree
- any excluded secret or generated paths

- [ ] **Step 5: Add a 500-line file warning script**

Create `scripts/check-file-size.ts` that scans tracked source extensions (`.ts`, `.tsx`, `.js`, `.jsx`, `.cjs`, `.mjs`) excluding `node_modules`, `dist`, `release`, and `.git`. Print a warning per file above 500 lines and exit zero.

- [ ] **Step 6: Verify and commit documentation/tooling**

Run: `npx tsx scripts/check-file-size.ts && git diff --check`
Expected: report is generated and no whitespace errors occur.
Run: `git add docs/RECOVERY.md scripts/check-file-size.ts && git commit -m "docs: record phase zero recovery"`
Expected: commit succeeds.

### Task 2: Quarantine external games and freeze modes

**Files:**
- Create: `shared/config/modes.ts`
- Create: `labs/external-games/README.md`
- Move: `games/manifest.json`
- Move: `scripts/vigem_bridge.py`
- Move: `scripts/uinput_bridge.py`
- Move: `scripts/keyboard_bridge.py`
- Move: `scripts/keyboard_keys.json`
- Move: `server/bridge/WindowsGamepadBridge.ts`
- Move: `server/library/**`
- Modify: `server/app.ts`
- Modify: `electron/main.cjs`
- Modify: `vite.config.ts`
- Test: `tests/unit/modeConfig.test.ts`
- Test: `tests/unit/externalGamesQuarantine.test.ts`

**Interfaces:**
- Produces: `MODE_CONFIG: readonly { id: 'mega-arena'; enabled: true }[]`.
- Produces: `isModeEnabled(gameId: string): boolean`.

- [ ] **Step 1: Write failing mode tests**

In `tests/unit/modeConfig.test.ts`, assert:
- Mega Arena is enabled.
- unknown IDs are disabled.
- only one mode is enabled until the bake-off record changes it.

- [ ] **Step 2: Write failing quarantine tests**

In `tests/unit/externalGamesQuarantine.test.ts`, assert:
- `labs/external-games/games/manifest.json` exists.
- default `server/app.ts` imports contain no `WindowsGamepadBridge`, `ExternalProcessAdapter`, or `processTree`.
- Electron extraResources does not include `scripts/`.

- [ ] **Step 3: Implement `shared/config/modes.ts`**

Export `MODE_CONFIG`, `isModeEnabled`, and `getEnabledModes`, using the Mega Arena catalog entry only.

- [ ] **Step 4: Move the native launch surface**

Move the manifest, bridge, library modules, process-tree code, and Python scripts into `labs/external-games/`. Add `labs/external-games/README.md` stating they are excluded and unsupported from default builds.

- [ ] **Step 5: Remove default external launch wiring**

Remove external imports and startup construction from `server/app.ts`, Electron resources, and UI references. Keep no `Add-Type` call in default runtime paths.

- [ ] **Step 6: Run focused tests and build**

Run: `npm run test:unit -- --run tests/unit/modeConfig.test.ts tests/unit/externalGamesQuarantine.test.ts && npm run typecheck && npm run build`
Expected: PASS; default build contains no external bridge imports or packaged scripts.

- [ ] **Step 7: Commit**

Run: `git add -A && git diff --cached --check && git commit -m "feat: freeze modes and quarantine external games"`

### Task 3: Add privacy-first telemetry and metrics

**Files:**
- Create: `shared/telemetry/events.ts`
- Create: `apps/controller/src/utils/telemetry.ts`
- Create: `apps/host/src/utils/telemetry.ts`
- Create: `server/telemetry/TelemetryStore.ts`
- Create: `scripts/metrics.ts`
- Create: `tests/fixtures/telemetry-sample.jsonl`
- Test: `tests/unit/telemetry.test.ts`
- Test: `tests/unit/metrics.test.ts`
- Modify: `apps/controller/src/App.tsx`
- Modify: `apps/controller/src/components/MobileSettingsModal.tsx`

**Interfaces:**
- Produces: `TelemetryEvent` union for `room_created`, `qr_shown`, `join_started`, `join_succeeded`, `join_failed`, `controller_ready`, `match_started`, `match_ended`, `rematch_clicked`, and `session_ended`.
- Produces: `recordTelemetry(event): void`, `isTelemetryEnabled(): boolean`, `setTelemetryEnabled(enabled): void`.
- Produces: `computeMetrics(events): { timeToFirstPlayMedianMs, joinSuccessRate, matchCompletionRate, rematchesPerSession, northStarRematchFiveRate }`.

- [ ] **Step 1: Add failing event and opt-out tests**

Assert:
- opt-out drops every event.
- anonymous IDs are UUIDs and contain no nickname/IP/name fields.
- join-failed event requires a reason.
- match-ended event requires duration and player count.

- [ ] **Step 2: Add failing metrics tests**

With the sample fixture, assert the exact six metrics:
1. median time from `qr_shown` to `controller_ready`
2. join success rate
3. match completion rate
4. rematch count per session
5. north-star share that finish one match and reach five rematches
6. total recorded sessions

The exact fixture values are recorded in `tests/fixtures/telemetry-sample.jsonl`.

- [ ] **Step 3: Implement event types and local opt-out**

Use `crypto.randomUUID()` where available and sessionStorage fallback. Persist opt-out and `anonymousDeviceId` in localStorage; catch storage exceptions. Emit no IP or nickname fields.

- [ ] **Step 4: Add server event collection**

Expose `TelemetryStore.append(event)` as an append-only local JSONL store and no remote SDK. Do not include Socket.IO metadata beyond the approved telemetry fields.

- [ ] **Step 5: Instrument lifecycle points**

Emit events at room creation, QR display, join start/result, controller ready, match start/end, rematch, and session end.

- [ ] **Step 6: Implement metrics script**

`scripts/metrics.ts` accepts `--input <jsonl>` and prints a compact table for all six metrics.

- [ ] **Step 7: Verify**

Run: `npm run test:unit -- --run tests/unit/telemetry.test.ts tests/unit/metrics.test.ts && npx tsx scripts/metrics.ts --input tests/fixtures/telemetry-sample.jsonl`
Expected: tests pass and all six metrics print.

- [ ] **Step 8: Commit**

### Task 4: Add relay and onboarding contracts

**Files:**
- Create: `apps/relay/src/index.ts`
- Create: `apps/relay/src/rooms.ts`
- Create: `apps/relay/src/signaling.ts`
- Create: `shared/relay/protocol.ts`
- Create: `apps/host/src/components/ConnectionDoctor.tsx`
- Create: `apps/controller/src/components/ConnectionStatus.tsx`
- Modify: `server/net/WebRtcPeerManager.ts`
- Modify: `apps/controller/src/App.tsx`
- Test: `tests/unit/relayRoom.test.ts`
- Test: `tests/integration/relaySignaling.test.ts`

**Interfaces:**
- Produces: `createRoom()`, `hostConnect(roomCode, token)`, `playerConnect(roomCode, reconnectToken)`.
- Produces: `RelayTransport = 'direct' | 'turn' | 'websocket'`.
- Produces: room codes from `ABCDEFGHJKMNPQRSTUVWXYZ23456789`, 6 characters.

- [ ] **Step 1: Add failing room and protocol tests**

Assert:
- room code length and alphabet
- room player limit
- invalid payload drop
- reconnect within 60 seconds restores the slot
- expired reconnect cannot restore

- [ ] **Step 2: Implement provider-neutral relay protocol**

Use Zod schemas for create/join/host/player/reconnect messages and size limits.

- [ ] **Step 3: Implement relay room registry**

Provide in-memory room storage with TTL and max-player limits. Add provider adapter interfaces for later Durable Object or database implementation.

- [ ] **Step 4: Add signaling transport ladder**

Implement direct WebRTC, TURN-capable WebRTC configuration, and WebSocket fallback as separate adapters. A missing TURN credential enters WebSocket fallback; no insecure trust path is added.

- [ ] **Step 5: Add Connection Doctor**

Show only plain-language states: checking, direct available, relay available, and network blocked. Test it with injected probe results.

- [ ] **Step 6: Preserve offline LAN mode**

Add Advanced/offline toggle and clear HTTP/LAN limitations. Self-signed CA setup no longer appears on the default QR route.

- [ ] **Step 7: Verify and commit**

Run: `npm run test:unit -- --run tests/unit/relayRoom.test.ts && npm run test:integration -- --run tests/integration/relaySignaling.test.ts`
Expected: PASS.

### Task 5: Add PWA, mobile guards, and unified input

**Files:**
- Create: `apps/controller/public/manifest.webmanifest`
- Create: `apps/controller/public/sw.js`
- Create: `apps/controller/src/controls/InputSource.ts`
- Create: `apps/controller/src/controls/tactile.ts`
- Modify: `apps/controller/src/App.tsx`
- Modify: `apps/controller/src/styles.css`
- Modify: `apps/controller/src/hooks/usePhoneGuards.ts`
- Test: `tests/unit/inputSource.test.ts`
- Test: `tests/unit/tactile.test.ts`
- Test: `tests/unit/phoneGuards.test.ts`

**Interfaces:**
- Produces: `InputSource.emitIntent(frame): void`.
- Produces: `TouchInputSource`, `GamepadInputSource`, `KeyboardInputSource`.
- Produces: all sources emit `PadIntentFrame` with one type and one sender path.
- Removes `newControlsEnabled` from runtime state.

- [ ] **Step 1: Add failing input and tactile tests**

Assert touch/gamepad/keyboard produce the same frame shape, stale sources stop emitting after release, and haptic fallback never throws on unsupported iOS APIs.

- [ ] **Step 2: Implement unified input source**

Create `InputSource` and adapters. Update `ControlsSurface` and Mega Arena to use it.

- [ ] **Step 3: Add PWA shell**

Add manifest, icons, standalone fallback, and service worker that caches only app shell assets.

- [ ] **Step 4: Add mobile guard behavior**

Use 100dvh, viewport-fit cover, overscroll none, touch-action none, portrait rotation state, 24 dp edge clearance, history guard, and explicit Leave action.

- [ ] **Step 5: Verify and commit**

Run: `npm run test:unit -- --run tests/unit/inputSource.test.ts tests/unit/tactile.test.ts tests/unit/phoneGuards.test.ts && npm run typecheck`
Expected: PASS.

### Task 6: Split server modules and add persistence

**Files:**
- Create: `server/http/createHttpServer.ts`
- Create: `server/signaling/attachSignaling.ts`
- Create: `server/rooms/RoomStore.ts`
- Create: `server/rooms/MemoryRoomStore.ts`
- Create: `server/rooms/SqliteRoomStore.ts`
- Create: `server/sessions/SessionManager.ts`
- Create: `server/scheduler/GameLoopScheduler.ts`
- Create: `server/security/RateLimiter.ts`
- Modify: `server/app.ts`
- Test: `tests/unit/roomStore.test.ts`
- Test: `tests/unit/sessionManager.test.ts`
- Test: `tests/integration/roomReconnect.test.ts`
- Test: `tests/integration/serverBehavior.test.ts`

**Interfaces:**
- Produces: `RoomStore.create/get/update/delete/list`.
- Produces: `SessionManager.issueReconnectToken/restore/expire/forgetGuest`.
- Produces: `GameLoopScheduler.start/stop/setRate`.
- Produces: server module files below 400 lines.

- [ ] **Step 1: Add characterization tests before refactor**

Pin join, reconnect, room rate gates, tick start/stop, rematch, and invalid socket payload behavior.

- [ ] **Step 2: Run characterization suite**

Run: `npm run test:integration -- --run tests/integration/serverBehavior.test.ts tests/integration/roomReconnect.test.ts`
Expected: baseline behavior passes before edits.

- [ ] **Step 3: Implement `RoomStore` and stores**

Add memory and SQLite implementations with TTL of 24 hours after last activity.

- [ ] **Step 4: Implement guest and session identity**

Persist UUID in localStorage with session fallback. Persist nickname/avatar/color. Provide forget-me to wipe local data and server guest records.

- [ ] **Step 5: Split server responsibilities**

Move HTTP setup, signaling attachment, scheduling, rate limiting, telemetry, and protocol validation to focused modules without behavior changes.

- [ ] **Step 6: Add protocol validation and limits**

Validate every incoming message with Zod, drop unknown/invalid/oversized messages, and count/backpressure them.

- [ ] **Step 7: Verify before/after behavior and load**

Run: `npm run test && npm run test:load && npm run build`
Expected: existing tests pass, load test completes, build succeeds.

- [ ] **Step 8: Commit**

### Task 7: Add flagship bake-off kit and polish harness

**Files:**
- Create: `docs/PLAYTESTS.md`
- Create: `docs/PHASE4-BAKEOFF.md`
- Create: `scripts/playtest-scorecard.ts`
- Create: `tests/unit/rematchLoop.test.ts`
- Modify: `server/game/ArenaSimulation.ts`
- Modify: `apps/host/src/game/ArenaScene.ts`
- Modify: `apps/host/src/App.tsx`
- Modify: `apps/controller/src/App.tsx`

**Interfaces:**
- Produces: `computeBakeOffScore(rematch5Rate, firstFunSeconds, phoneNativeValue, participation, clipWorthiness, precisionTolerance, buildCost, uniqueness)`.
- Produces: the highest score wins; ties go to lower median time to first fun.
- Produces: rematch with five-second countdown and spectator/vote participation.

- [ ] **Step 1: Add failing Mega Arena rematch tests**

Assert:
- one-tap rematch opens a five-second countdown.
- any player can vote.
- countdown starts/rematches once at zero.
- spectators retain vote/actions.

- [ ] **Step 2: Add scorecard and facilitator artifacts**

Document 8+ real groups of 3–8, observation protocol, and three post-play questions. Implement a local scorecard printer in `scripts/playtest-scorecard.ts`.

- [ ] **Step 3: Add one-round arc**

Add a 90–150 second round target and 30-second escalation hooks to the existing Mega Arena simulation.

- [ ] **Step 4: Add catch-up and practice behavior**

Add optional mixed-skill comeback bonuses and an initial bot-guided practice round.

- [ ] **Step 5: Add recap hooks**

Emit decisive moment, MVP, and highlights to the recap system without assuming winner selection before real playtest evidence.

- [ ] **Step 6: Verify and commit**

Run: `npm run test:unit -- --run tests/unit/rematchLoop.test.ts && npm run test:load`
Expected: PASS; no 30-minute soak claim until it is run externally and recorded.

### Task 8: Add recap, crews, clips, streamer, and venue foundations

**Files:**
- Create: `server/crews/CrewStore.ts`
- Create: `apps/host/src/components/SessionRecap.tsx`
- Create: `apps/host/src/utils/highlightRecorder.ts`
- Create: `apps/host/src/utils/entitlements.ts`
- Create: `apps/host/src/components/KioskMode.tsx`
- Create: `apps/host/src/components/VenueDashboard.tsx`
- Create: `docs/BUSINESS.md`
- Test: `tests/unit/crewStore.test.ts`
- Test: `tests/unit/highlightExport.test.ts`
- Test: `tests/unit/entitlements.test.ts`

**Interfaces:**
- Produces: crew ID, recurring room link, stats, streak, titles, and pairwise records.
- Produces: `buildRecapCard(canvas, width=1080, height=1920): Blob`.
- Produces: `captureHighlightWindow(stream, durationMs=15000): Promise<Blob>`.
- Produces: cosmetic entitlements only and starter entitlement set.

- [ ] **Step 1: Add failing crew and entitlement tests**

Assert forget-me removes crew guest records; cosmetic entitlements cannot alter gameplay stats; starter items are available; unknown entitlement IDs are ignored.

- [ ] **Step 2: Add session recap**

Show matches, MVP, streak, funniest moment, rivalry, share card, and Play Again.

- [ ] **Step 3: Add highlight recorder**

Capture host canvas through `captureStream`, MediaRecorder, and a 15-second rolling buffer. Export local metadata and a 1080x1920 card with room link.

- [ ] **Step 4: Add crew persistence**

Persist crew links and guest records behind RoomStore-compatible storage with TTL and forget-me support.

- [ ] **Step 5: Add streamer and kiosk foundations**

Add transparent/OBS-friendly host view, audience participation hooks, kick/name filter, cooldown, kiosk reset, attract mode, and venue counters.

- [ ] **Step 6: Add entitlements and business document**

Add starter cosmetic set and no-store entitlement model. In `docs/BUSINESS.md`, list hypotheses, kill criteria, venue/streamer/pricing experiment fields, and actual only observed results.

- [ ] **Step 7: Verify and commit**

Run: `npm run test:unit -- --run tests/unit/crewStore.test.ts tests/unit/highlightExport.test.ts tests/unit/entitlements.test.ts && npm run build`
Expected: PASS.

### Task 9: Consolidate docs and CI

**Files:**
- Create: `ROADMAP.md`
- Create: `DECISIONS.md`
- Create: `ARCHITECTURE.md`
- Create: `docs/ONBOARDING.md`
- Create: `docs/PHONE.md`
- Create: `.github/workflows/ci.yml`
- Move: conflicting docs to `docs/archive/`

**Interfaces:**
- Produces: CI lint, typecheck, unit, integration, build, and file-size warning jobs.
- Produces: one authoritative roadmap and architecture entry point.

- [ ] **Step 1: Archive stale docs**

Move overlapping plans/specs to `docs/archive/` while preserving Git history.

- [ ] **Step 2: Write authoritative docs**

Create ROADMAP, DECISIONS, ARCHITECTURE, ONBOARDING, and PHONE. Record implementation status with `implemented`, `unverified`, or `blocked`.

- [ ] **Step 3: Add CI**

Configure `.github/workflows/ci.yml` to use Node 20+, install dependencies, lint if configured, typecheck, unit/integration tests, build, and run the file-size warning script.

- [ ] **Step 4: Verify and commit**

Run: `npm run typecheck && npm run test && npm run build && npx tsx scripts/check-file-size.ts`
Expected: PASS.

### Task 10: Add final gate report

**Files:**
- Create: `docs/GATE-REPORT.md`
- Modify: `ROADMAP.md`
- Modify: `DECISIONS.md`

**Interfaces:**
- Produces: explicit `implemented`, `unverified`, and `blocked` status for all six phases.
- Produces: measured metrics only from repository-produced evidence.

- [ ] **Step 1: Run workspace verification**

Run: `npm run typecheck && npm run test && npm run test:load && npm run build`
Expected: record exact PASS/FAIL outcomes and no inferred success.

- [ ] **Step 2: Write gate report**

Include join success, time to first play, match completion, rematch rate, north-star metric, unprompted crew replay, and real-device status. Mark all external evidence as blocked or not-run.

- [ ] **Step 3: Update roadmap**

Set phase status and next external experiment gates without marking real-world criteria passed.

- [ ] **Step 4: Final review and commit**

Run: `git diff --check && git --no-pager diff --stat`
Expected: only intended phase changes remain.
Run: `git add -A && git diff --cached --check && git commit -m "docs: report workspace-complete phase gate"`
