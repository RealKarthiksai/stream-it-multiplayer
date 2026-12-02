import { describe, expect, it } from 'vitest';
import { CrewStore } from '../../server/crews/CrewStore.js';
import { MemoryRoomStore } from '../../server/rooms/MemoryRoomStore.js';

describe('CrewStore', () => {
  it('persists crew and removes forgotten guest records', () => {
    const rooms = new MemoryRoomStore(60_000);
    const crews = new CrewStore(rooms);
    crews.create({
      recurringRoomLink: 'https://example.test/join/ABC123',
      guests: [
        { guestId: 'guest-a', displayName: 'Ava', joinedAt: 100, stats: { wins: 2 }, consentedAt: 100 },
        { guestId: 'guest-b', displayName: 'Bo', joinedAt: 100, stats: { wins: 1 }, consentedAt: 100 },
      ],
      stats: { matches: 3 },
      streak: 2,
      titles: ['Hot streak'],
      pairwiseRecords: {},
    });
    const crewId = crews.sweepExpired()[0]?.crewId;
    void crewId;
    const persisted = crews.get('crew-' as never);
    // Roomless create generates an ID, so find it through the room store.
    const [record] = rooms.list();
    expect(record).toBeTruthy();
    const id = record!.roomCode;
    expect(crews.forgetGuest(id, 'guest-a')?.guests.map((guest) => guest.guestId)).toEqual(['guest-b']);
    expect(crews.forgetMe(id, 'guest-b')?.guests).toEqual([]);
  });

  it('expires crew records with the backing room TTL', () => {
    const rooms = new MemoryRoomStore(100);
    const crews = new CrewStore(rooms);
    crews.create({ crewId: 'crew-expire', roomCode: 'crew-expire', recurringRoomLink: '/join/crew-expire', lastActivityAt: 1_000, guests: [], stats: {}, streak: 0, titles: [], pairwiseRecords: {} });
    expect(crews.sweepExpired(1_101)).toHaveLength(1);
    expect(crews.get('crew-expire')).toBeNull();
  });
});
