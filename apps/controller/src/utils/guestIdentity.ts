export interface GuestIdentity {
  guestId: string;
  nickname?: string;
  avatar?: string;
  color?: string;
}

const GUEST_KEY = 'pulse-arena:guest';

export function getGuestIdentity(storage: Storage = localStorage): GuestIdentity {
  const raw = storage.getItem(GUEST_KEY);
  if (raw) {
    try {
      const parsed = JSON.parse(raw) as Partial<GuestIdentity>;
      if (typeof parsed.guestId === 'string' && parsed.guestId.length > 0) {
        return parsed as GuestIdentity;
      }
    } catch {
      storage.removeItem(GUEST_KEY);
    }
  }
  const identity: GuestIdentity = { guestId: crypto.randomUUID() };
  storage.setItem(GUEST_KEY, JSON.stringify(identity));
  return identity;
}

export function saveGuestProfile(
  profile: Omit<GuestIdentity, 'guestId'>,
  storage: Storage = localStorage
): GuestIdentity {
  const identity = { ...getGuestIdentity(storage), ...profile };
  storage.setItem(GUEST_KEY, JSON.stringify(identity));
  return identity;
}

export function forgetGuest(storage: Storage = localStorage): void {
  storage.removeItem(GUEST_KEY);
}
