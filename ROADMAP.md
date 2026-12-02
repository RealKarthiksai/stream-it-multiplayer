# Pulse Arena roadmap

This is the current implementation roadmap. See [Decisions](DECISIONS.md) for
product and engineering constraints, [Architecture](ARCHITECTURE.md) for system
boundaries, [Onboarding](docs/ONBOARDING.md) to run a host, and [Phone](docs/PHONE.md)
for the controller experience.

## Status key

- **implemented** — repository code or local test/support tooling exists.
- **unverified** — implementation exists, but the stated behavior needs external or
  real-device evidence.
- **blocked** — a prerequisite or known repository failure currently prevents
  verification or delivery.

These statuses describe evidence in this repository; they are not deployment or
real-world acceptance claims.

## Phases

| Phase | Scope | Status | Evidence / remaining gate |
| --- | --- | --- | --- |
| 0. Protect and audit | Preserve the baseline, document the audit, check large source files | **implemented** | `docs/RECOVERY.md`, `docs/AUDIT.md`, and `scripts/check-file-size.ts` |
| 1. Scope and privacy | Enable the supported mode explicitly; quarantine external launchers; add local privacy-first telemetry and metrics | **implemented** | Local tooling exists; checked-in fixture metrics are not product usage. Workspace checks are **blocked**; real usage metrics are **unverified/not-run**. See [gate report](docs/GATE-REPORT.md). |
| 2. Remote connection | Add provider-neutral signaling, reconnect, connection status, and LAN fallback | **implemented** | Local relay/signaling foundations exist. Public relay, TURN credentials, domain, and reachability are **unverified/not-run**; deployment is **blocked** pending a provider and credentials. |
| 3. Mobile and input | Add the PWA shell, unified input sources, mobile navigation guards, and landscape controls | **implemented** | Physical-device installation, orientation, haptics, and browser behavior are **unverified/not-run**. |
| 4. Server and persistence | Separate server responsibilities; add room/session storage and protocol safeguards | **implemented** | Local foundations exist, but current typecheck, test, load-test, and build checks are **blocked**; production backup, multi-host operation, and long-duration behavior are **unverified**. |
| 5. Flagship game | Keep Mega Arena as the candidate and provide a repeatable bake-off protocol | **implemented** | Scorecard and playtest protocol exist. The winner and eight-real-group bake-off are **unverified/not-run**, pending participants. |
| 6. Retention and business foundations | Add recaps, crew/session foundations, highlights, cosmetics, and venue/audience hooks | **implemented** | Local foundations and experiment hypotheses exist. Real crew replay, sharing, venue, streamer, and pricing evidence are **unverified/not-run** and require external experiments. |

## Current product boundary

- `mega-arena` is the only enabled mode and remains a candidate, not a proven winner.
- The default application keeps its host-authoritative LAN gameplay path. External
  native game/process launch support is isolated under `labs/external-games/`.
- Relay adapters and signaling contracts are local foundations; no public relay,
  domain, or TURN service is claimed as deployed.
- The application has no verified public-network, physical-device, venue, or
  commercial acceptance evidence.

## Next gates

1. Resolve the current typecheck, test, load-test, and build blockers and rerun
   them; see the [Task 10 gate report](docs/GATE-REPORT.md) for exact outcomes.
2. Deploy and exercise a public relay/TURN configuration before making
   remote-network availability claims.
3. Run and record the Android Chrome and iPhone Safari device matrix.
4. Run the required eight-group bake-off before selecting a flagship winner.
5. Collect real session and later-week crew-replay evidence; keep venue, streamer,
   and pricing hypotheses separate from measured results.

The implementation sequence and original design rationale remain in
`docs/superpowers/plans/2026-12-02-workspace-complete-roadmap.md` and
`docs/superpowers/specs/2026-12-02-workspace-complete-roadmap-design.md`.
