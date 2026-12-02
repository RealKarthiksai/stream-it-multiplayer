import type { RoomRecord, RoomStore } from '../rooms/RoomStore.js';

export interface CrewGuestRecord {
  guestId: string;
  displayName: string;
  joinedAt: number;
  stats: Record<string, number>;
  consentedAt: number | null;
}

export interface CrewRecord extends RoomRecord {
  crewId: string;
  recurringRoomLink: string;
  guests: CrewGuestRecord[];
  stats: Record<string, number>;
  streak: number;
  titles: string[];
  pairwiseRecords: Record<string, Record<string, number>>;
}

export type CrewCreateInput = Pick<CrewRecord, 'recurringRoomLink'> &
  Partial<
    Pick<
      CrewRecord,
      'crewId' | 'roomCode' | 'lastActivityAt' | 'guests' | 'stats' | 'streak' | 'titles' | 'pairwiseRecords'
    >
  >;

export class CrewStore {
  constructor(private readonly rooms: RoomStore) {}

  create(crew: CrewCreateInput, now = Date.now()): CrewRecord {
    const crewId = crew.crewId ?? crew.roomCode ?? `crew-${now}-${Math.random().toString(36).slice(2, 8)}`;
    const record: CrewRecord = {
      ...crew,
      crewId,
      roomCode: crew.roomCode ?? crewId,
      recurringRoomLink: crew.recurringRoomLink,
      lastActivityAt: crew.lastActivityAt ?? now,
      guests: crew.guests ?? [],
      stats: crew.stats ?? {},
      streak: crew.streak ?? 0,
      titles: crew.titles ?? [],
      pairwiseRecords: crew.pairwiseRecords ?? {},
    };
    this.rooms.create(record);
    return { ...record };
  }

  get(crewId: string): CrewRecord | null {
    const record = this.rooms.get(crewId);
    return record ? (record as unknown as CrewRecord) : null;
  }

  createCrew(crew: CrewCreateInput, now?: number): CrewRecord {
    return this.create(crew, now);
  }

  getCrew(crewId: string): CrewRecord | null {
    return this.get(crewId);
  }

  update(crewId: string, patch: Partial<CrewRecord>): CrewRecord | null {
    const record = this.rooms.update(crewId, patch);
    return record ? (record as unknown as CrewRecord) : null;
  }

  forgetGuest(crewId: string, guestId: string): CrewRecord | null {
    const crew = this.get(crewId);
    if (!crew) return null;
    crew.guests = crew.guests.filter((guest) => guest.guestId !== guestId);
    return this.update(crewId, { guests: crew.guests, lastActivityAt: Date.now() });
  }

  forgetMe(crewId: string, guestId: string): CrewRecord | null {
    return this.forgetGuest(crewId, guestId);
  }

  addGuest(crewId: string, guest: CrewGuestRecord): CrewRecord | null {
    const crew = this.get(crewId);
    if (!crew) return null;
    const guests = [...crew.guests.filter((existing) => existing.guestId !== guest.guestId), guest];
    return this.update(crewId, { guests, lastActivityAt: Date.now() });
  }

  recordMatch(
    crewId: string,
    pairwiseResults: Record<string, Record<string, number>>,
    streak: number,
    titles: string[] = []
  ): CrewRecord | null {
    const crew = this.get(crewId);
    if (!crew) return null;
    return this.update(crewId, {
      stats: { ...crew.stats, matches: (crew.stats.matches ?? 0) + 1 },
      streak,
      titles: [...new Set([...crew.titles, ...titles])],
      pairwiseRecords: { ...crew.pairwiseRecords, ...pairwiseResults },
      lastActivityAt: Date.now(),
    });
  }

  getRecurringLink(crewId: string): string | null {
    return this.get(crewId)?.recurringRoomLink ?? null;
  }

  sweepExpired(now?: number): CrewRecord[] {
    return this.rooms.sweepExpired(now).map((record) => record as unknown as CrewRecord);
  }
}
