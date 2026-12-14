/**
 * PULSE SUMO tuning table.
 *
 * Pulse Sumo is deliberately NOT a twin-stick shooter: there are no projectiles,
 * no aiming and no damage. Rivals are shoved by an expanding shockwave or a
 * committed dash slam, and the floor itself is the weapon: the burn ring keeps
 * shrinking, and the first player to 10 ring-outs takes the match.
 */
export interface SumoRules {
  /** Top steering speed while the thumbstick is held. */
  moveSpeed: number;
  /** How fast steering velocity chases the stick (higher = snappier). */
  steerRate: number;
  /** Knockback decay per second (momentum keeps shoving after the wave passes). */
  knockDecayPerSec: number;
  /** Hard ceiling on accumulated knockback speed. */
  maxKnockSpeed: number;
  /** Final radius of the radial shock pulse (the wave front travels this far). */
  pulseMaxRadius: number;
  /** Base push applied when the wave front reaches a rival. */
  pulseBasePush: number;
  /** Extra push for rivals the wave reaches almost immediately. */
  pulseCloseBonus: number;
  /** Minimum delay between two shock pulses. */
  pulseCooldownMs: number;
  /** Push applied by a dash slam hit. */
  slamImpulse: number;
  slamSpeedMultiplier: number;
  slamDurationMs: number;
  slamCooldownMs: number;
  /** Time a player may stand in the burn zone before losing a life. */
  burnGraceMs: number;
  lives: number;
  scoreLimit: number;
  pulseCharges: number;
  pulseRegenMs: number;
  respawnDelayMs: number;
  respawnInvulnMs: number;
  /** How long a shove is credited for a ring-out. */
  shoverCreditMs: number;
  /** The burn ring starts inset so ring-outs are possible immediately. */
  initialRingInset: number;
  shrinkDelayMs: number;
  shrinkRatePxPerSec: number;
  maxRingInset: number;

  // Party-mode pacing
  /** A power-up drops into the ring on this cadence. */
  powerUpSpawnMs: number;
  maxPowerUps: number;
  powerUpTtlMs: number;
  /** Chain ring-outs inside this window to raise the combo multiplier. */
  comboWindowMs: number;
  /** Combo multiplier ceiling (x1, x2, x3). */
  comboMaxStreak: number;
  turboMs: number;
  turboSpeedBonus: number;
  megaPulseMs: number;
  megaRadiusScale: number;
  megaPushScale: number;
  /** Hard round cap so a party can cycle players in and out. */
  roundDurationMs: number;
  /** Sudden death kicks in once the ring stops shrinking. */
  suddenDeathBurnGraceMs: number;
  suddenDeathPulseRegenScale: number;
}

export const SUMO_RULES: SumoRules = {
  moveSpeed: 300,
  steerRate: 16,
  knockDecayPerSec: 2.6,
  maxKnockSpeed: 1650,
  pulseMaxRadius: 178,
  pulseBasePush: 760,
  pulseCloseBonus: 430,
  pulseCooldownMs: 450,
  slamImpulse: 980,
  slamSpeedMultiplier: 2.9,
  slamDurationMs: 240,
  slamCooldownMs: 1500,
  burnGraceMs: 300,
  lives: 3,
  scoreLimit: 10,
  pulseCharges: 3,
  pulseRegenMs: 3400,
  respawnDelayMs: 1500,
  respawnInvulnMs: 900,
  shoverCreditMs: 2500,
  initialRingInset: 96,
  shrinkDelayMs: 8000,
  shrinkRatePxPerSec: 6.5,
  maxRingInset: 210,

  powerUpSpawnMs: 6000,
  maxPowerUps: 3,
  powerUpTtlMs: 15000,
  comboWindowMs: 6000,
  comboMaxStreak: 3,
  turboMs: 7000,
  turboSpeedBonus: 0.25,
  megaPulseMs: 9000,
  megaRadiusScale: 1.55,
  megaPushScale: 1.35,
  roundDurationMs: 120000,
  suddenDeathBurnGraceMs: 160,
  suddenDeathPulseRegenScale: 0.55,
};
