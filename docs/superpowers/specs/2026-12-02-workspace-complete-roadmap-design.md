# Workspace-Complete Pulse Arena Roadmap

Date: 2026-12-02

## Intent

Complete every implementation task that can be completed and verified inside this repository,
while preserving external, physical, commercial, and credential-dependent work as explicit
gates rather than pretending it was done.

The result should leave Pulse Arena with:

- a frozen, measurable baseline
- HTTPS/cloud-ready onboarding primitives
- a reliable mobile control experience
- modular server architecture and persistence
- one clearly selected and polished flagship game
- retention, recap, crew, clip, streamer, and venue foundations
- documented next decisions and kill criteria

## Goals

1. Protect all existing user work before broad cleanup.
2. Add a six-metric privacy-first telemetry baseline and dashboard.
3. Introduce mode configuration and reduce the shipped UI to a small set of candidates.
4. Add HTTPS/cloud relay abstractions and preserve an offline LAN mode.
5. Unify controller input sources and improve PWA/mobile behavior.
6. Split the server behind interfaces with characterization tests and room persistence.
7. Select and polish one flagship game using repository evidence and bake-off scaffolding.
8. Add recap, crew, clips, streamer mode, entitlements, and venue mode foundations.
9. Add CI, file-size warnings, and Phase 6 gate reporting.

## Non-Goals

- No claims of real iOS/Android acceptance without device testing.
- No deployment to public infrastructure without credentials and a chosen provider account.
- No 8-real-group playtest conclusion without human participants.
- No venue pilot, streamer recruitment, or commercial transaction without human execution.
- No source rewriting for third-party GPL games.
- No account system or paywall until the product gate passes.

## Anti-Goals

- Do not discard or overwrite the dirty `party-redesign` work or `air-fried` worktree.
- Do not manufacture telemetry, playtest, deployment, or user metrics.
- Do not ship external native games as a default product path.
- Do not introduce a third-party analytics SDK or store PII.
- Do not treat code compilation as the same as real-device reliability.

## Constraints

- Preserve the existing Node/Express/Socket.IO/React/Phaser/Vite/TypeScript architecture.
- Keep default product paths usable on one machine and offline LAN.
- Use no PII and generate only random session/device identifiers.
- Use SQLite or an interface-compatible local store for self-hosted persistence.
- Treat cloud relay deployment as provider-neutral until credentials and deployment topology
  are available.
- Preserve legal and licensing boundaries for manifest entries.

## Approaches Considered

### A. Workspace-complete implementation

Protect work, implement testable code, add provider-neutral relay boundaries, and mark
physical/deployment gates for later execution.

Tradeoff: it cannot supply real-world evidence, but it provides a complete, runnable and
reviewable product foundation.

### B. Stop at the audit

Limit work to Phase 0 discovery.

Tradeoff: safer for the dirty worktree, but it does not fulfill the requested complete
implementation.

### C. Deploy and purchase infrastructure speculatively

Create cloud services and optimize for remote play without knowing the host or account.

Tradeoff: fast remote infrastructure progress, but introduces credentials, ongoing cost,
provider lock-in, and unverified deployment assumptions.

Recommendation: A. It directly fulfills the implementation request while separating
automatable work from work that requires external access and human participation.

## Architecture

### 1. Baseline protection

- Create a `pre-focus-2026-12` tag only after identifying the intended baseline.
- Preserve dirty work by commit or named recovery branch before destructive cleanup.
- Keep the `air-fried` worktree until named salvage decisions are complete.
- Archive but do not modify historical work as part of quarantine.

### 2. Scope and instrumentation

- Add `modes.config.ts` with explicit enabled flags.
- External native launch, manifest, bridge, and process-tree code moves to
  `labs/external-games/` and is excluded from default builds.
- Add privacy-first event types and an append-only local event log.
- Add `scripts/metrics.ts` and opt-out storage.
- Add roadmap, decisions, architecture, onboarding, and playtest documentation.

### 3. Remote connection

- Add a provider-neutral `apps/relay` contract and Durable Object/Fly-style adapter boundary.
- Add room creation, host/player signaling, reconnect, room limits, rate limiting, and status
  reporting.
- Keep WebRTC direct, TURN-capable, and WebSocket relay fields in the protocol.
- Remove certificate/self-signed flows from default onboarding.
- Keep offline LAN mode explicitly behind Advanced settings.
- Add a Connection Doctor that reports plain-language results.

### 4. Mobile and input

- Add PWA manifest and shell-only service worker.
- Keep landscape and normal-tab behavior resilient.
- Preserve explicit Leave navigation and safe edge zones.
- Implement an `InputSource` abstraction with touch, Gamepad API, and keyboard adapters.
- Retain tactile fallbacks and verify iOS support only through recorded real-device tests.

### 5. Server and persistence

- Characterization tests precede server/app.ts refactoring.
- Split HTTP, signaling, rooms, sessions, scheduling, rate limiting, and telemetry under
  existing behavior.
- Add `RoomStore` interface with memory and SQLite implementations.
- Add guest identity, forget-me behavior, and session/crew stats.
- Validate every incoming protocol message and enforce size/backpressure limits.

### 6. Flagship game

- Keep Mega Arena as the first existing implementation candidate.
- Add a bake-off scorecard and survey artifacts.
- Add the hidden-information and king-of-the-hill prototypes only if repository changes can
  isolate them from the flagship.
- The winner is selected through observed data, not hard-coded preference.
- Until a bake-off exists, Mega Arena remains the default candidate and this design must not
  claim a winner.

### 7. Retention and business foundations

- Add session recap and crew storage.
- Add rolling highlight capture with privacy-safe export metadata.
- Add transparent OBS-friendly host mode and audience participation hooks.
- Add entitlements and starter cosmetics without a store or pay-to-win path.
- Add kiosk/venue dashboard foundations.
- Add a kill-criteria and experiment document.

## Verification

- Unit, integration, load, build, and typecheck commands must be runnable.
- Every new module has focused tests covering behavior it introduces.
- CI runs lint/typecheck/tests on pull requests.
- The metrics script accepts a sample log and prints all six required metrics.
- The relay contract has local integration tests; public relay reachability remains unverified
  until deployed.
- Real-device and venue acceptance fields remain in reports with `not-run` or `blocked`.

## External Gates

The following items cannot be completed as factually verified in this workspace:

- public HTTPS domain and cloud relay deployment
- TURN service, budget alarms, and public load testing
- iPhone Safari and Android Chrome physical-device matrix
- 8 real groups for each bake-off candidate
- later-week crew replay evidence
- clip sharing from physical devices
- venue, streamer, and pricing experiments

## Acceptance

The implementation is complete when:

- the repository is in a coherent state and existing work is recoverable
- the default app excludes external native launch dependencies
- the measurable event/metric foundation is present
- mobile and relay abstractions have passing local tests
- server modules and persistence preserve existing behavior
- recap/crew/clip/venue foundations are testable
- CI is configured
- the final gate report distinguishes implemented, unverified, and blocked work
