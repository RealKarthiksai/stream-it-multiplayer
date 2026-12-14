/**
 * JETPACK RUMBLE tuning table.
 *
 * A side-view jetpack duel: gravity pulls you down, jet fuel lets you fight in the
 * air, the right thumb aims 360 degrees and the whole kit (rifle, grenades, punch)
 * only works because the phone controller is designed around two thumbs.
 */
import type { JetpackPowerUpKind, JetpackWeaponId } from '../types/index.js';

export type { JetpackPowerUpKind, JetpackWeaponId };

/**
 * Mini-Militia-style loadouts. Everyone spawns with the assault rifle and swaps
 * guns by walking over a crate, so the fight changes shape every few seconds.
 */
export interface JetpackWeaponSpec {
  id: JetpackWeaponId;
  name: string;
  /** Two-letter tag stencilled on the crate and the phone HUD. */
  short: string;
  cadenceMs: number;
  damage: number;
  /** Pellets per trigger pull; the shotgun sprays, the rifles fire one. */
  pellets: number;
  /** Total spread cone in radians. */
  spreadRadians: number;
  bulletSpeed: number;
  bulletRadius: number;
  bulletTtlMs: number;
  /** How far the doodled barrel sticks past the shoulder. */
  barrelLength: number;
  colorHex: string;
  /** Rockets detonate on impact instead of only poking the target. */
  explosive?: boolean;
  /** Bullets ricochet off walls and platforms this many times (bank shots). */
  bounces?: number;
  /** Sword-style weapon: the trigger swings a short arc instead of firing. */
  melee?: boolean;
  /** Arc reach in pixels for melee weapons. */
  meleeRange?: number;
  /** Knockback applied by a melee swing. */
  meleeKnockback?: number;
}

export const JETPACK_WEAPONS: Record<JetpackWeaponId, JetpackWeaponSpec> = {
  assault: {
    id: 'assault',
    name: 'Assault Rifle',
    short: 'AR',
    cadenceMs: 135,
    damage: 12,
    pellets: 1,
    spreadRadians: 0.05,
    bulletSpeed: 1020,
    bulletRadius: 4,
    bulletTtlMs: 850,
    barrelLength: 22,
    colorHex: '#FFE14D',
  },
  smg: {
    id: 'smg',
    name: 'Uzi SMG',
    short: 'SMG',
    cadenceMs: 70,
    damage: 7,
    pellets: 1,
    spreadRadians: 0.13,
    bulletSpeed: 980,
    bulletRadius: 3,
    bulletTtlMs: 720,
    barrelLength: 16,
    colorHex: '#3CE582',
  },
  shotgun: {
    id: 'shotgun',
    name: 'Boomstick',
    short: 'SG',
    cadenceMs: 640,
    damage: 8,
    pellets: 7,
    spreadRadians: 0.34,
    bulletSpeed: 880,
    bulletRadius: 3,
    bulletTtlMs: 520,
    barrelLength: 20,
    colorHex: '#FF6400',
  },
  ricochet: {
    id: 'ricochet',
    name: 'Bank Shot',
    short: 'BNK',
    cadenceMs: 280,
    damage: 15,
    pellets: 1,
    spreadRadians: 0,
    bulletSpeed: 900,
    bulletRadius: 4,
    bulletTtlMs: 1500,
    barrelLength: 18,
    colorHex: '#FF5AA8',
    bounces: 2,
  },
  sniper: {
    id: 'sniper',
    name: 'Longshot',
    short: 'SR',
    cadenceMs: 1100,
    damage: 46,
    pellets: 1,
    spreadRadians: 0,
    bulletSpeed: 2200,
    bulletRadius: 3,
    bulletTtlMs: 1400,
    barrelLength: 30,
    colorHex: '#00C8F8',
  },
  rocket: {
    id: 'rocket',
    name: 'Rocket Rig',
    short: 'RKT',
    cadenceMs: 1250,
    damage: 34,
    pellets: 1,
    spreadRadians: 0,
    bulletSpeed: 700,
    bulletRadius: 8,
    bulletTtlMs: 1700,
    barrelLength: 26,
    colorHex: '#FF3B6B',
    explosive: true,
  },
  katana: {
    id: 'katana',
    name: 'Stick Katana',
    short: 'KAT',
    cadenceMs: 420,
    damage: 42,
    pellets: 1,
    spreadRadians: 0,
    bulletSpeed: 0,
    bulletRadius: 0,
    bulletTtlMs: 0,
    barrelLength: 36,
    colorHex: '#B8F5FF',
    melee: true,
    meleeRange: 96,
    meleeKnockback: 720,
  },
  minigun: {
    id: 'minigun',
    name: 'Shredder',
    short: 'MG',
    cadenceMs: 58,
    damage: 5,
    pellets: 1,
    spreadRadians: 0.19,
    bulletSpeed: 960,
    bulletRadius: 3,
    bulletTtlMs: 700,
    barrelLength: 27,
    colorHex: '#9D5CFF',
  },
};

/** Crates cycle through every gun so the arena never runs dry. */
export const JETPACK_WEAPON_ORDER: readonly JetpackWeaponId[] = [
  'assault',
  'smg',
  'shotgun',
  'ricochet',
  'sniper',
  'rocket',
  'katana',
  'minigun',
];

export interface JetpackCrateRules {
  maxCrates: number;
  intervalMs: number;
  pickupRadius: number;
}

export const JETPACK_CRATE_RULES: JetpackCrateRules = {
  maxCrates: 3,
  intervalMs: 6500,
  pickupRadius: 26,
};

/** Floating buff drops that keep the arena moving between gun crates. */
export interface JetpackPowerUpRules {
  maxPowerUps: number;
  spawnMs: number;
  ttlMs: number;
  pickupRadius: number;
  /** Absorb points added by one overshield drop (caps at 100). */
  shieldPoints: number;
  rapidFireMs: number;
  rapidFireCadenceScale: number;
  overchargeMs: number;
  overchargeDamageScale: number;
  nanoHeal: number;
}

export const JETPACK_POWER_UP_RULES: JetpackPowerUpRules = {
  maxPowerUps: 2,
  spawnMs: 9000,
  ttlMs: 20000,
  pickupRadius: 34,
  shieldPoints: 60,
  rapidFireMs: 9000,
  rapidFireCadenceScale: 0.6,
  overchargeMs: 9000,
  overchargeDamageScale: 1.7,
  nanoHeal: 45,
};

export const JETPACK_POWER_UP_ORDER: readonly JetpackPowerUpKind[] = [
  'overshield',
  'rapid',
  'overcharge',
  'nano',
];

export interface JetpackRules {
  gravity: number;
  maxFallSpeed: number;
  moveSpeed: number;
  groundAccel: number;
  airAccel: number;
  jumpSpeed: number;
  jetThrust: number;
  jetMaxRiseSpeed: number;
  jetFuel: number;
  jetDrainPerSec: number;
  jetRefuelPerSec: number;
  /** Push the stick above this (negative = up) to jump or burn the jetpack. */
  jetLaunchThreshold: number;

  bulletSpeed: number;
  bulletDamage: number;
  bulletRadius: number;
  bulletTtlMs: number;
  fireCooldownMs: number;
  /** Soft aim snap so a thumb pad can compete with a mouse. */
  aimAssistRadians: number;
  aimRange: number;

  grenadeSpeed: number;
  grenadeRadius: number;
  grenadeFuseMs: number;
  grenadeDamage: number;
  grenadeBlastRadius: number;
  grenadeKnockback: number;
  grenadeCharges: number;
  grenadeRegenMs: number;

  meleeRange: number;
  meleeDamage: number;
  meleeKnockback: number;
  meleeCooldownMs: number;

  respawnDelayMs: number;
  respawnInvulnMs: number;
  scoreLimit: number;

  /** Three-minute round, then sudden death if the score is level. */
  matchDurationMs: number;
  /** Damage multiplier once the clock has expired into sudden death. */
  suddenDeathDamageScale: number;

  rocketBlastRadius: number;
  rocketBlastDamage: number;
  rocketBlastKnockback: number;
}

export const JETPACK_RULES: JetpackRules = {
  gravity: 1600,
  maxFallSpeed: 1100,
  moveSpeed: 320,
  groundAccel: 2800,
  airAccel: 1700,
  jumpSpeed: 470,
  jetThrust: 2550,
  jetMaxRiseSpeed: 520,
  jetFuel: 100,
  jetDrainPerSec: 58,
  jetRefuelPerSec: 85,
  jetLaunchThreshold: -0.3,

  bulletSpeed: 1020,
  bulletDamage: 12,
  bulletRadius: 4,
  bulletTtlMs: 850,
  fireCooldownMs: 135,
  aimAssistRadians: 0.16,
  aimRange: 900,

  grenadeSpeed: 640,
  grenadeRadius: 9,
  grenadeFuseMs: 1150,
  grenadeDamage: 46,
  grenadeBlastRadius: 105,
  grenadeKnockback: 520,
  grenadeCharges: 2,
  grenadeRegenMs: 6500,

  meleeRange: 74,
  meleeDamage: 34,
  meleeKnockback: 620,
  meleeCooldownMs: 700,

  respawnDelayMs: 2000,
  respawnInvulnMs: 1200,
  scoreLimit: 12,

  matchDurationMs: 180000,
  suddenDeathDamageScale: 1.5,

  rocketBlastRadius: 108,
  rocketBlastDamage: 52,
  rocketBlastKnockback: 460,
};
