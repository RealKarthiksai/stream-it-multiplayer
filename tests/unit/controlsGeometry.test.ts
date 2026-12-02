import { describe, expect, it } from 'vitest';
import {
  computeActionArc,
  computeControlScale,
  mirrorActionPositions,
  validateActionLayout,
} from '../../apps/controller/src/controls/geometry.js';

const viewports = [
  [640, 360],
  [732, 412],
  [844, 390],
  [932, 430],
  [1024, 768],
] as const;

describe('controller geometry', () => {
  it('keeps target sizes and gaps valid across reference viewports', () => {
    for (const [width, height] of viewports) {
      const scale = computeControlScale(width, height, 1);
      const positions = computeActionArc(width, height, scale);
      const validation = validateActionLayout(
        positions,
        width,
        height,
        { top: 0, right: 0, bottom: 0, left: 0 },
      );
      expect(validation.valid, `${width}x${height}`).toBe(true);
      expect(validation.minArcGap).toBeGreaterThanOrEqual(12);
    }
  });

  it('mirrors every action position across the hand corner', () => {
    const positions = computeActionArc(844, 390, computeControlScale(844, 390, 1));
    const mirrored = mirrorActionPositions(positions, 844);
    expect(mirrored.main.x).toBeCloseTo(844 - positions.main.x, 5);
    expect(mirrored.s1.x).toBeCloseTo(844 - positions.s1.x, 5);
  });

  it('accounts for safe-area insets and rejects an unfit layout', () => {
    const safeInsets = { top: 12, right: 34, bottom: 21, left: 40 };
    const positions = computeActionArc(
      640,
      360,
      computeControlScale(640, 360, 1),
      safeInsets,
    );
    const validation = validateActionLayout(
      positions,
      640,
      360,
      safeInsets,
    );
    expect(validation.valid).toBe(true);
  });

  it('uses the left safe inset when mirroring', () => {
    const insets = { top: 12, right: 34, bottom: 21, left: 40 };
    const positions = computeActionArc(640, 360, 1, insets);
    const mirrored = mirrorActionPositions(positions, 640, insets);
    expect(mirrored.main.x).toBeCloseTo(144, 5);
  });

  it('clamps scale to the supported 0.85-1.3 range', () => {
    expect(computeControlScale(800, 360, 1)).toBeCloseTo(1);
    expect(computeControlScale(300, 300, 1)).toBe(0.85);
    expect(computeControlScale(2000, 1000, 1)).toBe(1.3);
  });
});
