import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { RoomRecord, RoomStore } from './RoomStore.js';
import { ROOM_STORE_TTL_MS } from './MemoryRoomStore.js';

export class SqliteRoomStore implements RoomStore {
  private readonly db: DatabaseSync;

  constructor(dataDirOrPath: string, private readonly ttlMs = ROOM_STORE_TTL_MS) {
    const resolved = path.resolve(dataDirOrPath);
    const dbPath = resolved.endsWith('.sqlite') || resolved.endsWith('.db')
      ? resolved
      : path.join(resolved, 'rooms.sqlite');
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });
    this.db = new DatabaseSync(dbPath);
    this.db.exec(
      'CREATE TABLE IF NOT EXISTS rooms (room_code TEXT PRIMARY KEY, last_activity_at INTEGER NOT NULL, payload TEXT NOT NULL)'
    );
  }

  create(record: RoomRecord): RoomRecord {
    const copy = { ...record };
    this.db.prepare(
      'INSERT INTO rooms(room_code,last_activity_at,payload) VALUES (?,?,?) ON CONFLICT(room_code) DO UPDATE SET last_activity_at=excluded.last_activity_at,payload=excluded.payload'
    ).run(record.roomCode, record.lastActivityAt, JSON.stringify(copy));
    return copy;
  }

  get(roomCode: string): RoomRecord | null {
    const row = this.db.prepare('SELECT payload FROM rooms WHERE room_code=?').get(roomCode) as
      | { payload: string }
      | undefined;
    return row ? (JSON.parse(row.payload) as RoomRecord) : null;
  }

  update(roomCode: string, patch: Partial<RoomRecord>): RoomRecord | null {
    const current = this.get(roomCode);
    if (!current) return null;
    const updated = { ...current, ...patch, roomCode };
    this.create(updated);
    return updated;
  }

  delete(roomCode: string): boolean {
    const result = this.db.prepare('DELETE FROM rooms WHERE room_code=?').run(roomCode);
    return result.changes > 0;
  }

  list(): RoomRecord[] {
    const rows = this.db.prepare('SELECT payload FROM rooms').all() as { payload: string }[];
    return rows.map((row) => JSON.parse(row.payload) as RoomRecord);
  }

  sweepExpired(now = Date.now()): RoomRecord[] {
    const cutoff = now - this.ttlMs;
    const rows = this.db
      .prepare('SELECT payload FROM rooms WHERE last_activity_at < ?')
      .all(cutoff) as { payload: string }[];
    this.db.prepare('DELETE FROM rooms WHERE last_activity_at < ?').run(cutoff);
    return rows.map((row) => JSON.parse(row.payload) as RoomRecord);
  }

  close(): void {
    this.db.close();
  }
}
