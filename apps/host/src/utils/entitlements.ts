export type CosmeticEntitlement = {
  id: string;
  name: string;
  kind: 'nameplate' | 'trail' | 'emote' | 'theme';
};

export const STARTER_ENTITLEMENTS: readonly CosmeticEntitlement[] = [
  { id: 'starter-nameplate', name: 'Starter Nameplate', kind: 'nameplate' },
  { id: 'starter-trail', name: 'Starter Trail', kind: 'trail' },
  { id: 'starter-emote', name: 'Wave', kind: 'emote' },
];

export const STARTER_ENTITLEMENT_IDS = STARTER_ENTITLEMENTS.map((item) => item.id);

export function isStarterEntitlement(id: string): boolean {
  return STARTER_ENTITLEMENTS.some((item) => item.id === id);
}

export function resolveEntitlements(ids: readonly string[] | null | undefined): CosmeticEntitlement[] {
  const known = new Set(STARTER_ENTITLEMENTS.map((item) => item.id));
  const seen = new Set<string>();
  return (ids ?? []).flatMap((id) => {
    if (!known.has(id) || seen.has(id)) return [];
    seen.add(id);
    const item = STARTER_ENTITLEMENTS.find((candidate) => candidate.id === id);
    return item ? [item] : [];
  });
}

export function getStarterEntitlements(): CosmeticEntitlement[] {
  return STARTER_ENTITLEMENTS.map((item) => ({ ...item }));
}

export function cosmeticEntitlementDoesNotChangeStats<T extends object>(stats: T): T {
  return { ...stats };
}
