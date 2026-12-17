import type { ArenaObstacle, GameId } from '../types/index.js';
import { SUMO_RULES } from './sumo.js';
import { JETPACK_RULES } from './jetpack.js';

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

const DEFAULT_ARENA_RULE: GameModeRules = {
  maxHp: 3,
  bounces: 0,
  fireCooldownMs: 260,
  projectileSpeed: 640,
  projectileRadius: 7,
  projectileTtlMs: 1500,
  maxAmmo: 5,
  ammoRegenMs: 600,
  dashCooldownMs: 950,
  dashDurationMs: 170,
  dashSpeedMultiplier: 2.5,
  respawnDelayMs: 1500,
  scoreLimit: 3,
  shrinkDelayMs: 0,
  shrinkRatePxPerSec: 0,
  maxRingInset: 0,
};

export type WeaponId = 'standard' | 'rapid' | 'heavy' | 'sniper';

export interface WeaponDef {
  id: WeaponId;
  name: string;
  fireCooldownMult: number;
  projectileSpeedMult: number;
  projectileRadiusMult: number;
  damage: number;
  ammoMult: number;
  bounces: number;
}

export const WEAPONS: readonly WeaponDef[] = [
  { id: 'standard', name: 'Standard', fireCooldownMult: 1.0, projectileSpeedMult: 1.0, projectileRadiusMult: 1.0, damage: 1, ammoMult: 1.0, bounces: 0 },
  { id: 'rapid', name: 'Rapid', fireCooldownMult: 0.5, projectileSpeedMult: 0.75, projectileRadiusMult: 0.9, damage: 1, ammoMult: 1.5, bounces: 0 },
  { id: 'heavy', name: 'Heavy', fireCooldownMult: 1.5, projectileSpeedMult: 0.9, projectileRadiusMult: 1.4, damage: 2, ammoMult: 0.75, bounces: 0 },
  { id: 'sniper', name: 'Sniper', fireCooldownMult: 2.5, projectileSpeedMult: 1.6, projectileRadiusMult: 0.6, damage: 2, ammoMult: 0.5, bounces: 1 },
];

export function getWeaponDef(loadoutId: string | null | undefined): WeaponDef {
  return WEAPONS.find((w) => w.id === loadoutId) ?? WEAPONS[0]!;
}

export type MapId = 'classic' | 'cross' | 'open';

export const MAP_OBSTACLES: Partial<Record<MapId, readonly ArenaObstacle[]>> = {
  classic: [
    { x: 480, y: 342, w: 36, h: 36 },
    { x: 684, y: 342, w: 36, h: 36 },
  ],
  cross: [
    { x: 450, y: 240, w: 36, h: 36 },
    { x: 750, y: 240, w: 36, h: 36 },
    { x: 450, y: 444, w: 36, h: 36 },
    { x: 750, y: 444, w: 36, h: 36 },
  ],
  open: [],
};

export function getMapObstacles(mapId: MapId | null | undefined): ArenaObstacle[] {
  return (MAP_OBSTACLES[mapId ?? 'classic'] ?? []).map((o) => ({ ...o }));
}

const MODE_RULES: Partial<Record<GameId, GameModeRules>> = {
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
  'pulse-sumo': {
    maxHp: SUMO_RULES.lives,
    bounces: 0,
    fireCooldownMs: SUMO_RULES.pulseCooldownMs,
    projectileSpeed: 0,
    projectileRadius: 0,
    projectileTtlMs: 0,
    maxAmmo: SUMO_RULES.pulseCharges,
    ammoRegenMs: SUMO_RULES.pulseRegenMs,
    dashCooldownMs: SUMO_RULES.slamCooldownMs,
    dashDurationMs: SUMO_RULES.slamDurationMs,
    dashSpeedMultiplier: SUMO_RULES.slamSpeedMultiplier,
    respawnDelayMs: SUMO_RULES.respawnDelayMs,
    scoreLimit: SUMO_RULES.scoreLimit,
    shrinkDelayMs: SUMO_RULES.shrinkDelayMs,
    shrinkRatePxPerSec: SUMO_RULES.shrinkRatePxPerSec,
    maxRingInset: SUMO_RULES.maxRingInset,
  },
  'jetpack-rumble': {
    maxHp: 100,
    bounces: 0,
    fireCooldownMs: JETPACK_RULES.fireCooldownMs,
    projectileSpeed: JETPACK_RULES.bulletSpeed,
    projectileRadius: JETPACK_RULES.bulletRadius,
    projectileTtlMs: JETPACK_RULES.bulletTtlMs,
    maxAmmo: JETPACK_RULES.grenadeCharges,
    ammoRegenMs: JETPACK_RULES.grenadeRegenMs,
    dashCooldownMs: JETPACK_RULES.meleeCooldownMs,
    dashDurationMs: 0,
    dashSpeedMultiplier: 1,
    respawnDelayMs: JETPACK_RULES.respawnDelayMs,
    scoreLimit: JETPACK_RULES.scoreLimit,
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
  'sword-duel': {
    maxHp: 3,
    bounces: 0,
    fireCooldownMs: 0,
    projectileSpeed: 0,
    projectileRadius: 0,
    projectileTtlMs: 0,
    maxAmmo: 0,
    ammoRegenMs: 0,
    dashCooldownMs: 0,
    dashDurationMs: 0,
    dashSpeedMultiplier: 1,
    respawnDelayMs: 1200,
    scoreLimit: 3,
    shrinkDelayMs: 0,
    shrinkRatePxPerSec: 0,
    maxRingInset: 0,
  },
};

const MODE_OBSTACLES: Partial<Record<GameId, readonly ArenaObstacle[]>> = {
  'duel-1v1': [
    { x: 586, y: 120, w: 28, h: 150 },
    { x: 586, y: 450, w: 28, h: 150 },
    { x: 430, y: 185, w: 72, h: 24 },
    { x: 430, y: 511, w: 72, h: 24 },
    { x: 698, y: 185, w: 72, h: 24 },
    { x: 698, y: 511, w: 72, h: 24 },
    { x: 200, y: 270, w: 24, h: 180 },
    { x: 976, y: 270, w: 24, h: 180 },
  ],
  'quad-clash': [
    { x: 560, y: 344, w: 80, h: 32 },
    { x: 584, y: 320, w: 32, h: 80 },
    { x: 340, y: 336, w: 36, h: 48 },
    { x: 824, y: 336, w: 36, h: 48 },
    { x: 576, y: 148, w: 48, h: 36 },
    { x: 576, y: 536, w: 48, h: 36 },
  ],
  'octo-scramble': [
    { x: 580, y: 340, w: 40, h: 40 },
    { x: 200, y: 150, w: 68, h: 28 },
    { x: 932, y: 150, w: 68, h: 28 },
    { x: 200, y: 542, w: 68, h: 28 },
    { x: 932, y: 542, w: 68, h: 28 },
  ],
  'mega-arena': getMapObstacles('classic'),
  'pulse-sumo': [
    { x: 578, y: 198, w: 44, h: 44 },
    { x: 578, y: 478, w: 44, h: 44 },
    { x: 300, y: 338, w: 40, h: 40 },
    { x: 860, y: 338, w: 40, h: 40 },
  ],
  'sword-duel': [],
  'jetpack-rumble': [
    { x: 170, y: 470, w: 220, h: 26 },
    { x: 810, y: 470, w: 220, h: 26 },
    { x: 470, y: 350, w: 260, h: 26 },
    { x: 130, y: 245, w: 150, h: 26 },
    { x: 920, y: 245, w: 150, h: 26 },
    { x: 560, y: 180, w: 80, h: 26 },
  ],
};

export function getModeRules(gameId: GameId): GameModeRules {
  return MODE_RULES[gameId] ?? DEFAULT_ARENA_RULE;
}

export function isSwordDuelGame(gameId: GameId): boolean {
  return gameId === 'sword-duel';
}

export function getArenaObstacles(gameId: GameId): ArenaObstacle[] {
  return (MODE_OBSTACLES[gameId] ?? []).map((o) => ({ ...o }));
}

export function getArenaObstaclesForMap(gameId: GameId, mapId: MapId | null | undefined): ArenaObstacle[] {
  // Mega Arena is the mode with a selectable arena map; every other mode ships its own
  // hand-tuned cover and must never silently inherit the classic map blocks.
  if (gameId === 'mega-arena') return getMapObstacles(mapId);
  const modeObstacles = MODE_OBSTACLES[gameId];
  if (modeObstacles) return modeObstacles.map((obstacle) => ({ ...obstacle }));
  return getMapObstacles(mapId);
}
