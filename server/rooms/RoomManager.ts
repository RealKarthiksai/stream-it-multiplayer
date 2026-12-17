import crypto from 'node:crypto';
import {
  ARENA_HEIGHT,
  ARENA_PADDING,
  ARENA_WIDTH,
  GAME_CATALOG,
  PLAYER_RADIUS,
  ROOM_CODE_ALPHABET,
  ROOM_CODE_LENGTH,
  getGameDefinition,
  type ConsoleCategory,
  type ConsoleScreen,
  type ConsoleState,
  type GameId,
  type GameSnapshot,
  type ModeKind,
  type RemotePolicy,
  type RoomPhase,
  type RoomPublicState,
  type TransportProtocol,
} from '../../shared/types/index.js';
import { tokensEqual } from '../security/tokens.js';
import type { ConsoleNavDirection, PlayerSlotActionKind } from '../../shared/events/index.js';
import { getModeRules } from '../../shared/game/layouts.js';
import { ArenaSimulation } from '../game/ArenaSimulation.js';
import { JetpackSimulation } from '../game/JetpackSimulation.js';
import { SumoSimulation } from '../game/SumoSimulation.js';
import { SwordDuelSimulation } from '../game/SwordDuelSimulation.js';
import type { GameSimulation } from '../game/types.js';
import {
  buildJoinUrl,
  buildTrustUrl,
  discoverLanInterfaces,
  generateJoinQrDataUrl,
  isForbiddenHostIp,
  isValidIpv4,
  pickPrimaryLanIp,
} from '../networking/networkDiscovery.js';
import { PlayerRegistry } from '../players/PlayerRegistry.js';
import type { RoomRecord, RoomStore } from './RoomStore.js';
import type { PersistedPlayer } from '../players/PlayerRegistry.js';

const HOST_GONE_LIMIT_MS = 30 * 60_000;
/** Rooms one server may hold at once; override with PULSE_MAX_ROOMS. */
const MAX_ROOMS = Math.max(1, Number(process.env.PULSE_MAX_ROOMS ?? 64) || 64);
const IDLE_LIMIT_MS = 6 * 60 * 60_000;
const CONSOLE_CATEGORIES: readonly ConsoleCategory[] = ['all', 'party', 'action', 'arcade'];
const CONSOLE_SCREENS: readonly ConsoleScreen[] = ['library', 'slots', 'controls', 'settings'];

function getCatalogForCategory(category: ConsoleCategory) {
  if (category === 'all') return GAME_CATALOG;
  return GAME_CATALOG.filter((g) => g.consoleCategory === category);
}

export interface ManagedRoom {
  roomCode: string;
  telemetrySessionId: string;
  gameId: GameId;
  /** Game kind of the running simulation; a change swaps the engine. */
  modeKind: ModeKind;
  maxPlayers: number;
  consoleMode: boolean;
  console: ConsoleState;
  hostSocketId: string;
  hostToken: string;
  hostConnected: boolean;
  /** Monotonic time the host screen dropped; null while connected. */
  hostGoneAt: number | null;
  lastActivityAt: number;
  phase: RoomPhase;
  selectedHostIp: string | null;
  protocol: TransportProtocol;
  trustUrl: string | null;
  joinUrl: string | null;
  qrDataUrl: string | null;
  players: PlayerRegistry;
  simulation: GameSimulation;
  lastStepAtPerf: number;
  /** Combat state changed between ticks; the tick loop flushes it as one room:updated. */
  publicStateDirty: boolean;
  /** Last QR image sent to clients, so unchanged images are not re-sent. */
  lastEmittedQr: string | null;
  qrEmittedAt: number;
  /** Time of the last combat broadcast, capped by the tick loop. */
  lastCombatEmitAt: number;
}

function createSimulationForGame(players: PlayerRegistry, gameId: GameId): GameSimulation {
  if (gameId === 'jetpack-rumble') {
    return new JetpackSimulation(players, gameId);
  }
  if (gameId === 'pulse-sumo') {
    return new SumoSimulation(players, gameId);
  }
  if (gameId === 'sword-duel') {
    const sim = new SwordDuelSimulation();
    sim.setGameId(gameId);
    return sim;
  }
  return new ArenaSimulation(players, gameId);
}

export class RoomManager {
  private readonly rooms = new Map<string, ManagedRoom>();
  private readonly roomCodeBySocket = new Map<string, string>();
  private readonly port: number;
  private readonly httpsPort: number | null;
  private readonly defaultProtocol: TransportProtocol;
  private readonly explicitPrimaryIp?: string;
  private readonly roomStore?: RoomStore;

  constructor(options: {
    port: number;
    httpsPort?: number | null;
    defaultProtocol?: TransportProtocol;
    primaryIp?: string;
    roomStore?: RoomStore;
  }) {
    this.port = options.port;
    this.httpsPort = options.httpsPort ?? null;
    this.defaultProtocol =
      options.defaultProtocol === 'https' && this.httpsPort !== null ? 'https' : 'http';
    this.explicitPrimaryIp = options.primaryIp;
    this.roomStore = options.roomStore;
  }

  private generateUniqueRoomCode(): string {
    for (let attempt = 0; attempt < 50; attempt++) {
      let code = '';
      for (let i = 0; i < ROOM_CODE_LENGTH; i++) {
        const idx = crypto.randomInt(0, ROOM_CODE_ALPHABET.length);
        code += ROOM_CODE_ALPHABET[idx];
      }
      if (!this.rooms.has(code)) {
        return code;
      }
    }
    throw new Error('Unable to allocate unique room code');
  }

  private resolveInitialHostIp(preferredIp?: string): string | null {
    if (preferredIp && !isForbiddenHostIp(preferredIp) && isValidIpv4(preferredIp)) {
      return preferredIp;
    }
    if (
      this.explicitPrimaryIp &&
      !isForbiddenHostIp(this.explicitPrimaryIp) &&
      isValidIpv4(this.explicitPrimaryIp)
    ) {
      return this.explicitPrimaryIp;
    }
    const detected = discoverLanInterfaces();
    return pickPrimaryLanIp(detected);
  }

  private async refreshRoomQr(room: ManagedRoom): Promise<void> {
    if (!room.selectedHostIp) {
      room.joinUrl = null;
      room.qrDataUrl = null;
      room.trustUrl = null;
      return;
    }
    const useHttps = room.protocol === 'https' && this.httpsPort !== null;
    const protocol: TransportProtocol = useHttps ? 'https' : 'http';
    const activePort = useHttps ? this.httpsPort! : this.port;
    room.protocol = protocol;
    room.joinUrl = buildJoinUrl(
      room.selectedHostIp,
      activePort,
      room.roomCode,
      protocol,
      room.telemetrySessionId
    );
    room.qrDataUrl = await generateJoinQrDataUrl(room.joinUrl);
    room.trustUrl =
      this.httpsPort !== null ? buildTrustUrl(room.selectedHostIp, this.port, room.roomCode) : null;
  }

  /**
   * includeQr=false omits the QR data URL (several KB) from high-frequency combat
   * updates; clients keep the last QR they received.
   */
  toPublicState(room: ManagedRoom, { includeQr = true }: { includeQr?: boolean } = {}): RoomPublicState {
    const players = room.players.listPlayers();
    const game = getGameDefinition(room.gameId);
    return {
      roomCode: room.roomCode,
      gameId: game.id,
      gameName: game.name,
      modeKind: game.modeKind,
      controllerProfile: game.controllerProfile,
      tickRate: game.tickRate,
      phase: room.phase,
      hostConnected: room.hostConnected,
      selectedHostIp: room.selectedHostIp,
      protocol: room.protocol,
      httpPort: this.port,
      httpsPort: this.httpsPort,
      trustUrl: room.trustUrl,
      joinUrl: room.joinUrl,
      ...(includeQr ? { qrDataUrl: room.qrDataUrl } : {}),
      maxPlayers: room.maxPlayers,
      consoleMode: room.consoleMode,
      roomCapacity: room.players.getRoomCapacity(),
      console: { ...room.console },
      players,
      connectedCount: room.players.connectedCount(),
      tick: room.simulation.getTick(),
    };
  }

  toGameSnapshot(room: ManagedRoom): GameSnapshot {
    const game = getGameDefinition(room.gameId);
    const rules = getModeRules(game.id);
    const winner = room.simulation.getWinner();
    const snapshot: GameSnapshot = {
      roomCode: room.roomCode,
      gameId: game.id,
      gameName: game.name,
      modeKind: game.modeKind,
      arenaLabel: game.arenaLabel,
      phase: room.phase,
      paused: room.console.paused,
      console: { ...room.console },
      tick: room.simulation.getTick(),
      serverTime: Date.now(),
      scoreLimit: rules.scoreLimit,
      ringInset: room.simulation.getRingInset(),
      winnerId: winner.winnerId,
      winnerName: winner.winnerName,
      arena: {
        width: ARENA_WIDTH,
        height: ARENA_HEIGHT,
        padding: ARENA_PADDING,
        playerRadius: PLAYER_RADIUS,
        maxPlayers: room.maxPlayers,
      },
      obstacles: room.simulation.getObstacles(),
      projectiles: room.simulation.getProjectiles(),
      players: room.players.listActivePlayers(),
    };
    room.simulation.populateSnapshot?.(snapshot);
    return snapshot;
  }

  /** False when the room table is full; callers answer with a clear error. */
  hasRoomCapacity(): boolean {
    return this.rooms.size < MAX_ROOMS;
  }

  async createRoom(params: {
    hostSocketId: string;
    preferredIp?: string;
    gameId?: GameId;
    protocol?: TransportProtocol;
    consoleMode?: boolean;
  }): Promise<{ room: RoomPublicState; hostToken: string; managed: ManagedRoom }> {
    const previousCode = this.roomCodeBySocket.get(params.hostSocketId);
    if (previousCode) {
      const prevRoom = this.rooms.get(previousCode);
      if (prevRoom && prevRoom.hostSocketId === params.hostSocketId) {
        this.deleteRoom(previousCode);
      }
    }

    if (!this.hasRoomCapacity()) {
      throw new Error('Room capacity reached');
    }

    const consoleMode = Boolean(params.consoleMode);
    const game = getGameDefinition(params.gameId);
    const roomCode = this.generateUniqueRoomCode();
    const hostToken = crypto.randomBytes(24).toString('hex');
    const players = new PlayerRegistry(game.maxPlayers, game.id, consoleMode);
    const simulation = createSimulationForGame(players, game.id);
    const desiredProtocol: TransportProtocol =
      (params.protocol ?? this.defaultProtocol) === 'https' && this.httpsPort !== null
        ? 'https'
        : 'http';

    const managed: ManagedRoom = {
      roomCode,
      telemetrySessionId: crypto.randomUUID(),
      gameId: game.id,
      modeKind: game.modeKind,
      maxPlayers: game.maxPlayers,
      consoleMode,
      console: {
        enabled: consoleMode,
        screen: 'library',
        category: 'all',
        focusedGameId: game.id,
        leaderPlayerId: null,
        remotePolicy: 'leader',
        quickMenuOpen: false,
        paused: false,
        launchingGameId: null,
        bootStartedAt: null,
      },
      hostSocketId: params.hostSocketId,
      hostToken,
      hostConnected: true,
      hostGoneAt: null,
      lastActivityAt: performance.now(),
      phase: 'lobby',
      selectedHostIp: this.resolveInitialHostIp(params.preferredIp),
      protocol: desiredProtocol,
      trustUrl: null,
      joinUrl: null,
      qrDataUrl: null,
      players,
      simulation,
      lastStepAtPerf: performance.now(),
      publicStateDirty: false,
      lastEmittedQr: null,
      qrEmittedAt: 0,
      lastCombatEmitAt: 0,
    };

    await this.refreshRoomQr(managed);
    this.rooms.set(roomCode, managed);
    this.roomCodeBySocket.set(params.hostSocketId, roomCode);
    this.persistRoom(managed);

    return {
      room: this.toPublicState(managed),
      hostToken,
      managed,
    };
  }

  /** Writes the room, its players and its host token so a restart can rebuild it. */
  persistRoom(room: ManagedRoom): void {
    if (!this.roomStore) return;
    room.lastActivityAt = performance.now();
    const record = this.toStoreRecord(room);
    // update() also proves the row is there; create() is the upsert fallback.
    const updated = this.roomStore.update(record.roomCode, record);
    if (!updated) this.roomStore.create(record);
  }

  persistAll(): void {
    if (!this.roomStore) return;
    for (const room of this.rooms.values()) this.persistRoom(room);
  }

  private toStoreRecord(room: ManagedRoom): RoomRecord {
    return {
      roomCode: room.roomCode,
      lastActivityAt: Date.now(),
      phase: room.phase,
      gameId: room.gameId,
      hostToken: room.hostToken,
      consoleMode: room.consoleMode,
      maxPlayers: room.maxPlayers,
      selectedHostIp: room.selectedHostIp,
      protocol: room.protocol,
      console: { ...room.console },
      players: room.players.snapshotForPersist(),
    };
  }

  /**
   * Rebuilds rooms, seats and reconnect tokens from the store after a restart.
   * A match that was running comes back in the lobby: its simulation cannot resume.
   */
  async restoreFromStore(): Promise<number> {
    if (!this.roomStore) return 0;
    this.roomStore.sweepExpired(Date.now());
    let restored = 0;
    for (const record of this.roomStore.list()) {
      const roomCode = typeof record.roomCode === 'string' ? record.roomCode : '';
      if (!roomCode || this.rooms.has(roomCode)) continue;

      const game = getGameDefinition(typeof record.gameId === 'string' ? record.gameId : undefined);
      const consoleMode = record.consoleMode === true;
      const maxPlayers = typeof record.maxPlayers === 'number' ? record.maxPlayers : game.maxPlayers;
      const players = new PlayerRegistry(maxPlayers, game.id, consoleMode);
      if (Array.isArray(record.players)) {
        players.restorePlayers(record.players as PersistedPlayer[]);
      }
      const simulation = createSimulationForGame(players, game.id);
      const storedConsole = (record.console ?? {}) as Partial<ConsoleState>;

      const room: ManagedRoom = {
        roomCode,
        telemetrySessionId: crypto.randomUUID(),
        gameId: game.id,
        modeKind: game.modeKind,
        maxPlayers,
        consoleMode,
        console: {
          enabled: consoleMode,
          screen: storedConsole.screen ?? 'library',
          category: storedConsole.category ?? 'all',
          focusedGameId: game.id,
          leaderPlayerId: null,
          remotePolicy: storedConsole.remotePolicy ?? 'leader',
          quickMenuOpen: false,
          paused: false,
          launchingGameId: null,
          bootStartedAt: null,
        },
        hostSocketId: '',
        hostToken:
          typeof record.hostToken === 'string'
            ? record.hostToken
            : crypto.randomBytes(24).toString('hex'),
        hostConnected: false,
        hostGoneAt: performance.now(),
        lastActivityAt: performance.now(),
        phase: record.phase === 'ended' ? 'ended' : 'lobby',
        selectedHostIp:
          typeof record.selectedHostIp === 'string' ? record.selectedHostIp : null,
        protocol: record.protocol === 'https' ? 'https' : 'http',
        trustUrl: null,
        joinUrl: null,
        qrDataUrl: null,
        players,
        simulation,
        lastStepAtPerf: performance.now(),
        publicStateDirty: false,
        lastEmittedQr: null,
        qrEmittedAt: 0,
        lastCombatEmitAt: 0,
      };

      simulation.setGameId(game.id);
      await this.refreshRoomQr(room);
      this.rooms.set(roomCode, room);
      restored += 1;
    }
    return restored;
  }

  getRoom(roomCode: string): ManagedRoom | null {
    return this.rooms.get(roomCode.trim().toUpperCase()) ?? null;
  }

  getRoomBySocket(socketId: string): ManagedRoom | null {
    const code = this.roomCodeBySocket.get(socketId);
    if (!code) return null;
    return this.rooms.get(code) ?? null;
  }

  listRooms(): ManagedRoom[] {
    return Array.from(this.rooms.values());
  }

  bindPlayerSocket(socketId: string, roomCode: string): void {
    this.roomCodeBySocket.set(socketId, roomCode);
  }

  unbindSocket(socketId: string): void {
    this.roomCodeBySocket.delete(socketId);
  }

  reclaimHost(params: {
    roomCode: string;
    hostToken: string;
    newHostSocketId: string;
  }):
    | { ok: true; room: RoomPublicState; managed: ManagedRoom; replacedSocketId: string | null }
    | { ok: false; error: string } {
    const room = this.getRoom(params.roomCode);
    if (!room) {
      return { ok: false, error: 'Room not found' };
    }
    if (!tokensEqual(room.hostToken, params.hostToken)) {
      return { ok: false, error: 'Unauthorized host token' };
    }
    const replacedSocketId =
      room.hostSocketId && room.hostSocketId !== params.newHostSocketId ? room.hostSocketId : null;
    if (replacedSocketId) {
      this.roomCodeBySocket.delete(replacedSocketId);
    }
    room.hostSocketId = params.newHostSocketId;
    room.hostConnected = true;
    room.hostGoneAt = null;
    this.roomCodeBySocket.set(params.newHostSocketId, room.roomCode);
    return { ok: true, room: this.toPublicState(room), managed: room, replacedSocketId };
  }

  markHostGone(room: ManagedRoom, now: number = performance.now()): void {
    this.roomCodeBySocket.delete(room.hostSocketId);
    room.hostSocketId = '';
    room.hostConnected = false;
    room.hostGoneAt = now;
  }

  authorizeHost(roomCode: string, hostToken: string, socketId: string): ManagedRoom | null {
    const room = this.getRoom(roomCode);
    return room && room.hostSocketId === socketId && tokensEqual(room.hostToken, hostToken) ? room : null;
  }

  /** Deletes abandoned rooms. `onExpire` runs first so sockets can be told and detached. */
  sweep(now: number, onExpire: (room: ManagedRoom) => void = () => undefined): void {
    this.roomStore?.sweepExpired(Date.now());
    for (const room of this.listRooms()) {
      const hostGone = room.hostGoneAt !== null && now - room.hostGoneAt > HOST_GONE_LIMIT_MS;
      if (!hostGone && now - room.lastActivityAt <= IDLE_LIMIT_MS) continue;
      onExpire(room);
      this.deleteRoom(room.roomCode);
    }
  }

  async selectIp(params: {
    roomCode: string;
    hostSocketId: string;
    hostToken: string;
    ip: string;
  }): Promise<{ ok: true; room: RoomPublicState } | { ok: false; error: string }> {
    const room = this.getRoom(params.roomCode);
    if (!room) return { ok: false, error: 'Room not found' };
    if (room.hostSocketId !== params.hostSocketId || !tokensEqual(room.hostToken, params.hostToken)) {
      return { ok: false, error: 'Only the room host can change the network address' };
    }
    if (isForbiddenHostIp(params.ip) || !isValidIpv4(params.ip)) {
      return { ok: false, error: 'Please select a valid local IPv4 address (not localhost)' };
    }

    room.selectedHostIp = params.ip.trim();
    await this.refreshRoomQr(room);
    return { ok: true, room: this.toPublicState(room) };
  }

  async setProtocol(params: {
    roomCode: string;
    hostSocketId: string;
    hostToken: string;
    protocol: TransportProtocol;
  }): Promise<{ ok: true; room: RoomPublicState } | { ok: false; error: string }> {
    const room = this.getRoom(params.roomCode);
    if (!room) return { ok: false, error: 'Room not found' };
    if (room.hostSocketId !== params.hostSocketId || !tokensEqual(room.hostToken, params.hostToken)) {
      return { ok: false, error: 'Only the room host can change the room protocol' };
    }
    if (params.protocol === 'https' && this.httpsPort === null) {
      return {
        ok: false,
        error: 'HTTPS listener is unavailable on this server.',
      };
    }

    room.protocol = params.protocol;
    await this.refreshRoomQr(room);
    return { ok: true, room: this.toPublicState(room) };
  }

  private applyGameSelection(
    room: ManagedRoom,
    gameId: GameId,
    allowBench: boolean
  ): { ok: true; room: RoomPublicState } | { ok: false; error: string } {
    if (room.phase !== 'lobby') {
      return { ok: false, error: 'Return to lobby before changing games' };
    }

    const game = getGameDefinition(gameId);
    const currentCount = room.players.listPlayers().length;
    if (!allowBench && !room.consoleMode && currentCount > game.maxPlayers) {
      return {
        ok: false,
        error: `${game.name} supports up to ${game.maxPlayers} players, but ${currentCount} have already joined.`,
      };
    }

    const prevModeKind = getGameDefinition(room.gameId).modeKind;
    room.gameId = game.id;
    room.modeKind = game.modeKind;
    room.maxPlayers = game.maxPlayers;
    room.console.focusedGameId = game.id;
    room.players.setMaxPlayers(game.maxPlayers, game.id);

    if (prevModeKind !== game.modeKind) {
      room.simulation.close?.();
      room.simulation = createSimulationForGame(room.players, game.id);
    }
    room.simulation.setGameId(game.id);
    this.refreshLeader(room);
    this.persistRoom(room);
    return { ok: true, room: this.toPublicState(room) };
  }

  refreshLeader(room: ManagedRoom): boolean {
    const currentId = room.console.leaderPlayerId;
    if (currentId) {
      const current = room.players.getInternalById(currentId);
      if (current && current.connected && !current.isBot) {
        const hasSeatedHuman = room.players
          .getActiveInternal()
          .some((p) => p.connected && !p.isBot);
        if (current.seated || !hasSeatedHuman) {
          return false;
        }
      }
    }
    const candidate = room.players.findLeaderCandidate();
    const nextId = candidate?.id ?? null;
    if (nextId !== room.console.leaderPlayerId) {
      room.console.leaderPlayerId = nextId;
      return true;
    }
    return false;
  }

  private resolveConsoleActor(roomCode: string, socketId: string, requireLeader: boolean) {
    const room = this.getRoom(roomCode);
    if (!room) return { ok: false as const, error: 'Room not found' };
    const isHost = room.hostSocketId === socketId;
    const player = room.players.getPlayerBySocket(socketId);
    const isLeader = Boolean(player && !player.isBot && room.console.leaderPlayerId === player.id);

    if (!isHost) {
      if (!player || player.isBot || !player.connected) {
        return { ok: false as const, error: 'Only connected console players can use remote actions.' };
      }
      if (requireLeader && room.console.remotePolicy === 'leader' && !isLeader) {
        return {
          ok: false as const,
          error: 'Only Console Leader (P1) can control menus right now.',
        };
      }
    }

    return { ok: true as const, room, player, isHost, isLeader };
  }

  selectGame(params: {
    roomCode: string;
    hostSocketId: string;
    hostToken: string;
    gameId: GameId;
    allowBench?: boolean;
  }): { ok: true; room: RoomPublicState } | { ok: false; error: string } {
    const room = this.getRoom(params.roomCode);
    if (!room) return { ok: false, error: 'Room not found' };
    if (room.hostSocketId !== params.hostSocketId || !tokensEqual(room.hostToken, params.hostToken)) {
      return { ok: false, error: 'Only the room host can change the game' };
    }
    return this.applyGameSelection(room, params.gameId, Boolean(params.allowBench));
  }

  addBot(params: {
    roomCode: string;
    hostSocketId: string;
    hostToken: string;
    count?: number;
  }): { ok: true; room: RoomPublicState } | { ok: false; error: string } {
    const room = this.getRoom(params.roomCode);
    if (!room) return { ok: false, error: 'Room not found' };
    if (room.hostSocketId !== params.hostSocketId || !tokensEqual(room.hostToken, params.hostToken)) {
      return { ok: false, error: 'Only the room host can add AI bots' };
    }
    if (room.phase !== 'lobby') {
      return { ok: false, error: 'Return to lobby before adding AI bots' };
    }
    const targetCount = params.count ?? 1;
    for (let i = 0; i < targetCount; i++) {
      const added = room.players.addBot();
      if (!added.ok) {
        if (i === 0) return { ok: false, error: added.error };
        break;
      }
    }
    return { ok: true, room: this.toPublicState(room) };
  }

  removeBot(params: {
    roomCode: string;
    hostSocketId: string;
    hostToken: string;
    playerId?: string;
  }): { ok: true; room: RoomPublicState } | { ok: false; error: string } {
    const room = this.getRoom(params.roomCode);
    if (!room) return { ok: false, error: 'Room not found' };
    if (room.hostSocketId !== params.hostSocketId || !tokensEqual(room.hostToken, params.hostToken)) {
      return { ok: false, error: 'Only the room host can remove AI bots' };
    }
    if (room.phase !== 'lobby') {
      return { ok: false, error: 'Return to lobby before removing AI bots' };
    }
    const removed = room.players.removeBot(params.playerId);
    if (!removed) return { ok: false, error: 'No AI bot to remove' };
    return { ok: true, room: this.toPublicState(room) };
  }

  private applyPhaseTransition(
    room: ManagedRoom,
    phase: RoomPhase,
    resetPositions: boolean
  ): { ok: true; room: RoomPublicState; managed: ManagedRoom } {
    room.phase = phase;
    room.lastStepAtPerf = performance.now();
    room.console.paused = false;
    room.console.quickMenuOpen = false;
    if (phase !== 'playing') {
      room.console.launchingGameId = null;
      room.console.bootStartedAt = null;
    }

    if (phase === 'lobby' && room.consoleMode) {
      room.players.reallocateActiveSeats();
      this.refreshLeader(room);
    }

    if (resetPositions) {
      room.simulation.resetPlayerPositions();
      room.simulation.resetTick();
    } else if (phase !== 'playing') {
      room.simulation.onMatchEnd?.();
      for (const player of room.players.getAllInternal()) {
        player.inputDx = 0;
        player.inputDy = 0;
        player.vx = 0;
        player.vy = 0;
      }
    }

    this.persistRoom(room);
    return { ok: true, room: this.toPublicState(room), managed: room };
  }

  transitionPhase(params: {
    roomCode: string;
    hostSocketId: string;
    hostToken: string;
    phase: RoomPhase;
    resetPositions?: boolean;
  }): { ok: true; room: RoomPublicState; managed: ManagedRoom } | { ok: false; error: string } {
    const room = this.getRoom(params.roomCode);
    if (!room) return { ok: false, error: 'Room not found' };
    if (room.hostSocketId !== params.hostSocketId || !tokensEqual(room.hostToken, params.hostToken)) {
      return { ok: false, error: 'Only the room host can control the game state' };
    }
    room.console.launchingGameId = null;
    room.console.bootStartedAt = null;
    return this.applyPhaseTransition(room, params.phase, Boolean(params.resetPositions));
  }

  navigateConsole(
    roomCode: string,
    socketId: string,
    dir: ConsoleNavDirection
  ): { ok: true; room: RoomPublicState; managed: ManagedRoom } | { ok: false; error: string } {
    const auth = this.resolveConsoleActor(roomCode, socketId, true);
    if (!auth.ok) return auth;
    const { room } = auth;

    if (room.phase === 'playing') {
      if (dir === 'back' && room.console.quickMenuOpen) {
        room.console.quickMenuOpen = false;
        room.console.paused = false;
        room.lastStepAtPerf = performance.now();
        return { ok: true, room: this.toPublicState(room), managed: room };
      }
      return { ok: false, error: 'Use PS Home quick menu during gameplay.' };
    }

    if (room.phase === 'ended') {
      if (dir === 'confirm') {
        const res = this.applyPhaseTransition(room, 'playing', true);
        return res;
      }
      if (dir === 'back') {
        room.console.screen = 'library';
        return this.applyPhaseTransition(room, 'lobby', true);
      }
      return { ok: true, room: this.toPublicState(room), managed: room };
    }

    const catalog = getCatalogForCategory(room.console.category);
    if (dir === 'left' || dir === 'right') {
      if (room.console.screen === 'library' && catalog.length > 0) {
        const idx = catalog.findIndex((g) => g.id === room.console.focusedGameId);
        const curIdx = idx >= 0 ? idx : 0;
        const delta = dir === 'right' ? 1 : -1;
        const nextIdx = (curIdx + delta + catalog.length) % catalog.length;
        room.console.focusedGameId = catalog[nextIdx]!.id;
      } else {
        const sIdx = CONSOLE_SCREENS.indexOf(room.console.screen);
        const delta = dir === 'right' ? 1 : -1;
        room.console.screen =
          CONSOLE_SCREENS[(sIdx + delta + CONSOLE_SCREENS.length) % CONSOLE_SCREENS.length]!;
      }
      return { ok: true, room: this.toPublicState(room), managed: room };
    }

    if (dir === 'up' || dir === 'down') {
      if (room.console.screen === 'library') {
        const cIdx = CONSOLE_CATEGORIES.indexOf(room.console.category);
        const delta = dir === 'down' ? 1 : -1;
        const nextCat =
          CONSOLE_CATEGORIES[(cIdx + delta + CONSOLE_CATEGORIES.length) % CONSOLE_CATEGORIES.length]!;
        room.console.category = nextCat;
        const nextCatalog = getCatalogForCategory(nextCat);
        if (nextCatalog.length > 0 && !nextCatalog.some((g) => g.id === room.console.focusedGameId)) {
          room.console.focusedGameId = nextCatalog[0]!.id;
        }
      } else if (dir === 'up') {
        room.console.screen = 'library';
      }
      return { ok: true, room: this.toPublicState(room), managed: room };
    }

    if (dir === 'confirm') {
      if (room.console.screen === 'library' && room.console.focusedGameId !== room.gameId) {
        const staged = this.applyGameSelection(room, room.console.focusedGameId, true);
        if (!staged.ok) return staged;
        room.console.screen = 'slots';
        return { ok: true, room: staged.room, managed: room };
      }
      return this.launchConsoleGame(roomCode, socketId, {
        gameId: room.console.focusedGameId,
        skipSplash: true,
      });
    }

    if (dir === 'back') {
      room.console.screen = 'library';
      return { ok: true, room: this.toPublicState(room), managed: room };
    }

    return { ok: true, room: this.toPublicState(room), managed: room };
  }

  setConsoleScreen(
    roomCode: string,
    socketId: string,
    payload: { screen?: ConsoleScreen; category?: ConsoleCategory; focusedGameId?: GameId }
  ): { ok: true; room: RoomPublicState; managed: ManagedRoom } | { ok: false; error: string } {
    const auth = this.resolveConsoleActor(roomCode, socketId, true);
    if (!auth.ok) return auth;
    const { room } = auth;
    if (payload.category !== undefined) {
      room.console.category = payload.category;
      const list = getCatalogForCategory(payload.category);
      if (list.length > 0 && !list.some((g) => g.id === room.console.focusedGameId)) {
        room.console.focusedGameId = list[0]!.id;
      }
    }
    if (payload.focusedGameId !== undefined) {
      room.console.focusedGameId = payload.focusedGameId;
    }
    if (payload.screen !== undefined) {
      room.console.screen = payload.screen;
    }
    return { ok: true, room: this.toPublicState(room), managed: room };
  }

  stageConsoleGame(
    roomCode: string,
    socketId: string,
    gameId: GameId
  ): { ok: true; room: RoomPublicState; managed: ManagedRoom } | { ok: false; error: string } {
    const auth = this.resolveConsoleActor(roomCode, socketId, true);
    if (!auth.ok) return auth;
    const { room } = auth;
    if (room.phase !== 'lobby') {
      this.applyPhaseTransition(room, 'lobby', true);
    }
    const res = this.applyGameSelection(room, gameId, true);
    if (!res.ok) return res;
    return { ok: true, room: res.room, managed: room };
  }

  launchConsoleGame(
    roomCode: string,
    socketId: string,
    options: { gameId?: GameId; skipSplash?: boolean }
  ): { ok: true; room: RoomPublicState; managed: ManagedRoom } | { ok: false; error: string } {
    const auth = this.resolveConsoleActor(roomCode, socketId, true);
    if (!auth.ok) return auth;
    const { room } = auth;

    const targetGameId = options.gameId ?? room.console.focusedGameId ?? room.gameId;
    if (room.phase !== 'lobby') {
      this.applyPhaseTransition(room, 'lobby', true);
    }
    if (targetGameId !== room.gameId) {
      const staged = this.applyGameSelection(room, targetGameId, true);
      if (!staged.ok) return staged;
    }

    if (room.players.getActiveInternal().length === 0) {
      return { ok: false, error: 'Seat at least 1 player or AI bot before launching.' };
    }

    const res = this.applyPhaseTransition(room, 'playing', true);
    if (!options.skipSplash) {
      room.console.launchingGameId = room.gameId;
      room.console.bootStartedAt = Date.now();
    }
    return { ok: true, room: this.toPublicState(room), managed: room };
  }

  completeBootSplash(room: ManagedRoom, nowWall: number = Date.now()): boolean {
    if (!room.console.launchingGameId || room.console.bootStartedAt === null) return false;
    if (nowWall - room.console.bootStartedAt < 1100) return false;
    room.console.launchingGameId = null;
    room.console.bootStartedAt = null;
    room.lastStepAtPerf = performance.now();
    return true;
  }

  setQuickMenu(
    roomCode: string,
    socketId: string,
    open: boolean
  ): { ok: true; room: RoomPublicState; managed: ManagedRoom } | { ok: false; error: string } {
    const auth = this.resolveConsoleActor(roomCode, socketId, true);
    if (!auth.ok) return auth;
    const { room } = auth;
    if (room.phase !== 'playing') {
      return { ok: false, error: 'Pause menu is only available during gameplay.' };
    }
    room.console.quickMenuOpen = open;
    room.console.paused = open;
    room.lastStepAtPerf = performance.now();
    if (!open) {
      const now = Date.now();
      for (const p of room.players.getActiveInternal()) {
        p.lastInputReceivedAt = now;
      }
    }
    return { ok: true, room: this.toPublicState(room), managed: room };
  }

  returnConsoleHome(
    roomCode: string,
    socketId: string,
    targetScreen: ConsoleScreen = 'library'
  ): { ok: true; room: RoomPublicState; managed: ManagedRoom } | { ok: false; error: string } {
    const auth = this.resolveConsoleActor(roomCode, socketId, true);
    if (!auth.ok) return auth;
    const { room } = auth;
    room.console.screen = targetScreen;
    return this.applyPhaseTransition(room, 'lobby', true);
  }

  rematchConsoleGame(
    roomCode: string,
    socketId: string
  ): { ok: true; room: RoomPublicState; managed: ManagedRoom } | { ok: false; error: string } {
    const auth = this.resolveConsoleActor(roomCode, socketId, true);
    if (!auth.ok) return auth;
    const { room } = auth;
    if (room.players.getActiveInternal().length === 0) {
      return { ok: false, error: 'Seat at least 1 player before starting.' };
    }
    return this.applyPhaseTransition(room, 'playing', true);
  }

  setConsolePolicy(
    roomCode: string,
    socketId: string,
    remotePolicy: RemotePolicy
  ): { ok: true; room: RoomPublicState; managed: ManagedRoom } | { ok: false; error: string } {
    const auth = this.resolveConsoleActor(roomCode, socketId, true);
    if (!auth.ok) return auth;
    const { room, isHost, isLeader } = auth;
    if (!isHost && !isLeader) {
      return { ok: false, error: 'Only Console Leader or Host can change remote permissions.' };
    }
    room.console.remotePolicy = remotePolicy;
    return { ok: true, room: this.toPublicState(room), managed: room };
  }

  transferLeader(
    roomCode: string,
    socketId: string,
    targetPlayerId: string
  ): { ok: true; room: RoomPublicState; managed: ManagedRoom } | { ok: false; error: string } {
    const auth = this.resolveConsoleActor(roomCode, socketId, true);
    if (!auth.ok) return auth;
    const { room, isHost, isLeader } = auth;
    if (!isHost && !isLeader) {
      return { ok: false, error: 'Only Console Leader or Host can transfer the Crown.' };
    }
    const target = room.players.getInternalById(targetPlayerId);
    if (!target || target.isBot || !target.connected) {
      return { ok: false, error: 'Crown target must be a connected human player.' };
    }
    room.console.leaderPlayerId = target.id;
    return { ok: true, room: this.toPublicState(room), managed: room };
  }

  handleSlotAction(
    roomCode: string,
    socketId: string,
    payload: {
      action: PlayerSlotActionKind;
      targetSlotIndex?: number;
      targetPlayerId?: string;
    }
  ): { ok: true; room: RoomPublicState; managed: ManagedRoom } | { ok: false; error: string } {
    const auth = this.resolveConsoleActor(roomCode, socketId, false);
    if (!auth.ok) return auth;
    const { room, player, isHost, isLeader } = auth;
    const actorId = player?.id ?? '';
    const hasControl = isHost || isLeader || room.console.remotePolicy === 'open';

    if (room.phase === 'playing') {
      return {
        ok: false,
        error: 'Pause to Slots before changing seats during an active match.',
      };
    }

    switch (payload.action) {
      case 'ready': {
        if (!player) return { ok: false, error: 'Host cannot toggle player ready.' };
        room.players.setReady(player.id);
        break;
      }
      case 'claim': {
        if (!player || payload.targetSlotIndex === undefined) {
          return { ok: false, error: 'Choose an active seat to claim.' };
        }
        const res = room.players.claimActiveSlot(player.id, payload.targetSlotIndex, hasControl);
        if (!res.ok) return res;
        this.refreshLeader(room);
        break;
      }
      case 'swap': {
        if (!player || !payload.targetPlayerId) {
          return { ok: false, error: 'Choose a player to swap seats with.' };
        }
        const res = room.players.swapActiveSlots(player.id, payload.targetPlayerId, hasControl);
        if (!res.ok) return res;
        this.refreshLeader(room);
        break;
      }
      case 'bench': {
        const res = room.players.moveToBench(actorId, payload.targetPlayerId, hasControl);
        if (!res.ok) return res;
        this.refreshLeader(room);
        break;
      }
      case 'add_bot_slot': {
        if (!hasControl) return { ok: false, error: 'Only Console Leader can add bots.' };
        const res = room.players.addBot(payload.targetSlotIndex);
        if (!res.ok) return res;
        break;
      }
      case 'remove_slot': {
        if (!hasControl) return { ok: false, error: 'Only Console Leader can remove slots.' };
        const occupant = room.players.removeSlotOccupant({
          targetSlotIndex: payload.targetSlotIndex,
          targetPlayerId: payload.targetPlayerId,
        });
        if (!occupant) return { ok: false, error: 'Slot is already empty.' };
        this.refreshLeader(room);
        break;
      }
    }

    return { ok: true, room: this.toPublicState(room), managed: room };
  }

  deleteRoom(roomCode: string): void {
    const normalized = roomCode.trim().toUpperCase();
    const room = this.rooms.get(normalized);
    if (!room) return;
    room.simulation.close?.();
    this.roomCodeBySocket.delete(room.hostSocketId);
    for (const player of room.players.getAllInternal()) {
      this.roomCodeBySocket.delete(player.socketId);
    }
    this.rooms.delete(normalized);
    this.roomStore?.delete(normalized);
  }
}
