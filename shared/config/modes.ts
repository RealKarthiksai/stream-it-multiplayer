export const MODE_CONFIG: readonly { id: 'mega-arena'; enabled: true }[] = [
  { id: 'mega-arena', enabled: true },
];

export function isModeEnabled(gameId: string): boolean {
  return MODE_CONFIG.some((mode) => mode.id === gameId && mode.enabled);
}

export function getEnabledModes(): typeof MODE_CONFIG {
  return MODE_CONFIG.filter((mode) => mode.enabled);
}
