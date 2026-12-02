# Product and engineering decisions

These decisions describe the supported product boundary in this repository.
Historical alternatives are retained under [`docs/archive/`](docs/archive/README.md).

## Current decisions

1. **Keep the host authoritative and preserve LAN play.** Phones send validated
   input intent; the server owns player identity and simulation state. A future
   remote-connection path must not remove the offline/local network fallback.
2. **Ship one enabled candidate.** `mega-arena` is the only mode in
   `shared/config/modes.ts`. It is the current candidate, not a measured winner.
3. **Keep third-party native games out of the default runtime.** Launcher bridges,
   manifests, and related code live in `labs/external-games/` and are unsupported
   as a default product path.
4. **Treat remote transport as an adapter boundary.** Direct/WebRTC, relay, and
   TURN-oriented contracts can be tested locally, but provider deployment and
   public reachability are not assumed. No credentials or paid infrastructure are
   required for local development.
5. **Keep telemetry local and minimal.** The client offers an opt-out; when disabled,
   it emits no event records. Stored events use an allowlist and avoid names, room
   codes, IP addresses, and third-party analytics identifiers. Events are written
   locally, not sent to an analytics vendor.
6. **Use random local identity and explicit persistence boundaries.** Guest/session
   identity is random, and users have a forget-me path. Room persistence is behind
   `RoomStore`; data directories are local to the host unless an operator explicitly
   relocates them.
7. **Prefer capability foundations over unverifiable claims.** Device support,
   public networking, real-group preference, venue fit, and commercial viability
   remain unverified until evidence is collected.
8. **Report repository failures honestly.** Existing test/typecheck/build failures
   are not converted into success claims by adding CI configuration; baseline
   failures must be fixed before CI is green.

## Current gate (2026-12-02)

The workspace-complete gate is **blocked** by the current typecheck, test,
load-test, and build failures documented in [the gate report](docs/GATE-REPORT.md).
The metrics fixture demonstrates local calculations only; no external usage,
device, deployment, crew-replay, venue, streamer, or pricing result was observed.
Those criteria remain **unverified/not-run**, not passed.

## Deliberately not decided

- A public relay/TURN provider, deployment region, or operating budget.
- A winner from the Mega Arena bake-off.
- A business model, price, or venue/streamer strategy.
- Whether a future product release should enable more modes.
