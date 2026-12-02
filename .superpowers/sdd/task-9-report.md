# Task 9 Report — Documentation and CI

## Implemented

- Added the root roadmap, decisions, and architecture references plus onboarding and
  phone-controller guides. Status labels distinguish implemented work from external
  verification and blocked gates.
- Updated the README to use the consolidated docs as its entry point.
- Archived superseded architecture/controller/game-library docs and earlier plans and
  specs under `docs/archive/`, preserving their history with Git moves. Kept the active
  workspace-complete plan/spec and the existing untracked Task 1 plan untouched.
- Added GitHub Actions checks for optional lint, typecheck, unit tests, integration
  tests, production build, and the file-size warning script on pushes and pull requests.

## Verification

- `npm run typecheck` — **FAIL**, 259 TypeScript diagnostics, mainly stale controller
  profile/mode types and missing legacy mode modules in tests.
- `npm run test` — **FAIL**, 29/41 files passed; 131 tests passed and 4 failed.
  Twelve files failed overall, including suites blocked by missing `server/party/*`
  and quarantined/removed simulation modules. The four assertions are existing
  failures in `arenaSimulation.test.ts`, `consoleShell.test.ts` (two), and
  `roomManager.test.ts`.
- `npm run test:unit` — **FAIL**, 26/32 files passed; 124 tests passed and 4 failed.
- `npm run test:integration` — **FAIL**, 3/9 files passed and 7 tests passed; the
  other six files cannot load `server/party/partyHandlers.js`.
- `npm run build` — **FAIL** before TypeScript compilation because both app stylesheets
  import the absent `shared/design/pocket-era.css`; Vite resolves the path outside this
  worktree to `C:\Users\itz_k\OneDrive\Desktop\shared\design\pocket-era.css`.
- `npx tsx scripts/check-file-size.ts` — **PASS**, exit 0; reported nine source files
  above the 500-line threshold.
- `npm run --if-present lint` — **PASS**, no lint script is configured.
- PyYAML `safe_load` — **PASS**, `.github/workflows/ci.yml` parses.
- Markdown relative-link scan for the updated README and new docs — **PASS**.
- `git diff --check` — **PASS**.

The failing application checks are pre-existing repository blockers and are not caused
by the documentation moves or workflow; CI is configured to expose them rather than
mask them. The task's expected all-green gate is therefore not met.

## Review follow-up

- Updated CI and onboarding requirements to Node 22.13+, because the SQLite store uses
  `node:sqlite` and 22.13 is the first 22.x release that needs no experimental flag.
  Node 22 satisfies Task 9's Node 20+ requirement.
- Prominently documented that `npm run build` is blocked by the unresolved stylesheet
  import and that the dev UI has not been verified under that condition.
- Addressed both Important findings from the final review; no Critical or Minor findings
  were reported. Per the review procedure, no second review was dispatched.
- Reran `npm run test` after the review fixes; the baseline result remains 131 passed /
  4 failed across 41 files.

## Review dispositions

- Physical-device/PWA/haptics and public relay/TURN/venue/business evidence remain
  unverified; no external execution was in scope.
- The reviewer said the existing checks were not rerun; they were run in this task,
  including the full suite before and after the documentation/workflow fix pass.
- Archive safety was checked through Git's preserved rename records; no worktree cleanup
  occurred.
- Updated Markdown links were scanned and CI YAML parsed successfully. Optional lint is
  intentionally a no-op because the package has no lint script.
- Security/performance and general style were not reviewed beyond the small archive-path
  comment update; the task introduced no new app runtime or data-processing code.

## Preserved work

The existing untracked `docs/superpowers/plans/2026-12-02-task-1-plan.md` was left
untouched and excluded from the task commit.
