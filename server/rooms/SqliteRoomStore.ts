import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync, type StatementSync } from 'node:sqlite';
import type { RoomRecord, RoomStore } from './RoomStore.js';
import { ROOM_STORE_TTL_MS } from './MemoryRoomStore.js';

/**
 * SQLite-backed room store. WAL plus a busy timeout keep a background write from blocking a
 * reader, statements are prepared once, and `last_activity_at` is indexed for the TTL sweep.
 */
export class SqliteRoomStore implements RoomStore {
  private readonly db: DatabaseSync;
  private readonly getStmt: StatementSync;
  private readonly upsertStmt: StatementSync;
  private readonly deleteStmt: StatementSync;
  private readonly listStmt: StatementSync;
  private readonly expiredStmt: StatementSync;
  private readonly deleteExpiredStmt: StatementSync;

  constructor(dataDirOrPath: string, private readonly ttlMs = ROOM_STORE_TTL_MS) {
    const resolved = path.resolve(dataDirOrPath);
    const dbPath = resolved.endsWith('.sqlite') || resolved.endsWith('.db')
      ? resolved
      : path.join(resolved, 'rooms.sqlite');
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });
    this.db = new DatabaseSync(dbPath);
    this.db.exec('PRAGMA journal_mode = WAL');
    this.db.exec('PRAGMA synchronous = NORMAL');
    this.db.exec('PRAGMA busy_timeout = 5000');
    this.db.exec(
      'CREATE TABLE IF NOT EXISTS rooms (room_code TEXT PRIMARY KEY, last_activity_at INTEGER NOT NULL, payload TEXT NOT NULL)'
    );
    this.db.exec(
      'CREATE INDEX IF NOT EXISTS rooms_last_activity_at ON rooms(last_activity_at)'
    );

    this.getStmt = this.db.prepare('SELECT payload FROM rooms WHERE room_code=?');
    this.upsertStmt = this.db.prepare(
      'INSERT INTO rooms(room_code,last_activity_at,payload) VALUES (?,?,?) ON CONFLICT(room_code) DO UPDATE SET last_activity_at=excluded.last_activity_at,payload=excluded.payload'
    );
    this.deleteStmt = this.db.prepare('DELETE FROM rooms WHERE room_code=?');
    this.listStmt = this.db.prepare('SELECT payload FROM rooms');
    this.expiredStmt = this.db.prepare('SELECT payload FROM rooms WHERE last_activity_at < ?');
    this.deleteExpiredStmt = this.db.prepare('DELETE FROM rooms WHERE last_activity_at < ?');

    // Clear rows left behind by a previous run before any room is served.
    this.sweepExpired(Date.now());
  }

  create(record: RoomRecord): RoomRecord {
    const copy = { ...record };
    this.upsertStmt.run(record.roomCode, record.lastActivityAt, JSON.stringify(copy));
    return copy;
  }

  get(roomCode: string): RoomRecord | null {
    const row = this.getStmt.get(roomCode) as { payload: string } | undefined;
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
    const result = this.deleteStmt.run(roomCode);
    return result.changes > 0;
  }

  list(): RoomRecord[] {
    const rows = this.listStmt.all() as { payload: string }[];
    return rows.map((row) => JSON.parse(row.payload) as RoomRecord);
  }

  sweepExpired(now = Date.now()): RoomRecord[] {
    const cutoff = now - this.ttlMs;
    const rows = this.expiredStmt.all(cutoff) as { payload: string }[];
    if (rows.length === 0) return [];
    this.deleteExpiredStmt.run(cutoff);
    return rows.map((row) => JSON.parse(row.payload) as RoomRecord);
  }

  close(): void {
    this.db.close();
  }
}
