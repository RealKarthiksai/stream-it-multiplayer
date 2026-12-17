import { describe, expect, it, vi } from 'vitest';
import { getHapticStatus, triggerTactile } from '../../apps/controller/src/utils/tactile.js';

describe('tactile fallback', () => {
  it('never throws when vibration APIs are unsupported or reject calls', () => {
    const originalNavigator = globalThis.navigator;
    const originalDocument = globalThis.document;
    Object.defineProperty(globalThis, 'navigator', {
      configurable: true,
      value: { vibrate: vi.fn(() => { throw new Error('unsupported'); }) },
    });
    Object.defineProperty(globalThis, 'document', {
      configurable: true,
      value: {
        getElementById: vi.fn(() => null),
        createElement: vi.fn(() => ({ style: {}, setAttribute: vi.fn(), appendChild: vi.fn() })),
        body: { appendChild: vi.fn() },
      },
    });

    expect(() => triggerTactile('light')).not.toThrow();
    expect(getHapticStatus().lastVibrateAccepted).toBe(false);
    expect(getHapticStatus().audioFallbackActive).toBe(true);

    Object.defineProperty(globalThis, 'navigator', { configurable: true, value: originalNavigator });
    Object.defineProperty(globalThis, 'document', { configurable: true, value: originalDocument });
  });
});
