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
