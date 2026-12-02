import type { RoomRecord, RoomStore } from './RoomStore.js';

export const ROOM_STORE_TTL_MS = 24 * 60 * 60 * 1000;

export class MemoryRoomStore implements RoomStore {
  private readonly rooms = new Map<string, RoomRecord>();

  constructor(private readonly ttlMs = ROOM_STORE_TTL_MS) {}

  create(record: RoomRecord): RoomRecord {
    const copy = { ...record };
    this.rooms.set(record.roomCode, copy);
    return { ...copy };
  }

  get(roomCode: string): RoomRecord | null {
    const record = this.rooms.get(roomCode);
    return record ? { ...record } : null;
  }

  update(roomCode: string, patch: Partial<RoomRecord>): RoomRecord | null {
    const record = this.rooms.get(roomCode);
    if (!record) return null;
    const updated = { ...record, ...patch, roomCode };
    this.rooms.set(roomCode, updated);
    return { ...updated };
  }

  delete(roomCode: string): boolean {
    return this.rooms.delete(roomCode);
  }

  list(): RoomRecord[] {
    return [...this.rooms.values()].map((record) => ({ ...record }));
  }

  sweepExpired(now = Date.now()): RoomRecord[] {
    const expired: RoomRecord[] = [];
    for (const [roomCode, record] of this.rooms) {
      if (now - record.lastActivityAt >= this.ttlMs) {
        expired.push({ ...record });
        this.rooms.delete(roomCode);
      }
    }
    return expired;
  }
}
