export interface Point {
  x: number;
  y: number;
}

export interface SafeInsets {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

export type ActionSlot = 'main' | 's1' | 's2' | 's3' | 's4';

export interface ActionPosition extends Point {
  slot: ActionSlot;
  radius: number;
}

export interface ActionArcLayout {
  main: ActionPosition;
  s1: ActionPosition;
  s2: ActionPosition;
  s3: ActionPosition;
  s4: ActionPosition;
}

export interface GeometryValidation {
  valid: boolean;
  minArcGap: number;
  reachWarnings: string[];
}

export function computeControlScale(
  viewportWidth: number,
  viewportHeight: number,
  sizeSetting: number,
): number {
  const base = Math.min(viewportWidth, viewportHeight) / 360;
  const clamped = Math.min(1.3, Math.max(0.85, base));
  return Math.min(1.3, Math.max(0.85, clamped * sizeSetting));
}

export function computeActionArc(
  viewportWidth: number,
  viewportHeight: number,
  scale: number,
  insets: SafeInsets = { top: 0, right: 0, bottom: 0, left: 0 },
): ActionArcLayout {
  const mainRadius = 48 * scale;
  const arcRadius = 30 * scale;
  const mainX = viewportWidth - (104 * scale) - insets.right;
  const mainY = viewportHeight - (104 * scale) - insets.bottom;
  const radius = 120 * scale;

  const positionAtAngle = (slot: ActionSlot, theta: number): ActionPosition => ({
    slot,
    x: mainX - radius * Math.sin((theta * Math.PI) / 180),
    y: mainY - radius * Math.cos((theta * Math.PI) / 180),
    radius: arcRadius,
  });

  return {
    main: { slot: 'main', x: mainX, y: mainY, radius: mainRadius },
    s1: positionAtAngle('s1', 108),
    s2: positionAtAngle('s2', 72),
    s3: positionAtAngle('s3', 36),
    s4: positionAtAngle('s4', 0),
  };
}

export function mirrorActionPositions(
  positions: ActionArcLayout,
  viewportWidth: number,
  insets: SafeInsets = { top: 0, right: 0, bottom: 0, left: 0 },
): ActionArcLayout {
  const mirror = (position: ActionPosition): ActionPosition => ({
    ...position,
    x: insets.left + (viewportWidth - insets.right - position.x),
  });
  return {
    main: mirror(positions.main),
    s1: mirror(positions.s1),
    s2: mirror(positions.s2),
    s3: mirror(positions.s3),
    s4: mirror(positions.s4),
  };
}

export function validateActionLayout(
  positions: ActionArcLayout,
  viewportWidth: number,
  viewportHeight: number,
  insets: SafeInsets,
): GeometryValidation {
  const slots: ActionPosition[] = [
    positions.main,
    positions.s1,
    positions.s2,
    positions.s3,
    positions.s4,
  ];
  let minArcGap = Number.POSITIVE_INFINITY;
  let valid = true;

  for (const slot of slots) {
    if (slot.radius * 2 < 48) valid = false;
    if (
      slot.x - slot.radius < 24 + insets.left ||
      slot.x + slot.radius > viewportWidth - 24 - insets.right ||
      slot.y - slot.radius < 24 + insets.top ||
      slot.y + slot.radius > viewportHeight - 24 - insets.bottom
    ) {
      valid = false;
    }
  }

  for (let i = 0; i < slots.length; i++) {
    for (let j = i + 1; j < slots.length; j++) {
      const first = slots[i]!;
      const second = slots[j]!;
      if (first.slot === 'main' || second.slot === 'main') continue;
      const distance = Math.hypot(first.x - second.x, first.y - second.y);
      const gap = distance - first.radius - second.radius;
      minArcGap = Math.min(minArcGap, gap);
      if (gap < 12) valid = false;
    }
  }

  const reachWarnings: string[] = [];
  const pivotX = viewportWidth - 40;
  const pivotY = viewportHeight - 20;
  for (const slot of [positions.main, positions.s1, positions.s2, positions.s3]) {
    if (Math.hypot(slot.x - pivotX, slot.y - pivotY) > 260) {
      reachWarnings.push(slot.slot);
    }
  }
  if (Math.hypot(positions.s4.x - pivotX, positions.s4.y - pivotY) > 300) {
    reachWarnings.push(positions.s4.slot);
  }

  return {
    valid,
    minArcGap: Number.isFinite(minArcGap) ? minArcGap : 0,
    reachWarnings,
  };
}

export function computeFloatingStickBase(
  touch: Point,
  viewportWidth: number,
  viewportHeight: number,
  scale: number,
  insets: SafeInsets,
  mirrored: boolean,
): Point {
  const baseRadius = 60 * scale;
  const zoneLeft = mirrored ? viewportWidth * 0.58 : 0;
  const zoneRight = mirrored ? viewportWidth : viewportWidth * 0.42;
  const zoneBottom = viewportHeight * 0.75;
  const minX = zoneLeft + baseRadius + 16 + insets.left;
  const maxX = zoneRight - baseRadius - 16 - insets.right;
  const minY = baseRadius + 16 + insets.top;
  const maxY = Math.min(viewportHeight - baseRadius - 16 - insets.bottom, zoneBottom);
  return {
    x: Math.min(maxX, Math.max(minX, touch.x)),
    y: Math.min(maxY, Math.max(minY, touch.y)),
  };
}
