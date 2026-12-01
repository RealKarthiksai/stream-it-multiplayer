import {
  ARENA_HEIGHT,
  ARENA_WIDTH,
  MAX_PLAYERS,
} from '../types/index.js';

export function getSpawnPoint(slotIndex: number): { x: number; y: number; angle: number } {
  const centerX = ARENA_WIDTH / 2;
  const centerY = ARENA_HEIGHT / 2;
  const innerCount = 8;

  if (slotIndex < innerCount) {
    const theta = (slotIndex / innerCount) * Math.PI * 2 - Math.PI / 2;
    return {
      x: Math.round(centerX + Math.cos(theta) * 190),
      y: Math.round(centerY + Math.sin(theta) * 145),
      angle: theta + Math.PI,
    };
  }

  const outerIndex = slotIndex - innerCount;
  const outerCount = MAX_PLAYERS - innerCount;
  const theta = (outerIndex / outerCount) * Math.PI * 2 - Math.PI / 2 + Math.PI / outerCount;
  return {
    x: Math.round(centerX + Math.cos(theta) * 380),
    y: Math.round(centerY + Math.sin(theta) * 245),
    angle: theta + Math.PI,
  };
}
