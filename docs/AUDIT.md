# Pulse Arena Phase 0 Audit

Date: 2026-12-02

## Scope

This audit covers `anti/`, the active application repository under the workspace. It is a
read-only audit: no files, branches, tags, worktrees, or runtime configuration were changed.
The workspace itself is not the Git repository; `anti/` is.

## Repository Baseline

- Current branch: `party-redesign`
- HEAD: `73db46c`
- The active worktree is dirty. Git reports substantial in-progress/deleted work, including
  party runtime modules and several game simulations.
- Existing worktree:
  - `C:\Users\itz_k\OneDrive\Desktop\Stream-it\anti`
  - `.claude/worktrees/air-fried` at commit `cec3d1c` on branch `air-fried`
- The branch/worktree state must be preserved. Before Phase 0 edits, create the requested
  `pre-focus-2026-12` tag only after reviewing the dirty baseline and deciding whether the
  tag should point to committed HEAD or whether work should be committed first.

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

`games/manifest.json` contains 21 entries:

- 8 entries with `integration_type: external-process`
- 13 reference-only entries
- 8 entries with `integration_status: partial`
- 21 entries with `build_status: not-attempted`

Thus the critique's "21 unbuilt games" is not fully literal: 21 entries exist, but none are
marked as built. The 8 external-process entries are the implemented integration attempt;
13 are reference-only and should not count as product modes.

### 3. External launcher and process bridge

The external launcher is wired into the default runtime, not merely quarantined:

- `server/app.ts` imports `GamepadBridgeSimulation` and `getBridgeCapabilitySummary`
- `server/app.ts` constructs bridge simulations for PC/virtual-controller rooms
- `server/rooms/RoomManager.ts` constructs simulations
- `server/library/ExternalProcessAdapter.ts` spawns external processes
- `server/library/KeyboardBridge.ts` launches `scripts/keyboard_bridge.py`
- `server/library/processTree.ts` contains a PowerShell `Add-Type` Toolhelp implementation
- `server/bridge/WindowsGamepadBridge.ts` chooses:
  - ViGEmBus for Windows
  - uinput for Linux
  - monitor-only for macOS
- `scripts/vigem_bridge.py`, `scripts/uinput_bridge.py`, and `scripts/keyboard_bridge.py`
  provide runtime bridges
- `electron/main.cjs` packages `scripts/` as extra resources
- `games/manifest.json` and `shared/library/manifest.ts` feed the library
- `apps/host/src/components/GamepadBridgeMonitor.tsx` exposes bridge status
- `apps/controller/src/components/GamepadBridgePad.tsx` supplies a bridge controller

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
- `GamepadBridgePad.tsx`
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

The ten largest tracked source files by line count are:

| Rank | File | Lines |
| --- | --- | ---: |
| 1 | `apps/controller/src/styles.css` | 2609 |
| 2 | `apps/host/src/styles.css` | 2170 |
| 3 | `server/app.ts` | 1493 |
| 4 | `apps/host/src/App.tsx` | 1425 |
| 5 | `apps/controller/src/App.tsx` | 1276 |
| 6 | `apps/controller/src/components/DualSensePad.tsx` | 1055 |
| 7 | `server/rooms/RoomManager.ts` | 905 |
| 8 | `server/players/PlayerRegistry.ts` | 870 |
| 9 | `server/game/ArenaSimulation.ts` | 526 |
| 10 | `apps/host/src/game/ArenaScene.ts` | 524 |

There are 9 source files above the proposed 500-line warning threshold, excluding the CSS
threshold decision. The two God-file candidates are `server/app.ts` and
`apps/host/src/App.tsx`; `apps/controller/src/App.tsx` is a third near-term split target.

### 10. Documentation overlap

The repository has two competing documentation structures:

- `docs/architecture.md` describes a LAN-first architecture and 35 Hz arena server.
- `docs/CONTROLLER.md`
- `docs/GAME_LIBRARY_SPEC.md`
- `README.md`
- `.claude/agent-memory/planner/*`
- `docs/superpowers/specs/*`
- `docs/superpowers/plans/*`
- `ui-design-kit/*.md`

Additional detailed plans cover party redesign, console shell, landscape controller,
Jetpack Skirmish, and game-library expansion. These overlap and can describe modes or
implementation states that the current worktree no longer contains.

## Dead or Stale Code Indicators

- The current catalog is one mode, while several deleted/legacy mode files remain in the Git
  dirty baseline and docs still reference more than one mode.
- `newControlsEnabled` remains a disabled legacy/current control switch.
- 13 manifest entries are reference-only and 8 external-process entries are partial.
- No files were found that implement the Phase 0 metrics event set.
- No room persistence or guest identity model was found.
- `docs/architecture.md` does not represent the complete current or proposed cloud-relay
  architecture.

## Unmerged Work

The `air-fried` worktree is active at commit `cec3d1c`, while the main worktree is on
`party-redesign` at `73db46c`. It contains separate dependencies and application copies,
including evidence media and bridge scripts. Before branch/worktree cleanup:

1. Review `git --no-pager diff` and `git --no-pager diff --stat` for both worktrees.
2. Salvage only needed commits/files into named branches or patches.
3. Remove `.claude/worktrees/air-fried` with Git worktree tooling.
4. Do not delete the worktree contents manually.

## Phase 0 Exit Status

| Requirement | Status | Evidence |
| --- | --- | --- |
| Repository tagged | Not done | Audit-only pass; dirty baseline needs a tag decision |
| External launcher quarantined | Not done | Wired in server, Electron, scripts, UI, and manifest |
| Three-mode configuration | Not done | One catalog mode; no `modes.config.ts` |
| Unified roadmap/decisions/architecture docs | Not done | Overlapping and stale docs remain |
| Privacy-first instrumentation | Not done | No requested event schema or metrics script |
| Opt-out setting | Not done | No corresponding privacy setting found |
| CI lint/typecheck/test | Partial | Package scripts exist, but no PR CI workflow or file-size warning audit was verified |

## Recommended Immediate Action

Before any Phase 0 implementation, reconcile the dirty `party-redesign` worktree and the
`air-fried` worktree. Do not build on the top of uncommitted deletions or archive files until
the branch baseline is explicit. Then choose the one game for the bake-off from the remaining
code and telemetry evidence, not from mode count alone.
