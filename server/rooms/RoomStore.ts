export interface RoomRecord {
  roomCode: string;
  lastActivityAt: number;
  [key: string]: unknown;
}

export interface RoomStore {
  create(record: RoomRecord): RoomRecord;
  get(roomCode: string): RoomRecord | null;
  update(roomCode: string, patch: Partial<RoomRecord>): RoomRecord | null;
  delete(roomCode: string): boolean;
  list(): RoomRecord[];
  sweepExpired(now?: number): RoomRecord[];
}
