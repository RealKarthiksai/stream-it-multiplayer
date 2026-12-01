import { describe, expect, it } from 'vitest';
import { buttonMask, BUTTON_BITS } from '../../shared/library/inputFrame.js';
import { applyMapping, parseMapping, shapeAxis } from '../../shared/library/mapping.js';

const frame = { lx: 0, ly: 0, rx: 0, ry: 0, buttons: 0 };

describe('mapping', () => {
  it('maps buttons to pad buttons and keys, dropping unmapped ones', () => {
    const mapping = parseMapping({
      version: 1,
      buttons: [
        { from: 'A', to: { button: 'B' } },
        { from: 'X', to: { key: 'Z' } },
      ],
    });
    const out = applyMapping(mapping, { ...frame, buttons: buttonMask(['A', 'X', 'Y']) });
    expect(out.buttons).toBe(1 << BUTTON_BITS.B);
    expect(out.keys).toEqual(['Z']);
  });

  it('applies dead zone, rescaling and expo curve per axis', () => {
    expect(shapeAxis(0.1, 0.2, 'linear')).toBe(0);
    expect(shapeAxis(0.2, 0.2, 'linear')).toBe(0);
    expect(shapeAxis(1, 0.2, 'linear')).toBe(1);
    expect(shapeAxis(-0.6, 0.2, 'linear')).toBeCloseTo(-0.5, 10);
    expect(shapeAxis(0.6, 0.2, 'expo')).toBeCloseTo(0.25, 10);
  });

  it('inverts axes and lets a per-axis dead zone override the global one', () => {
    const mapping = parseMapping({
      version: 1,
      deadzone: 0.3,
      axes: [
        { from: 'lx', to: { axis: 'lx' } },
        { from: 'ly', to: { axis: 'ly', invert: true }, deadzone: 0 },
      ],
    });
    const out = applyMapping(mapping, { ...frame, lx: 0.25, ly: 0.25 });
    expect(out.axes.lx).toBe(0);
    expect(out.axes.ly).toBeCloseTo(-0.25, 10);
  });

  it('drives keyboard clusters from a stick past the dead zone', () => {
    const mapping = parseMapping({
      version: 1,
      axes: [{ from: 'lx', to: { keys: { negative: 'A', positive: 'D' } } }],
    });
    expect(applyMapping(mapping, { ...frame, lx: -0.8 }).keys).toEqual(['A']);
    expect(applyMapping(mapping, { ...frame, lx: 0.8 }).keys).toEqual(['D']);
    expect(applyMapping(mapping, { ...frame, lx: 0.05 }).keys).toEqual([]);
  });

  it('rejects dead zones outside 0..0.5, unknown curves and duplicate sources', () => {
    expect(() => parseMapping({ version: 1, deadzone: 0.6 })).toThrow();
    expect(() => parseMapping({ version: 1, curve: 'cubic' })).toThrow();
    expect(() => parseMapping({ version: 1, axes: [{ from: 'lx', to: { axis: 'lx' }, deadzone: -0.1 }] })).toThrow();
    expect(() =>
      parseMapping({
        version: 1,
        buttons: [
          { from: 'A', to: { button: 'B' } },
          { from: 'A', to: { key: 'Z' } },
        ],
      }),
    ).toThrow(/duplicate/);
  });
});
