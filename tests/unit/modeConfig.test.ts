import { describe, expect, it } from 'vitest';
import { getEnabledModes, isModeEnabled, MODE_CONFIG } from '../../shared/config/modes.js';

describe('mode configuration', () => {
  it('enables Mega Arena', () => {
    expect(isModeEnabled('mega-arena')).toBe(true);
  });

  it('disables unknown modes', () => {
    expect(isModeEnabled('not-a-mode')).toBe(false);
  });

  it('enables all seven party and arena modes including sword-duel', () => {
    const enabled = getEnabledModes();
    expect(enabled.map((m) => m.id)).toEqual([
      'duel-1v1',
      'quad-clash',
      'octo-scramble',
      'mega-arena',
      'pulse-sumo',
      'jetpack-rumble',
      'sword-duel',
    ]);
    expect(MODE_CONFIG.filter((mode) => mode.enabled)).toEqual(enabled);
  });
});
