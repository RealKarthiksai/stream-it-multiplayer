import { describe, expect, it, vi } from 'vitest';
import {
  getEdgeClearance,
  installHistoryGuard,
  isPortraitOrientation,
} from '../../apps/controller/src/hooks/usePhoneGuards.js';

describe('phone guards', () => {
  it('uses 24 dp edge clearance and portrait state', () => {
    expect(getEdgeClearance()).toBe(24);
    expect(isPortraitOrientation(390, 844)).toBe(true);
    expect(isPortraitOrientation(844, 390)).toBe(false);
  });

  it('guards popstate without navigating away and disposes cleanly', () => {
    const target = {
      state: null as unknown,
      pushState: vi.fn(),
      listeners: new Map<string, EventListener>(),
      addEventListener: vi.fn((name: string, listener: EventListener) => target.listeners.set(name, listener)),
      removeEventListener: vi.fn((name: string) => target.listeners.delete(name)),
    };
    const onLeave = vi.fn();
    const dispose = installHistoryGuard(target, onLeave);

    expect(target.pushState).toHaveBeenCalled();
    target.listeners.get('popstate')?.(new Event('popstate'));
    expect(onLeave).toHaveBeenCalledOnce();
    dispose();
    expect(target.removeEventListener).toHaveBeenCalledWith('popstate', expect.any(Function));
  });

  it('explicit leave remains the only navigation action', () => {
    const target = {
      pushState: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      state: null,
    };
    const onLeave = vi.fn();
    installHistoryGuard(target, onLeave);
    expect(onLeave).not.toHaveBeenCalled();
  });
});
