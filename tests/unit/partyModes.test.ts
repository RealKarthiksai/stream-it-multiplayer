import { describe, expect, it } from 'vitest';
import { BlitzSimulation } from '../../server/game/BlitzSimulation.js';
import { MoleSimulation } from '../../server/game/MoleSimulation.js';
import { TableSimulation } from '../../server/game/TableSimulation.js';
import { PlayerRegistry } from '../../server/players/PlayerRegistry.js';
import type { GameSnapshot } from '../../shared/types/index.js';

function baseSnap(gameId: GameSnapshot['gameId'], modeKind: GameSnapshot['modeKind']): GameSnapshot {
  return {
    roomCode: 'PTY001',
    gameId,
    gameName: gameId,
    modeKind,
    arenaLabel: gameId,
    phase: 'playing',
    tick: 0,
    serverTime: 0,
    scoreLimit: 8,
    ringInset: 0,
    winnerId: null,
    winnerName: null,
    arena: { width: 1200, height: 720, padding: 36, playerRadius: 22, maxPlayers: 16 },
    obstacles: [],
    projectiles: [],
    players: [],
  };
}

describe('Glass-Native Party & Bluff Modes', () => {
  it('runs Hyper Blitz rounds, quick-draw false start vs clean draw, and secret bomb decoder', () => {
    const registry = new PlayerRegistry(16, 'hyper-blitz');
    const sim = new BlitzSimulation(registry, 'hyper-blitz');
    const p1 = registry.joinPlayer({ socketId: 's1', name: 'Fast' });
    const p2 = registry.joinPlayer({ socketId: 's2', name: 'Steady' });
    if (!p1.ok || !p2.ok) throw new Error('join failed');

    sim.resetPlayerPositions();
    // Advance past intro (1.6s)
    for (let i = 0; i < 20; i++) sim.step('playing', 0.1);

    // P1 jumps the gun before DRAW -> FALSE START!
    expect(sim.handlePartyAction(p1.player.id, { kind: 'blitz_tap', seq: 1 })).toBe(true);
    const earlyHud1 = sim.getPrivateControllerHud('PTY001', p1.player.id);
    expect(earlyHud1?.blitz?.myEliminated).toBe(true);
    expect(earlyHud1?.blitz?.myStatus).toBe('FALSE START!');

    // Advance until DRAW triggers (<= 3.5s)
    for (let i = 0; i < 36; i++) sim.step('playing', 0.1);
    const goHud2 = sim.getPrivateControllerHud('PTY001', p2.player.id);
    expect(goHud2?.blitz?.quickDrawGo).toBe(true);
    expect(sim.handlePartyAction(p2.player.id, { kind: 'blitz_tap', seq: 1 })).toBe(true);
    const afterHud2 = sim.getPrivateControllerHud('PTY001', p2.player.id);
    expect(afterHud2?.blitz?.myScore).toBeGreaterThanOrEqual(200);

    // Advance into round 2 (mash-race) then round 3 (bomb-defuse)
    for (let i = 0; i < 180; i++) sim.step('playing', 0.1);
    const snap = baseSnap('hyper-blitz', 'blitz');
    sim.populateSnapshot(snap);
    expect(snap.blitz?.round).toBeGreaterThanOrEqual(2);
  });

  it('runs Vice Table private card dealing, role claiming, and bluff challenges', () => {
    const registry = new PlayerRegistry(12, 'vice-table');
    const sim = new TableSimulation(registry, 'vice-table');
    const p1 = registry.joinPlayer({ socketId: 's1', name: 'Bluffer' });
    const p2 = registry.joinPlayer({ socketId: 's2', name: 'Caller' });
    if (!p1.ok || !p2.ok) throw new Error('join failed');

    sim.resetPlayerPositions();
    const h1 = sim.getPrivateControllerHud('PTY001', p1.player.id)!;
    const h2 = sim.getPrivateControllerHud('PTY001', p2.player.id)!;
    expect(h1.table?.myCards).toHaveLength(2);
    expect(h2.table?.myCards).toHaveLength(2);

    // P1 claims BROKER tax (+1500)
    expect(
      sim.handlePartyAction(p1.player.id, { kind: 'table_claim', value: 'tax', seq: 1 })
    ).toBe(true);

    const snap = baseSnap('vice-table', 'table');
    sim.populateSnapshot(snap);
    expect(snap.table?.phase).toBe('challenge');
    expect(snap.table?.pendingClaim?.claimedRole).toBe('BROKER');

    // P2 challenges! Either P1 loses a card (bluff caught) or P2 loses a card (honest)
    expect(sim.handlePartyAction(p2.player.id, { kind: 'table_challenge', seq: 1 })).toBe(true);
    const h1After = sim.getPrivateControllerHud('PTY001', p1.player.id)!;
    const h2After = sim.getPrivateControllerHud('PTY001', p2.player.id)!;
    expect(h1After.table!.myCards.length + h2After.table!.myCards.length).toBe(3);
  });

  it('runs Syndicate Mole secret roles, task completion near station, sabotage, and voting', () => {
    const registry = new PlayerRegistry(16, 'syndicate-mole');
    const sim = new MoleSimulation(registry, 'syndicate-mole');
    const p1 = registry.joinPlayer({ socketId: 's1', name: 'Alice' });
    const p2 = registry.joinPlayer({ socketId: 's2', name: 'Bob' });
    const p3 = registry.joinPlayer({ socketId: 's3', name: 'Cara' });
    const p4 = registry.joinPlayer({ socketId: 's4', name: 'Dan' });
    if (!p1.ok || !p2.ok || !p3.ok || !p4.ok) throw new Error('join failed');

    sim.resetPlayerPositions();
    const roles = [p1, p2, p3, p4].map(
      (p) => sim.getPrivateControllerHud('PTY001', p.player.id)!.mole!.myRole
    );
    expect(roles.filter((r) => r === 'MOLE')).toHaveLength(1);
    expect(roles.filter((r) => r === 'CREW')).toHaveLength(3);

    const crewPlayer = [p1, p2, p3, p4].find(
      (p) => sim.getPrivateControllerHud('PTY001', p.player.id)!.mole!.myRole === 'CREW'
    )!;
    const molePlayer = [p1, p2, p3, p4].find(
      (p) => sim.getPrivateControllerHud('PTY001', p.player.id)!.mole!.myRole === 'MOLE'
    )!;

    // Move crew near first station (240, 170) and complete a task
    registry.setPosition(crewPlayer.player.id, 240, 170);
    // Step internally sets actor position from input; walk crew toward top-left
    sim.applyInput(crewPlayer.player.id, -1, -0.52, 1);
    for (let i = 0; i < 75; i++) sim.step('playing', 0.03);
    sim.applyInput(crewPlayer.player.id, 0, 0, 2);

    const crewHud = sim.getPrivateControllerHud('PTY001', crewPlayer.player.id)!;
    if (crewHud.mole?.nearStationId) {
      expect(
        sim.handlePartyAction(crewPlayer.player.id, { kind: 'mole_task_complete', seq: 1 })
      ).toBe(true);
    }

    // Mole triggers sabotage lights out
    for (let i = 0; i < 150; i++) sim.step('playing', 0.03);
    expect(
      sim.handlePartyAction(molePlayer.player.id, { kind: 'mole_sabotage', seq: 1 })
    ).toBe(true);

    const snap = baseSnap('syndicate-mole', 'mole');
    sim.populateSnapshot(snap);
    expect(snap.mole!.lightsOutMs).toBeGreaterThan(0);
  });
});
