import crypto from 'node:crypto';
import {
  DEFAULT_GAME_ID,
  MAX_PLAYERS,
  PLAYER_PALETTE,
  type GameId,
  type JoinErrorCode,
  type PlayerPublicState,
} from '../../shared/types/index.js';
import { getModeRules } from '../../shared/game/layouts.js';
import { getSpawnPoint } from '../../shared/game/spawns.js';

const BOT_CALLSIGNS = [
  'CPU-VIPER',
  'CPU-JAX',
  'CPU-NOVA',
  'CPU-RAZOR',
  'CPU-ECHO',
  'CPU-BLITZ',
  'CPU-FANG',
  'CPU-GHOST',
  'CPU-SHARK',
  'CPU-COBRA',
  'CPU-TITAN',
  'CPU-PULSE',
  'CPU-STORM',
  'CPU-APEX',
  'CPU-ONYX',
  'CPU-ZERO',
];

export interface InternalPlayer extends PlayerPublicState {
  socketId: string;
  reconnectToken: string;
  isBot: boolean;
  loadoutId: string;
  inputDx: number;
  inputDy: number;
  lastInputReceivedAt: number;
  fireCooldownMs: number;
  ammoRegenTimerMs: number;
  dashActiveMs: number;
  dashDirX: number;
  dashDirY: number;
  ringHitCooldownMs: number;
  lastActionSeq: number;
  botDecisionMs: number;
  padButtons: Record<string, boolean>;
  rx: number;
  ry: number;
  /** Monotonic time the phone dropped; null while connected. */
  disconnectedAt: number | null;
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

function defaultLoadoutForGame(gameId: GameId, slotIndex: number): string {
  if (gameId === 'vice-kombat') {
    const fighters = ['vex', 'kai', 'titan', 'nyx'] as const;
    return fighters[slotIndex % fighters.length]!;
  }
  if (gameId === 'syndicate-raid') {
    const classes = ['vanguard', 'striker', 'medic', 'engineer'] as const;
    return classes[slotIndex % classes.length]!;
  }
  return 'default';
}

export class PlayerRegistry {
  private readonly playersById = new Map<string, InternalPlayer>();
  private readonly idBySocketId = new Map<string, string>();
  private readonly idByReconnectToken = new Map<string, string>();
  private maxPlayers: number;
  private gameId: GameId;

  constructor(maxPlayers: number = MAX_PLAYERS, gameId: GameId = DEFAULT_GAME_ID) {
    this.maxPlayers = Math.max(1, Math.min(MAX_PLAYERS, maxPlayers));
    this.gameId = gameId;
  }

  getMaxPlayers(): number {
    return this.maxPlayers;
  }

  setMaxPlayers(maxPlayers: number, gameId?: GameId): void {
    this.maxPlayers = Math.max(1, Math.min(MAX_PLAYERS, maxPlayers));
    if (gameId) {
      this.gameId = gameId;
      for (const player of this.playersById.values()) {
        player.loadoutId = defaultLoadoutForGame(gameId, player.slotIndex);
      }
    }
  }

  setGameId(gameId: GameId): void {
    this.gameId = gameId;
    for (const player of this.playersById.values()) {
      player.loadoutId = defaultLoadoutForGame(gameId, player.slotIndex);
    }
  }

  resetCombatState(gameId: GameId = this.gameId): void {
    this.gameId = gameId;
    const rules = getModeRules(gameId);
    for (const player of this.playersById.values()) {
      player.score = 0;
      player.deaths = 0;
      player.hp = rules.maxHp;
      player.maxHp = rules.maxHp;
      player.alive = true;
      player.respawnMs = 0;
      player.ammo = rules.maxAmmo;
      player.maxAmmo = rules.maxAmmo;
      player.ammoRegenTimerMs = 0;
      player.fireCooldownMs = 0;
      player.dashCooldownMs = 0;
      player.dashActiveMs = 0;
      player.dashDirX = 0;
      player.dashDirY = 0;
      player.invulnMs = 900;
      player.ringHitCooldownMs = 0;
      player.lastActionSeq = -1;
      player.botDecisionMs = 0;
    }
  }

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
      isBot: player.isBot,
      loadoutId: player.loadoutId,
      score: player.score,
      deaths: player.deaths,
      hp: player.hp,
      maxHp: player.maxHp,
      alive: player.alive,
      respawnMs: Math.round(player.respawnMs),
      ammo: player.ammo,
      maxAmmo: player.maxAmmo,
      dashCooldownMs: Math.round(player.dashCooldownMs),
      invulnMs: Math.round(player.invulnMs),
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
    for (let slot = 0; slot < this.maxPlayers; slot++) {
      if (!usedSlots.has(slot)) return slot;
    }
    return null;
  }

  private createInternalPlayer(params: {
    socketId: string;
    name: string;
    slotIndex: number;
    isBot: boolean;
  }): InternalPlayer {
    const palette = PLAYER_PALETTE[params.slotIndex % PLAYER_PALETTE.length]!;
    const spawn = getSpawnPoint(params.slotIndex, this.maxPlayers);
    const rules = getModeRules(this.gameId);
    const id = crypto.randomUUID();
    const reconnectToken = crypto.randomBytes(24).toString('hex');

    return {
      id,
      slotIndex: params.slotIndex,
      name: params.name,
      colorHex: palette.hex,
      colorName: palette.name,
      x: spawn.x,
      y: spawn.y,
      vx: 0,
      vy: 0,
      angle: spawn.angle,
      connected: true,
      isBot: params.isBot,
      loadoutId: defaultLoadoutForGame(this.gameId, params.slotIndex),
      score: 0,
      deaths: 0,
      hp: rules.maxHp,
      maxHp: rules.maxHp,
      alive: true,
      respawnMs: 0,
      ammo: rules.maxAmmo,
      maxAmmo: rules.maxAmmo,
      dashCooldownMs: 0,
      invulnMs: 900,
      lastInputSeq: 0,
      socketId: params.socketId,
      reconnectToken,
      inputDx: 0,
      inputDy: 0,
      lastInputReceivedAt: Date.now(),
      fireCooldownMs: 0,
      ammoRegenTimerMs: 0,
      dashActiveMs: 0,
      dashDirX: 0,
      dashDirY: 0,
      ringHitCooldownMs: 0,
      lastActionSeq: -1,
      botDecisionMs: 0,
      padButtons: {},
      rx: 0,
      ry: 0,
      disconnectedAt: null,
    };
  }

  joinPlayer(params: {
    socketId: string;
    name: string;
    reconnectToken?: string;
  }): JoinPlayerResult {
    const cleanName = params.name.trim();

    if (params.reconnectToken) {
      const existingId = this.idByReconnectToken.get(params.reconnectToken);
      if (existingId) {
        const existing = this.playersById.get(existingId);
        if (existing) {
          const previousSocketId = existing.socketId;
          if (previousSocketId && previousSocketId !== params.socketId) {
            this.idBySocketId.delete(previousSocketId);
          }
          // A socket switching to another seat must not leave its old seat marked connected.
          if (this.idBySocketId.get(params.socketId) !== existing.id) {
            this.markDisconnected(params.socketId);
          }
          existing.socketId = params.socketId;
          existing.connected = true;
          existing.disconnectedAt = null;
          existing.inputDx = 0;
          existing.inputDy = 0;
          existing.vx = 0;
          existing.vy = 0;
          existing.dashActiveMs = 0;
          existing.lastInputSeq = 0;
          existing.lastActionSeq = -1;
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

    const existingBySocketId = this.idBySocketId.get(params.socketId);
    if (existingBySocketId) {
      const existing = this.playersById.get(existingBySocketId);
      if (existing) {
        existing.connected = true;
        existing.disconnectedAt = null;
        return {
          ok: true,
          player: this.toPublicState(existing),
          reconnectToken: existing.reconnectToken,
          isReconnect: true,
        };
      }
    }

    if (this.playersById.size >= this.maxPlayers) {
      return {
        ok: false,
        code: 'ROOM_FULL',
        error: `Room is full (${this.maxPlayers}/${this.maxPlayers} players).`,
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
        error: `Room is full (${this.maxPlayers}/${this.maxPlayers} players).`,
      };
    }

    const created = this.createInternalPlayer({
      socketId: params.socketId,
      name: cleanName,
      slotIndex,
      isBot: false,
    });

    this.playersById.set(created.id, created);
    this.idBySocketId.set(params.socketId, created.id);
    this.idByReconnectToken.set(created.reconnectToken, created.id);

    return {
      ok: true,
      player: this.toPublicState(created),
      reconnectToken: created.reconnectToken,
      isReconnect: false,
    };
  }

  addBot(): { ok: true; player: PlayerPublicState } | { ok: false; error: string } {
    if (this.playersById.size >= this.maxPlayers) {
      return {
        ok: false,
        error: `Room is already full (${this.maxPlayers}/${this.maxPlayers}).`,
      };
    }
    const slotIndex = this.findFreeSlotIndex();
    if (slotIndex === null) {
      return { ok: false, error: 'No open slot available.' };
    }

    const existingNames = new Set(
      Array.from(this.playersById.values()).map((p) => p.name.toLowerCase())
    );
    let botName = BOT_CALLSIGNS.find((n) => !existingNames.has(n.toLowerCase()));
    if (!botName) {
      let suffix = 1;
      while (existingNames.has(`cpu-${suffix}`)) suffix += 1;
      botName = `CPU-${suffix}`;
    }

    const bot = this.createInternalPlayer({
      socketId: `bot:${crypto.randomUUID()}`,
      name: botName,
      slotIndex,
      isBot: true,
    });
    this.playersById.set(bot.id, bot);
    return { ok: true, player: this.toPublicState(bot) };
  }

  removeBot(playerId?: string): PlayerPublicState | null {
    let target: InternalPlayer | undefined;
    if (playerId) {
      const candidate = this.playersById.get(playerId);
      if (candidate?.isBot) target = candidate;
    } else {
      const bots = Array.from(this.playersById.values())
        .filter((p) => p.isBot)
        .sort((a, b) => b.slotIndex - a.slotIndex);
      target = bots[0];
    }

    if (!target) return null;
    this.unseat(target);
    return this.toPublicState(target);
  }

  private unseat(player: InternalPlayer): void {
    this.playersById.delete(player.id);
    this.idByReconnectToken.delete(player.reconnectToken);
    if (this.idBySocketId.get(player.socketId) === player.id) {
      this.idBySocketId.delete(player.socketId);
    }
  }

  kick(playerId: string): InternalPlayer | null {
    const player = this.playersById.get(playerId);
    if (!player) return null;
    this.unseat(player);
    return player;
  }

  /** Frees seats whose phone has been gone longer than `graceMs`. */
  unseatDisconnected(graceMs: number, now: number = performance.now()): InternalPlayer[] {
    const gone = Array.from(this.playersById.values()).filter(
      (p) => p.disconnectedAt !== null && now - p.disconnectedAt > graceMs
    );
    for (const player of gone) this.unseat(player);
    return gone;
  }

  setLoadout(playerId: string, loadoutId: string): boolean {
    const player = this.playersById.get(playerId);
    if (!player) return false;
    player.loadoutId = loadoutId;
    return true;
  }

  markDisconnected(socketId: string, now: number = performance.now()): PlayerPublicState | null {
    const id = this.idBySocketId.get(socketId);
    if (!id) return null;
    const player = this.playersById.get(id);
    if (!player) return null;

    player.connected = false;
    player.disconnectedAt = now;
    player.inputDx = 0;
    player.inputDy = 0;
    player.vx = 0;
    player.vy = 0;
    player.dashActiveMs = 0;
    this.idBySocketId.delete(socketId);
    return this.toPublicState(player);
  }

  removePlayer(socketId: string): PlayerPublicState | null {
    const id = this.idBySocketId.get(socketId);
    if (!id) return null;
    const player = this.kick(id);
    return player ? this.toPublicState(player) : null;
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

  updatePadState(
    playerId: string,
    pad: {
      lx: number;
      ly: number;
      rx?: number;
      ry?: number;
      buttons: Record<string, boolean>;
      seq: number;
      sentAt?: number;
    },
    receivedAt: number = Date.now()
  ): boolean {
    const ok = this.updateInput(playerId, pad.lx, pad.ly, pad.seq, pad.sentAt, receivedAt);
    if (!ok) return false;
    const player = this.playersById.get(playerId);
    if (!player) return false;
    player.padButtons = { ...pad.buttons };
    if (pad.rx !== undefined && Number.isFinite(pad.rx)) {
      player.rx = Math.max(-1, Math.min(1, pad.rx));
    }
    if (pad.ry !== undefined && Number.isFinite(pad.ry)) {
      player.ry = Math.max(-1, Math.min(1, pad.ry));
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

  getInternalById(playerId: string): InternalPlayer | null {
    return this.playersById.get(playerId) ?? null;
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
