import { describe, expect, it } from 'vitest';
import { loadControllerProfile } from '../../apps/controller/src/controls/profileLoader.js';

describe('new controls profile loader', () => {
  it('loads and validates the arena shooter profile', () => {
    const profile = loadControllerProfile('arena-shooter');
    expect(profile.id).toBe('arena-shooter');
    expect(profile.slots.map((slot) => slot.slot)).toEqual(['main', 's1']);
  });

  it('rejects unknown profile ids', () => {
    expect(() => loadControllerProfile('unknown-profile')).toThrow(/Unknown controller profile/);
  });
});
