import { describe, expect, it } from 'vitest';
import {
  HitDetector,
  capsuleOverlap,
  closestPointsOnSegments,
  computeHitDamage,
  computeKnockback,
  detectSwordBodyOverlap,
  opponentBodyCapsule,
  quatFromBladeDirection,
  swordCollidersFromPose,
  velocityDamageScale,
  type HitContact,
} from '../../apps/host/src/sword/HitDetection.js';
import { WEAPON_PRESETS } from '../../apps/host/src/sword/WeaponPhysics.js';

const ARMING = WEAPON_PRESETS['arming-sword'];
const HEAVY = WEAPON_PRESETS['heavy-blade'];

function makeContact(overrides: Partial<HitContact> = {}): HitContact {
  return {
    kind: 'blade',
    weaponId: 'arming-sword',
    targetId: 'opponent',
    impactSpeed: 8,
    point: { x: 0, y: 1.6, z: -1.2 },
    normal: { x: 0, y: 0.1, z: 1 },
    ...overrides,
  };
}

describe('HitDetection', () => {
  describe('blade vs handle collider geometry', () => {
    it('builds separate blade and handle capsule segments from the weapon pose', () => {
      const pivot = { x: 0, y: 1.35, z: 0.35 };
      const colliders = swordCollidersFromPose(ARMING, pivot, { x: 0, y: 0, z: 0, w: 1 });

      expect(colliders.blade.kind).toBe('blade');
      expect(colliders.blade.a.y).toBeCloseTo(pivot.y + ARMING.guardY, 5);
      expect(colliders.blade.b.y).toBeCloseTo(
        pivot.y + ARMING.guardY + ARMING.bladeLength,
        5
      );
      expect(colliders.blade.radius).toBeCloseTo(ARMING.bladeHalfWidth, 5);

      expect(colliders.handle.kind).toBe('handle');
      expect(colliders.handle.b.y).toBeCloseTo(pivot.y + ARMING.guardY, 5);
      expect(colliders.handle.a.y).toBeCloseTo(
        pivot.y + ARMING.guardY - ARMING.handleLength,
        5
      );
      expect(colliders.handle.radius).toBeCloseTo(ARMING.handleRadius, 5);
    });

    it('distinguishes a blade overlap from a handle overlap', () => {
      const pivot = { x: 0, y: 1.35, z: 0.35 };
      const identity = { x: 0, y: 0, z: 0, w: 1 };

      const bladeMiddle = { x: 0, y: pivot.y + ARMING.guardY + ARMING.bladeLength * 0.5, z: pivot.z };
      const bladeHit = detectSwordBodyOverlap(ARMING, pivot, identity, bladeMiddle, 0.05, 0.1);
      expect(bladeHit?.kind).toBe('blade');

      const handleMiddle = { x: 0, y: pivot.y + ARMING.guardY - ARMING.handleLength * 0.5, z: pivot.z };
      const handleHit = detectSwordBodyOverlap(ARMING, pivot, identity, handleMiddle, 0.05, 0.1);
      expect(handleHit?.kind).toBe('handle');
      expect(detectSwordBodyOverlap(ARMING, pivot, identity, { x: 4, y: 1.6, z: 4 }, 0.05, 0.1)).toBeNull();
    });

    it('prefers the blade when both colliders overlap the opponent', () => {
      const pivot = { x: 0, y: 1.35, z: 0.35 };
      const identity = { x: 0, y: 0, z: 0, w: 1 };
      const guard = { x: 0, y: pivot.y + ARMING.guardY, z: pivot.z };
      const overlap = detectSwordBodyOverlap(ARMING, pivot, identity, guard, 0.3, 0.4);
      expect(overlap?.kind).toBe('blade');
    });

    it('computes capsule overlap depth and closest points', () => {
      const a = { x: 0, y: 0, z: 0 };
      const b = { x: 0, y: 2, z: 0 };
      const c = { x: 1, y: 0, z: 0 };
      const d = { x: 1, y: 2, z: 0 };
      const closest = closestPointsOnSegments(a, b, c, d);
      expect(closest.distance).toBeCloseTo(1, 5);

      const body = opponentBodyCapsule({ x: 0, y: 1, z: 0.3 }, 0.5, 0.2);
      const overlap = capsuleOverlap(
        { kind: 'blade', a, b, radius: 0.1 },
        body
      );
      expect(overlap.hit).toBe(true);
      expect(overlap.depth).toBeCloseTo(0.1 + 0.2 - 0.3, 5);
    });
  });

  describe('velocity-scaled damage', () => {
    it('scales blade damage linearly with impact speed', () => {
      expect(computeHitDamage(ARMING, 'blade', 0)).toBe(0);
      expect(computeHitDamage(ARMING, 'blade', 3)).toBeCloseTo(10, 5);
      expect(computeHitDamage(ARMING, 'blade', 6)).toBeCloseTo(20, 5);
      expect(computeHitDamage(ARMING, 'blade', 12)).toBeCloseTo(40, 5);
      expect(computeHitDamage(ARMING, 'blade', 12)).toBeGreaterThan(
        computeHitDamage(ARMING, 'blade', 6)
      );
    });

    it('caps the velocity multiplier and ignores resting contacts', () => {
      expect(velocityDamageScale(100)).toBe(2.5);
      expect(computeHitDamage(ARMING, 'blade', 1)).toBe(0);
      expect(computeHitDamage(ARMING, 'blade', 100)).toBeCloseTo(ARMING.baseDamage * 2.5, 5);
    });

    it('deals much less damage with the handle collider', () => {
      const blade = computeHitDamage(ARMING, 'blade', 6);
      const handle = computeHitDamage(ARMING, 'handle', 6);
      expect(handle).toBeCloseTo(blade * ARMING.handleDamageScale, 5);
      expect(handle).toBeLessThan(blade);
      expect(computeHitDamage(ARMING, 'handle', 2)).toBe(0);
    });

    it('uses heavier weapon presets for higher base damage', () => {
      expect(computeHitDamage(HEAVY, 'blade', 6)).toBeGreaterThan(
        computeHitDamage(ARMING, 'blade', 6)
      );
    });
  });

  describe('hit cooldown', () => {
    it('blocks repeated hits inside the cooldown window and allows them after', () => {
      const detector = new HitDetector({ hitCooldownMs: 340 });
      const contact = makeContact({ impactSpeed: 8 });

      const first = detector.evaluate(contact, 1000);
      expect(first).not.toBeNull();
      expect(first?.damage).toBeGreaterThan(0);

      // Resting blade re-contacts a few frames later: blocked.
      expect(detector.evaluate(contact, 1100)).toBeNull();
      expect(detector.evaluate(contact, 1330)).toBeNull();

      const later = detector.evaluate(contact, 1341);
      expect(later).not.toBeNull();
    });

    it('tracks cooldown per target', () => {
      const detector = new HitDetector({ hitCooldownMs: 340 });
      expect(detector.evaluate(makeContact({ targetId: 'opponent' }), 100)).not.toBeNull();
      expect(detector.evaluate(makeContact({ targetId: 'opponent' }), 150)).toBeNull();
      expect(detector.evaluate(makeContact({ targetId: 'dummy' }), 150)).not.toBeNull();
    });

    it('prevents the same swing id from hitting twice even after cooldown', () => {
      const detector = new HitDetector({ hitCooldownMs: 100 });
      const swingId = detector.beginSwing();
      const contact = makeContact({ swingId, impactSpeed: 8 });

      expect(detector.evaluate(contact, 0)).not.toBeNull();
      expect(detector.evaluate(contact, 500)).toBeNull();

      const nextSwing = detector.beginSwing();
      expect(detector.evaluate(makeContact({ swingId: nextSwing }), 600)).not.toBeNull();
    });
  });

  describe('knockback', () => {
    it('scales knockback with impact velocity and weapon mass', () => {
      const slow = computeKnockback({ x: 0, y: 0, z: 1 }, 6, ARMING, 'blade');
      const fast = computeKnockback({ x: 0, y: 0, z: 1 }, 12, ARMING, 'blade');
      const heavy = computeKnockback({ x: 0, y: 0, z: 1 }, 6, HEAVY, 'blade');

      const len = (v: { x: number; y: number; z: number }) => Math.hypot(v.x, v.y, v.z);
      expect(len(fast)).toBeGreaterThan(len(slow));
      expect(len(heavy)).toBeGreaterThan(len(slow));
      expect(slow.z).toBeGreaterThan(0);
    });

    it('produces weaker knockback for a handle hit and zero for no speed', () => {
      const blade = computeKnockback({ x: 1, y: 0, z: 0 }, 8, ARMING, 'blade');
      const handle = computeKnockback({ x: 1, y: 0, z: 0 }, 8, ARMING, 'handle');
      expect(handle.x).toBeGreaterThan(0);
      expect(handle.x).toBeLessThan(blade.x);
      expect(computeKnockback({ x: 1, y: 0, z: 0 }, 0, ARMING, 'blade')).toEqual({
        x: 0,
        y: 0,
        z: 0,
      });
    });

    it('include knockback and reaction in the hit event', () => {
      const detector = new HitDetector();
      const event = detector.evaluate(
        makeContact({ impactSpeed: 12, normal: { x: 0.2, y: 0, z: 1 } }),
        0
      );
      expect(event).not.toBeNull();
      expect(event?.reaction).toBe('heavy');
      expect(Math.hypot(event!.knockback.x, event!.knockback.y, event!.knockback.z)).toBeGreaterThan(0);
    });

    it('builds a quaternion that points the blade along the requested direction', () => {
      const q = quatFromBladeDirection({ x: 0, y: 1, z: 0 });
      expect(q.w).toBeCloseTo(1, 5);
    });
  });
});
