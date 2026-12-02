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

const MODE_OBSTACLES: Partial<Record<GameId, readonly ArenaObstacle[]>> = {
  'mega-arena': getMapObstacles('classic'),
};

export function getModeRules(gameId: GameId): GameModeRules {
  return MODE_RULES[gameId] ?? DEFAULT_ARENA_RULE;
}

export function getArenaObstacles(gameId: GameId): ArenaObstacle[] {
  return (MODE_OBSTACLES[gameId] ?? []).map((o) => ({ ...o }));
}

export function getArenaObstaclesForMap(gameId: GameId, mapId: MapId | null | undefined): ArenaObstacle[] {
  return getMapObstacles(mapId);
}
