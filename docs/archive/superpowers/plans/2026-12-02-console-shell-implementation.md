# Pulse Arena Console Shell Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Turn Pulse Arena into a real PS5/Switch-style couch console with an auto-booting TV Game Library launcher, phone-as-a-remote navigation, game launch/pause/exit lifecycle, decoupled player-to-slot + Bench assignment, and persistent per-game controller mappings.

**Architecture:** Server-authoritative `ConsoleState` in `RoomManager` + decoupled `slotIndex` (`0..15` console identity/color) vs `activeSlotIndex` (`0..gameCap-1 | null` simulation seat) in `PlayerRegistry`, exposed cleanly via typed Socket.IO events/Zod schemas so all 8 engines and 2 UI apps stay strictly synced without breaking legacy non-console tests.

**Tech Stack:** TypeScript, Express 5, Socket.IO 4, Zod, React 19, Framer Motion (`motion/react`), Phaser 3.90, Vitest, tsx.

**Spec:** `docs/archive/superpowers/specs/2026-12-02-console-shell-design.md`

## Global Constraints
- Legacy rooms created without `consoleMode: true` preserve strict `maxPlayers` cap and downward `selectGame` rejection so existing tests (`roomManager.test.ts`, `multiplayerServer.test.ts`, `load-16-clients.ts`) pass without relaxed assertions.
- Console rooms support up to `MAX_PLAYERS = 16` simultaneous connected phones regardless of active game capacity (`activeSlotIndex` `0..game.maxPlayers-1` vs `null` Bench).
- All game engines index active seats cleanly inside `0 .. game.maxPlayers - 1` (`activeSlotIndex`), never passing `null` or `>= 16` into spawn points or ViGEm `0..7` slots.
- Pre-match/lobby slot edits only (`phase !== 'playing'`); mid-game QR joiners enter Bench automatically and opening the Quick Menu pauses simulation ticks & timers safely (`INPUT_STALE_MS` protected).
- All phone buttons remain glass-tactile (`triggerTactile`), with zero breaking changes to WebRTC DataChannel binary/JSON packets (`t: 'i' | 'p' | 'a'`).

## Review Focus
- Switching down from 16P (`Hyper Blitz`) to 2P (`Duel 1v1`) with 4 connected phones (2 seated, 2 benched) and back up to 16P (non-manual benchers auto-re-seated, zero disconnects).
- Clicking `"Sit on Bench"` inside a 16-player game (`Hyper Blitz`, `Mega Arena`, `Syndicate Mole`) succeeds via `activeSlotIndex = null` without running out of bench slot indices.
- Leader P1 disconnecting mid-menu or mid-pause automatically transfers Crown to the lowest connected human so controls never lock up.
- Pausing via `console:quick_menu(open=true)` freezes simulation elapsed time and held inputs, then resumes cleanly without instantaneous `INPUT_STALE_MS` zero-out or huge `dtSeconds` jump.
- Customizing per-game controller mappings swaps emitted game actions locally (including `pc-gamepad` button keys and left-handed CSS flip) while syncing readable badges to the TV slot grid.

---

### Task 1: Shared Console, Mapping, Event & Schema Contracts
**Files:**
- Modify: `shared/types/index.ts`, `shared/events/index.ts`, `shared/schemas/index.ts`
- Create: `shared/game/mappings.ts`
- Test: `tests/unit/consoleShell.test.ts` (part 1)

- [ ] Add `ConsoleScreen`, `ConsoleCategory`, `RemotePolicy`, `ConsoleState`, `consoleCategory` on `GAME_CATALOG`, and extend `PlayerPublicState` (`seated`, `activeSlotIndex`, `ready`, `mappingPreset`, `mappingSummary`), `RoomPublicState` (`consoleMode`, `roomCapacity`, `console`), and `GameSnapshot` (`paused`, `console`).
- [ ] Create `shared/game/mappings.ts` with canonical button definitions, action pools, presets, and helper resolution functions (`getDefaultMapping`, `applyButtonRemap`, `formatMappingSummary`, `resolveActionKey`) for every `ControllerProfile`.
- [ ] Add `console:*`, `player:slot_action`, and `player:update_mapping` event types (`shared/events/index.ts`) and Zod schemas (`shared/schemas/index.ts`), plus `consoleMode?: boolean` on `HostCreateRoomSchema` and `allowBench?: boolean` on `HostSelectGameSchema`.
- [ ] Verify `npm run typecheck`.

### Task 2: Decoupled Slot/Bench `PlayerRegistry` & `RoomManager` Console State
**Files:**
- Modify: `server/players/PlayerRegistry.ts`, `server/rooms/RoomManager.ts`, `server/game/*.ts`, `server/app.ts`
- Test: `tests/unit/consoleShell.test.ts`, `tests/integration/consoleShellServer.test.ts`

- [ ] Add `consoleMode`, `seated`, `activeSlotIndex`, `ready`, `manualBench`, `mappingPreset`, `mappingSummary`, and `loadoutsByGame` to `PlayerRegistry`, keeping legacy behavior intact when `consoleMode === false`.
- [ ] Implement slot assignment methods: `claimActiveSlot`, `swapSlots`, `moveToBench`, `setReady`, `setMappingBadge`, `addBotAtSlot`, `reallocateActiveSeats` (human-first allocation + automatic bench/re-seat on game capacity changes), `listActivePlayers`, `getActiveInternal`, and helper `getSimSlotIndex(player)`.
- [ ] Update active simulations (`ArenaSimulation`, `KombatSimulation`, `SmashSimulation`, `RaidSimulation`, `BlitzSimulation`, `TableSimulation`, `MoleSimulation`, `GamepadBridgeSimulation`) to iterate `listActivePlayers()` / `getActiveInternal()` and use `player.activeSlotIndex ?? player.slotIndex` for spawns & ViGEm slot mapping.
- [ ] Add `ConsoleState` management and pause/boot tick freeze in `RoomManager.ts` & `server/app.ts` (`console:navigate`, `console:set_screen`, `console:stage_game`, `console:launch_game` with 1.1s boot or `skipSplash`, `console:quick_menu`, `console:return_home`, `console:rematch`, `console:set_policy`, `console:transfer_leader`, `player:slot_action`, `player:update_mapping`), plus leader failover on disconnect/bench.
- [ ] Write & run unit tests (`tests/unit/consoleShell.test.ts`) + integration test (`tests/integration/consoleShellServer.test.ts`), confirming existing tests pass with zero skips.

### Task 3: Host TV Console Launcher UI & Overlays
**Files:**
- Create: `apps/host/src/components/ConsoleLauncher.tsx`, `apps/host/src/components/ConsoleSlotAssigner.tsx`, `apps/host/src/components/ConsoleOverlay.tsx`
- Modify: `apps/host/src/App.tsx`, `apps/host/src/styles.css`

- [ ] Auto-boot Host TV into active Console Room (`consoleMode: true`) on connect (preserving session reclaim via `HOST_SESSION_KEY` and keeping `LandingHero` accessible via an `ABOUT` pill).
- [ ] Build PS5-style `ConsoleLauncher` featuring Hero Stage banner (backdrop glow, specs, mapped controls strip, seated players summary, P1 launch CTA), Horizontal XMB Game Carousel (`focusedGameId` synced with server + keyboard arrow/Enter/Esc + mouse), Category Filter bar, always-live Corner Quick-Join QR card, and `Controls` / `Settings` tabs.
- [ ] Build `ConsoleSlotAssigner` displaying `P1..P(activeCap)` seats, `READY` & `LEADER 👑` badges, custom mapping badges, `+ AI BOT` buttons, and right-side Bench/Spectator queue rail.
- [ ] Build `ConsoleOverlay` for `launchingGameId` game cartridge boot splash and `console.paused` Control Center pause bar (`Resume`, `Rematch`, `Swap Slots`, `Switch Game / Home`).

### Task 4: Phone Console Remote, Slot Assigner, Per-Game Remapper & In-Game Quick Menu
**Files:**
- Create: `apps/controller/src/hooks/useControllerMapping.ts`, `apps/controller/src/components/ConsoleRemotePad.tsx`, `apps/controller/src/components/SlotAssignerSheet.tsx`, `apps/controller/src/components/ControlsMapperSheet.tsx`, `apps/controller/src/components/ConsoleQuickMenu.tsx`
- Modify: `apps/controller/src/App.tsx`, `apps/controller/src/components/VirtualJoystick.tsx`, `apps/controller/src/components/KombatPad.tsx`, `apps/controller/src/components/SmashPad.tsx`, `apps/controller/src/components/RaidPad.tsx`, `apps/controller/src/components/GamepadBridgePad.tsx`, `apps/controller/src/components/MolePad.tsx`, `apps/controller/src/components/TablePad.tsx`, `apps/controller/src/components/BlitzPad.tsx`, `apps/controller/src/styles.css`

- [ ] Implement `useControllerMapping(gameId, profile, socketEmit)` persisting per-game configs (`presetId`, `bindings`, `stickDeadzone`, `invertY`, `leftHanded`) in `localStorage` and syncing `{ presetName, summary }` on join/game switch/change.
- [ ] Build `ConsoleRemotePad`, `SlotAssignerSheet`, `ControlsMapperSheet` (preset selector + 2-tap swapper + deadzone/invert/lefty sliders), and `ConsoleQuickMenu` (`PS HOME` drawer).
- [ ] Wire custom button mappings, deadzone, invert-Y, left-handed mirror styling, Bench spectator view, and `PS HOME` button across `App.tsx` and all controller pads.

### Task 5: Full End-to-End Verification
- [ ] Run `npm run typecheck`, `npm test`, `npm run build`, and `npm run test:load` after final edit and confirm zero errors, zero skips, and `p95 < 50ms` load latency.
