import crypto from 'node:crypto';
import {
  MAX_PLAYERS,
  PLAYER_PALETTE,
  type JoinErrorCode,
  type PlayerPublicState,
} from '../../shared/types/index.js';
import { getSpawnPoint } from '../game/ArenaSimulation.js';

export interface InternalPlayer extends PlayerPublicState {
  socketId: string;
  reconnectToken: string;
  inputDx: number;
  inputDy: number;
  lastInputReceivedAt: number;
}

export type JoinPlayerResult =
  | {
      ok: true;
      player: PlayerPublicState;
      reconnectToken: string;
      isReconnect: boolean;
      replacedSocketId?: string;
    }
  | {
      ok: false;
      code: JoinErrorCode;
      error: string;
    };

export class PlayerRegistry {
  private readonly playersById = new Map<string, InternalPlayer>();
  private readonly idBySocketId = new Map<string, string>();
  private readonly idByReconnectToken = new Map<string, string>();

  private toPublicState(player: InternalPlayer): PlayerPublicState {
    return {
      id: player.id,
      slotIndex: player.slotIndex,
      name: player.name,
      colorHex: player.colorHex,
      colorName: player.colorName,
      x: player.x,
      y: player.y,
      vx: player.vx,
      vy: player.vy,
      angle: player.angle,
      connected: player.connected,
      lastInputSeq: player.lastInputSeq,
      ...(player.lastInputSentAt !== undefined
        ? { lastInputSentAt: player.lastInputSentAt }
        : {}),
    };
  }

  private findFreeSlotIndex(): number | null {
    const usedSlots = new Set<number>();
    for (const player of this.playersById.values()) {
      usedSlots.add(player.slotIndex);
    }
    for (let slot = 0; slot < MAX_PLAYERS; slot++) {
      if (!usedSlots.has(slot)) return slot;
    }
    return null;
  }

  joinPlayer(params: {
    socketId: string;
    name: string;
    reconnectToken?: string;
  }): JoinPlayerResult {
    const cleanName = params.name.trim();

    // Reconnect existing player by token (never creates a duplicate)
    if (params.reconnectToken) {
      const existingId = this.idByReconnectToken.get(params.reconnectToken);
      if (existingId) {
        const existing = this.playersById.get(existingId);
        if (existing) {
          const previousSocketId = existing.socketId;
          if (previousSocketId && previousSocketId !== params.socketId) {
            this.idBySocketId.delete(previousSocketId);
          }
          existing.socketId = params.socketId;
          existing.connected = true;
          existing.inputDx = 0;
          existing.inputDy = 0;
          existing.vx = 0;
          existing.vy = 0;
          existing.lastInputSeq = 0;
          this.idBySocketId.set(params.socketId, existing.id);

          return {
            ok: true,
            player: this.toPublicState(existing),
            reconnectToken: existing.reconnectToken,
            isReconnect: true,
            ...(previousSocketId && previousSocketId !== params.socketId
              ? { replacedSocketId: previousSocketId }
              : {}),
          };
        }
      }
    }

    // Idempotent guard if same socket emits player:join twice
    const existingBySocketId = this.idBySocketId.get(params.socketId);
    if (existingBySocketId) {
      const existing = this.playersById.get(existingBySocketId);
      if (existing) {
        existing.connected = true;
        return {
          ok: true,
          player: this.toPublicState(existing),
          reconnectToken: existing.reconnectToken,
          isReconnect: true,
        };
      }
    }

    if (this.playersById.size >= MAX_PLAYERS) {
      return {
        ok: false,
        code: 'ROOM_FULL',
        error: `Room is full (${MAX_PLAYERS}/${MAX_PLAYERS} players).`,
      };
    }

    const lowerTarget = cleanName.toLowerCase();
    for (const player of this.playersById.values()) {
      if (player.name.trim().toLowerCase() === lowerTarget) {
        return {
          ok: false,
          code: 'DUPLICATE_NAME',
          error: `Nickname "${cleanName}" is already taken in this room.`,
        };
      }
    }

    const slotIndex = this.findFreeSlotIndex();
    if (slotIndex === null) {
      return {
        ok: false,
        code: 'ROOM_FULL',
        error: `Room is full (${MAX_PLAYERS}/${MAX_PLAYERS} players).`,
      };
    }

    const palette = PLAYER_PALETTE[slotIndex]!;
    const spawn = getSpawnPoint(slotIndex);
    const id = crypto.randomUUID();
    const reconnectToken = crypto.randomBytes(24).toString('hex');

    const created: InternalPlayer = {
      id,
      slotIndex,
      name: cleanName,
      colorHex: palette.hex,
      colorName: palette.name,
      x: spawn.x,
      y: spawn.y,
      vx: 0,
      vy: 0,
      angle: spawn.angle,
      connected: true,
      lastInputSeq: 0,
      socketId: params.socketId,
      reconnectToken,
      inputDx: 0,
      inputDy: 0,
      lastInputReceivedAt: Date.now(),
    };

    this.playersById.set(id, created);
    this.idBySocketId.set(params.socketId, id);
    this.idByReconnectToken.set(reconnectToken, id);

    return {
      ok: true,
      player: this.toPublicState(created),
      reconnectToken,
      isReconnect: false,
    };
  }

  markDisconnected(socketId: string): PlayerPublicState | null {
    const id = this.idBySocketId.get(socketId);
    if (!id) return null;
    const player = this.playersById.get(id);
    if (!player) return null;

    player.connected = false;
    player.inputDx = 0;
    player.inputDy = 0;
    player.vx = 0;
    player.vy = 0;
    this.idBySocketId.delete(socketId);
    return this.toPublicState(player);
  }

  removePlayer(socketId: string): PlayerPublicState | null {
    const id = this.idBySocketId.get(socketId);
    if (!id) return null;
    const player = this.playersById.get(id);
    if (!player) return null;

    this.playersById.delete(id);
    this.idBySocketId.delete(socketId);
    this.idByReconnectToken.delete(player.reconnectToken);
    return this.toPublicState(player);
  }

  updateInput(
    playerId: string,
    dx: number,
    dy: number,
    seq: number,
    sentAt?: number,
    receivedAt: number = Date.now()
  ): boolean {
    const player = this.playersById.get(playerId);
    if (!player || !player.connected) return false;
    if (!Number.isFinite(dx) || !Number.isFinite(dy)) return false;
    if (seq < player.lastInputSeq) return false;

    const magnitude = Math.hypot(dx, dy);
    if (magnitude > 1) {
      player.inputDx = dx / magnitude;
      player.inputDy = dy / magnitude;
    } else if (magnitude < 0.001) {
      player.inputDx = 0;
      player.inputDy = 0;
    } else {
      player.inputDx = dx;
      player.inputDy = dy;
    }

    player.lastInputSeq = seq;
    player.lastInputReceivedAt = receivedAt;
    if (sentAt !== undefined) {
      player.lastInputSentAt = sentAt;
    }
    return true;
  }

  getInput(playerId: string): { dx: number; dy: number } | null {
    const player = this.playersById.get(playerId);
    if (!player) return null;
    return { dx: player.inputDx, dy: player.inputDy };
  }

  setPosition(playerId: string, x: number, y: number): void {
    const player = this.playersById.get(playerId);
    if (!player) return;
    player.x = x;
    player.y = y;
  }

  getPlayerBySocket(socketId: string): InternalPlayer | null {
    const id = this.idBySocketId.get(socketId);
    if (!id) return null;
    return this.playersById.get(id) ?? null;
  }

  getPlayerById(playerId: string): PlayerPublicState | null {
    const player = this.playersById.get(playerId);
    return player ? this.toPublicState(player) : null;
  }

  getAllInternal(): IterableIterator<InternalPlayer> {
    return this.playersById.values();
  }

  listPlayers(): PlayerPublicState[] {
    return Array.from(this.playersById.values())
      .sort((a, b) => a.slotIndex - b.slotIndex)
      .map((player) => this.toPublicState(player));
  }

  connectedCount(): number {
    let count = 0;
    for (const player of this.playersById.values()) {
      if (player.connected) count++;
    }
    return count;
  }
}
