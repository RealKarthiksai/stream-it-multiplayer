/**
 * Stage 3 hit detection for Sword Duel.
 *
 * Pure math and collision helpers (no Rapier/WASM import) so everything here
 * runs in Vitest under Node. WeaponPhysics feeds Rapier contacts into
 * HitDetector, and the same pure capsule helpers can classify blade vs handle
 * overlaps directly in tests.
 */

import type { Quat, Vec3 } from './WeaponController.js';
import { normalizeQuat, normalizeVec, quatMultiply, rotateVec, vecLength } from './WeaponController.js';
import { WEAPON_PRESETS, type WeaponId, type WeaponPreset } from './WeaponPhysics.js';

export type ColliderKind = 'blade' | 'handle';
export type HitReactionType =
  | 'light'
  | 'heavy'
  | 'blocked'
  | 'parried'
  | 'clash'
  | 'staggered';

export interface HitContact {
  kind: ColliderKind;
  /** Which side produced the contact. Defaults to 'player'. */
  attacker?: 'player' | 'opponent';
  /** Speed of the sword at impact in metres per second. */
  impactSpeed: number;
  point: Vec3;
  targetId?: string;
  weaponId?: WeaponId;
  /** Normal pointing from the sword toward the target. */
  normal?: Vec3;
  /** Optional id of the swing that produced this contact. */
  swingId?: number;
}

export interface HitEvent {
  kind: ColliderKind;
  weaponId: WeaponId;
  targetId: string;
  damage: number;
  impactSpeed: number;
  speedFactor: number;
  point: Vec3;
  knockback: Vec3;
  reaction: HitReactionType;
  atMs: number;
}

export interface HitDetectorOptions {
  /** Minimum time between damaging hits on the same target. */
  hitCooldownMs?: number;
  /** Impact speeds below this never deal damage. */
  minImpactSpeed?: number;
  /** Handle hits need at least this speed. */
  handleMinImpactSpeed?: number;
  /** Speed that yields 1x base damage. */
  referenceSpeed?: number;
  /** Upper bound for the velocity damage scale. */
  maxSpeedMultiplier?: number;
  /** Base knockback magnitude at reference speed. */
  baseKnockback?: number;
  /** Damage needed for a heavy reaction. */
  heavyHitThreshold?: number;
}

export const DEFAULT_HIT_OPTIONS: Required<HitDetectorOptions> = {
  hitCooldownMs: 340,
  minImpactSpeed: 1.5,
  handleMinImpactSpeed: 2.5,
  referenceSpeed: 6,
  maxSpeedMultiplier: 2.5,
  baseKnockback: 4.5,
  heavyHitThreshold: 26,
};

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function zeroVec(): Vec3 {
  return { x: 0, y: 0, z: 0 };
}

/** Velocity multiplier for damage, clamped to the configured maximum. */
export function velocityDamageScale(
  impactSpeed: number,
  options: HitDetectorOptions = {}
): number {
  const cfg = { ...DEFAULT_HIT_OPTIONS, ...options };
  if (!isFiniteNumber(impactSpeed) || impactSpeed <= 0) return 0;
  return clamp(impactSpeed / cfg.referenceSpeed, 0, cfg.maxSpeedMultiplier);
}

/**
 * Damage for a contact: blade hits use full base damage, handle hits use the
 * preset's handle scale, and both scale linearly with impact velocity.
 */
export function computeHitDamage(
  preset: WeaponPreset,
  kind: ColliderKind,
  impactSpeed: number,
  options: HitDetectorOptions = {}
): number {
  const cfg = { ...DEFAULT_HIT_OPTIONS, ...options };
  if (!isFiniteNumber(impactSpeed) || impactSpeed < cfg.minImpactSpeed) return 0;
  if (kind === 'handle' && impactSpeed < cfg.handleMinImpactSpeed) return 0;

  const kindScale = kind === 'blade' ? 1 : preset.handleDamageScale;
  const raw = preset.baseDamage * kindScale * velocityDamageScale(impactSpeed, cfg);
  return Math.round(raw * 10) / 10;
}

/** Compute the knockback impulse vector for a hit. */
export function computeKnockback(
  direction: Vec3,
  impactSpeed: number,
  preset: WeaponPreset,
  kind: ColliderKind,
  options: HitDetectorOptions = {}
): Vec3 {
  const cfg = { ...DEFAULT_HIT_OPTIONS, ...options };
  const len = vecLength(direction);
  const dir = len > 1e-5 ? normalizeVec(direction) : { x: 0, y: 0.15, z: 1 };

  const kindScale = kind === 'blade' ? 1 : 0.5;
  const speedScale = velocityDamageScale(impactSpeed, cfg);
  const magnitude = cfg.baseKnockback * speedScale * preset.knockbackScale * kindScale;
  if (magnitude <= 0) return zeroVec();

  return {
    x: dir.x * magnitude,
    y: Math.max(dir.y, 0.12) * magnitude,
    z: dir.z * magnitude,
  };
}

function determineReaction(damage: number, kind: ColliderKind, options: HitDetectorOptions): HitReactionType {
  const cfg = { ...DEFAULT_HIT_OPTIONS, ...options };
  return kind === 'blade' && damage >= cfg.heavyHitThreshold ? 'heavy' : 'light';
}

interface ResolvedOptions {
  cfg: Required<HitDetectorOptions>;
}

/**
 * Turns raw blade/handle contacts into damage events.
 * - distinguishes blade vs handle colliders
 * - scales damage by impact velocity
 * - enforces a per-target/per-swing hit cooldown so resting blades do not spam
 * - computes knockback vectors
 */
export class HitDetector {
  private readonly cfg: Required<HitDetectorOptions>;
  private lastHitAt = new Map<string, number>();
  private lastSwingAt = new Map<string, number>();
  private swingCounter = 0;

  constructor(options: HitDetectorOptions = {}) {
    this.cfg = { ...DEFAULT_HIT_OPTIONS, ...options };
  }

  /** Call when a new swing begins so the same swing cannot hit twice. */
  beginSwing(): number {
    this.swingCounter += 1;
    return this.swingCounter;
  }

  getSwingId(): number {
    return this.swingCounter;
  }

  reset(): void {
    this.lastHitAt.clear();
    this.lastSwingAt.clear();
  }

  getLastHitAt(targetId: string): number | undefined {
    return this.lastHitAt.get(targetId);
  }

  /** True when a contact on this target is still inside the hit cooldown. */
  isOnCooldown(targetId: string, nowMs: number): boolean {
    const last = this.lastHitAt.get(targetId);
    if (last === undefined) return false;
    return nowMs - last < this.cfg.hitCooldownMs;
  }

  /** Resolve one contact into a hit event, or null if it deals no damage. */
  evaluate(contact: HitContact, nowMs: number, presetOverride?: WeaponPreset): HitEvent | null {
    const preset = presetOverride ?? WEAPON_PRESETS[contact.weaponId ?? 'arming-sword'];
    const targetId = contact.targetId ?? 'opponent';
    const kind: ColliderKind = contact.kind === 'handle' ? 'handle' : 'blade';

    const damage = computeHitDamage(preset, kind, contact.impactSpeed, this.cfg);
    if (damage <= 0) return null;

    if (this.isOnCooldown(targetId, nowMs)) return null;

    if (contact.swingId !== undefined) {
      const lastSwing = this.lastSwingAt.get(targetId);
      if (lastSwing === contact.swingId) return null;
      this.lastSwingAt.set(targetId, contact.swingId);
    }

    this.lastHitAt.set(targetId, nowMs);

    const direction: Vec3 = contact.normal ?? { x: 0, y: 0.15, z: 1 };
    const knockback = computeKnockback(direction, contact.impactSpeed, preset, kind, this.cfg);

    return {
      kind,
      weaponId: preset.id,
      targetId,
      damage,
      impactSpeed: contact.impactSpeed,
      speedFactor: velocityDamageScale(contact.impactSpeed, this.cfg),
      point: { ...contact.point },
      knockback,
      reaction: determineReaction(damage, kind, this.cfg),
      atMs: nowMs,
    };
  }
}

// ---------------------------------------------------------------------------
// Pure capsule collision helpers (blade vs handle collider geometry)
// ---------------------------------------------------------------------------

export interface SwordColliderSegment {
  kind: ColliderKind;
  /** Closest-to-handle point in world space. */
  a: Vec3;
  /** Closest-to-tip point in world space. */
  b: Vec3;
  radius: number;
}

export interface SwordColliders {
  blade: SwordColliderSegment;
  handle: SwordColliderSegment;
}

/** Build world-space blade and handle capsule segments for a weapon pose. */
export function swordCollidersFromPose(
  preset: WeaponPreset,
  pivot: Vec3,
  quaternion: Quat
): SwordColliders {
  const q = normalizeQuat(quaternion);
  const toWorld = (local: Vec3): Vec3 => {
    const r = rotateVec(q, local);
    return { x: pivot.x + r.x, y: pivot.y + r.y, z: pivot.z + r.z };
  };

  return {
    blade: {
      kind: 'blade',
      a: toWorld({ x: 0, y: preset.guardY, z: 0 }),
      b: toWorld({ x: 0, y: preset.guardY + preset.bladeLength, z: 0 }),
      radius: preset.bladeHalfWidth,
    },
    handle: {
      kind: 'handle',
      a: toWorld({ x: 0, y: preset.guardY - preset.handleLength, z: 0 }),
      b: toWorld({ x: 0, y: preset.guardY, z: 0 }),
      radius: preset.handleRadius,
    },
  };
}

export function opponentBodyCapsule(
  center: Vec3,
  halfHeight = 0.62,
  radius = 0.42
): { a: Vec3; b: Vec3; radius: number } {
  return {
    a: { x: center.x, y: center.y - halfHeight, z: center.z },
    b: { x: center.x, y: center.y + halfHeight, z: center.z },
    radius,
  };
}

function sub(a: Vec3, b: Vec3): Vec3 {
  return { x: a.x - b.x, y: a.y - b.y, z: a.z - b.z };
}

function add(a: Vec3, b: Vec3): Vec3 {
  return { x: a.x + b.x, y: a.y + b.y, z: a.z + b.z };
}

function scale(a: Vec3, s: number): Vec3 {
  return { x: a.x * s, y: a.y * s, z: a.z * s };
}

function dot(a: Vec3, b: Vec3): number {
  return a.x * b.x + a.y * b.y + a.z * b.z;
}

function lerp(a: Vec3, b: Vec3, t: number): Vec3 {
  return {
    x: a.x + (b.x - a.x) * t,
    y: a.y + (b.y - a.y) * t,
    z: a.z + (b.z - a.z) * t,
  };
}

/** Closest points between two 3D line segments (Ericson, Real-Time Collision Detection). */
export function closestPointsOnSegments(
  p1: Vec3,
  q1: Vec3,
  p2: Vec3,
  q2: Vec3
): { c1: Vec3; c2: Vec3; distance: number } {
  const d1 = sub(q1, p1);
  const d2 = sub(q2, p2);
  const r = sub(p1, p2);
  const a = dot(d1, d1);
  const e = dot(d2, d2);
  const f = dot(d2, r);
  const EPS = 1e-9;

  let s = 0;
  let t = 0;

  if (a <= EPS && e <= EPS) {
    const distance = vecLength(sub(p1, p2));
    return { c1: { ...p1 }, c2: { ...p2 }, distance };
  }
  if (a <= EPS) {
    s = 0;
    t = clamp(f / e, 0, 1);
  } else {
    const c = dot(d1, r);
    if (e <= EPS) {
      t = 0;
      s = clamp(-c / a, 0, 1);
    } else {
      const b = dot(d1, d2);
      const denom = a * e - b * b;
      if (denom > EPS) {
        s = clamp((b * f - c * e) / denom, 0, 1);
      } else {
        s = 0;
      }
      t = (b * s + f) / e;
      if (t < 0) {
        t = 0;
        s = clamp(-c / a, 0, 1);
      } else if (t > 1) {
        t = 1;
        s = clamp((b - c) / a, 0, 1);
      }
    }
  }

  const c1 = add(p1, scale(d1, s));
  const c2 = add(p2, scale(d2, t));
  return { c1, c2, distance: vecLength(sub(c1, c2)) };
}

export interface CapsuleOverlap {
  hit: boolean;
  depth: number;
  point: Vec3;
}

export function capsuleOverlap(
  sword: SwordColliderSegment,
  body: { a: Vec3; b: Vec3; radius: number }
): CapsuleOverlap {
  const closest = closestPointsOnSegments(sword.a, sword.b, body.a, body.b);
  const depth = sword.radius + body.radius - closest.distance;
  return {
    hit: depth >= 0,
    depth,
    point: lerp(closest.c1, closest.c2, 0.5),
  };
}

export interface SwordBodyOverlap {
  kind: ColliderKind;
  point: Vec3;
  depth: number;
}

/** Detect whether the blade or handle overlaps the opponent capsule. Blade wins. */
export function detectSwordBodyOverlap(
  preset: WeaponPreset,
  pivot: Vec3,
  quaternion: Quat,
  opponentCenter: Vec3,
  opponentHalfHeight = 0.62,
  opponentRadius = 0.42
): SwordBodyOverlap | null {
  const sword = swordCollidersFromPose(preset, pivot, quaternion);
  const body = opponentBodyCapsule(opponentCenter, opponentHalfHeight, opponentRadius);

  const blade = capsuleOverlap(sword.blade, body);
  if (blade.hit) return { kind: 'blade', point: blade.point, depth: blade.depth };

  const handle = capsuleOverlap(sword.handle, body);
  if (handle.hit) return { kind: 'handle', point: handle.point, depth: handle.depth };

  return null;
}

/** Compose a full quaternion from a blade direction and optional roll. */
export function quatFromBladeDirection(direction: Vec3): Quat {
  const dir = normalizeVec(direction);
  const yAxis = { x: 0, y: 1, z: 0 };
  const cross = {
    x: yAxis.y * dir.z - yAxis.z * dir.y,
    y: yAxis.z * dir.x - yAxis.x * dir.z,
    z: yAxis.x * dir.y - yAxis.y * dir.x,
  };
  const dotValue = yAxis.x * dir.x + yAxis.y * dir.y + yAxis.z * dir.z;
  const w = 1 + dotValue;
  if (w < 1e-6) {
    return normalizeQuat({ x: 1, y: 0, z: 0, w: 0 });
  }
  return normalizeQuat({ x: cross.x, y: cross.y, z: cross.z, w });
}

// re-export a helper so callers can compose rotations without importing math separately
export function rotatePointByQuat(point: Vec3, quaternion: Quat): Vec3 {
  return rotateVec(quaternion, point);
}

export { quatMultiply };
