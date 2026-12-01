import {
  ARENA_HEIGHT,
  ARENA_WIDTH,
  MAX_PLAYERS,
} from '../types/index.js';

export function getSpawnPoint(
  slotIndex: number,
  maxPlayers: number = MAX_PLAYERS
): { x: number; y: number; angle: number } {
  const centerX = ARENA_WIDTH / 2;
  const centerY = ARENA_HEIGHT / 2;

  if (maxPlayers <= 2) {
    const isLeft = slotIndex % 2 === 0;
    return {
      x: Math.round(centerX + (isLeft ? -260 : 260)),
      y: Math.round(centerY),
      angle: isLeft ? 0 : Math.PI,
    };
  }

  if (maxPlayers <= 4) {
    const corners = [
      { dx: -240, dy: -155 },
      { dx: 240, dy: -155 },
      { dx: -240, dy: 155 },
      { dx: 240, dy: 155 },
    ];
    const corner = corners[slotIndex % 4]!;
    return {
      x: Math.round(centerX + corner.dx),
      y: Math.round(centerY + corner.dy),
      angle: Math.atan2(-corner.dy, -corner.dx),
    };
  }

  const innerCount = Math.min(8, maxPlayers);

  if (slotIndex < innerCount) {
    const theta = (slotIndex / innerCount) * Math.PI * 2 - Math.PI / 2;
    return {
      x: Math.round(centerX + Math.cos(theta) * 190),
      y: Math.round(centerY + Math.sin(theta) * 145),
      angle: theta + Math.PI,
    };
  }

  const outerIndex = slotIndex - innerCount;
  const outerCount = Math.max(1, maxPlayers - innerCount);
  const theta = (outerIndex / outerCount) * Math.PI * 2 - Math.PI / 2 + Math.PI / outerCount;
  return {
    x: Math.round(centerX + Math.cos(theta) * 380),
    y: Math.round(centerY + Math.sin(theta) * 245),
    angle: theta + Math.PI,
  };
}
