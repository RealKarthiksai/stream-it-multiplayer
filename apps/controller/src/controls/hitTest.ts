export interface HitButtonPosition {
  slot: string;
  x: number;
  y: number;
  radius: number;
}

export interface HitPoint {
  x: number;
  y: number;
}

export function hitTestButton(
  point: HitPoint,
  buttons: readonly HitButtonPosition[],
  padding: number,
): string | null {
  let nearest: HitButtonPosition | null = null;
  let nearestDistance = Number.POSITIVE_INFINITY;
  for (const button of buttons) {
    const distance = Math.hypot(point.x - button.x, point.y - button.y);
    if (distance <= button.radius + padding && distance < nearestDistance) {
      nearest = button;
      nearestDistance = distance;
    }
  }
  return nearest?.slot ?? null;
}

export function shouldSwitchButton(
  activeCenter: HitPoint,
  point: HitPoint,
  radius: number,
  hysteresisDp: number,
): boolean {
  return Math.hypot(point.x - activeCenter.x, point.y - activeCenter.y) > radius + hysteresisDp;
}

export function canPressAbility(state: string): boolean {
  return state !== 'cooldown' && state !== 'charging' && state !== 'locked' && state !== 'disabled';
}
