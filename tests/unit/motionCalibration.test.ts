import { describe, it, expect } from 'vitest';
import {
  normalizeQuat,
  quatFromOrientation,
  quatInverse,
  quatMultiply,
  quatRelative,
  quatToEulerDeg,
  type CalibratedMotion,
  MotionCalibration,
} from '../../apps/controller/src/motion/MotionCalibration.js';

function approxEq(a: number, b: number, tol = 1e-5): boolean {
  return Math.abs(a - b) < tol;
}

function quatEq(a: { x: number; y: number; z: number; w: number }, b: { x: number; y: number; z: number; w: number }, tol = 1e-5): boolean {
  return (
    approxEq(a.x, b.x, tol) &&
    approxEq(a.y, b.y, tol) &&
    approxEq(a.z, b.z, tol) &&
    approxEq(a.w, b.w, tol)
  );
}

function degToRad(deg: number): number {
  return (deg * Math.PI) / 180;
}

describe('MotionCalibration', () => {
  describe('normalizeQuat', () => {
    it('keeps a unit quaternion unchanged', () => {
      const q = { x: 0, y: 0, z: 0, w: 1 };
      expect(normalizeQuat(q)).toEqual(q);
    });

    it('normalizes a scaled quaternion', () => {
      const scaled = { x: 2, y: 0, z: 0, w: 2 };
      const out = normalizeQuat(scaled);
      expect(out.x).toBeCloseTo(0.70710678, 5);
      expect(out.w).toBeCloseTo(0.70710678, 5);
      const len = Math.sqrt(out.x * out.x + out.y * out.y + out.z * out.z + out.w * out.w);
      expect(len).toBeCloseTo(1, 5);
    });

    it('falls back for a near-zero quaternion', () => {
      const out = normalizeQuat({ x: 0, y: 0, z: 0, w: 0 });
      expect(out.w).toBe(1);
      expect(out.x).toBe(0);
    });
  });

  describe('quatFromOrientation', () => {
    it('returns identity for zero Euler angles', () => {
      const q = quatFromOrientation(0, 0, 0);
      expect(quatEq(q, { x: 0, y: 0, z: 0, w: 1 })).toBe(true);
    });

    it('matches W3C Z-X\'-Y\'\' single-axis rotations (alpha->Z, beta->X, gamma->Y)', () => {
      const rad = degToRad(90);

      const qAlpha = quatFromOrientation(rad, 0, 0);
      expect(qAlpha.w).toBeCloseTo(Math.cos(rad / 2), 5);
      expect(qAlpha.z).toBeCloseTo(Math.sin(rad / 2), 5);
      expect(Math.abs(qAlpha.x) + Math.abs(qAlpha.y)).toBeCloseTo(0, 5);

      const qBeta = quatFromOrientation(0, rad, 0);
      expect(qBeta.w).toBeCloseTo(Math.cos(rad / 2), 5);
      expect(qBeta.x).toBeCloseTo(Math.sin(rad / 2), 5);
      expect(Math.abs(qBeta.y) + Math.abs(qBeta.z)).toBeCloseTo(0, 5);

      const qGamma = quatFromOrientation(0, 0, rad);
      expect(qGamma.w).toBeCloseTo(Math.cos(rad / 2), 5);
      expect(qGamma.y).toBeCloseTo(Math.sin(rad / 2), 5);
      expect(Math.abs(qGamma.x) + Math.abs(qGamma.z)).toBeCloseTo(0, 5);
    });

    it('composes intrinsic Z-X\'-Y\'\' order as qz(alpha) * qx(beta) * qy(gamma)', () => {
      const a = degToRad(35);
      const b = degToRad(40);
      const g = degToRad(-25);
      const qz = { x: 0, y: 0, z: Math.sin(a / 2), w: Math.cos(a / 2) };
      const qx = { x: Math.sin(b / 2), y: 0, z: 0, w: Math.cos(b / 2) };
      const qy = { x: 0, y: Math.sin(g / 2), z: 0, w: Math.cos(g / 2) };
      const expected = normalizeQuat(quatMultiply(quatMultiply(qz, qx), qy));
      const actual = quatFromOrientation(a, b, g);
      expect(quatEq(actual, expected)).toBe(true);
    });
  });

  describe('quatInverse and quatMultiply', () => {
    it('involution gives identity for a unit quaternion', () => {
      const q = { x: 0.3, y: -0.4, z: 0.5, w: 0.6 };
      const n = normalizeQuat(q);
      const inv = quatInverse(n);
      const prod = quatMultiply(inv, n);
      expect(quatEq(prod, { x: 0, y: 0, z: 0, w: 1 })).toBe(true);
    });

    it('is associative on normalized inputs', () => {
      const a = normalizeQuat({ x: 0.2, y: 0.3, z: 0.4, w: 0.5 });
      const b = normalizeQuat({ x: -0.1, y: 0.2, z: -0.3, w: 0.9 });
      const c = normalizeQuat({ x: 0.5, y: -0.5, z: 0.5, w: 0.5 });

      const left = quatMultiply(quatMultiply(a, b), c);
      const right = quatMultiply(a, quatMultiply(b, c));
      expect(quatEq(left, right)).toBe(true);
    });
  });

  describe('quatRelative', () => {
    it('returns identity when current equals neutral', () => {
      const neutral = normalizeQuat({ x: 0.2, y: 0.3, z: 0.4, w: 0.5 });
      const rel = quatRelative(neutral, neutral);
      expect(quatEq(rel, { x: 0, y: 0, z: 0, w: 1 })).toBe(true);
    });

    it('composes neutral inverse and current', () => {
      const neutral = normalizeQuat({ x: 0, y: 0, z: 0, w: 1 });
      const current = normalizeQuat({ x: 0.1, y: 0.2, z: 0.3, w: 0.9 });
      const rel = quatRelative(neutral, current);
      expect(quatEq(rel, current)).toBe(true);
    });
  });

  describe('quatToEulerDeg', () => {
    it('returns identity euler for identity quaternion', () => {
      const e = quatToEulerDeg({ x: 0, y: 0, z: 0, w: 1 });
      expect(e.alphaDeg).toBeCloseTo(0, 4);
      expect(e.betaDeg).toBeCloseTo(0, 4);
      expect(e.gammaDeg).toBeCloseTo(0, 4);
    });
  });

  describe('MotionCalibration', () => {
    it('starts uncalibrated', () => {
      const cal = new MotionCalibration();
      expect(cal.isCalibrated()).toBe(false);
    });

    it('captures a neutral quaternion', () => {
      const cal = new MotionCalibration();
      cal.captureNeutral({
        orientation: { x: 0.2, y: 0.3, z: 0.4, w: 0.5 },
        rawOrientation: { alpha: 0, beta: 0, gamma: 0 },
      });
      expect(cal.isCalibrated()).toBe(true);
    });

    it('reset clears calibration', () => {
      const cal = new MotionCalibration();
      cal.captureNeutral({
        orientation: { x: 0, y: 0, z: 0, w: 1 },
        rawOrientation: { alpha: 0, beta: 0, gamma: 0 },
      });
      cal.reset();
      expect(cal.isCalibrated()).toBe(false);
    });

    it('applies calibration by computing q_rel = inv(q_neutral) * q_cur', () => {
      const cal = new MotionCalibration();
      const neutral = normalizeQuat({ x: 0.2, y: 0.3, z: 0.4, w: 0.5 });
      cal.captureNeutral({
        orientation: neutral,
        rawOrientation: { alpha: 0, beta: 0, gamma: 0 },
      });

      const cur = normalizeQuat({ x: 0.3, y: 0.4, z: 0.5, w: 0.6 });
      const out: CalibratedMotion = cal.apply({
        orientation: cur,
        rawOrientation: { alpha: 1, beta: 2, gamma: 3 },
        angularVelocity: { x: 1, y: 2, z: 3 },
        acceleration: { x: 4, y: 5, z: 6 },
      });

      const expected = quatRelative(neutral, cur);
      expect(quatEq(out.orientation, expected)).toBe(true);
      expect(out.rawOrientation).toEqual({ alpha: 1, beta: 2, gamma: 3 });
      expect(out.angularVelocity).toEqual({ x: 1, y: 2, z: 3 });
      expect(out.acceleration).toEqual({ x: 4, y: 5, z: 6 });
      expect(out.gesture).toBe('none');
    });

    it('passes through motion when not calibrated', () => {
      const cal = new MotionCalibration();
      const inOrientation = normalizeQuat({ x: 0.1, y: 0.2, z: 0.3, w: 0.9 });
      const out: CalibratedMotion = cal.apply({
        orientation: inOrientation,
        rawOrientation: { alpha: 10, beta: 20, gamma: 30 },
        angularVelocity: { x: 1, y: 2, z: 3 },
        acceleration: { x: 4, y: 5, z: 6 },
      });

      expect(quatEq(out.orientation, inOrientation)).toBe(true);
      expect(out.rawOrientation).toEqual({ alpha: 10, beta: 20, gamma: 30 });
      expect(out.gesture).toBe('none');
    });

    it('compensates orientation and motion vectors for screen angle', () => {
      const cal = new MotionCalibration();
      cal.setScreenAngleDeg(90);
      cal.captureNeutral({
        orientation: { x: 0, y: 0, z: 0, w: 1 },
        rawOrientation: { alpha: 0, beta: 0, gamma: 0 },
      });
      expect(cal.isCalibrated()).toBe(true);

      // Pitching around device X in 90 deg landscape corresponds to screen Y rotation.
      const rad = degToRad(45);
      const pitchDeviceX = { x: Math.sin(rad / 2), y: 0, z: 0, w: Math.cos(rad / 2) };
      const out = cal.apply({
        orientation: pitchDeviceX,
        rawOrientation: { alpha: 0, beta: 45, gamma: 0 },
        angularVelocity: { x: 2, y: 0, z: 0 },
        acceleration: { x: 1, y: 0, z: 0 },
      });
      expect(out.orientation.x).toBeCloseTo(0, 5);
      expect(out.orientation.y).toBeCloseTo(Math.sin(rad / 2), 5);
      expect(out.orientation.z).toBeCloseTo(0, 5);
      expect(out.orientation.w).toBeCloseTo(Math.cos(rad / 2), 5);
      expect(out.angularVelocity.x).toBeCloseTo(0, 5);
      expect(out.angularVelocity.y).toBeCloseTo(2, 5);

      cal.reset();
      expect(cal.isCalibrated()).toBe(false);
    });
  });
});
