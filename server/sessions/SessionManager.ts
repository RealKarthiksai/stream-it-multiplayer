import crypto from 'node:crypto';

export interface GuestProfile {
  guestId: string;
  nickname?: string;
  avatar?: string;
  color?: string;
  lastActivityAt: number;
  [key: string]: unknown;
}

export interface SessionRecord {
  reconnectToken: string;
  guestId: string;
  roomCode: string;
  playerId?: string;
  lastActivityAt: number;
}

/** Hard cap on stored guest profiles; the oldest go first. */
const MAX_GUESTS = 2_000;

export class SessionManager {
  private readonly sessions = new Map<string, SessionRecord>();
  private readonly guests = new Map<string, GuestProfile>();

  constructor(private readonly ttlMs = 24 * 60 * 60 * 1000) {}

  issueReconnectToken(
    roomOrParams: string | { roomCode: string; guestId?: string; playerId?: string; reconnectToken?: string },
    guestIdArg?: string,
    reconnectTokenArg?: string
  ): string {
    const params =
      typeof roomOrParams === 'string'
        ? { roomCode: roomOrParams, guestId: guestIdArg, reconnectToken: reconnectTokenArg }
        : roomOrParams;
    const guestId = params.guestId ?? crypto.randomUUID();
    const reconnectToken = params.reconnectToken ?? crypto.randomBytes(24).toString('hex');
    this.guests.set(guestId, {
      ...(this.guests.get(guestId) ?? { guestId }),
      guestId,
      lastActivityAt: Date.now(),
    });
    this.sessions.set(reconnectToken, {
      reconnectToken,
      guestId,
      roomCode: params.roomCode,
      playerId: params.playerId,
      lastActivityAt: Date.now(),
    });
    return reconnectToken;
  }

  restore(reconnectToken: string): SessionRecord | null {
    const record = this.sessions.get(reconnectToken);
    if (!record) return null;
    return { ...record };
  }

  /**
   * Drops stale sessions and stale guest profiles, then trims guests to the cap. Runs on a
   * timer, so memory does not grow with every join that arrives without a guest id.
   */
  expire(now = Date.now(), ttlMs = this.ttlMs): number {
    let removed = 0;
    for (const [token, record] of this.sessions) {
      if (now - record.lastActivityAt >= ttlMs) {
        this.sessions.delete(token);
        removed++;
      }
    }
    for (const [guestId, guest] of this.guests) {
      if (now - guest.lastActivityAt >= ttlMs) this.guests.delete(guestId);
    }
    if (this.guests.size > MAX_GUESTS) {
      const oldestFirst = [...this.guests.entries()].sort(
        (a, b) => a[1].lastActivityAt - b[1].lastActivityAt
      );
      for (const [guestId] of oldestFirst.slice(0, this.guests.size - MAX_GUESTS)) {
        this.guests.delete(guestId);
      }
    }
    return removed;
  }

  guestCount(): number {
    return this.guests.size;
  }

  sessionCount(): number {
    return this.sessions.size;
  }

  forgetGuest(guestId: string): number {
    let removed = 0;
    this.guests.delete(guestId);
    for (const [token, record] of this.sessions) {
      if (record.guestId === guestId) {
        this.sessions.delete(token);
        removed++;
      }
    }
    return removed;
  }

  saveGuestProfile(profile: GuestProfile): GuestProfile {
    const saved = { ...profile, guestId: profile.guestId, lastActivityAt: Date.now() };
    this.guests.set(profile.guestId, saved);
    return { ...saved };
  }

  getGuest(guestId: string): GuestProfile | null {
    const guest = this.guests.get(guestId);
    return guest ? { ...guest } : null;
  }
}
