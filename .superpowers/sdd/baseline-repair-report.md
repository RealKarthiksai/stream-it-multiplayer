# Phase 0 Baseline Repair Report

## Scope

Repaired baseline build, typecheck, and test blockers following the Phase 0 mode quarantine. The active game catalog and user-facing flows now consistently target Mega Arena; external archive work was left untouched.

## Repairs

- Removed dangling party/HUD server integrations, quarantined mode contracts, schemas, controller mappings, and stale catalog branches.
- Kept host and controller paths on the supported arena mode and removed app-only scenes, pads, and tests for quarantined modes.
- Restored `shared/design/pocket-era.css` at the shared import path and corrected the host, controller, and UI-kit stylesheet references.
- Repaired arena simulation and player/crew typing issues exposed by removing quarantined mode hooks.
- Fixed server build typing by using Werift's `RTCIceServer` type and guarding browser telemetry access through `globalThis`.
- Updated tests to cover the supported arena behavior, account for telemetry session parameters in join URLs, and reflect bench behavior for mid-match console joins.

## Verification

- `npm run typecheck` — passed.
- `npm test -- --maxWorkers=1` — passed: 36 test files, 143 tests.
- `npm run build` — passed: Vite client build and server TypeScript compilation.

## Notes

Parallel test runs intermittently timed out in Socket.IO integration tests under worker contention; the final full-suite run passed with one worker. The unrelated untracked plan file was preserved and excluded from the repair commit. Test-generated `rooms/rooms.sqlite` was removed before committing.
