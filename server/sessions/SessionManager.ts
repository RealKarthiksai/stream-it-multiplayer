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

  expire(now = Date.now(), ttlMs = this.ttlMs): number {
    let removed = 0;
    for (const [token, record] of this.sessions) {
      if (now - record.lastActivityAt >= ttlMs) {
        this.sessions.delete(token);
        removed++;
      }
    }
    return removed;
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
