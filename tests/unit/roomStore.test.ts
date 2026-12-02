import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { MemoryRoomStore } from '../../server/rooms/MemoryRoomStore.js';
import { SqliteRoomStore } from '../../server/rooms/SqliteRoomStore.js';

describe('RoomStore', () => {
  it('creates, updates, lists, and expires memory rooms after 24 hours', () => {
    const store = new MemoryRoomStore(24 * 60 * 60 * 1000);
    store.create({ roomCode: 'ABC123', lastActivityAt: 1_000 });
    expect(store.get('ABC123')?.roomCode).toBe('ABC123');
    expect(store.update('ABC123', { lastActivityAt: 2_000 })?.lastActivityAt).toBe(2_000);
    expect(store.list()).toHaveLength(1);

    const expired = store.sweepExpired(2_000 + 24 * 60 * 60 * 1000);
    expect(expired.map((room) => room.roomCode)).toEqual(['ABC123']);
    expect(store.get('ABC123')).toBeNull();
  });

  it('persists rooms in SQLite and deletes them', () => {
    const dir = fs.mkdtempSync(path.resolve('.superpowers', 'room-store-'));
    const store = new SqliteRoomStore(dir);
    store.create({ roomCode: 'SQL123', lastActivityAt: 123 });
    expect(store.get('SQL123')?.roomCode).toBe('SQL123');
    expect(store.delete('SQL123')).toBe(true);
    expect(store.get('SQL123')).toBeNull();
    store.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
});
