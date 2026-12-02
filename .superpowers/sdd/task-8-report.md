# Task 8 Report

## Implemented

- Added `CrewStore` persistence behind `RoomStore`, including crew/room links, guest records, stats, streaks, titles, pairwise records, TTL sweeping, and forget-me support.
- Added `SessionRecap` and mounted it in the host match-ended view.
- Added highlight card/metadata utilities and rolling `MediaRecorder` capture foundation.
- Added starter cosmetic entitlements with unknown-ID filtering and no gameplay-stat mutation.
- Added kiosk, venue, audience name filtering, participation cooldown, attract/reset, and venue counter foundations.
- Added `docs/BUSINESS.md` with hypotheses, kill criteria, experiment fields, and explicitly unobserved real-world results.

## Verification

- `npx vitest run tests/unit/crewStore.test.ts tests/unit/highlightExport.test.ts tests/unit/entitlements.test.ts`: PASS (3 files, 4 tests).
- `npm run build`: FAIL before compilation because the existing `apps/host/src/styles.css` imports missing `shared/design/pocket-era.css` (and controller stylesheet has the same unresolved import).
- The broader unit command also exposed pre-existing unrelated failures and missing simulation modules. These are not inferred as Task 8 regressions.

## Commit
