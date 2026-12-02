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
| 1. Scope and privacy | Enable the supported mode explicitly; quarantine external launchers; add local privacy-first telemetry and metrics | **implemented** | `shared/config/modes.ts`, `labs/external-games/`, `shared/telemetry/`, `scripts/metrics.ts` |
| 2. Remote connection | Add provider-neutral signaling, reconnect, connection status, and LAN fallback | **implemented** | Local relay/signaling contracts and tests exist. Public relay, TURN credentials, and public reachability are **unverified**. |
| 3. Mobile and input | Add the PWA shell, unified input sources, mobile navigation guards, and landscape controls | **implemented** | Physical-device installation, orientation, haptics, and browser behavior remain **unverified**. |
| 4. Server and persistence | Separate server responsibilities; add room/session storage and protocol safeguards | **implemented** | Local stores and focused tests exist. Production backup, multi-host operation, and long-duration behavior are **unverified**. |
| 5. Flagship game | Keep Mega Arena as the candidate and provide a repeatable bake-off protocol | **implemented** | Scorecard and playtest protocol exist. Selecting a winner requires at least eight observed groups and is **unverified**. |
| 6. Retention and business foundations | Add recaps, crew/session foundations, highlights, cosmetics, and venue/audience hooks | **implemented** | Local foundations and experiment hypotheses exist. Real crew replay, sharing, venue, streamer, and pricing evidence is **unverified**. |

## Current product boundary

- `mega-arena` is the only enabled mode and remains a candidate, not a proven winner.
- The default application keeps its host-authoritative LAN gameplay path. External
  native game/process launch support is isolated under `labs/external-games/`.
- Relay adapters and signaling contracts are local foundations; no public relay,
  domain, or TURN service is claimed as deployed.
- The application has no verified public-network, physical-device, venue, or
  commercial acceptance evidence.

## Next gates

1. Restore green typecheck, unit, integration, and production build checks; see the
   latest [Task 9 verification report](.superpowers/sdd/task-9-report.md) for the
   observed baseline.
2. Deploy and exercise a public relay/TURN configuration before making remote-network
   availability claims.
3. Run and record the Android Chrome and iPhone Safari device matrix.
4. Run the required real-group bake-off before selecting a flagship winner.
5. Keep real-world retention and business hypotheses separate from measured results.

The implementation sequence and original design rationale remain in
`docs/superpowers/plans/2026-12-02-workspace-complete-roadmap.md` and
`docs/superpowers/specs/2026-12-02-workspace-complete-roadmap-design.md`.
