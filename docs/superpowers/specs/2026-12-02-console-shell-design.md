# Pulse Arena — PS5-Style Console Shell Design Spec

**Date:** 2026-12-02  
**Status:** Locked (Builder Review #1–#4 Resolved)

---

## 1. Intent & Why

Pulse Arena already has 11 multi-genre modes, WebRTC UDP input, cross-platform haptics/audio micro-clicks, and Phaser 60Hz rendering, but opening `/` currently behaves like a laptop web dashboard rather than a living-room console. Players have to walk to the laptop mouse to create rooms, browse modes, add bots, start matches, or switch games, while phones wait passively without remote control, per-game remapping, or slot management.

Transforming Pulse Arena into a **Console Shell** modeled on PS5 / Nintendo Switch / AirConsole delivers five connected pillars:
1. **Console Boot & Game Library:** Opening `/` or `/host` boots directly into a persistent Console Session with an always-scannable corner QR pass and a PS5-style horizontal XMB game carousel.
2. **Phone-as-a-Remote Navigation:** Paired smartphones browse the TV launcher, inspect game controls, assign seats/bots, stage & launch games, and summon a mid-game `PS / CONSOLE` pause & switch menu from the couch.
3. **Seamless Game Launching & Return:** Games launch with a clean cartridge splash transition while phones keep their session paired across matches, rematches, and game switches.
4. **Player-to-Slot Assignment & Bench:** Explicit `P1`–`PN` claiming, swapping, benching/spectating (across ALL modes including 16P games), AI bot seat placement, and non-destructive capacity overflow when moving between 16P and 2P/8P games.
5. **Per-Game Controller Mappings:** Named presets (`Standard`, `Tactical`, `Arcade`, `Southpaw`, etc.), 2-tap button remapping, stick deadzone, Y-invert, and left-handed flip saved per `gameId` in `localStorage` and synced as summary badges to the TV UI.

---

## 2. Backed-Up Architecture Rationale (Why These Choices Are Best)

1. **Leader Crown (`Slot 1`) + Toggleable Open Couch (instead of permanently unrestricted phones):**
   - *Reason:* In 6–16 player living-room rooms (party games / KOTH fighting), unrestricted menu navigation causes accidental exits (`Back to Library`) and focus wars when someone palms their screen. Anchoring menu authority to Slot 1 (`P1`, or lowest active connected human on failover) while allowing a 1-tap `remotePolicy: 'open'` toggle gives couch players single-driver discipline by default and instant party sharing when wanted. Meanwhile, non-leaders still control their own **Slot Claim/Bench**, **Loadout**, and **Per-Game Mapping** without interrupting P1.
2. **Pre-Match / Pause-to-Lobby Slot Changes (`1A`) + Mid-Match QR Auto-Bench (instead of mid-round hot-swap):**
   - *Reason:* All 8 game engines (`KombatSimulation`, `SmashSimulation`, `RaidSimulation`, `BlitzSimulation`, `TableSimulation`, `MoleSimulation`, `GamepadBridgeSimulation`, `ArenaSimulation`) snapshot turn orders, round rosters, or virtual controller slots cleanly at match start. Allowing hot-swaps inside an active best-of-3 round or Coup bluff hand forces fragile forfeit/desync edge cases (or 1-player locked states). Locking active seats while `phase === 'playing'`, placing mid-match QR joiners cleanly onto **Bench (Spectator)**, and routing mid-match `"Swap Slots"` cleanly back to the `Slots` screen preserves determinism across all 11 games with zero simulation rewrite risk.
3. **True Server Pause (`2A`) When P1 Opens `PS / CONSOLE` Quick Menu:**
   - *Reason:* Stopping gameplay on a couch while someone fixes controls, switches games, or hands a phone over is mandatory for fairness. In Pulse Arena's centralized simulation loop (`server/app.ts`), skipping `step()` when `console.paused === true` and refreshing `lastStepAtPerf` + connected players' `lastInputReceivedAt` atomically freezes all timers (`Kombat` 99s clock, `Blitz` 6s prompt, `Table` turn clock, `Arena` ring shrink) without false `INPUT_STALE_MS` disconnects on resume.
4. **Decoupled Stable `slotIndex` (`0..15`) + Active `activeSlotIndex` (`0 .. gameCap - 1` or `null`) (`#3`):**
   - *Reason:* Tying bench to `slotIndex >= game.maxPlayers` breaks completely on 16-player modes (`Hyper Blitz`, `Syndicate Mole`, `Mega Arena`, where `maxPlayers === 16` leaves zero bench indices) and causes color lightbars to flicker during transitions. Separating a player's stable Console Seat (`slotIndex: 0..15`, determining `P1..P16` badge & controller LED color) from their staged Game Seat (`activeSlotIndex: 0..gameCap-1 | null`, synced directly to `getSpawnPoint` and ViGEm `0..7` slots) lets **any number of players sit on Bench even in 16P games** while guaranteeing valid indices in all 8 simulations.
5. **Two-Step Staged Game Selection + Per-Game Loadout Persistence (`#4`):**
   - *Reason:* Scrolling `←/→` through the Game Library updates only `console.focusedGameId` (instant hero/banner preview with zero ViGEm subprocess respawn or slot churn). Confirming (`✕ SELECT / STAGE` on `Library`, or automatically if already focused game is staged) runs `RoomManager.selectGame({ allowBench: true })`, stages `room.gameId`, computes `activeSlotIndex` + auto-benched overflow, preserves each player's `loadoutsByGame[gameId]`, and lands cleanly on Ready/Launch (with optional quick 1-tap launch when already staged).

---

## 3. Data Contracts (`shared/`)

### 3.1 Console & Player State (`shared/types/index.ts`)

```ts
export type ConsoleScreen = 'library' | 'slots' | 'controls' | 'settings';
export type ConsoleCategory = 'all' | 'party' | 'action' | 'arcade';
export type RemotePolicy = 'leader' | 'open';

export interface ConsoleState {
  enabled: boolean;
  screen: ConsoleScreen;
  category: ConsoleCategory;
  focusedGameId: GameId;
  leaderPlayerId: string | null;
  remotePolicy: RemotePolicy;
  quickMenuOpen: boolean;
  paused: boolean;
  launchingGameId: GameId | null;
  bootStartedAt: number | null;
}
```

Add `consoleCategory: 'party' | 'action' | 'arcade'` on `GameDefinition`:
- `'party'`: `hyper-blitz`, `vice-table`, `syndicate-mole`
- `'action'`: `vice-kombat`, `rooftop-smash`, `syndicate-raid`, `pc-gamepad`
- `'arcade'`: `duel-1v1`, `quad-clash`, `octo-scramble`, `mega-arena`

Extend `PlayerPublicState`:
- `seated: boolean` — `true` iff occupying an active seat in the staged game (`activeSlotIndex !== null`).
- `activeSlotIndex: number | null` — `0 .. game.maxPlayers - 1` when seated, `null` when on Bench.
- `ready: boolean` — launcher ready indicator.
- `mappingPreset?: string` — active preset label for staged game (e.g. `'Standard'`, `'Tactical Swap'`).
- `mappingSummary?: string` — compact control legend summary (e.g. `'A:Dash • B:Fire'`).

Extend `RoomPublicState`:
- `consoleMode: boolean` — `true` for living-room console rooms (`roomCapacity = MAX_PLAYERS = 16`).
- `roomCapacity: number` — total devices allowed in the room (`16` in `consoleMode`, `game.maxPlayers` in legacy strict rooms).
- `console?: ConsoleState` — present for rooms created with `consoleMode: true` (or all rooms with sensible defaults so TypeScript stays strict).

Extend `GameSnapshot`:
- `paused?: boolean`
- `console?: ConsoleState`

### 3.2 Slot, Bench & Simulation Contracts (`server/`)

1. **Strict Legacy Mode (`consoleMode === false`, default for unit/integration callers omitting `consoleMode`):**
   - Identical behavior to v2 (`maxPlayers` room limit, strict downward `selectGame` rejection without `allowBench: true`), keeping all existing `roomManager.test.ts`, `multiplayerServer.test.ts`, and `load-16-clients.ts` assertions 100% intact.
2. **Console Mode (`consoleMode === true`):**
   - Up to `16` paired sockets stay connected continuously across all 11 games.
   - `slotIndex` (`0..15`) is the player's stable living-room controller ID (`P1`–`P16`) & color lightbar (`PLAYER_PALETTE[slotIndex]`).
   - `activeSlotIndex` (`0 .. game.maxPlayers - 1` or `null`) determines who enters the simulation:
     - When joining in `'lobby'`/`'ended'`: fill lowest free `activeSlotIndex` `< game.maxPlayers` (or `null` Bench if active seats are full).
     - When joining mid-game (`phase === 'playing'`): auto-place onto **Bench** (`activeSlotIndex = null`, `seated = false`) so live games are never corrupted; auto-seat into newly available seats when returning to Home / staging next game.
     - `RoomManager.selectGame({ ..., allowBench: true })` stages `gameId`, allocates `0 .. newMax - 1` cleanly (preferring humans before bots and keeping existing `activeSlotIndex < newMax`), pushes excess into Bench (`manualBench = false`), and auto-promotes non-manual benchers when switching up to higher-cap games (`newMax > oldMax`).
     - `PlayerRegistry` tracks `loadoutsByGame: Partial<Record<GameId, string>>` per player so pre-picked fighters/classes survive game switches, plus `listActivePlayers()` / `getActiveInternal()` used by all 8 simulations with zero `slotIndex` overflow (`sim` reads `player.activeSlotIndex ?? player.slotIndex`).

### 3.3 Console & Mapping Socket Events (`shared/events/index.ts`, `shared/schemas/index.ts`)

- `host:create_room`: accepts optional `consoleMode?: boolean` (`apps/host` sets `true`).
- `host:select_game`: accepts optional `allowBench?: boolean`.
- `console:navigate`: `{ roomCode, dir: 'left' | 'right' | 'up' | 'down' | 'confirm' | 'back' }` — leader (or anyone when `remotePolicy === 'open'`). Moves `focusedGameId`, `category`, `screen`, triggers `confirm` (stage if unfocused game, or launch if already focused/staged!), or `back` (close overlay / back to library).
- `console:set_screen`: `{ roomCode, screen, category?, focusedGameId? }` — leader/host/open sets active TV console drawer (`library`, `slots`, `controls`, `settings`) or filters category.
- `console:stage_game`: `{ roomCode, gameId }` — stages `room.gameId = gameId`, computes seats/bench, moves `console.screen` to `'slots'` (or stays in `'library'` ready to fire).
- `console:launch_game`: `{ roomCode, gameId?, skipSplash?: boolean }` — stages `gameId` if needed, transitions `console.launchingGameId = game.id`, enters `'playing'` (after `1100ms` boot splash or immediately when `skipSplash: true`).
- `console:quick_menu`: `{ roomCode, open: boolean }` — P1/Open toggles mid-game pause & Control Center (`console.quickMenuOpen = open`, `console.paused = open`); resumes cleanly when `open = false`.
- `console:return_home`: `{ roomCode, targetScreen?: ConsoleScreen }` — exits `'playing'` or `'ended'` cleanly back to `'lobby'` (`console.screen = targetScreen ?? 'library'`, `paused = false`, all phones stay connected).
- `console:rematch`: `{ roomCode }` — restarts current game cleanly (`phase = 'playing'`, `paused = false`).
- `console:set_policy`: `{ roomCode, remotePolicy: 'leader' | 'open' }` — Leader or Host toggles couch control lock.
- `console:transfer_leader`: `{ roomCode, targetPlayerId }` — Leader or Host passes Crown (`targetPlayerId` must be a connected human).
- `player:slot_action`: `{ roomCode, action: 'claim' | 'bench' | 'ready' | 'swap' | 'add_bot_slot' | 'remove_slot', targetSlotIndex?: number, targetPlayerId?: string }` — Lobby/ended slot management (or Bench-only toggle on `'lobby'`/`'ended'`; mid-game rejects active seat changes with `'Pause to Slots to change active seats'`).
- `player:update_mapping`: `{ roomCode, gameId, presetName, summary }` — Updates player's mapping badges broadcast in `room:updated`.

---

## 4. Per-Game Controller Mapping Spec (`shared/game/mappings.ts` & `apps/controller/`)

Each `ControllerProfile` defines canonical `ButtonSlotDef[]` (button key, visual symbol, default logical action) and curated `MappingPreset[]`:
- **`arena-shooter`**: Slots `A` (`fire`), `B` (`dash`). Presets: `Standard` (`A:Fire B:Dash`), `Tactical Swap` (`A:Dash B:Fire`), `Precision Stick` (`deadzone: 0.06`).
- **`kombat-fighter`**: 4 Modern slots (`strike`, `heavy`, `special`, `block`) + 6 Pro slots (`lp`, `hp`, `blk`, `lk`, `hk`, `super`). Presets: `Modern Default`, `Bumper Guard`, `Arcade 6-Btn`, `Lefty Layout`.
- **`smash-brawler`**: 6 slots (`shield`, `jump`, `attack`, `smash`, `special`, `dodge`). Presets: `Smash Standard`, `Thumb-Jump`, `Shield-Swap`.
- **`boss-raid`**: 4 slots (`primary`, `skill`, `dodge`, `ultimate`). Presets: `Raid Standard`, `Aggressive Ult`.
- **`pro-gamepad`**: Xbox `A/B/X/Y/LB/RB/LT/RT/BACK/START` remappable outputs + `invertY`, `deadzone`, `fightStickMode`. Presets: `Xbox Default`, `SF6 Modern`, `Tekken 4-Btn`, `Flight Invert`.
- **`blitz-pad` / `table-pad` / `mole-pad`**: `leftHanded` layout flip (`VirtualJoystick` right side vs left side in `MolePad`), `holdPeekGuard` preference for `TablePad`, click SFX toggle.

Mappings persist under `localStorage['pulse-arena:ctrl-map:<gameId>']`, support 2-tap button swap on phone, stick deadzone (`0.06..0.28`), `invertY`, and `leftHanded` CSS/grid inversion across action pads.

---

## 5. UX Screens Overview

### Host TV (`apps/host/`)
- **Auto-boot into Console Library (`/`)**: Socket connects -> checks `HOST_SESSION_KEY` reclaim -> otherwise emits `host:create_room({ consoleMode: true, gameId: 'hyper-blitz' })` immediately with zero mouse click! Showcase `LandingHero` remains accessible via a header `"ABOUT"` pill if opened cleanly.
- **Persistent System Top Bar**: Active Console Mode indicator, Live Player Dock (`P1 👑` .. `PN` + Ready dot + `+Bench` chip), Room Code, Quick QR button, Network/TLS status, SFX toggle.
- **Library XMB Screen**: Full-bleed Hero Stage for `console.focusedGameId` (genre badge, 1–16P cap, Hz badge, **Controls Legend Preview**, Seated vs Ready summary, `"PRESS ✕ ON P1 PHONE"` hint) + horizontal Category Filter & scrollable glowing Game Carousel + always-visible compact Quick-Join QR card in bottom-right corner.
- **Slots Screen**: Visual `P1..P(activeCap)` seat grid showing Player/Bot name, lightbar hex, active mapping badge (`A:Fire B:Dash`), `READY` pill, Leader Crown, + right-hand **BENCH RAIL** showing seated-out phones.
- **Controls Screen**: Live per-game button diagram + all seated players' active preset/remapped summary badges side by side.
- **Boot Splash & Pause Overlay**: `launchingGameId` renders a 1.1s high-contrast cartridge splash over TV before canvas renders; `console.paused && console.quickMenuOpen` renders translucent PS5 Control Center overlay (`Resume`, `Rematch`, `Swap Slots`, `Controls`, `Exit to Home`).

### Controller Phone (`apps/controller/`)
- **In Menu (`lobby` / `ended`)**: Top Identity Strip (`P1 • LEADER 👑` or `P2 • BENCH`), Tab Switcher (**`REMOTE`** | **`SLOTS`** | **`CONTROLS`**):
  - `REMOTE`: Large tactile Cross D-Pad (`↑↓←→`), `✕ LAUNCH` / `STAGE`, `○ BACK`, `△ SLOTS`, `□ CONTROLS`, `+ BOT / - BOT`, `REMATCH` (on ended), and live `"TV Focus: <Game>"` ticker. Non-leaders see P1 control banner + instant access to `SLOTS`, `CONTROLS`, and Game Loadout (`LobbyLoadoutPicker`).
  - `SLOTS`: Tap open seat `P1..PN` to claim, tap `Sit on Bench` to spectate cleanly, Leader sees `Swap / +Bot / -Bot / Pass Crown 👑`.
  - `CONTROLS`: Pick Preset, 2-tap Button Swapper, Stick Deadzone slider, Left-Handed flip, Invert-Y toggle, Click SFX toggle.
- **In Game (`playing`)**: Auto-loads game's tactile pad driven through custom mapping (`useControllerMapping`), or renders **Bench Spectator Card** if `seated === false`, plus header **`PS HOME`** button opening `ConsoleQuickMenu` (`Resume`, `Controls`, `Swap Slots -> Exit to Slots`, `Switch Game / Home Library`).
