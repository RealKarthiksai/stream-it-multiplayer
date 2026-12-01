# Pulse Arena v2 — "Big-Tier" Multi-Genre & Fighting Expansion Plan

**Goal:** Upgrade Pulse Arena from a single 35 Hz top-down shooter into a multi-engine 60 Hz LAN multiplayer arcade supporting a Mortal Kombat–style fighter (`Vice Kombat`), an 8-player Smash-style platform brawler (`Rooftop Smash`), an asymmetric co-op/1v7 Boss Raid (`Syndicate Raid`), a Windows Virtual Xbox/DS4 Gamepad Bridge (`PC Gamepad Bridge`), AI bots for instant solo/small-group play, procedural Web Audio SFX, and adaptive per-game smartphone controllers.

**Architecture:**
- **Shared Contracts (`shared/`):** Extend `GameId`, `GameDefinition` (including `tickRate` and `controllerProfile`), `PlayerActionKind`, `PlayerPublicState`, and `GameSnapshot` with optional mode-specific state slices (`kombat`, `smash`, `raid`, `gamepad`) while preserving full backward compatibility for existing arena modes and tests.
- **Server Engines (`server/game/`, `server/rooms/`, `server/players/`, `server/bridge/`):** Modularize simulation behind a unified `GameSimulation` contract supporting 35 Hz (classic modes) and 60 Hz (fighting, smash, raid, gamepad), AI bot players in `PlayerRegistry`, and an optional Windows `vgamepad`/`ViGEmBus` bridge subprocess (`scripts/vigem_bridge.py`).
- **Host App (`apps/host/`):** Multi-scene Phaser canvas switching cleanly between `ArenaScene`, `KombatScene`, `SmashScene`, and `RaidScene`, plus `GamepadBridgeMonitor`, `SoundEngine` (Web Audio API), and Lobby AI Bot controls.
- **Controller App (`apps/controller/`):** Declarative controller shell rendering `KombatPad` (Modern Controls + Pro 6-Button toggle + interactive Finish Him Fatality prompt + spectator hype/queue), `SmashPad`, `RaidPad` (with class selection), `GamepadBridgePad`, and `VirtualJoystick`.

**Tech Stack:** TypeScript, Express 5, Socket.IO 4, Zod, Phaser 3.90, React 19, Web Audio API, Vitest, optional Python `vgamepad` + `ViGEmBus` on Windows.
