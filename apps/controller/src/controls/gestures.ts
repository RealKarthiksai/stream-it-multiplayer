export type GestureClassification = 'tap' | 'charge' | 'flick';

export function classifyGesture(
  durationMs: number,
  movementDp: number,
  chargeHoldMs: number,
): GestureClassification {
  if (movementDp >= 28) return 'flick';
  if (durationMs > chargeHoldMs) return 'charge';
  return 'tap';
}

export function directionFromFlick(dx: number, dy: number): number {
  if (dx === 0 && dy < 0) return 1;
  if (dx > 0 && dy < 0) return 2;
  if (dx > 0 && dy === 0) return 3;
  if (dx > 0 && dy > 0) return 4;
  if (dx === 0 && dy > 0) return 5;
  if (dx < 0 && dy > 0) return 6;
  if (dx < 0 && dy === 0) return 7;
  return 8;
}

export function shouldArmCharge(slot: string): boolean {
  return slot === 'main';
}
