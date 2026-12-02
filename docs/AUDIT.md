# Pulse Arena Phase 0 Audit

Date: 2026-12-02

> Historical baseline snapshot. Subsequent roadmap tasks changed the implementation
> status; use the current [roadmap](../ROADMAP.md), [decisions](../DECISIONS.md), and
> [architecture](../ARCHITECTURE.md) for the present state.

## Scope

This audit covers `anti/`, the active application repository. The initial audit was read-only;
this follow-up records the recovered baseline and test status observed on 2026-12-02. The
roadmap implementation is happening in a separate worktree.

## Repository Baseline

- Main worktree branch: `party-redesign` at `4daa471` (`chore: ignore isolated worktrees`),
  two commits ahead of `origin/party-redesign`.
- The existing `pre-focus-2026-12` tag points to `73db46c`.
- Recovery commit `ec8f532` records the previously dirty redesign state; it was not recreated
  or moved during this follow-up.
- The roadmap worktree is on `phase-workspace-complete-2026-12-02`, starting from `8754198`.
- The main worktree still has uncommitted style/design changes. Those changes are separate
  from the recovery commit and must remain untouched until reviewed.
- Existing worktree:
  - `C:\Users\itz_k\OneDrive\Desktop\Stream-it\anti`
  - `.claude/worktrees/air-fried` at commit `cec3d1c` on branch `air-fried`; it has
    uncommitted Skirmish work.
- Both main and `air-fried` worktrees remain in place. The `air-fried` work has not been
  merged or salvaged into the main branch.

## Test Baseline

The pre-Task-1 ledger recorded 106 passing tests, 4 assertion failures, and 13 suite-load
failures. After adding the focused file-size test, `npm test -- --reporter=dot` reported 107
passing tests and the same 4 assertion failures; 13 of 29 test files failed overall. Tests
referencing removed simulation modules could not load, and the assertion failures were in
`arenaSimulation.test.ts`, `consoleShell.test.ts` (two), and `roomManager.test.ts`.
`ArenaSimulation.ts` also emitted duplicate-member warnings for `triggerAction` and
`eliminatePlayer`. No additional failures were introduced by the file-size checker.

## Findings

### 1. Mode scope

The current branch has only one catalog entry:

- `mega-arena`
- type: `GameId = 'mega-arena'`
- mode kind: `arena`
- controller profile: `arena-shooter`

Evidence: `shared/types/index.ts`.

The worktree also contains deleted files for earlier modes such as Kombat, Smash, Raid,
Blitz, Table, Mole, and Gamepad Bridge. This is consistent with an in-progress mode cut,
but the deletions are uncommitted and must not be treated as final cleanup until reviewed.

### 2. External game manifest

`labs/external-games/games/manifest.json` contains 21 entries:

- 8 entries with `integration_type: external-process`
- 13 reference-only entries
- 8 entries with `integration_status: partial`
- 21 entries with `build_status: not-attempted`

Thus the critique's "21 unbuilt games" is not fully literal: 21 entries exist, but none are
marked as built. The 8 external-process entries are the implemented integration attempt;
13 are reference-only and should not count as product modes.

### 3. External launcher and process bridge

The external launcher was previously wired into the default runtime. Task 2 moved its
manifest, scripts, process adapters, and native bridge into `labs/external-games/`.
That directory is excluded from the default app and desktop package:

- `server/app.ts` has no imports or event handlers for the external launcher
- `labs/external-games/server/library/ExternalProcessAdapter.ts` spawns external processes
- `labs/external-games/server/library/KeyboardBridge.ts` launches the quarantined keyboard bridge
- `labs/external-games/server/library/processTree.ts` contains the PowerShell `Add-Type` Toolhelp implementation
- `labs/external-games/server/bridge/WindowsGamepadBridge.ts` chooses:
  - ViGEmBus for Windows
  - uinput for Linux
  - monitor-only for macOS
- `labs/external-games/scripts/vigem_bridge.py`, `uinput_bridge.py`, and `keyboard_bridge.py`
  provide runtime bridges
- Electron no longer packages `scripts/` as extra resources
- `labs/external-games/games/manifest.json` and `labs/external-games/shared/library/manifest.ts` feed the library
- `labs/external-games/apps/host/components/GamepadBridgeMonitor.tsx` contains the unsupported bridge monitor
- `labs/external-games/apps/controller/GamepadBridgePad.tsx` contains the unsupported bridge controller

ViGEmBus is not present on this machine according to the repository's own planner memory,
and no claim about upstream retirement was verified. The local code can select ViGEmBus,
but the runtime is environment-dependent and is absent here.

### 4. TLS, HTTPS, and WebRTC claims

Verified:

- Default HTTPS is enabled unless `DISABLE_HTTPS=1`.
- The default HTTPS port is 3443.
- `server/networking/tlsCertManager.ts` implements a local Root CA and dynamic LAN IP
  certificates.
- `/trust` and `/api/tls/ca.crt`-related trust flows exist.
- Electron and server startup default to HTTPS with port 3443.
- `server/net/WebRtcPeerManager.ts` creates peers with `iceServers: []`.
- `apps/controller/src/App.tsx` creates an equivalent `RTCPeerConnection` with
  `iceServers: []`.

Verified test occurrences also use `iceServers: []`; they do not establish TURN/STUN
configuration.

This confirms that the self-signed LAN HTTPS flow and empty ICE server configuration are
present. It does not establish that every user sees certificate warnings or that AP isolation
is present in a particular network.

### 5. Controller and control stacks

There are legacy and current-looking control components in the controller:

- `DualSensePad.tsx`
- `labs/external-games/apps/controller/GamepadBridgePad.tsx` (quarantined)
- `VirtualJoystick.tsx`
- `controls/ControlsSurface.tsx`
- `KombatPad.tsx`, `SmashPad.tsx`, `RaidPad.tsx`, `MolePad.tsx`, `TablePad.tsx`,
  `BlitzPad.tsx`

`apps/controller/src/App.tsx` still contains `newControlsEnabled`, defaulting to `false`,
and branches between legacy and new controls.

On the current one-mode branch, not every legacy component is necessarily reachable.
However, no single unified input source has been verified as active across the whole product.
The multiple stacks remain present in source.

### 6. Persistence and accounts

No room database/guest persistence implementation was found in the tracked application
source:

- No SQLite dependency or RoomStore implementation
- No guest UUID persisted in `localStorage` was found
- Room/player reconnect state is held in memory and browser session storage
- The server logger is file/ring-buffer operational logging, not analytics or a metrics store

This finding means refresh restore may exist for reconnect tokens, but durable room/guest
stat persistence does not.

### 7. Telemetry and north-star metrics

No implementation was found for the requested event names:

- `room_created`
- `qr_shown`
- `join_started`
- `join_succeeded`
- `join_failed`
- `controller_ready`
- `match_started`
- `match_ended`
- `rematch_clicked`
- `session_ended`

The existing server logger emits operational categories and metadata, and the load tests
log test output, but no privacy-first event schema or metrics script is present.

### 8. Feature flags

The repository has settings and runtime switches, but no dedicated `modes.config.ts`:

- `newControlsEnabled` is a React state flag in `apps/controller/src/App.tsx`
- Haptics and gyro have runtime settings
- HTTPS and protocol selection use environment variables
- `consoleMode` is room configuration, not a mode feature flag
- The app's game catalog is the effective mode gate

### 9. Largest source files

The largest tracked TypeScript/JavaScript source files reported by
`scripts/check-file-size.ts` are:

| Rank | File | Lines |
| --- | --- | ---: |
| 1 | `server/app.ts` | 1493 |
| 2 | `apps/host/src/App.tsx` | 1425 |
| 3 | `apps/controller/src/App.tsx` | 1276 |
| 4 | `apps/controller/src/components/DualSensePad.tsx` | 1055 |
| 5 | `server/rooms/RoomManager.ts` | 905 |
| 6 | `server/players/PlayerRegistry.ts` | 870 |
| 7 | `server/game/ArenaSimulation.ts` | 688 |
| 8 | `apps/host/src/game/ArenaScene.ts` | 524 |
| 9 | `apps/host/src/components/ConsoleLauncher.tsx` | 521 |
| 10 | `apps/host/src/game/KombatScene.ts` | 516 |

These are the 10 tracked TypeScript/JavaScript files above the 500-line warning threshold.
CSS is intentionally excluded from the checker; the initial audit measured
`apps/controller/src/styles.css` at 2609 lines and `apps/host/src/styles.css` at 2170 lines.
The two God-file candidates are `server/app.ts` and `apps/host/src/App.tsx`;
`apps/controller/src/App.tsx` is a third near-term split target.

### 10. Documentation overlap

At the time of this audit, the repository had competing documentation structures:

- `docs/archive/architecture.md` described a LAN-first architecture and 35 Hz arena server.
- `docs/archive/CONTROLLER.md`
- `docs/archive/GAME_LIBRARY_SPEC.md`
- `README.md`
- `.claude/agent-memory/planner/*`
- `docs/archive/superpowers/specs/*`
- `docs/archive/superpowers/plans/*`
- `ui-design-kit/*.md`

Additional detailed plans cover party redesign, console shell, landscape controller,
Jetpack Skirmish, and game-library expansion. These overlap and can describe modes or
implementation states that the current worktree no longer contains. Task 9 consolidated
the current entry points and archived superseded plans/specs; the active workspace-complete
plan and spec remain under `docs/superpowers/`.

## Dead or Stale Code Indicators

- The current catalog is one mode, while several deleted/legacy mode files remain in the Git
  dirty baseline and docs still reference more than one mode.
- `newControlsEnabled` remains a disabled legacy/current control switch.
- 13 manifest entries are reference-only and 8 external-process entries are partial.
- No files were found that implement the Phase 0 metrics event set.
- No room persistence or guest identity model was found.
- `docs/archive/architecture.md` does not represent the complete current or proposed cloud-relay
  architecture.

## Unmerged Work

The `air-fried` worktree remains active at commit `cec3d1c`, while the main worktree is on
`party-redesign` at `4daa471`. It contains separate in-progress Skirmish changes. The main
worktree also has uncommitted style/design files. Before branch/worktree cleanup:

1. Review `git --no-pager diff` and `git --no-pager diff --stat` for both worktrees.
2. Salvage only needed commits/files into named branches or patches.
3. Remove `.claude/worktrees/air-fried` with Git worktree tooling.
4. Do not delete the worktree contents manually.

## Phase 0 Exit Status

| Requirement | Status | Evidence |
| --- | --- | --- |
| Repository tagged | Done | Existing `pre-focus-2026-12` tag points to `73db46c` |
| External launcher quarantined | Not done | Wired in server, Electron, scripts, UI, and manifest |
| Three-mode configuration | Not done | One catalog mode; no `modes.config.ts` |
| Unified roadmap/decisions/architecture docs | Implemented after this snapshot | See root `ROADMAP.md`, `DECISIONS.md`, and `ARCHITECTURE.md` |
| Privacy-first instrumentation | Not done | No requested event schema or metrics script |
| Opt-out setting | Not done | No corresponding privacy setting found |
| CI lint/typecheck/test | Partial | Package scripts exist; no PR CI workflow was verified. The file-size warning script is now available; the recorded test baseline remains red |

## Recommended Immediate Action

Preserve the remaining dirty `party-redesign` and `air-fried` worktrees while implementing
the roadmap in its isolated worktree. Reconcile or salvage their uncommitted changes only
after a separate review. Choose the one game for the bake-off from repository and playtest
evidence, not from mode count alone.
