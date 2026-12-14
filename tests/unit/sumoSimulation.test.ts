import { describe, expect, it } from 'vitest';
import { PlayerRegistry, type InternalPlayer } from '../../server/players/PlayerRegistry.js';
import { SumoSimulation } from '../../server/game/SumoSimulation.js';
import { SUMO_RULES } from '../../shared/game/sumo.js';
import { ARENA_PADDING, ARENA_WIDTH } from '../../shared/types/index.js';

interface SumoFixture {
  registry: PlayerRegistry;
  sim: SumoSimulation;
  joined: InternalPlayer[];
}

function setup(players = 2): SumoFixture {
  const registry = new PlayerRegistry(players, 'pulse-sumo');
  const sim = new SumoSimulation(registry, 'pulse-sumo');
  const joined: InternalPlayer[] = [];
  for (let i = 0; i < players; i++) {
    const res = registry.joinPlayer({ socketId: `s${i}`, name: `P${i}` });
    if (!res.ok) throw new Error('join failed');
    const internal = registry.getInternalById(res.player.id);
    if (!internal) throw new Error('missing player');
    joined.push(internal);
  }
  sim.resetPlayerPositions();
  return { registry, sim, joined };
}

function stepUntil(
  sim: SumoSimulation,
  predicate: () => boolean,
  dtSeconds = 0.05,
  maxSteps = 120
): boolean {
  for (let i = 0; i < maxSteps; i++) {
    if (predicate()) return true;
    sim.step('playing', dtSeconds);
  }
  return predicate();
}

describe('SumoSimulation', () => {
  it('opens with an inset burn ring, no projectiles and a full match clock', () => {
    const { sim } = setup(2);
    expect(sim.getRingInset()).toBe(SUMO_RULES.initialRingInset);
    expect(sim.getProjectiles()).toEqual([]);
    expect(sim.getTimeLeftMs()).toBe(SUMO_RULES.roundDurationMs);
    expect(sim.isSuddenDeath()).toBe(false);
  });

  it('sends the shockwave travelling: the drawn ring is the ring that shoves', () => {
    const { registry, sim, joined } = setup(2);
    const caster = joined[0]!;
    const rival = joined[1]!;

    caster.x = 600;
    caster.y = 360;
    caster.invulnMs = 0;
    rival.x = 720;
    rival.y = 360;
    rival.invulnMs = 0;

    expect(sim.triggerAction(caster.id, 'fire', 1)).toBe(true);
    expect(caster.ammo).toBe(SUMO_RULES.pulseCharges - 1);

    sim.step('playing', 0.05);
    expect(rival.vx).toBe(0);
    expect(sim.getShockwaves()[0]!.radius).toBeLessThan(120);

    sim.step('playing', 0.1);
    expect(rival.vx).toBe(0);

    const wave = stepUntil(
      sim,
      () => (sim.getShockwaves()[0]?.radius ?? 0) > 120,
      0.05,
      20
    );
    expect(wave).toBe(true);

    sim.step('playing', 0.05);
    expect(registry.getPlayerById(rival.id)!.vx).toBeGreaterThan(200);
  });

  it('keeps the wave from reaching rivals outside its radius', () => {
    const { registry, sim, joined } = setup(3);
    const caster = joined[0]!;
    const near = joined[1]!;
    const far = joined[2]!;

    caster.x = 600;
    caster.y = 360;
    caster.invulnMs = 0;
    near.x = 640;
    near.y = 360;
    near.invulnMs = 0;
    far.x = 1040;
    far.y = 360;
    far.invulnMs = 0;

    expect(sim.triggerAction(caster.id, 'fire', 1)).toBe(true);
    for (let i = 0; i < 12; i++) sim.step('playing', 0.05);

    expect(registry.getPlayerById(near.id)!.vx).toBeGreaterThan(200);
    expect(registry.getPlayerById(far.id)!.vx).toBe(0);
    expect(registry.getPlayerById(caster.id)!.vx).toBeLessThan(60);
  });

  it('carries momentum so a released stick glides instead of stopping instantly', () => {
    const { registry, sim, joined } = setup(1);
    const player = joined[0]!;

    sim.applyInput(player.id, 1, 0, 1, Date.now());
    for (let i = 0; i < 20; i++) sim.step('playing', 1 / 60);
    expect(player.vx).toBeGreaterThan(200);

    sim.applyInput(player.id, 0, 0, 2, Date.now());
    sim.step('playing', 1 / 60);
    expect(registry.getPlayerById(player.id)!.vx).toBeGreaterThan(100);
  });

  it('credits the dash slam that shoves a rival out of the burn ring', () => {
    const { registry, sim, joined } = setup(2);
    const slammer = joined[0]!;
    const target = joined[1]!;

    slammer.x = 980;
    slammer.y = 360;
    slammer.invulnMs = 0;
    target.x = 1020;
    target.y = 360;
    target.invulnMs = 0;

    sim.applyInput(slammer.id, 1, 0, 1, Date.now());
    expect(sim.triggerAction(slammer.id, 'dash', 1)).toBe(true);

    for (let i = 0; i < 30; i++) sim.step('playing', 1 / 60);

    const out = registry.getPlayerById(target.id)!;
    expect(out.alive).toBe(false);
    expect(out.hp).toBe(SUMO_RULES.lives - 1);
    expect(registry.getPlayerById(slammer.id)!.score).toBe(1);
  });

  it('gives a 300ms burn grace before a solo misstep costs a life', () => {
    const { registry, sim, joined } = setup(1);
    const player = joined[0]!;
    player.invulnMs = 0;
    player.x = 1100;
    player.y = 360;

    sim.step('playing', 0.1);
    expect(registry.getPlayerById(player.id)!.alive).toBe(true);
    sim.step('playing', 0.1);
    expect(registry.getPlayerById(player.id)!.alive).toBe(true);

    sim.step('playing', 0.15);
    const burned = registry.getPlayerById(player.id)!;
    expect(burned.alive).toBe(false);
    expect(burned.hp).toBe(SUMO_RULES.lives - 1);
    expect(burned.score).toBe(0);
  });

  it('drops party power-ups that refill charges, widen the next pulse and grant a save', () => {
    const { registry, sim, joined } = setup(1);
    const player = joined[0]!;

    const spawned = stepUntil(sim, () => sim.getPowerUps().length > 0, 0.1, 90);
    expect(spawned).toBe(true);

    const mega = sim.getPowerUps()[0]!;
    expect(mega.kind).toBe('mega');
    player.x = mega.x;
    player.y = mega.y;
    sim.step('playing', 0.1);
    expect(player.megaMs).toBeGreaterThan(0);
    expect(sim.getPowerUps()).toHaveLength(0);

    expect(sim.triggerAction(player.id, 'fire', 1)).toBe(true);
    expect(player.megaMs).toBe(0);
    const megaWave = sim.getShockwaves()[0]!;
    expect(megaWave.maxRadius).toBeGreaterThan(SUMO_RULES.pulseMaxRadius);

    stepUntil(sim, () => sim.getPowerUps().length > 0, 0.1, 90);
    const turbo = sim.getPowerUps()[0]!;
    expect(turbo.kind).toBe('turbo');
    player.x = turbo.x;
    player.y = turbo.y;
    sim.step('playing', 0.1);
    expect(player.turboMs).toBeGreaterThan(0);
    expect(sim.triggerAction(player.id, 'dash', 2)).toBe(true);

    stepUntil(sim, () => sim.getPowerUps().length > 0, 0.1, 90);
    const shield = sim.getPowerUps()[0]!;
    expect(shield.kind).toBe('shield');
    player.x = shield.x;
    player.y = shield.y;
    sim.step('playing', 0.1);
    expect(player.shieldCharges).toBe(1);
    expect(player.hp).toBe(SUMO_RULES.lives);

    // The shield pops instead of costing a life, and the body is placed back inside the ring
    player.invulnMs = 0;
    player.x = 1120;
    player.y = 360;
    sim.step('playing', 0.1);
    sim.step('playing', 0.1);
    sim.step('playing', 0.1);

    const saved = registry.getPlayerById(player.id)!;
    expect(saved.alive).toBe(true);
    expect(saved.hp).toBe(SUMO_RULES.lives);
    expect(saved.shieldCharges).toBe(0);
    const safeMaxX = ARENA_WIDTH - ARENA_PADDING - sim.getRingInset();
    expect(saved.x).toBeLessThanOrEqual(safeMaxX + 1);
  });

  it('chains ring-outs into a combo multiplier inside the combo window', () => {
    const { sim, joined } = setup(2);
    const shover = joined[0]!;
    const target = joined[1]!;

    shover.x = 980;
    shover.y = 360;
    shover.invulnMs = 0;
    target.x = 1040;
    target.y = 360;
    target.invulnMs = 0;

    expect(sim.triggerAction(shover.id, 'fire', 1)).toBe(true);
    expect(stepUntil(sim, () => !target.alive, 0.05, 60)).toBe(true);
    expect(shover.score).toBe(1);
    expect(shover.comboStreak).toBe(1);

    expect(stepUntil(sim, () => target.alive, 0.05, 80)).toBe(true);
    target.x = 1040;
    target.y = 360;
    target.invulnMs = 0;
    sim.step('playing', 0.5);

    expect(sim.triggerAction(shover.id, 'fire', 2)).toBe(true);
    expect(stepUntil(sim, () => !target.alive, 0.05, 60)).toBe(true);
    expect(shover.score).toBe(3);
    expect(shover.comboStreak).toBe(2);
  });

  it('shrinks the burn ring, then switches to sudden death with a shorter grace', () => {
    const { registry, sim, joined } = setup(1);
    const player = joined[0]!;

    for (let i = 0; i < 60; i++) sim.step('playing', 0.1);
    expect(sim.getRingInset()).toBe(SUMO_RULES.initialRingInset);

    for (let i = 0; i < 40; i++) sim.step('playing', 0.1);
    expect(sim.getRingInset()).toBeGreaterThan(SUMO_RULES.initialRingInset);
    expect(sim.isSuddenDeath()).toBe(false);

    for (let i = 0; i < 220; i++) sim.step('playing', 0.1);
    expect(sim.getRingInset()).toBeLessThanOrEqual(SUMO_RULES.maxRingInset);
    expect(sim.isSuddenDeath()).toBe(true);

    player.invulnMs = 0;
    player.x = 1120;
    player.y = 360;
    sim.step('playing', 0.1);
    expect(registry.getPlayerById(player.id)!.alive).toBe(true);
    sim.step('playing', 0.1);

    const burned = registry.getPlayerById(player.id)!;
    expect(burned.alive).toBe(false);
    expect(burned.hp).toBe(SUMO_RULES.lives - 1);
  });

  it('crowns the last contender when a rival loses the final life', () => {
    const { registry, sim, joined } = setup(2);
    const survivor = joined[0]!;
    const doomed = joined[1]!;

    survivor.x = 600;
    survivor.y = 360;
    survivor.invulnMs = 0;
    doomed.x = 1100;
    doomed.y = 360;
    doomed.invulnMs = 0;
    doomed.hp = 1;

    let ended = false;
    for (let i = 0; i < 12 && !ended; i++) {
      ended = sim.step('playing', 0.1).matchEnded;
    }

    expect(ended).toBe(true);
    expect(registry.getPlayerById(doomed.id)!.hp).toBe(0);
    expect(sim.getWinner()).toEqual({ winnerId: survivor.id, winnerName: survivor.name });
  });

  it('ends the match as soon as a shover reaches the ring-out limit', () => {
    const { registry, sim, joined } = setup(2);
    const shover = joined[0]!;
    const target = joined[1]!;

    shover.score = SUMO_RULES.scoreLimit - 1;
    shover.x = 1000;
    shover.y = 360;
    shover.invulnMs = 0;
    target.x = 1040;
    target.y = 360;
    target.invulnMs = 0;

    expect(sim.triggerAction(shover.id, 'fire', 1)).toBe(true);

    let ended = false;
    for (let i = 0; i < 30 && !ended; i++) {
      ended = sim.step('playing', 0.05).matchEnded;
    }

    expect(ended).toBe(true);
    expect(registry.getPlayerById(target.id)!.alive).toBe(false);
    expect(sim.getWinner()).toEqual({ winnerId: shover.id, winnerName: shover.name });
  });

  it('ends the round on the match clock and awards the highest score', () => {
    const { sim, joined } = setup(2);
    const leader = joined[0]!;
    const chaser = joined[1]!;
    leader.score = 5;
    chaser.score = 2;

    let ended = false;
    for (let i = 0; i < 1300 && !ended; i++) {
      ended = sim.step('playing', 0.1).matchEnded;
    }

    expect(ended).toBe(true);
    expect(sim.getTimeLeftMs()).toBe(0);
    expect(sim.getWinner()).toEqual({ winnerId: leader.id, winnerName: leader.name });
  });

  it('rate-limits taunts and expires them from the snapshot', () => {
    const { sim, joined } = setup(2);
    const player = joined[0]!;

    expect(sim.pushTaunt(player.id, 'hype')).toBe(true);
    expect(sim.getTaunts()).toHaveLength(1);
    expect(sim.getTaunts()[0]!.playerId).toBe(player.id);
    expect(sim.pushTaunt(player.id, 'gg')).toBe(false);

    for (let i = 0; i < 40; i++) sim.step('playing', 0.05);
    expect(sim.getTaunts()).toHaveLength(0);
  });

  it('gates pulses behind charges and cooldown, then recharges them over time', () => {
    const { sim, joined } = setup(1);
    const player = joined[0]!;
    sim.step('playing', 0.5);

    expect(sim.triggerAction(player.id, 'fire', 1)).toBe(true);
    expect(sim.triggerAction(player.id, 'fire', 2)).toBe(false);

    sim.step('playing', 0.5);
    expect(sim.triggerAction(player.id, 'fire', 3)).toBe(true);
    sim.step('playing', 0.5);
    expect(sim.triggerAction(player.id, 'fire', 4)).toBe(true);
    expect(player.ammo).toBe(0);
    sim.step('playing', 0.5);
    expect(sim.triggerAction(player.id, 'fire', 5)).toBe(false);

    for (let i = 0; i < 40; i++) sim.step('playing', 0.1);
    expect(player.ammo).toBeGreaterThan(0);
  });
});
