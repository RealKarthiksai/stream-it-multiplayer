import { describe, expect, it } from 'vitest';
import { PlayerRegistry } from '../../server/players/PlayerRegistry.js';
import { ArenaSimulation } from '../../server/game/ArenaSimulation.js';
import {
  ARENA_HEIGHT,
  ARENA_PADDING,
  ARENA_WIDTH,
  PLAYER_RADIUS,
  PLAYER_SPEED,
} from '../../shared/types/index.js';

describe('ArenaSimulation', () => {
  it('moves only the targeted player independently and normalizes excessive input vectors', () => {
    const registry = new PlayerRegistry();
    const sim = new ArenaSimulation(registry);

    const p1 = registry.joinPlayer({ socketId: 's1', name: 'One' });
    const p2 = registry.joinPlayer({ socketId: 's2', name: 'Two' });
    if (!p1.ok || !p2.ok) throw new Error('join failed');

    sim.resetPlayerPositions();
    const initialP1 = { x: p1.player.x, y: p1.player.y };
    const initialP2 = { x: p2.player.x, y: p2.player.y };

    // Cheat attempt: dx = 50 should be clamped/normalized to unit speed
    sim.applyInput(p1.player.id, 50, 0, 1, Date.now());
    sim.step('playing', 0.5);

    const afterP1 = registry.getPlayerById(p1.player.id)!;
    const afterP2 = registry.getPlayerById(p2.player.id)!;

    expect(afterP1.x).toBeCloseTo(initialP1.x + PLAYER_SPEED * 0.5, 1);
    expect(afterP1.y).toBeCloseTo(initialP1.y, 1);
    expect(afterP2.x).toBe(initialP2.x);
    expect(afterP2.y).toBe(initialP2.y);
  });

  it('stops movement immediately when input returns to (0, 0)', () => {
    const registry = new PlayerRegistry();
    const sim = new ArenaSimulation(registry);
    const p1 = registry.joinPlayer({ socketId: 's1', name: 'One' });
    if (!p1.ok) throw new Error('join failed');

    sim.applyInput(p1.player.id, 1, 0, 1);
    sim.step('playing', 0.1);
    const movedX = registry.getPlayerById(p1.player.id)!.x;

    sim.applyInput(p1.player.id, 0, 0, 2);
    sim.step('playing', 0.5);
    const stoppedPlayer = registry.getPlayerById(p1.player.id)!;

    expect(stoppedPlayer.x).toBe(movedX);
    expect(stoppedPlayer.vx).toBe(0);
    expect(stoppedPlayer.vy).toBe(0);
  });

  it('clamps characters strictly within arena boundaries', () => {
    const registry = new PlayerRegistry();
    const sim = new ArenaSimulation(registry);
    const p1 = registry.joinPlayer({ socketId: 's1', name: 'Runner' });
    if (!p1.ok) throw new Error('join failed');

    sim.applyInput(p1.player.id, 1, 1, 1);
    for (let i = 0; i < 300; i++) {
      sim.step('playing', 1 / 30);
    }

    const player = registry.getPlayerById(p1.player.id)!;
    expect(player.x).toBeLessThanOrEqual(ARENA_WIDTH - ARENA_PADDING - PLAYER_RADIUS);
    expect(player.y).toBeLessThanOrEqual(ARENA_HEIGHT - ARENA_PADDING - PLAYER_RADIUS);

    sim.applyInput(p1.player.id, -1, -1, 2);
    for (let i = 0; i < 300; i++) {
      sim.step('playing', 1 / 30);
    }
    expect(player.x).toBeGreaterThanOrEqual(ARENA_PADDING + PLAYER_RADIUS);
    expect(player.y).toBeGreaterThanOrEqual(ARENA_PADDING + PLAYER_RADIUS);
  });

  it('does not move disconnected players or move during lobby phase', () => {
    const registry = new PlayerRegistry();
    const sim = new ArenaSimulation(registry);
    const p1 = registry.joinPlayer({ socketId: 's1', name: 'Ghost' });
    if (!p1.ok) throw new Error('join failed');
    const startX = p1.player.x;

    sim.applyInput(p1.player.id, 1, 0, 1);
    sim.step('lobby', 0.5);
    expect(registry.getPlayerById(p1.player.id)!.x).toBe(startX);

    registry.markDisconnected('s1');
    sim.step('playing', 0.5);
    expect(registry.getPlayerById(p1.player.id)!.x).toBe(startX);
  });

  it('auto-stops a player when held input becomes stale without heartbeat', () => {
    const registry = new PlayerRegistry();
    const sim = new ArenaSimulation(registry);
    const p1 = registry.joinPlayer({ socketId: 's1', name: 'StaleBot' });
    if (!p1.ok) throw new Error('join failed');

    const t0 = 1_000_000;
    sim.applyInput(p1.player.id, 1, 0, 1, t0, t0);
    sim.step('playing', 1 / 30, t0 + 50);
    expect(registry.getPlayerById(p1.player.id)!.vx).toBeGreaterThan(0);

    // Advance past INPUT_STALE_MS (350ms) without any new input packet
    sim.step('playing', 1 / 30, t0 + 500);
    const stopped = registry.getPlayerById(p1.player.id)!;
    expect(stopped.vx).toBe(0);
    expect(stopped.vy).toBe(0);
  });

  it('fires projectiles, eliminates opponents, and awards score in Mega Arena', () => {
    const registry = new PlayerRegistry(2, 'mega-arena');
    const sim = new ArenaSimulation(registry, 'mega-arena');
    const p1 = registry.joinPlayer({ socketId: 's1', name: 'One' });
    const p2 = registry.joinPlayer({ socketId: 's2', name: 'Two' });
    if (!p1.ok || !p2.ok) throw new Error('join failed');

    sim.resetPlayerPositions();
    // Place players in a clear sightline without invulnerability
    const i1 = registry.getInternalById(p1.player.id)!;
    const i2 = registry.getInternalById(p2.player.id)!;
    i1.x = 300;
    i1.y = 100;
    i1.angle = 0;
    i1.invulnMs = 0;
    i2.x = 460;
    i2.y = 100;
    i2.invulnMs = 0;

    expect(sim.triggerAction(p1.player.id, 'fire', 0)).toBe(true);
    expect(sim.getProjectiles()).toHaveLength(1);
    expect(registry.getPlayerById(p1.player.id)!.ammo).toBe(4);

    for (let i = 0; i < 15; i++) {
      sim.step('playing', 1 / 30);
    }

    expect(registry.getPlayerById(p2.player.id)!.hp).toBe(1);
    expect(sim.triggerAction(p1.player.id, 'fire', 1)).toBe(true);
    for (let i = 0; i < 15; i++) {
      sim.step('playing', 1 / 30);
    }

    const updatedTarget = registry.getPlayerById(p2.player.id)!;
    const updatedShooter = registry.getPlayerById(p1.player.id)!;
    expect(updatedTarget.alive).toBe(false);
    expect(updatedShooter.score).toBe(1);
  });

  it('supports dashing without tunneling through arena walls', () => {
    const registry = new PlayerRegistry(2, 'mega-arena');
    const sim = new ArenaSimulation(registry, 'mega-arena');
    const p1 = registry.joinPlayer({ socketId: 's1', name: 'Dasher' });
    if (!p1.ok) throw new Error('join failed');

    sim.resetPlayerPositions();
    const internal = registry.getInternalById(p1.player.id)!;
    internal.invulnMs = 0;
    const startX = internal.x;

    sim.applyInput(p1.player.id, 1, 0, 1);
    expect(sim.triggerAction(p1.player.id, 'dash', 0)).toBe(true);
    sim.step('playing', 0.12);

    const afterDash = registry.getPlayerById(p1.player.id)!;
    expect(afterDash.x).toBeGreaterThan(startX + PLAYER_SPEED * 0.12);
    expect(afterDash.x).toBeLessThanOrEqual(ARENA_WIDTH - ARENA_PADDING - PLAYER_RADIUS);
  });
});
