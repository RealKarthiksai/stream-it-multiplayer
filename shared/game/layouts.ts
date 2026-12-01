import type { ArenaObstacle, GameId } from '../types/index.js';

export interface GameModeRules {
  maxHp: number;
  bounces: number;
  fireCooldownMs: number;
  projectileSpeed: number;
  projectileRadius: number;
  projectileTtlMs: number;
  maxAmmo: number;
  ammoRegenMs: number;
  dashCooldownMs: number;
  dashDurationMs: number;
  dashSpeedMultiplier: number;
  respawnDelayMs: number;
  scoreLimit: number;
  shrinkDelayMs: number;
  shrinkRatePxPerSec: number;
  maxRingInset: number;
}

const MODE_RULES: Record<GameId, GameModeRules> = {
  'duel-1v1': {
    maxHp: 1,
    bounces: 2,
    fireCooldownMs: 360,
    projectileSpeed: 560,
    projectileRadius: 6,
    projectileTtlMs: 3200,
    maxAmmo: 4,
    ammoRegenMs: 750,
    dashCooldownMs: 1100,
    dashDurationMs: 165,
    dashSpeedMultiplier: 2.55,
    respawnDelayMs: 1400,
    scoreLimit: 5,
    shrinkDelayMs: 0,
    shrinkRatePxPerSec: 0,
    maxRingInset: 0,
  },
  'quad-clash': {
    maxHp: 3,
    bounces: 1,
    fireCooldownMs: 240,
    projectileSpeed: 640,
    projectileRadius: 6,
    projectileTtlMs: 1850,
    maxAmmo: 6,
    ammoRegenMs: 550,
    dashCooldownMs: 1050,
    dashDurationMs: 165,
    dashSpeedMultiplier: 2.5,
    respawnDelayMs: 1600,
    scoreLimit: 8,
    shrinkDelayMs: 0,
    shrinkRatePxPerSec: 0,
    maxRingInset: 0,
  },
  'octo-scramble': {
    maxHp: 2,
    bounces: 2,
    fireCooldownMs: 300,
    projectileSpeed: 600,
    projectileRadius: 8,
    projectileTtlMs: 2400,
    maxAmmo: 5,
    ammoRegenMs: 650,
    dashCooldownMs: 950,
    dashDurationMs: 170,
    dashSpeedMultiplier: 2.6,
    respawnDelayMs: 1800,
    scoreLimit: 10,
    shrinkDelayMs: 0,
    shrinkRatePxPerSec: 0,
    maxRingInset: 0,
  },
  'mega-arena': {
    maxHp: 2,
    bounces: 0,
    fireCooldownMs: 280,
    projectileSpeed: 680,
    projectileRadius: 7,
    projectileTtlMs: 1350,
    maxAmmo: 5,
    ammoRegenMs: 600,
    dashCooldownMs: 950,
    dashDurationMs: 170,
    dashSpeedMultiplier: 2.6,
    respawnDelayMs: 2000,
    scoreLimit: 12,
    shrinkDelayMs: 7000,
    shrinkRatePxPerSec: 6.5,
    maxRingInset: 155,
  },
};

const MODE_OBSTACLES: Record<GameId, readonly ArenaObstacle[]> = {
  'duel-1v1': [
    // Center split gate for richochet duel angles
    { x: 586, y: 120, w: 28, h: 150 },
    { x: 586, y: 450, w: 28, h: 150 },
    // Symmetric angled bank-shot bumpers
    { x: 430, y: 185, w: 72, h: 24 },
    { x: 430, y: 511, w: 72, h: 24 },
    { x: 698, y: 185, w: 72, h: 24 },
    { x: 698, y: 511, w: 72, h: 24 },
    // Rear flank cover
    { x: 200, y: 270, w: 24, h: 180 },
    { x: 976, y: 270, w: 24, h: 180 },
  ],
  'quad-clash': [
    // Center cross cover
    { x: 560, y: 344, w: 80, h: 32 },
    { x: 584, y: 320, w: 32, h: 80 },
    // 4 outer lane pillars
    { x: 340, y: 336, w: 36, h: 48 },
    { x: 824, y: 336, w: 36, h: 48 },
    { x: 576, y: 148, w: 48, h: 36 },
    { x: 576, y: 536, w: 48, h: 36 },
  ],
  'octo-scramble': [
    // Center bumper block + 4 corner bunkers
    { x: 580, y: 340, w: 40, h: 40 },
    { x: 200, y: 150, w: 68, h: 28 },
    { x: 932, y: 150, w: 68, h: 28 },
    { x: 200, y: 542, w: 68, h: 28 },
    { x: 932, y: 542, w: 68, h: 28 },
  ],
  'mega-arena': [
    // Dual mid-flank pillars kept clear of all 16 spawn rings
    { x: 480, y: 342, w: 36, h: 36 },
    { x: 684, y: 342, w: 36, h: 36 },
  ],
};

export function getModeRules(gameId: GameId): GameModeRules {
  return MODE_RULES[gameId];
}

export function getArenaObstacles(gameId: GameId): ArenaObstacle[] {
  return MODE_OBSTACLES[gameId].map((o) => ({ ...o }));
}
