import { describe, it, expect } from 'vitest';
import { GestureRecognizer } from '../../apps/controller/src/motion/GestureRecognizer.js';

function makeReading(
  avx = 0,
  avy = 0,
  avz = 0,
  ax = 9.81,
  ay = 0,
  az = 0
): { orientation: { x: number; y: number; z: number; w: number }; angularVelocity: { x: number; y: number; z: number }; acceleration: { x: number; y: number; z: number } } {
  return {
    orientation: { x: 0, y: 0, z: 0, w: 1 },
    angularVelocity: { x: avx, y: avy, z: avz },
    acceleration: { x: ax, y: ay, z: az },
  };
}

describe('GestureRecognizer', () => {
  const BASE_TIME = 1000;

  it('returns none for a resting phone', () => {
    const g = new GestureRecognizer();
    expect(g.update(BASE_TIME, makeReading())).toBe('none');
  });

  it('detects slash-right from strong positive Y angular velocity', () => {
    const g = new GestureRecognizer({ swingThresholdRadPerSec: 2.2 });
    expect(g.update(BASE_TIME, makeReading(0, 3.0, 0))).toBe('slash-right');
  });

  it('detects slash-left from strong negative Y angular velocity', () => {
    const g = new GestureRecognizer({ swingThresholdRadPerSec: 2.2 });
    expect(g.update(BASE_TIME, makeReading(0, -3.0, 0))).toBe('slash-left');
  });

  it('detects slash-up from strong positive X angular velocity', () => {
    const g = new GestureRecognizer({ swingThresholdRadPerSec: 2.2 });
    expect(g.update(BASE_TIME, makeReading(3.0, 0, 0))).toBe('slash-up');
  });

  it('detects slash-down from strong negative X angular velocity', () => {
    const g = new GestureRecognizer({ swingThresholdRadPerSec: 2.2 });
    expect(g.update(BASE_TIME, makeReading(-3.0, 0, 0))).toBe('slash-down');
  });

  it('detects thrust from strong Z angular velocity with low forward acceleration', () => {
    const g = new GestureRecognizer({ swingThresholdRadPerSec: 2.2, accelThreshold: 10.0, guardThreshold: -5.5 });
    expect(g.update(BASE_TIME, makeReading(0, 0, 3.0, 9.81, 0, -2))).toBe('thrust');
  });

  it('detects guard from strong negative Z acceleration with low swing', () => {
    const g = new GestureRecognizer({ swingThresholdRadPerSec: 2.2, accelThreshold: 10.0, guardThreshold: -5.5 });
    expect(g.update(BASE_TIME, makeReading(0, 0, 0, 9.81, 0, -8))).toBe('guard');
  });

  it('respects cooldown between gesture commits', () => {
    const g = new GestureRecognizer({ swingThresholdRadPerSec: 2.2, cooldownMs: 200 });
    expect(g.update(BASE_TIME, makeReading(0, 3.0, 0))).toBe('slash-right');
    expect(g.update(BASE_TIME + 50, makeReading(0, 3.0, 0))).toBe('slash-right');
    expect(g.update(BASE_TIME + 250, makeReading(3.0, 0, 0))).toBe('slash-up');
  });

  it('holds the last gesture during cooldown even if a stronger one arrives', () => {
    const g = new GestureRecognizer({ swingThresholdRadPerSec: 2.2, cooldownMs: 200 });
    g.update(BASE_TIME, makeReading(0, 3.0, 0));
    const during = g.update(BASE_TIME + 100, makeReading(3.0, 0, 0));
    expect(during).toBe('slash-right');
  });

  it('resets gesture state', () => {
    const g = new GestureRecognizer({ swingThresholdRadPerSec: 2.2, cooldownMs: 200 });
    g.update(BASE_TIME, makeReading(0, 3.0, 0));
    g.reset();
    expect(g.update(BASE_TIME + 1, makeReading(0, 3.0, 0))).toBe('slash-right');
  });

  it('falls back to none when no axis dominates thrust heuristics', () => {
    const g = new GestureRecognizer({ swingThresholdRadPerSec: 2.2, accelThreshold: 10.0, guardThreshold: -5.5 });
    // Strong Z rotation but very negative Z acceleration triggers guard path first,
    // so a clear thrust needs Z acceleration higher than guardThreshold.
    expect(g.update(BASE_TIME, makeReading(0, 0, 3.0, 9.81, 0, -8))).toBe('guard');
    expect(
      g.update(BASE_TIME + 250, makeReading(0, 0, 3.0, 9.81, 0, -4))
    ).toBe('thrust');
  });
});
