import { describe, expect, it } from 'vitest';
import { getEnabledModes, isModeEnabled, MODE_CONFIG } from '../../shared/config/modes.js';

describe('mode configuration', () => {
  it('enables Mega Arena', () => {
    expect(isModeEnabled('mega-arena')).toBe(true);
  });

  it('disables unknown modes', () => {
    expect(isModeEnabled('not-a-mode')).toBe(false);
  });

  it('keeps exactly one mode enabled until a bake-off record changes it', () => {
    expect(MODE_CONFIG.filter((mode) => mode.enabled)).toEqual([
      { id: 'mega-arena', enabled: true },
    ]);
    expect(getEnabledModes()).toEqual([{ id: 'mega-arena', enabled: true }]);
  });
});
