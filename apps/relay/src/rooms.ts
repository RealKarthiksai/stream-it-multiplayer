import crypto from 'node:crypto';
import {
  RELAY_ROOM_CODE_ALPHABET,
  RELAY_ROOM_CODE_LENGTH,
} from '../../../shared/relay/protocol.js';

export interface RelayRoom {
  roomCode: string;
  hostToken: string | null;
  maxPlayers: number;
  createdAt: number;
  expiresAt: number;
  players: Map<string, { connected: boolean }>;
  reconnectSlots: Map<string, { playerId: string; expiresAt: number }>;
}

export interface RelayRoomStore {
  createRoom(maxPlayers?: number): RelayRoom;
  getRoom(roomCode: string): RelayRoom | null;
  deleteRoom(roomCode: string): boolean;
  playerJoin(roomCode: string, playerId: string):
    | { ok: true; playerId: string; reconnectToken: string }
    | { ok: false; reason: 'room_not_found' | 'room_full' };
  disconnectPlayer(roomCode: string, playerId: string): { ok: true } | { ok: false };
  reconnectPlayer(roomCode: string, reconnectToken: string):
    | { ok: true; playerId: string }
    | { ok: false; reason: 'reconnect_expired' | 'room_not_found' };
}

export class InMemoryRoomRegistry implements RelayRoomStore {
  private readonly rooms = new Map<string, RelayRoom>();
  private readonly now: () => number;
  private readonly defaultMaxPlayers: number;
  private readonly ttlMs: number;
  private readonly reconnectWindowMs: number;

  constructor(options: {
    now?: () => number;
    maxPlayers?: number;
    ttlMs?: number;
    reconnectWindowMs?: number;
  } = {}) {
    this.now = options.now ?? (() => Date.now());
    this.defaultMaxPlayers = options.maxPlayers ?? 16;
    this.ttlMs = options.ttlMs ?? 30 * 60_000;
    this.reconnectWindowMs = options.reconnectWindowMs ?? 60_000;
  }

  createRoom(maxPlayers = this.defaultMaxPlayers): RelayRoom {
    const bounded = Math.max(2, Math.min(16, maxPlayers));
    let roomCode = '';
    do {
      roomCode = '';
      for (let i = 0; i < RELAY_ROOM_CODE_LENGTH; i++) {
        roomCode += RELAY_ROOM_CODE_ALPHABET[
          crypto.randomInt(0, RELAY_ROOM_CODE_ALPHABET.length)
        ];
      }
    } while (this.rooms.has(roomCode));
    const now = this.now();
    const room: RelayRoom = {
      roomCode,
      hostToken: crypto.randomBytes(18).toString('base64url'),
      maxPlayers: bounded,
      createdAt: now,
      expiresAt: now + this.ttlMs,
      players: new Map(),
      reconnectSlots: new Map(),
    };
    this.rooms.set(roomCode, room);
    return room;
  }

  getRoom(roomCode: string): RelayRoom | null {
    const room = this.rooms.get(roomCode.toUpperCase());
    if (!room) return null;
    if (room.expiresAt <= this.now()) {
      this.rooms.delete(room.roomCode);
      return null;
    }
    return room;
  }

  deleteRoom(roomCode: string): boolean {
    return this.rooms.delete(roomCode.toUpperCase());
  }

  playerJoin(roomCode: string, playerId: string):
    | { ok: true; playerId: string; reconnectToken: string }
    | { ok: false; reason: 'room_not_found' | 'room_full' } {
    const room = this.getRoom(roomCode);
    if (!room) return { ok: false, reason: 'room_not_found' };
    const connectedCount = [...room.players.values()].filter((player) => player.connected).length;
    if (connectedCount >= room.maxPlayers) return { ok: false, reason: 'room_full' };
    const reconnectToken = crypto.randomBytes(18).toString('base64url');
    room.players.set(playerId, { connected: true });
    room.reconnectSlots.set(reconnectToken, {
      playerId,
      expiresAt: this.now() + this.reconnectWindowMs,
    });
    return { ok: true, playerId, reconnectToken };
  }

  disconnectPlayer(roomCode: string, playerId: string):
    { ok: true } | { ok: false } {
    const room = this.getRoom(roomCode);
    const player = room?.players.get(playerId);
    if (!room || !player) return { ok: false };
    player.connected = false;
    return { ok: true };
  }

  reconnectPlayer(roomCode: string, reconnectToken: string):
    | { ok: true; playerId: string }
    | { ok: false; reason: 'reconnect_expired' | 'room_not_found' } {
    const room = this.getRoom(roomCode);
    if (!room) return { ok: false, reason: 'room_not_found' };
    const slot = room.reconnectSlots.get(reconnectToken);
    if (!slot) return { ok: false, reason: 'reconnect_expired' };
    if (slot.expiresAt < this.now()) {
      room.reconnectSlots.delete(reconnectToken);
      return { ok: false, reason: 'reconnect_expired' };
    }
    const player = room.players.get(slot.playerId);
    if (!player) return { ok: false, reason: 'reconnect_expired' };
    player.connected = true;
    return { ok: true, playerId: slot.playerId };
  }
}
