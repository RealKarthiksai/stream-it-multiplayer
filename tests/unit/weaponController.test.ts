import { describe, expect, it } from 'vitest';
import {
  BASE_PIVOT,
  WeaponController,
  angleBetweenQuats,
  quatFromAxisAngle,
  quatLength,
  slerpQuat,
  type WeaponInput,
} from '../../apps/host/src/sword/WeaponController.js';

const FRAME = 1 / 60;

function runFrames(
  controller: WeaponController,
  input: WeaponInput,
  frames: number
): ReturnType<WeaponController['update']> {
  let pose = controller.update(input, FRAME);
  for (let i = 1; i < frames; i++) {
    pose = controller.update(input, FRAME);
  }
  return pose;
}

describe('WeaponController', () => {
  describe('quaternion mapping', () => {
    it('maps phone identity quaternion to upright sword', () => {
      const controller = new WeaponController();
      const pose = runFrames(
        controller,
        { motion: { orientation: { x: 0, y: 0, z: 0, w: 1 }, gesture: 'none' } },
        1
      );

      expect(pose.source).toBe('motion');
      expect(pose.targetQuaternion.x).toBeCloseTo(0, 5);
      expect(pose.targetQuaternion.y).toBeCloseTo(0, 5);
      expect(pose.targetQuaternion.z).toBeCloseTo(0, 5);
      expect(pose.targetQuaternion.w).toBeCloseTo(1, 5);
      expect(pose.direction.x).toBeCloseTo(0, 4);
      expect(pose.direction.y).toBeCloseTo(1, 4);
      expect(pose.direction.z).toBeCloseTo(0, 4);
      expect(pose.eulerDeg.x).toBeCloseTo(0, 3);
      expect(pose.eulerDeg.y).toBeCloseTo(0, 3);
      expect(pose.eulerDeg.z).toBeCloseTo(0, 3);
    });

    it('normalizes a scaled phone quaternion', () => {
      const controller = new WeaponController();
      const pose = controller.update(
        { motion: { orientation: { x: 0, y: 0, z: 2, w: 2 }, gesture: 'none' } },
        FRAME
      );

      const q = pose.targetQuaternion;
      expect(quatLength(q)).toBeCloseTo(1, 5);
      expect(q.z).toBeCloseTo(Math.SQRT1_2, 5);
      expect(q.w).toBeCloseTo(Math.SQRT1_2, 5);
    });

    it('maps a 90 degree yaw to the expected target quaternion, direction and Euler', () => {
      const controller = new WeaponController();
      const q = quatFromAxisAngle({ x: 0, y: 0, z: 1 }, Math.PI / 2);
      const pose = runFrames(
        controller,
        { motion: { orientation: q, gesture: 'none' } },
        120
      );

      expect(pose.targetQuaternion.z).toBeCloseTo(Math.SQRT1_2, 5);
      expect(pose.targetQuaternion.w).toBeCloseTo(Math.SQRT1_2, 5);
      expect(pose.quaternion.z).toBeCloseTo(Math.SQRT1_2, 4);
      expect(pose.direction.x).toBeCloseTo(-1, 3);
      expect(pose.direction.y).toBeCloseTo(0, 3);
      expect(pose.eulerDeg.z).toBeCloseTo(90, 1);
    });

    it('slerps smoothly toward the target quaternion instead of snapping', () => {
      const controller = new WeaponController();
      const q = quatFromAxisAngle({ x: 0, y: 0, z: 1 }, Math.PI / 2);
      const pose = controller.update(
        { motion: { orientation: q, gesture: 'none' } },
        FRAME
      );

      const travelled = angleBetweenQuats({ x: 0, y: 0, z: 0, w: 1 }, pose.quaternion);
      const remaining = angleBetweenQuats(pose.quaternion, q);
      expect(travelled).toBeGreaterThan(0.05);
      expect(travelled).toBeLessThan(Math.PI / 2 - 0.05);
      expect(remaining).toBeLessThan(Math.PI / 2);

      const settled = runFrames(
        controller,
        { motion: { orientation: q, gesture: 'none' } },
        120
      );
      expect(angleBetweenQuats(settled.quaternion, q)).toBeLessThan(0.01);
    });

    it('slerpQuat takes the shortest path across opposite signs', () => {
      const a = { x: 0, y: 0, z: 0, w: 1 };
      const b = { x: 0, y: 0, z: -Math.SQRT1_2, w: -Math.SQRT1_2 };
      const mid = slerpQuat(a, b, 0.5);
      // -q is the same rotation as q, so the midpoint of identity and -q must be a small positive Z rotation.
      expect(mid.z).toBeGreaterThan(0);
      expect(Math.abs(mid.z)).toBeCloseTo(Math.sin(Math.PI / 8), 5);
    });

    it('moves the hand pivot with the phone blade direction', () => {
      const controller = new WeaponController();
      const q = quatFromAxisAngle({ x: 0, y: 0, z: 1 }, Math.PI / 2);
      const pose = runFrames(
        controller,
        { motion: { orientation: q, gesture: 'none' } },
        120
      );
      expect(pose.pivot.x).toBeLessThan(BASE_PIVOT.x - 0.4);
    });
  });

  describe('swing momentum and angular speed', () => {
    it('converts phone angular velocity into angular speed and swing momentum', () => {
      const controller = new WeaponController();
      const pose = controller.update(
        {
          motion: {
            orientation: { x: 0, y: 0, z: 0, w: 1 },
            angularVelocity: { x: 0, y: 3, z: 0 },
            gesture: 'none',
          },
        },
        FRAME
      );

      expect(pose.angularSpeed).toBeGreaterThanOrEqual(3);
      expect(pose.swingMomentum.y).toBeGreaterThan(0.05);
    });

    it('adds momentum and angular speed for a slash gesture', () => {
      const controller = new WeaponController();
      const pose = controller.update(
        {
          motion: {
            orientation: { x: 0, y: 0, z: 0, w: 1 },
            angularVelocity: { x: 0, y: 0, z: 0 },
            gesture: 'slash-right',
          },
        },
        FRAME
      );

      expect(pose.gesture).toBe('slash-right');
      expect(pose.angularSpeed).toBeGreaterThan(8);
      expect(pose.swingMomentum.x).toBeGreaterThan(5);
      expect(pose.swingMomentum.y).toBeGreaterThan(0);
    });

    it('decays swing momentum and angular speed after a slash', () => {
      const controller = new WeaponController();
      const slashed = controller.update(
        {
          motion: {
            orientation: { x: 0, y: 0, z: 0, w: 1 },
            gesture: 'slash-left',
          },
        },
        FRAME
      );
      expect(slashed.swingMomentum.x).toBeLessThan(-5);

      const idle = runFrames(
        controller,
        { motion: { orientation: { x: 0, y: 0, z: 0, w: 1 }, gesture: 'none' } },
        45
      );
      expect(idle.angularSpeed).toBeLessThan(1);
      expect(Math.abs(idle.swingMomentum.x)).toBeLessThan(Math.abs(slashed.swingMomentum.x) * 0.3);
    });

    it('does not retrigger the same gesture every frame', () => {
      const controller = new WeaponController();
      const input: WeaponInput = {
        motion: {
          orientation: { x: 0, y: 0, z: 0, w: 1 },
          gesture: 'thrust',
        },
      };
      const first = controller.update(input, FRAME);
      const second = controller.update(input, FRAME);
      expect(second.angularSpeed).toBeLessThan(first.angularSpeed);
    });

    it('guard gesture holds the blade up and limits angular speed', () => {
      const controller = new WeaponController();
      const pose = runFrames(
        controller,
        {
          motion: {
            orientation: { x: 0, y: 0, z: 0, w: 1 },
            angularVelocity: { x: 0, y: 4, z: 0 },
            gesture: 'guard',
          },
        },
        30
      );

      expect(pose.gesture).toBe('guard');
      expect(pose.angularSpeed).toBeLessThan(1);
      expect(pose.pivot.y).toBeGreaterThan(BASE_PIVOT.y + 0.15);
    });
  });

  describe('keyboard and mouse fallback', () => {
    it('uses fallback when no motion packet is present', () => {
      const controller = new WeaponController();
      const pose = controller.update({ pointer: { x: 0, y: 0 } }, FRAME);
      expect(pose.source).toBe('fallback');
      expect(pose.gesture).toBe('none');
    });

    it('aims the sword with the mouse pointer', () => {
      const right = new WeaponController();
      const rightPose = runFrames(right, { pointer: { x: 1, y: 0 } }, 60);
      expect(rightPose.direction.x).toBeGreaterThan(0.5);
      expect(rightPose.direction.y).toBeGreaterThan(0);

      const leftPose = runFrames(new WeaponController(), { pointer: { x: -1, y: 0 } }, 60);
      expect(leftPose.direction.x).toBeLessThan(-0.5);

      const upPose = runFrames(new WeaponController(), { pointer: { x: 0, y: 1 } }, 60);
      const downPose = runFrames(new WeaponController(), { pointer: { x: 0, y: -1 } }, 60);
      expect(upPose.direction.y).toBeGreaterThan(downPose.direction.y);
    });

    it('moves the hand pivot with WASD / arrow keys', () => {
      const rightPose = runFrames(new WeaponController(), { keyboard: { right: true } }, 30);
      expect(rightPose.pivot.x).toBeGreaterThan(BASE_PIVOT.x + 0.5);

      const leftPose = runFrames(new WeaponController(), { keyboard: { left: true } }, 30);
      expect(leftPose.pivot.x).toBeLessThan(BASE_PIVOT.x - 0.5);

      const upPose = runFrames(new WeaponController(), { keyboard: { up: true } }, 30);
      expect(upPose.pivot.y).toBeGreaterThan(BASE_PIVOT.y + 0.25);

      const downPose = runFrames(new WeaponController(), { keyboard: { down: true } }, 30);
      expect(downPose.pivot.y).toBeLessThan(BASE_PIVOT.y - 0.2);
    });

    it('slashes with Space (keyboard.slash) and boosts momentum', () => {
      const controller = new WeaponController();
      const first = controller.update({ keyboard: { slash: true } }, FRAME);
      expect(first.angularSpeed).toBeGreaterThan(8);
      expect(Math.hypot(first.swingMomentum.x, first.swingMomentum.y, first.swingMomentum.z)).toBeGreaterThan(5);
      expect(first.gesture).not.toBe('none');

      const held = controller.update({ keyboard: { slash: true } }, FRAME);
      expect(held.angularSpeed).toBeLessThan(first.angularSpeed);

      const releasedAndIdle = runFrames(controller, { keyboard: {} }, 45);
      expect(releasedAndIdle.angularSpeed).toBeLessThan(1);
    });

    it('slashes with left click and reports the inferred direction', () => {
      const controller = new WeaponController();
      const pose = controller.update({ pointer: { x: 1, y: 0, slash: true } }, FRAME);
      expect(pose.gesture).toBe('slash-right');
      expect(pose.swingMomentum.x).toBeGreaterThan(5);
      expect(pose.angularSpeed).toBeGreaterThan(8);
    });

    it('guards with Shift and with right click', () => {
      const shiftPose = runFrames(new WeaponController(), { keyboard: { guard: true } }, 30);
      expect(shiftPose.gesture).toBe('guard');
      expect(shiftPose.pivot.y).toBeGreaterThan(BASE_PIVOT.y + 0.15);

      const rightClickPose = runFrames(new WeaponController(), { pointer: { x: 0, y: 0, guard: true } }, 30);
      expect(rightClickPose.gesture).toBe('guard');
      expect(rightClickPose.pivot.y).toBeGreaterThan(BASE_PIVOT.y + 0.15);
    });

    it('guard reduces angular speed from fallback slashing input', () => {
      const controller = new WeaponController();
      const pose = runFrames(
        controller,
        { keyboard: { slash: true, guard: true } },
        20
      );
      expect(pose.gesture).toBe('guard');
      expect(pose.angularSpeed).toBeLessThan(1);
    });

    it('resets back to the neutral pose', () => {
      const controller = new WeaponController();
      runFrames(controller, { keyboard: { right: true, slash: true } }, 20);
      controller.reset();
      const pose = controller.update({}, FRAME);
      expect(pose.pivot.x).toBeCloseTo(BASE_PIVOT.x, 5);
      expect(pose.pivot.y).toBeCloseTo(BASE_PIVOT.y, 5);
      expect(pose.angularSpeed).toBeCloseTo(0, 5);
    });
  });
});
