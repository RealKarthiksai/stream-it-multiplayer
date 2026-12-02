# Task 4 Report

## Implemented

- Added provider-neutral Zod relay protocol schemas for create, join, host, player, and reconnect messages.
- Added six-character relay room codes using the approved alphabet and an in-memory room registry with TTL, player limits, disconnect slots, and 60-second reconnect expiry.
- Added direct, TURN, and WebSocket signaling adapters. TURN ICE configuration is used only when credentials are supplied; missing credentials omit ICE TURN servers.
- Added host and controller Connection Status components with plain-language checking, direct, relay, and blocked states.
- Added an Advanced/offline LAN toggle in controller settings with a clear HTTP/LAN limitation.
- Removed default host and console certificate QR controls and the accompanying default onboarding self-signed CA setup.
- Added focused relay room and signaling integration tests.

## Verification

- `npx vitest run tests/unit/relayRoom.test.ts` — 6 tests passed.
- `npx vitest run tests/integration/relaySignaling.test.ts` — 4 tests passed after final validation review.
- Combined relay suites — 10 tests passed after final room-code validation review fix.
- The full unit command and typecheck/build were also examined; they expose unrelated baseline inconsistencies from prior frozen-mode work, missing quarantined mode modules, a prior missing CSS import, and existing application type mismatches.

## External gates

- No public relay deployment or public HTTPS domain was configured.
- No TURN provider credentials or public TURN endpoint were supplied.
- No public reachability, physical-device, or venue test was claimed.
