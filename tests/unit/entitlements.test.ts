import { describe, expect, it } from 'vitest';
import { cosmeticEntitlementDoesNotChangeStats, getStarterEntitlements, resolveEntitlements } from '../../apps/host/src/utils/entitlements.js';

describe('cosmetic entitlements', () => {
  it('uses a starter set, ignores unknown IDs, and cannot alter stats', () => {
    const starters = getStarterEntitlements();
    expect(starters.map((item) => item.id)).toContain('starter-nameplate');
    expect(resolveEntitlements(['starter-nameplate', 'unknown', 'starter-nameplate']).map((item) => item.id))
      .toEqual(['starter-nameplate']);
    const stats = { wins: 4, losses: 1 };
    const copied = cosmeticEntitlementDoesNotChangeStats(stats);
    copied.wins = 9;
    expect(stats.wins).toBe(4);
  });
});
