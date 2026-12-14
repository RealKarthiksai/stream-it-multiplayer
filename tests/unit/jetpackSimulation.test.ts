import { describe, expect, it } from 'vitest';
import { PlayerRegistry, type InternalPlayer } from '../../server/players/PlayerRegistry.js';
import { JetpackSimulation } from '../../server/game/JetpackSimulation.js';
import { JETPACK_RULES } from '../../shared/game/jetpack.js';
import { ARENA_HEIGHT, ARENA_PADDING, PLAYER_RADIUS } from '../../shared/types/index.js';

interface JetpackFixture {
  registry: PlayerRegistry;
  sim: JetpackSimulation;
  joined: InternalPlayer[];
}

const GROUND_Y = ARENA_HEIGHT - ARENA_PADDING - PLAYER_RADIUS;

function setup(players = 2): JetpackFixture {
  const registry = new PlayerRegistry(players, 'jetpack-rumble');
  const sim = new JetpackSimulation(registry, 'jetpack-rumble');
  const joined: InternalPlayer[] = [];
  for (let i = 0; i < players; i++) {
    const res = registry.joinPlayer({ socketId: `j${i}`, name: `J${i}` });
    if (!res.ok) throw new Error('join failed');
    const internal = registry.getInternalById(res.player.id);
    if (!internal) throw new Error('missing player');
    joined.push(internal);
  }
  sim.resetPlayerPositions();
  return { registry, sim, joined };
}

function stepUntil(
  sim: JetpackSimulation,
  predicate: () => boolean,
  dtSeconds = 1 / 35,
  maxSteps = 120
): boolean {
  for (let i = 0; i < maxSteps; i++) {
    if (predicate()) return true;
    sim.step('playing', dtSeconds);
  }
  return predicate();
}

describe('JetpackSimulation', () => {
  it('opens with everyone on the floor, full fuel and no projectiles', () => {
    const { registry, sim, joined } = setup(2);
    const player = joined[0]!;

    expect(sim.getProjectiles()).toEqual([]);
    expect(sim.getShockwaves()).toEqual([]);
    expect(sim.getWinner()).toEqual({ winnerId: null, winnerName: null });
    expect(player.alive).toBe(true);
    expect(player.hp).toBe(100);
    expect(player.jetFuel).toBe(JETPACK_RULES.jetFuel);
    expect(player.ammo).toBe(JETPACK_RULES.grenadeCharges);
    expect(player.y).toBeCloseTo(GROUND_Y, 0);

    const rival = joined[1]!;
    expect(rival.x).toBeGreaterThan(player.x);
    expect(registry.getPlayerById(rival.id)!.maxHp).toBe(100);
  });

  it('jumps on the ground, then burns fuel to hover while the stick is pushed up', () => {
    const { registry, sim, joined } = setup(1);
    const player = joined[0]!;

    sim.applyInput(player.id, 0, -1, 1, Date.now());
    sim.step('playing', 1 / 35);
    expect(player.vy).toBeLessThan(0);
    expect(player.jetFuel).toBe(JETPACK_RULES.jetFuel);

    const airborneY = player.y;
    expect(airborneY).toBeLessThan(GROUND_Y);

    sim.step('playing', 1 / 35);
    expect(registry.getPlayerById(player.id)!.jetFuel).toBeLessThan(JETPACK_RULES.jetFuel);

    for (let i = 0; i < 4; i++) sim.step('playing', 1 / 35);
    expect(player.jetting).toBe(true);
    expect(player.vy).toBeGreaterThanOrEqual(-JETPACK_RULES.jetMaxRiseSpeed - 1);
  });

  it('refuels on the ground and holds a full tank on the floor', () => {
    const { registry, sim, joined } = setup(1);
    const player = joined[0]!;
    player.jetFuel = 12;

    sim.step('playing', 0.1);
    expect(registry.getPlayerById(player.id)!.jetFuel).toBeGreaterThan(12);

    for (let i = 0; i < 60; i++) sim.step('playing', 0.1);
    expect(player.jetFuel).toBe(JETPACK_RULES.jetFuel);
    expect(sim.getProjectiles()).toEqual([]);
  });

  it('fires one aimed bullet per cooldown and it damages a rival', () => {
    const { registry, sim, joined } = setup(2);
    const shooter = joined[0]!;
    const target = joined[1]!;

    target.x = shooter.x + 220;
    target.y = shooter.y;
    target.invulnMs = 0;

    sim.applyInput(shooter.id, 0, 0, 1, Date.now(), undefined, { x: 1, y: 0 });
    expect(sim.triggerAction(shooter.id, 'fire', 1)).toBe(true);
    expect(sim.triggerAction(shooter.id, 'fire', 2)).toBe(false);
    expect(shooter.fireCooldownMs).toBe(JETPACK_RULES.fireCooldownMs);
    expect(sim.getProjectiles()).toHaveLength(1);
    expect(sim.getProjectiles()[0]!.kind).toBe('bullet');

    const hit = stepUntil(
      sim,
      () => registry.getPlayerById(target.id)!.hp < 100,
      1 / 35,
      60
    );
    expect(hit).toBe(true);
    expect(registry.getPlayerById(target.id)!.hp).toBe(100 - JETPACK_RULES.bulletDamage);
    // A hit only chips health; score is awarded for knockouts.
    expect(registry.getPlayerById(shooter.id)!.score).toBe(0);
  });

  it('soft aim snap lands a thumb-pad shot that is slightly off target', () => {
    const { registry, sim, joined } = setup(2);
    const shooter = joined[0]!;
    const target = joined[1]!;

    target.x = shooter.x + 300;
    target.y = GROUND_Y;
    target.invulnMs = 0;

    // The thumb pad is aimed ~6 degrees low; the soft snap pulls it onto the rival.
    sim.applyInput(shooter.id, 0, 0, 1, Date.now(), undefined, { x: 1, y: -0.1 });
    expect(sim.triggerAction(shooter.id, 'fire', 1)).toBe(true);

    const hit = stepUntil(
      sim,
      () => registry.getPlayerById(target.id)!.hp < 100,
      1 / 35,
      40
    );
    expect(hit).toBe(true);
  });

  it('lobs a grenade that explodes on its fuse and knocks a rival back', () => {
    const { registry, sim, joined } = setup(2);
    const thrower = joined[0]!;
    const target = joined[1]!;

    target.x = thrower.x + 32;
    target.y = thrower.y;
    target.invulnMs = 0;

    sim.applyInput(thrower.id, 0, 0, 1, Date.now(), undefined, { x: 0.2, y: 1 });
    expect(sim.triggerAction(thrower.id, 'grenade', 1)).toBe(true);
    expect(thrower.ammo).toBe(JETPACK_RULES.grenadeCharges - 1);
    expect(sim.getProjectiles()[0]!.kind).toBe('grenade');

    const exploded = stepUntil(
      sim,
      () => sim.getShockwaves().length > 0 && registry.getPlayerById(target.id)!.hp < 100,
      1 / 35,
      90
    );
    expect(exploded).toBe(true);
    expect(registry.getPlayerById(target.id)!.hp).toBeLessThan(100);
    expect(registry.getPlayerById(target.id)!.vx).not.toBe(0);
  });

  it('punches only inside the aim cone and knocks the victim away', () => {
    const { registry, sim, joined } = setup(3);
    const brawler = joined[0]!;
    const target = joined[1]!;
    const backPlayer = joined[2]!;

    target.x = brawler.x + 44;
    target.y = brawler.y;
    target.invulnMs = 0;
    backPlayer.x = brawler.x - 44;
    backPlayer.y = brawler.y;
    backPlayer.invulnMs = 0;

    sim.applyInput(brawler.id, 0, 0, 1, Date.now(), undefined, { x: 1, y: 0 });
    expect(sim.triggerAction(brawler.id, 'melee', 1)).toBe(true);
    expect(sim.triggerAction(brawler.id, 'melee', 2)).toBe(false);

    const punched = registry.getPlayerById(target.id)!;
    expect(punched.hp).toBe(100 - JETPACK_RULES.meleeDamage);
    expect(punched.vx).toBeGreaterThan(0);

    for (let i = 0; i < 26; i++) sim.step('playing', 1 / 35);
    expect(registry.getPlayerById(backPlayer.id)!.hp).toBe(100);

    expect(sim.triggerAction(brawler.id, 'melee', 3)).toBe(true);
  });

  it('respawning after a knockout returns a full-health body to the floor', () => {
    const { registry, sim, joined } = setup(2);
    const shooter = joined[0]!;
    const victim = joined[1]!;

    victim.hp = 1;
    victim.invulnMs = 0;
    victim.x = shooter.x + 60;
    victim.y = shooter.y;

    sim.applyInput(shooter.id, 0, 0, 1, Date.now(), undefined, { x: 1, y: 0 });
    expect(sim.triggerAction(shooter.id, 'fire', 1)).toBe(true);

    expect(stepUntil(sim, () => !registry.getPlayerById(victim.id)!.alive, 1 / 35, 40)).toBe(
      true
    );
    expect(registry.getPlayerById(victim.id)!.deaths).toBe(1);

    const back = stepUntil(
      sim,
      () => registry.getPlayerById(victim.id)!.alive,
      1 / 35,
      Math.ceil(JETPACK_RULES.respawnDelayMs / (1000 / 35)) + 10
    );
    expect(back).toBe(true);

    const respawned = registry.getPlayerById(victim.id)!;
    expect(respawned.hp).toBe(100);
    expect(respawned.ammo).toBe(JETPACK_RULES.grenadeCharges);
    expect(respawned.invulnMs).toBe(JETPACK_RULES.respawnInvulnMs);
    expect(respawned.y).toBeCloseTo(GROUND_Y, 0);
  });

  it('hands out a fresh gun from a floating weapon crate', () => {
    const { registry, sim, joined } = setup(2);
    const player = joined[0]!;

    // Two crates open the match, cycling assault then smg.
    expect(sim.getWeaponCrates()).toHaveLength(2);
    const crate = sim.getWeaponCrates().find((c) => c.weapon !== 'assault')!;
    expect(crate).toBeTruthy();
    expect(registry.getPlayerById(player.id)!.weapon).toBe('assault');

    player.x = crate.x;
    player.y = crate.y;
    sim.step('playing', 1 / 35);

    expect(registry.getPlayerById(player.id)!.weapon).toBe(crate.weapon);
    expect(sim.getWeaponCrates().some((c) => c.id === crate.id)).toBe(false);
  });

  it('ends the match when the knockout limit is reached', () => {
    const { registry, sim, joined } = setup(2);
    const shooter = joined[0]!;
    const victim = joined[1]!;

    shooter.score = JETPACK_RULES.scoreLimit - 1;
    victim.hp = 1;
    victim.invulnMs = 0;
    victim.x = shooter.x + 60;
    victim.y = shooter.y;

    sim.applyInput(shooter.id, 0, 0, 1, Date.now(), undefined, { x: 1, y: 0 });
    expect(sim.triggerAction(shooter.id, 'fire', 1)).toBe(true);

    const ended = stepUntil(
      sim,
      () => sim.getWinner().winnerId !== null,
      1 / 35,
      40
    );
    expect(ended).toBe(true);
    expect(sim.getWinner()).toEqual({ winnerId: shooter.id, winnerName: shooter.name });
    expect(registry.getPlayerById(shooter.id)!.score).toBe(JETPACK_RULES.scoreLimit);

    const finalStep = sim.step('playing', 1 / 35);
    expect(finalStep.matchEnded).toBe(true);
  });

  it('drops buff pickups that grant an absorb shield on pickup', () => {
    const { sim, joined } = setup(2);
    const player = joined[0]!;

    const spawned = stepUntil(sim, () => sim.getPowerUps().length > 0, 1 / 35, 500);
    expect(spawned).toBe(true);

    const drop = sim.getPowerUps()[0]!;
    player.x = drop.x;
    player.y = drop.y;
    player.vx = 0;
    player.vy = 0;
    sim.step('playing', 1 / 35);

    expect(sim.getPowerUps().some((p) => p.id === drop.id)).toBe(false);
    expect(player.shieldHp).toBeGreaterThan(0);
  });

  it('detonates rockets at the impact point for splash damage', () => {
    const { registry, sim, joined } = setup(2);
    const shooter = joined[0]!;
    const victim = joined[1]!;

    registry.setWeapon(shooter.id, 'rocket');
    shooter.x = 320;
    shooter.y = GROUND_Y;
    shooter.vy = 0;
    victim.x = 520;
    victim.y = GROUND_Y;
    victim.vx = 0;
    victim.vy = 0;
    victim.invulnMs = 0;
    const hpBefore = victim.hp;

    sim.applyInput(shooter.id, 0, 0, 1, Date.now(), undefined, { x: 1, y: 0 });
    expect(sim.triggerAction(shooter.id, 'fire', 1)).toBe(true);

    const blewUp = stepUntil(sim, () => sim.getShockwaves().length > 0, 1 / 35, 80);
    expect(blewUp).toBe(true);
    expect(victim.hp).toBeLessThan(hpBefore);
  });

  it('ends the round on the clock for the higher score', () => {
    const { sim, joined } = setup(2);
    const leader = joined[0]!;
    leader.score = 4;

    for (let i = 0; i < 200; i++) {
      sim.step('playing', 1);
    }

    expect(sim.getTimeLeftMs()).toBe(0);
    expect(sim.isSuddenDeath()).toBe(false);
    expect(sim.getWinner()).toEqual({ winnerId: leader.id, winnerName: leader.name });
  });

  it('rolls a level scoreline into sudden death, where the next knockout wins', () => {
    const { sim, joined } = setup(2);
    const shooter = joined[0]!;
    const victim = joined[1]!;

    for (let i = 0; i < 200; i++) {
      sim.step('playing', 1);
    }
    expect(sim.getWinner().winnerId).toBeNull();
    expect(sim.isSuddenDeath()).toBe(true);

    shooter.x = 400;
    shooter.y = GROUND_Y;
    shooter.vy = 0;
    victim.x = 420;
    victim.y = GROUND_Y;
    victim.hp = 10;
    victim.invulnMs = 0;
    shooter.invulnMs = 0;

    sim.applyInput(shooter.id, 0, 0, 1, Date.now(), undefined, { x: 1, y: 0 });
    expect(sim.triggerAction(shooter.id, 'melee', 1)).toBe(true);

    expect(sim.getWinner()).toEqual({ winnerId: shooter.id, winnerName: shooter.name });
  });

  it('keeps bank-shot bullets alive by bouncing them off the wall twice', () => {
    const { sim, joined } = setup(2);
    const shooter = joined[0]!;
    shooter.weapon = 'ricochet';
    shooter.x = ARENA_PADDING + 90;
    shooter.y = GROUND_Y;
    shooter.invulnMs = 0;

    sim.applyInput(shooter.id, 0, 0, 1, Date.now(), undefined, { x: -1, y: 0 });
    expect(sim.triggerAction(shooter.id, 'fire', 1)).toBe(true);
    expect(sim.getProjectiles()[0]!.bouncesLeft).toBe(2);

    for (let i = 0; i < 14; i++) sim.step('playing', 1 / 35);

    const bounced = sim.getProjectiles()[0];
    expect(bounced).toBeDefined();
    expect(bounced!.bouncesLeft).toBe(1);
    expect(bounced!.vx).toBeGreaterThan(0);
  });

  it('swings a katana arc on the trigger, with no bullet', () => {
    const { registry, sim, joined } = setup(3);
    const swordsman = joined[0]!;
    const front = joined[1]!;
    const behind = joined[2]!;

    swordsman.weapon = 'katana';
    swordsman.invulnMs = 0;
    front.x = swordsman.x + 70;
    front.y = swordsman.y;
    front.invulnMs = 0;
    behind.x = swordsman.x - 30;
    behind.y = swordsman.y;
    behind.invulnMs = 0;

    sim.applyInput(swordsman.id, 0, 0, 1, Date.now(), undefined, { x: 1, y: 0 });
    expect(sim.triggerAction(swordsman.id, 'fire', 1)).toBe(true);
    expect(sim.getProjectiles()).toHaveLength(0);

    expect(registry.getPlayerById(front.id)!.hp).toBeLessThan(100);
    expect(registry.getPlayerById(behind.id)!.hp).toBe(100);
  });
});
