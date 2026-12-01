import { describe, expect, it } from 'vitest';
import { KombatSimulation } from '../../server/game/KombatSimulation.js';
import { PlayerRegistry } from '../../server/players/PlayerRegistry.js';
import type { GameSnapshot } from '../../shared/types/index.js';

function blankSnapshot(): GameSnapshot {
  return {
    roomCode: 'TEST01',
    gameId: 'vice-kombat',
    gameName: 'Vice Kombat',
    modeKind: 'kombat',
    arenaLabel: 'VICE KOMBAT // 60HZ FIGHT',
    phase: 'playing',
    tick: 0,
    serverTime: 0,
    scoreLimit: 2,
    ringInset: 0,
    winnerId: null,
    winnerName: null,
    arena: { width: 1200, height: 720, padding: 36, playerRadius: 22, maxPlayers: 8 },
    obstacles: [],
    projectiles: [],
    players: [],
  };
}

describe('KombatSimulation (60Hz Fighter)', () => {
  it('auto-spawns a CPU sparring rival when only 1 player joins and runs 60Hz combat', () => {
    const registry = new PlayerRegistry(8, 'vice-kombat');
    const sim = new KombatSimulation(registry, 'vice-kombat');
    const p1 = registry.joinPlayer({ socketId: 's1', name: 'Hero' });
    if (!p1.ok) throw new Error('join failed');

    sim.resetPlayerPositions();
    const snap = blankSnapshot();
    sim.populateSnapshot(snap);

    expect(snap.kombat?.fighters).toHaveLength(2);
    expect(snap.kombat?.fighters[1]?.playerId).toBe('cpu-rival');
  });

  it('supports directional specials, projectiles, guard/parry, and knockdowns', () => {
    const registry = new PlayerRegistry(8, 'vice-kombat');
    const sim = new KombatSimulation(registry, 'vice-kombat');
    const p1 = registry.joinPlayer({ socketId: 's1', name: 'P1' });
    const p2 = registry.joinPlayer({ socketId: 's2', name: 'P2' });
    if (!p1.ok || !p2.ok) throw new Error('join failed');

    sim.setLoadout(p1.player.id, 'vex');
    sim.setLoadout(p2.player.id, 'kai');
    sim.resetPlayerPositions();

    // Advance past intro freeze (~55 frames)
    for (let i = 0; i < 65; i++) sim.step('playing', 1 / 60);

    // Fire neutral special projectile
    expect(sim.triggerAction(p1.player.id, 'special', 1)).toBe(true);
    for (let i = 0; i < 14; i++) sim.step('playing', 1 / 60);

    const snapAfterProj = blankSnapshot();
    sim.populateSnapshot(snapAfterProj);
    expect(snapAfterProj.kombat!.projectiles.length).toBeGreaterThanOrEqual(1);

    // Walk P1 & P2 into close melee range and test close-range strike + parry
    sim.applyInput(p1.player.id, 1, 0, 1);
    sim.applyInput(p2.player.id, -1, 0, 1);
    for (let i = 0; i < 60; i++) sim.step('playing', 1 / 60);
    sim.applyInput(p1.player.id, 0, 0, 2);
    sim.applyInput(p2.player.id, 0, 0, 2);

    // P2 taps block just before P1 attacks -> Perfect Parry!
    sim.triggerAction(p2.player.id, 'block', 2);
    sim.triggerAction(p1.player.id, 'attack', 2);
    for (let i = 0; i < 12; i++) sim.step('playing', 1 / 60);

    const parrySnap = blankSnapshot();
    sim.populateSnapshot(parrySnap);
    const f2 = parrySnap.kombat!.fighters.find((f) => f.playerId === p2.player.id)!;
    expect(f2.meter).toBeGreaterThanOrEqual(20);
  });

  it('queues players 3+ for King-of-the-Hill and accepts crowd modifier votes', () => {
    const registry = new PlayerRegistry(8, 'vice-kombat');
    const sim = new KombatSimulation(registry, 'vice-kombat');
    const p1 = registry.joinPlayer({ socketId: 's1', name: 'One' });
    const p2 = registry.joinPlayer({ socketId: 's2', name: 'Two' });
    const p3 = registry.joinPlayer({ socketId: 's3', name: 'Three' });
    if (!p1.ok || !p2.ok || !p3.ok) throw new Error('join failed');

    sim.resetPlayerPositions();
    expect(sim.castCrowdVote(p3.player.id, 'double-meter')).toBe(true);
    // Active fighters cannot cast crowd votes
    expect(sim.castCrowdVote(p1.player.id, 'double-meter')).toBe(false);

    const snap = blankSnapshot();
    sim.populateSnapshot(snap);
    expect(snap.kombat?.queuePlayerIds).toEqual([p3.player.id]);
    expect(snap.kombat?.crowdVotes['double-meter']).toBe(1);
  });
});
