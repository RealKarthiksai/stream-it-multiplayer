import type { ArenaObstacle } from '../types/index.js';

export function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

/**
 * Pushes a circle out of an axis-aligned obstacle rectangle.
 * Returns which axis was corrected (used to reflect ricochets), or null on no overlap.
 */
export function resolveCircleVsObstacle(
  entity: { x: number; y: number },
  radius: number,
  rect: ArenaObstacle
): 'x' | 'y' | null {
  const closestX = clamp(entity.x, rect.x, rect.x + rect.w);
  const closestY = clamp(entity.y, rect.y, rect.y + rect.h);
  const dx = entity.x - closestX;
  const dy = entity.y - closestY;
  const distSq = dx * dx + dy * dy;

  if (distSq >= radius * radius) return null;

  if (distSq > 0.0001) {
    const dist = Math.sqrt(distSq);
    const overlap = radius - dist;
    const nx = dx / dist;
    const ny = dy / dist;
    entity.x += nx * overlap;
    entity.y += ny * overlap;
    return Math.abs(nx) >= Math.abs(ny) ? 'x' : 'y';
  }

  // Center is inside the obstacle rect: push out along the nearest edge
  const leftPen = entity.x - rect.x;
  const rightPen = rect.x + rect.w - entity.x;
  const topPen = entity.y - rect.y;
  const bottomPen = rect.y + rect.h - entity.y;
  const minPen = Math.min(leftPen, rightPen, topPen, bottomPen);

  if (minPen === leftPen) {
    entity.x = rect.x - radius;
    return 'x';
  }
  if (minPen === rightPen) {
    entity.x = rect.x + rect.w + radius;
    return 'x';
  }
  if (minPen === topPen) {
    entity.y = rect.y - radius;
    return 'y';
  }
  entity.y = rect.y + rect.h + radius;
  return 'y';
}
