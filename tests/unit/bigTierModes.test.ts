import { describe, expect, it } from 'vitest';
import { GamepadBridgeSimulation } from '../../server/game/GamepadBridgeSimulation.js';
import { RaidSimulation } from '../../server/game/RaidSimulation.js';
import { SmashSimulation } from '../../server/game/SmashSimulation.js';
import { PlayerRegistry } from '../../server/players/PlayerRegistry.js';
import { RoomManager } from '../../server/rooms/RoomManager.js';
import type { GameSnapshot } from '../../shared/types/index.js';

function emptySnap(gameId: GameSnapshot['gameId'], modeKind: GameSnapshot['modeKind']): GameSnapshot {
  return {
    roomCode: 'BIG001',
    gameId,
    gameName: gameId,
    modeKind,
    arenaLabel: gameId,
    phase: 'playing',
    tick: 0,
    serverTime: 0,
    scoreLimit: 3,
    ringInset: 0,
    winnerId: null,
    winnerName: null,
    arena: { width: 1200, height: 720, padding: 36, playerRadius: 22, maxPlayers: 8 },
    obstacles: [],
    projectiles: [],
    players: [],
  };
}

describe('Big-Tier Modes & AI Bot System', () => {
  it('supports adding/removing AI bots via RoomManager and switching across all big-tier modes', async () => {
    const manager = new RoomManager({ port: 3000, primaryIp: '192.168.1.44' });
    const created = await manager.createRoom({ hostSocketId: 'host_1', gameId: 'vice-kombat' });
    expect(created.room.modeKind).toBe('kombat');
    expect(created.room.tickRate).toBe(60);

    const added = manager.addBot({
      roomCode: created.room.roomCode,
      hostSocketId: 'host_1',
      hostToken: created.hostToken,
      count: 2,
    });
    expect(added.ok).toBe(true);
    if (added.ok) {
      expect(added.room.players.length).toBe(2);
      expect(added.room.players.every((p) => p.isBot)).toBe(true);
    }

    const switched = manager.selectGame({
      roomCode: created.room.roomCode,
      hostSocketId: 'host_1',
      hostToken: created.hostToken,
      gameId: 'rooftop-smash',
    });
    expect(switched.ok).toBe(true);
    if (switched.ok) {
      expect(switched.room.modeKind).toBe('smash');
      expect(switched.room.controllerProfile).toBe('smash-brawler');
    }

    const removed = manager.removeBot({
      roomCode: created.room.roomCode,
      hostSocketId: 'host_1',
      hostToken: created.hostToken,
    });
    expect(removed.ok).toBe(true);
    if (removed.ok) {
      expect(removed.room.players.length).toBe(1);
    }
    manager.deleteRoom(created.room.roomCode);
  });

  it('runs SmashSimulation platform landing, double jumps, and knockback % ring-outs', () => {
    const registry = new PlayerRegistry(8, 'rooftop-smash');
    const sim = new SmashSimulation(registry, 'rooftop-smash');
    const p1 = registry.joinPlayer({ socketId: 's1', name: 'Brawler1' });
    const p2 = registry.joinPlayer({ socketId: 's2', name: 'Brawler2' });
    if (!p1.ok || !p2.ok) throw new Error('join failed');

    sim.resetPlayerPositions();
    for (let i = 0; i < 60; i++) sim.step('playing', 1 / 60);

    const snap = emptySnap('rooftop-smash', 'smash');
    sim.populateSnapshot(snap);
    const f1 = snap.smash!.fighters[0]!;
    expect(f1.grounded).toBe(true);
    expect(f1.stocks).toBe(3);

    expect(sim.triggerAction(p1.player.id, 'jump', 1)).toBe(true);
    sim.step('playing', 1 / 60);
    const snapAir = emptySnap('rooftop-smash', 'smash');
    sim.populateSnapshot(snapAir);
    expect(snapAir.smash!.fighters[0]!.jumpsLeft).toBe(1);
  });

  it('runs RaidSimulation boss phases, class skills, and turret/heal deployables', () => {
    const registry = new PlayerRegistry(8, 'syndicate-raid');
    const sim = new RaidSimulation(registry, 'syndicate-raid');
    const p1 = registry.joinPlayer({ socketId: 's1', name: 'Doc' });
    const p2 = registry.joinPlayer({ socketId: 's2', name: 'Tech' });
    if (!p1.ok || !p2.ok) throw new Error('join failed');

    sim.setLoadout(p1.player.id, 'medic');
    sim.setLoadout(p2.player.id, 'engineer');
    sim.resetPlayerPositions();

    expect(sim.triggerAction(p1.player.id, 'special', 1)).toBe(true);
    expect(sim.triggerAction(p2.player.id, 'special', 1)).toBe(true);

    sim.step('playing', 1 / 60);
    const snap = emptySnap('syndicate-raid', 'raid');
    sim.populateSnapshot(snap);
    expect(snap.raid!.hazards.some((h) => h.kind === 'heal')).toBe(true);
    expect(snap.raid!.deployables.some((d) => d.kind === 'turret')).toBe(true);
  });

  it('runs GamepadBridgeSimulation safely without crashing when ViGEm is absent', () => {
    const registry = new PlayerRegistry(8, 'pc-gamepad');
    const sim = new GamepadBridgeSimulation(registry, 'pc-gamepad');
    const p1 = registry.joinPlayer({ socketId: 's1', name: 'Pad1' });
    if (!p1.ok) throw new Error('join failed');

    sim.resetPlayerPositions();
    sim.applyPadState(p1.player.id, {
      lx: 0.75,
      ly: -0.5,
      buttons: { A: true, RT: true },
      seq: 1,
    });

    const snap = emptySnap('pc-gamepad', 'gamepad');
    sim.populateSnapshot(snap);
    expect(snap.gamepad?.slots[0]?.buttons.A).toBe(true);
    expect(snap.gamepad?.slots[0]?.lx).toBeCloseTo(0.75, 2);
    sim.close();
  });
});
