import type { GameId } from '../types/index.js';

export const MODE_CONFIG: readonly { id: GameId; enabled: true }[] = [
  { id: 'duel-1v1', enabled: true },
  { id: 'quad-clash', enabled: true },
  { id: 'octo-scramble', enabled: true },
  { id: 'mega-arena', enabled: true },
  { id: 'pulse-sumo', enabled: true },
  { id: 'jetpack-rumble', enabled: true },
  { id: 'sword-duel', enabled: true },
];

export function isModeEnabled(gameId: string): boolean {
  return MODE_CONFIG.some((mode) => mode.id === gameId && mode.enabled);
}

export function getEnabledModes(): typeof MODE_CONFIG {
  return MODE_CONFIG.filter((mode) => mode.enabled);
}
