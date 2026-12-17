import crypto from 'node:crypto';
import {
  DEFAULT_GAME_ID,
  MAX_PLAYERS,
  PLAYER_PALETTE,
  type GameId,
  type JetpackWeaponId,
  type JoinErrorCode,
  type PlayerPublicState,
} from '../../shared/types/index.js';
import { JETPACK_RULES } from '../../shared/game/jetpack.js';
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
  loadoutsByGame: Partial<Record<GameId, string>>;
  mappingsByGame: Partial<Record<GameId, { presetName: string; summary: string }>>;
  manualBench: boolean;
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
  // Pulse Sumo party state
  shieldCharges: number;
  megaMs: number;
  turboMs: number;
  comboStreak: number;
  // Jetpack Rumble state
  aimX: number;
  aimY: number;
  jetting: boolean;
  jetFuel: number;
  maxJetFuel: number;
  meleeCooldownMs: number;
  weapon: JetpackWeaponId;
  shieldHp: number;
  rapidMs: number;
  damageBoostMs: number;
}

/** The part of a player that survives a server restart. Sockets are not kept. */
export interface PersistedPlayer {
  id: string;
  slotIndex: number;
  activeSlotIndex: number | null;
  seated: boolean;
  manualBench: boolean;
  ready: boolean;
  name: string;
  colorHex: string;
  colorName: string;
  isBot: boolean;
  loadoutId: string;
  loadoutsByGame: Partial<Record<GameId, string>>;
  mappingsByGame: Partial<Record<GameId, { presetName: string; summary: string }>>;
  reconnectToken: string;
  score: number;
  deaths: number;
  hp: number;
  maxHp: number;
  alive: boolean;
  ammo: number;
  maxAmmo: number;
  invulnMs: number;
  weapon: JetpackWeaponId;
  shieldCharges: number;
  megaMs: number;
  turboMs: number;
  comboStreak: number;
  shieldHp: number;
  rapidMs: number;
  damageBoostMs: number;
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
  void gameId;
  void slotIndex;
  return 'default';
}

export class PlayerRegistry {
  private readonly playersById = new Map<string, InternalPlayer>();
  private readonly idBySocketId = new Map<string, string>();
  private readonly idByReconnectToken = new Map<string, string>();
  private maxPlayers: number;
  private gameId: GameId;
  private readonly consoleMode: boolean;

  constructor(
    maxPlayers: number = MAX_PLAYERS,
    gameId: GameId = DEFAULT_GAME_ID,
    consoleMode: boolean = false
  ) {
    this.maxPlayers = Math.max(1, Math.min(MAX_PLAYERS, maxPlayers));
    this.gameId = gameId;
    this.consoleMode = consoleMode;
  }

  getMaxPlayers(): number {
    return this.maxPlayers;
  }

  getRoomCapacity(): number {
    return this.consoleMode ? MAX_PLAYERS : this.maxPlayers;
  }

  isConsoleMode(): boolean {
    return this.consoleMode;
  }

  private syncPlayerGameMetadata(player: InternalPlayer, gameId: GameId): void {
    player.loadoutId = player.loadoutsByGame[gameId] ?? defaultLoadoutForGame(gameId, player.slotIndex);
    const savedMap = player.mappingsByGame[gameId];
    player.mappingPreset = savedMap?.presetName;
    player.mappingSummary = savedMap?.summary;
  }

  setMaxPlayers(maxPlayers: number, gameId?: GameId): void {
    this.maxPlayers = Math.max(1, Math.min(MAX_PLAYERS, maxPlayers));
    if (gameId) {
      this.gameId = gameId;
      for (const player of this.playersById.values()) {
        this.syncPlayerGameMetadata(player, gameId);
      }
    }
    if (this.consoleMode) {
      this.reallocateActiveSeats();
    }
  }

  setGameId(gameId: GameId): void {
    this.gameId = gameId;
    for (const player of this.playersById.values()) {
      this.syncPlayerGameMetadata(player, gameId);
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
      player.shieldCharges = 0;
      player.megaMs = 0;
      player.turboMs = 0;
      player.comboStreak = 0;
      player.aimX = 1;
      player.aimY = 0;
      player.jetting = false;
      player.jetFuel = JETPACK_RULES.jetFuel;
      player.maxJetFuel = JETPACK_RULES.jetFuel;
      player.meleeCooldownMs = 0;
      player.weapon = 'assault';
      player.shieldHp = 0;
      player.rapidMs = 0;
      player.damageBoostMs = 0;
    }
  }

  private toPublicState(player: InternalPlayer): PlayerPublicState {
    return {
      id: player.id,
      slotIndex: player.slotIndex,
      activeSlotIndex: player.activeSlotIndex,
      seated: player.seated,
      ready: player.ready,
      ...(player.mappingPreset ? { mappingPreset: player.mappingPreset } : {}),
      ...(player.mappingSummary ? { mappingSummary: player.mappingSummary } : {}),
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
      shieldCharges: player.shieldCharges,
      megaMs: Math.round(player.megaMs),
      turboMs: Math.round(player.turboMs),
      comboStreak: player.comboStreak,
      jetFuel: Math.round(player.jetFuel),
      maxJetFuel: Math.round(player.maxJetFuel),
      jetting: player.jetting,
      fireCooldownMs: Math.round(player.fireCooldownMs),
      meleeCooldownMs: Math.round(player.meleeCooldownMs),
      ...(this.gameId === 'jetpack-rumble'
        ? {
            weapon: player.weapon,
            shieldHp: Math.round(player.shieldHp),
            rapidMs: Math.round(player.rapidMs),
            damageBoostMs: Math.round(player.damageBoostMs),
          }
        : {}),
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
    const cap = this.getRoomCapacity();
    for (let slot = 0; slot < cap; slot++) {
      if (!usedSlots.has(slot)) return slot;
    }
    return null;
  }

  private findFreeActiveSlotIndex(): number | null {
    const used = new Set<number>();
    for (const player of this.playersById.values()) {
      if (player.seated && player.activeSlotIndex !== null) {
        used.add(player.activeSlotIndex);
      }
    }
    for (let seat = 0; seat < this.maxPlayers; seat++) {
      if (!used.has(seat)) return seat;
    }
    return null;
  }

  private createInternalPlayer(params: {
    socketId: string;
    name: string;
    slotIndex: number;
    activeSlotIndex: number | null;
    isBot: boolean;
  }): InternalPlayer {
    const palette = PLAYER_PALETTE[params.slotIndex % PLAYER_PALETTE.length]!;
    const spawnSlot = params.activeSlotIndex ?? params.slotIndex;
    const spawn = getSpawnPoint(spawnSlot, this.maxPlayers);
    const rules = getModeRules(this.gameId);
    const id = crypto.randomUUID();
    const reconnectToken = crypto.randomBytes(24).toString('hex');
    const defaultLoadout = defaultLoadoutForGame(this.gameId, params.slotIndex);

    return {
      id,
      slotIndex: params.slotIndex,
      activeSlotIndex: params.activeSlotIndex,
      seated: params.activeSlotIndex !== null,
      manualBench: false,
      ready: params.isBot,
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
      loadoutId: defaultLoadout,
      loadoutsByGame: { [this.gameId]: defaultLoadout },
      mappingsByGame: {},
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
      shieldCharges: 0,
      megaMs: 0,
      turboMs: 0,
      comboStreak: 0,
      aimX: 1,
      aimY: 0,
      jetting: false,
      jetFuel: JETPACK_RULES.jetFuel,
      maxJetFuel: JETPACK_RULES.jetFuel,
      meleeCooldownMs: 0,
      weapon: 'assault',
      shieldHp: 0,
      rapidMs: 0,
      damageBoostMs: 0,
    };
  }

  /**
   * Re-binds a seat to a new socket. The phone's input/action sequence counters ride along
   * on the join handshake so a late pre-ack packet can never ratchet the server floor past
   * the post-ack stream (which would silently drop every input until the counter caught up).
   */
  private reattachPlayer(
    existing: InternalPlayer,
    socketId: string,
    seq?: { inputSeq?: number; actionSeq?: number }
  ): JoinPlayerResult {
    const previousSocketId = existing.socketId;
    if (previousSocketId && previousSocketId !== socketId) {
      this.idBySocketId.delete(previousSocketId);
    }
    // A socket switching to another seat must not leave its old seat marked connected.
    if (this.idBySocketId.get(socketId) !== existing.id) {
      this.markDisconnected(socketId);
    }
    existing.socketId = socketId;
    existing.connected = true;
    existing.disconnectedAt = null;
    existing.inputDx = 0;
    existing.inputDy = 0;
    existing.vx = 0;
    existing.vy = 0;
    existing.dashActiveMs = 0;
    existing.padButtons = {};
    existing.rx = 0;
    existing.ry = 0;
    existing.lastInputSeq =
      seq?.inputSeq !== undefined && Number.isFinite(seq.inputSeq) ? Math.max(0, Math.trunc(seq.inputSeq)) : 0;
    existing.lastActionSeq =
      seq?.actionSeq !== undefined && Number.isFinite(seq.actionSeq)
        ? Math.max(-1, Math.trunc(seq.actionSeq))
        : -1;
    this.idBySocketId.set(socketId, existing.id);

    return {
      ok: true,
      player: this.toPublicState(existing),
      reconnectToken: existing.reconnectToken,
      isReconnect: true,
      ...(previousSocketId && previousSocketId !== socketId
        ? { replacedSocketId: previousSocketId }
        : {}),
    };
  }

  joinPlayer(params: {
    socketId: string;
    name: string;
    reconnectToken?: string;
    joinToBench?: boolean;
    inputSeq?: number;
    actionSeq?: number;
  }): JoinPlayerResult {
    const cleanName = params.name.trim();

    if (params.reconnectToken) {
      const existingId = this.idByReconnectToken.get(params.reconnectToken);
      if (existingId) {
        const existing = this.playersById.get(existingId);
        if (existing) return this.reattachPlayer(existing, params.socketId, params);
      }
    }

    const existingBySocketId = this.idBySocketId.get(params.socketId);
    if (existingBySocketId) {
      const existing = this.playersById.get(existingBySocketId);
      if (existing) {
        existing.connected = true;
        existing.disconnectedAt = null;
        if (params.inputSeq !== undefined && Number.isFinite(params.inputSeq)) {
          existing.lastInputSeq = Math.max(0, Math.trunc(params.inputSeq));
        }
        if (params.actionSeq !== undefined && Number.isFinite(params.actionSeq)) {
          existing.lastActionSeq = Math.max(-1, Math.trunc(params.actionSeq));
        }
        return {
          ok: true,
          player: this.toPublicState(existing),
          reconnectToken: existing.reconnectToken,
          isReconnect: true,
        };
      }
    }

    // Reclaim by nickname before the capacity check: a room full of seats (including this
    // phone's own disconnected one) must let its owner back in.
    const lowerTarget = cleanName.toLowerCase();
    for (const player of this.playersById.values()) {
      if (player.name.trim().toLowerCase() === lowerTarget) {
        // A phone that lost its saved session (cleared storage, killed tab) can take its
        // own disconnected seat back by nickname instead of waiting out the unseat grace.
        if (!player.isBot && !player.connected) {
          return this.reattachPlayer(player, params.socketId, params);
        }
        return {
          ok: false,
          code: 'DUPLICATE_NAME',
          error: `Nickname "${cleanName}" is already taken in this room.`,
        };
      }
    }

    const roomCapacity = this.getRoomCapacity();
    if (this.playersById.size >= roomCapacity) {
      return {
        ok: false,
        code: 'ROOM_FULL',
        error: `Room is full (${roomCapacity}/${roomCapacity} players).`,
      };
    }

    const slotIndex = this.findFreeSlotIndex();
    if (slotIndex === null) {
      return {
        ok: false,
        code: 'ROOM_FULL',
        error: `Room is full (${roomCapacity}/${roomCapacity} players).`,
      };
    }

    const activeSlotIndex = params.joinToBench ? null : this.findFreeActiveSlotIndex();
    if (!this.consoleMode && activeSlotIndex === null) {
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
      activeSlotIndex,
      isBot: false,
    });

    if (params.inputSeq !== undefined && Number.isFinite(params.inputSeq)) {
      created.lastInputSeq = Math.max(0, Math.trunc(params.inputSeq));
    }
    if (params.actionSeq !== undefined && Number.isFinite(params.actionSeq)) {
      created.lastActionSeq = Math.max(-1, Math.trunc(params.actionSeq));
    }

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

  addBot(targetActiveSlot?: number): { ok: true; player: PlayerPublicState } | { ok: false; error: string } {
    const roomCapacity = this.getRoomCapacity();
    if (this.playersById.size >= roomCapacity) {
      return {
        ok: false,
        error: `Room is already full (${roomCapacity}/${roomCapacity}).`,
      };
    }
    const slotIndex = this.findFreeSlotIndex();
    if (slotIndex === null) {
      return { ok: false, error: 'No open console slot available.' };
    }

    let activeSlotIndex: number | null = null;
    if (targetActiveSlot !== undefined) {
      if (targetActiveSlot < 0 || targetActiveSlot >= this.maxPlayers) {
        return { ok: false, error: `Active slot ${targetActiveSlot + 1} is out of range.` };
      }
      const occupant = this.getByActiveSlot(targetActiveSlot);
      if (occupant) {
        return { ok: false, error: `Seat P${targetActiveSlot + 1} is already occupied.` };
      }
      activeSlotIndex = targetActiveSlot;
    } else {
      activeSlotIndex = this.findFreeActiveSlotIndex();
      if (activeSlotIndex === null) {
        return { ok: false, error: `All ${this.maxPlayers} active seats are already filled.` };
      }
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
      activeSlotIndex,
      isBot: true,
    });
    this.playersById.set(bot.id, bot);
    return { ok: true, player: this.toPublicState(bot) };
  }

  private getByActiveSlot(activeSlot: number): InternalPlayer | undefined {
    for (const player of this.playersById.values()) {
      if (player.seated && player.activeSlotIndex === activeSlot) {
        return player;
      }
    }
    return undefined;
  }

  reallocateActiveSeats(): void {
    const all = Array.from(this.playersById.values());
    const used = new Set<number>();

    const assignSeat = (player: InternalPlayer, seat: number) => {
      player.activeSlotIndex = seat;
      player.seated = true;
      used.add(seat);
    };

    const nextFree = (): number | null => {
      for (let i = 0; i < this.maxPlayers; i++) {
        if (!used.has(i)) return i;
      }
      return null;
    };

    // Pass 1: Keep non-benched humans currently holding valid active seats in range.
    const humans = all
      .filter((p) => !p.isBot && !p.manualBench)
      .sort((a, b) => (a.activeSlotIndex ?? 99) - (b.activeSlotIndex ?? 99) || a.slotIndex - b.slotIndex);

    for (const p of all) {
      p.seated = false;
    }

    for (const h of humans) {
      if (h.activeSlotIndex !== null && h.activeSlotIndex < this.maxPlayers && !used.has(h.activeSlotIndex)) {
        assignSeat(h, h.activeSlotIndex);
      }
    }

    // Pass 2: Seat displaced or previously auto-benched humans before bots.
    for (const h of humans) {
      if (h.seated) continue;
      const seat = nextFree();
      if (seat !== null) {
        assignSeat(h, seat);
      } else {
        h.activeSlotIndex = null;
        h.seated = false;
      }
    }

    // Pass 3: Preserve bots already in valid free seats, then backfill remaining seats.
    const bots = all
      .filter((p) => p.isBot && !p.manualBench)
      .sort((a, b) => (a.activeSlotIndex ?? 99) - (b.activeSlotIndex ?? 99) || a.slotIndex - b.slotIndex);
    for (const b of bots) {
      if (b.activeSlotIndex !== null && b.activeSlotIndex < this.maxPlayers && !used.has(b.activeSlotIndex)) {
        assignSeat(b, b.activeSlotIndex);
      }
    }
    for (const b of bots) {
      if (b.seated) continue;
      const seat = nextFree();
      if (seat !== null) {
        assignSeat(b, seat);
      } else {
        b.activeSlotIndex = null;
        b.seated = false;
      }
    }

    // Ensure manual-bench players always remain null/unseated.
    for (const p of all) {
      if (!p.seated || p.manualBench) {
        p.activeSlotIndex = null;
        p.seated = false;
      }
    }
  }

  claimActiveSlot(
    actorId: string,
    targetActiveSlot: number,
    actorIsLeader: boolean
  ): { ok: true } | { ok: false; error: string } {
    if (targetActiveSlot < 0 || targetActiveSlot >= this.maxPlayers) {
      return { ok: false, error: `Seat ${targetActiveSlot + 1} is outside active game range (1-${this.maxPlayers}).` };
    }
    const actor = this.playersById.get(actorId);
    if (!actor) return { ok: false, error: 'Player not found.' };

    const occupant = this.getByActiveSlot(targetActiveSlot);
    if (occupant?.id === actor.id) {
      actor.manualBench = false;
      return { ok: true };
    }

    const oldActorSeat = actor.seated ? actor.activeSlotIndex : null;
    if (occupant) {
      if (occupant.isBot) {
        actor.activeSlotIndex = targetActiveSlot;
        actor.seated = true;
        actor.manualBench = false;
        const fallbackSeat =
          oldActorSeat !== null ? oldActorSeat : this.findFreeActiveSlotIndex();
        occupant.activeSlotIndex = fallbackSeat;
        occupant.seated = fallbackSeat !== null;
        return { ok: true };
      }

      if (!actorIsLeader && occupant.connected) {
        return {
          ok: false,
          error: `Seat ${targetActiveSlot + 1} belongs to ${occupant.name}. Ask P1 Leader to swap.`,
        };
      }

      occupant.activeSlotIndex = oldActorSeat;
      occupant.seated = oldActorSeat !== null;
      occupant.manualBench = oldActorSeat === null;
      actor.activeSlotIndex = targetActiveSlot;
      actor.seated = true;
      actor.manualBench = false;
      return { ok: true };
    }

    actor.activeSlotIndex = targetActiveSlot;
    actor.seated = true;
    actor.manualBench = false;
    return { ok: true };
  }

  swapActiveSlots(
    actorId: string,
    targetPlayerId: string,
    actorIsLeader: boolean
  ): { ok: true } | { ok: false; error: string } {
    if (!actorIsLeader) {
      return { ok: false, error: 'Only Console Leader can swap players.' };
    }
    const a = this.playersById.get(actorId);
    const b = this.playersById.get(targetPlayerId);
    if (!a || !b) return { ok: false, error: 'Player not found.' };
    const aSeat = a.seated ? a.activeSlotIndex : null;
    const bSeat = b.seated ? b.activeSlotIndex : null;
    a.activeSlotIndex = bSeat;
    a.seated = bSeat !== null;
    a.manualBench = bSeat === null;
    b.activeSlotIndex = aSeat;
    b.seated = aSeat !== null;
    b.manualBench = aSeat === null;
    return { ok: true };
  }

  moveToBench(
    actorId: string,
    targetPlayerId: string | undefined,
    actorIsLeader: boolean
  ): { ok: true } | { ok: false; error: string } {
    const targetId = targetPlayerId ?? actorId;
    if (targetId !== actorId && !actorIsLeader) {
      return { ok: false, error: 'Only Console Leader can bench other players.' };
    }
    const target = this.playersById.get(targetId);
    if (!target) return { ok: false, error: 'Player not found.' };
    target.activeSlotIndex = null;
    target.seated = false;
    target.manualBench = true;
    target.ready = false;
    return { ok: true };
  }

  setReady(playerId: string, ready?: boolean): boolean {
    const player = this.playersById.get(playerId);
    if (!player) return false;
    player.ready = ready ?? !player.ready;
    return true;
  }

  setMappingBadge(playerId: string, gameId: GameId, presetName: string, summary: string): boolean {
    const player = this.playersById.get(playerId);
    if (!player) return false;
    player.mappingsByGame[gameId] = { presetName, summary };
    if (gameId === this.gameId) {
      player.mappingPreset = presetName;
      player.mappingSummary = summary;
    }
    return true;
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
    player.loadoutsByGame[this.gameId] = loadoutId;
    return true;
  }

  removeSlotOccupant(params: {
    targetSlotIndex?: number;
    targetPlayerId?: string;
  }): InternalPlayer | null {
    const target = params.targetPlayerId
      ? this.playersById.get(params.targetPlayerId)
      : params.targetSlotIndex !== undefined
        ? this.getByActiveSlot(params.targetSlotIndex)
        : undefined;
    if (!target) return null;
    this.unseat(target);
    return target;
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
    player.padButtons = {};
    player.rx = 0;
    player.ry = 0;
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
    if (!player || !player.connected || !player.seated) return false;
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

  /** Locks the right-thumb aim vector for cartridges that aim independently of movement. */
  updateAim(playerId: string, ax: number, ay: number): boolean {
    const player = this.playersById.get(playerId);
    if (!player || !player.connected) return false;
    if (!Number.isFinite(ax) || !Number.isFinite(ay)) return false;
    const magnitude = Math.hypot(ax, ay);
    if (magnitude < 0.001) return false;
    player.aimX = ax / magnitude;
    player.aimY = ay / magnitude;
    player.angle = Math.atan2(player.aimY, player.aimX);
    return true;
  }

  /** Swaps the carried gun; the simulation calls this when a crate is picked up. */
  setWeapon(playerId: string, weapon: JetpackWeaponId): boolean {
    const player = this.playersById.get(playerId);
    if (!player) return false;
    player.weapon = weapon;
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

  snapshotForPersist(): PersistedPlayer[] {
    return Array.from(this.playersById.values()).map((player) => ({
      id: player.id,
      slotIndex: player.slotIndex,
      activeSlotIndex: player.activeSlotIndex,
      seated: player.seated,
      manualBench: player.manualBench,
      ready: player.ready,
      name: player.name,
      colorHex: player.colorHex,
      colorName: player.colorName,
      isBot: player.isBot,
      loadoutId: player.loadoutId,
      loadoutsByGame: { ...player.loadoutsByGame },
      mappingsByGame: { ...player.mappingsByGame },
      reconnectToken: player.reconnectToken,
      score: player.score,
      deaths: player.deaths,
      hp: player.hp,
      maxHp: player.maxHp,
      alive: player.alive,
      ammo: player.ammo,
      maxAmmo: player.maxAmmo,
      invulnMs: player.invulnMs,
      weapon: player.weapon,
      shieldCharges: player.shieldCharges,
      megaMs: player.megaMs,
      turboMs: player.turboMs,
      comboStreak: player.comboStreak,
      shieldHp: player.shieldHp,
      rapidMs: player.rapidMs,
      damageBoostMs: player.damageBoostMs,
    }));
  }

  /**
   * Rebuilds players from a persisted snapshot. Humans come back disconnected: their seat
   * and reconnect token stay, so the phone can reclaim the same player after the restart.
   */
  restorePlayers(records: readonly PersistedPlayer[], now: number = performance.now()): void {
    for (const record of records) {
      if (!record || typeof record.id !== 'string') continue;
      const created = this.createInternalPlayer({
        socketId: '',
        name: record.name,
        slotIndex: record.slotIndex,
        activeSlotIndex: record.activeSlotIndex,
        isBot: record.isBot,
      });
      const player: InternalPlayer = {
        ...created,
        ...record,
        socketId: record.isBot ? `bot:${record.id}` : '',
        connected: record.isBot,
        disconnectedAt: record.isBot ? null : now,
        lastInputReceivedAt: now,
      };
      this.playersById.set(player.id, player);
      this.idByReconnectToken.set(player.reconnectToken, player.id);
    }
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

  getActiveInternal(): InternalPlayer[] {
    return Array.from(this.playersById.values())
      .filter((p) => p.seated && p.activeSlotIndex !== null)
      .sort((a, b) => (a.activeSlotIndex ?? a.slotIndex) - (b.activeSlotIndex ?? b.slotIndex));
  }

  listPlayers(): PlayerPublicState[] {
    return Array.from(this.playersById.values())
      .sort((a, b) => a.slotIndex - b.slotIndex)
      .map((player) => this.toPublicState(player));
  }

  listActivePlayers(): PlayerPublicState[] {
    return this.getActiveInternal().map((player) => this.toPublicState(player));
  }

  findLeaderCandidate(): InternalPlayer | null {
    const humans = Array.from(this.playersById.values()).filter(
      (p) => !p.isBot && p.connected
    );
    if (humans.length === 0) return null;
    humans.sort((a, b) => {
      if (a.seated !== b.seated) return a.seated ? -1 : 1;
      return (a.activeSlotIndex ?? a.slotIndex) - (b.activeSlotIndex ?? b.slotIndex);
    });
    return humans[0] ?? null;
  }

  connectedCount(): number {
    let count = 0;
    for (const player of this.playersById.values()) {
      if (player.connected) count++;
    }
    return count;
  }
}
