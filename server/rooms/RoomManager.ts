import crypto from 'node:crypto';
import {
  ARENA_HEIGHT,
  ARENA_PADDING,
  ARENA_WIDTH,
  PLAYER_RADIUS,
  ROOM_CODE_ALPHABET,
  ROOM_CODE_LENGTH,
  getGameDefinition,
  type GameId,
  type GameSnapshot,
  type RoomPhase,
  type RoomPublicState,
} from '../../shared/types/index.js';
import { getModeRules } from '../../shared/game/layouts.js';
import { ArenaSimulation } from '../game/ArenaSimulation.js';
import { GamepadBridgeSimulation } from '../game/GamepadBridgeSimulation.js';
import { KombatSimulation } from '../game/KombatSimulation.js';
import { RaidSimulation } from '../game/RaidSimulation.js';
import { SmashSimulation } from '../game/SmashSimulation.js';
import type { GameSimulation } from '../game/types.js';
import {
  buildJoinUrl,
  discoverLanInterfaces,
  generateJoinQrDataUrl,
  isForbiddenHostIp,
  isValidIpv4,
  pickPrimaryLanIp,
} from '../networking/networkDiscovery.js';
import { PlayerRegistry } from '../players/PlayerRegistry.js';

export interface ManagedRoom {
  roomCode: string;
  gameId: GameId;
  maxPlayers: number;
  hostSocketId: string;
  hostToken: string;
  hostConnected: boolean;
  phase: RoomPhase;
  selectedHostIp: string | null;
  joinUrl: string | null;
  qrDataUrl: string | null;
  players: PlayerRegistry;
  simulation: GameSimulation;
  lastStepAtPerf: number;
}

function createSimulationForGame(players: PlayerRegistry, gameId: GameId): GameSimulation {
  const def = getGameDefinition(gameId);
  switch (def.modeKind) {
    case 'kombat':
      return new KombatSimulation(players, gameId);
    case 'smash':
      return new SmashSimulation(players, gameId);
    case 'raid':
      return new RaidSimulation(players, gameId);
    case 'gamepad':
      return new GamepadBridgeSimulation(players, gameId);
    case 'arena':
    default:
      return new ArenaSimulation(players, gameId);
  }
}

export class RoomManager {
  private readonly rooms = new Map<string, ManagedRoom>();
  private readonly roomCodeBySocket = new Map<string, string>();
  private readonly port: number;
  private readonly explicitPrimaryIp?: string;

  constructor(options: { port: number; primaryIp?: string }) {
    this.port = options.port;
    this.explicitPrimaryIp = options.primaryIp;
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
      return;
    }
    room.joinUrl = buildJoinUrl(room.selectedHostIp, this.port, room.roomCode);
    room.qrDataUrl = await generateJoinQrDataUrl(room.joinUrl);
  }

  toPublicState(room: ManagedRoom): RoomPublicState {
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
      joinUrl: room.joinUrl,
      qrDataUrl: room.qrDataUrl,
      maxPlayers: room.maxPlayers,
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
      players: room.players.listPlayers(),
    };
    room.simulation.populateSnapshot?.(snapshot);
    return snapshot;
  }

  async createRoom(params: {
    hostSocketId: string;
    preferredIp?: string;
    gameId?: GameId;
  }): Promise<{ room: RoomPublicState; hostToken: string; managed: ManagedRoom }> {
    const previousCode = this.roomCodeBySocket.get(params.hostSocketId);
    if (previousCode) {
      const prevRoom = this.rooms.get(previousCode);
      if (prevRoom && prevRoom.hostSocketId === params.hostSocketId) {
        this.deleteRoom(previousCode);
      }
    }

    const game = getGameDefinition(params.gameId);
    const roomCode = this.generateUniqueRoomCode();
    const hostToken = crypto.randomBytes(24).toString('hex');
    const players = new PlayerRegistry(game.maxPlayers, game.id);
    const simulation = createSimulationForGame(players, game.id);

    const managed: ManagedRoom = {
      roomCode,
      gameId: game.id,
      maxPlayers: game.maxPlayers,
      hostSocketId: params.hostSocketId,
      hostToken,
      hostConnected: true,
      phase: 'lobby',
      selectedHostIp: this.resolveInitialHostIp(params.preferredIp),
      joinUrl: null,
      qrDataUrl: null,
      players,
      simulation,
      lastStepAtPerf: performance.now(),
    };

    await this.refreshRoomQr(managed);
    this.rooms.set(roomCode, managed);
    this.roomCodeBySocket.set(params.hostSocketId, roomCode);

    return {
      room: this.toPublicState(managed),
      hostToken,
      managed,
    };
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
  }): { ok: true; room: RoomPublicState; managed: ManagedRoom } | { ok: false; error: string } {
    const room = this.getRoom(params.roomCode);
    if (!room) {
      return { ok: false, error: 'Room not found' };
    }
    if (room.hostToken !== params.hostToken) {
      return { ok: false, error: 'Unauthorized host token' };
    }
    if (room.hostSocketId && room.hostSocketId !== params.newHostSocketId) {
      this.roomCodeBySocket.delete(room.hostSocketId);
    }
    room.hostSocketId = params.newHostSocketId;
    room.hostConnected = true;
    this.roomCodeBySocket.set(params.newHostSocketId, room.roomCode);
    return { ok: true, room: this.toPublicState(room), managed: room };
  }

  async selectIp(params: {
    roomCode: string;
    hostSocketId: string;
    hostToken: string;
    ip: string;
  }): Promise<{ ok: true; room: RoomPublicState } | { ok: false; error: string }> {
    const room = this.getRoom(params.roomCode);
    if (!room) return { ok: false, error: 'Room not found' };
    if (room.hostSocketId !== params.hostSocketId || room.hostToken !== params.hostToken) {
      return { ok: false, error: 'Only the room host can change the network address' };
    }
    if (isForbiddenHostIp(params.ip) || !isValidIpv4(params.ip)) {
      return { ok: false, error: 'Please select a valid local IPv4 address (not localhost)' };
    }

    room.selectedHostIp = params.ip.trim();
    await this.refreshRoomQr(room);
    return { ok: true, room: this.toPublicState(room) };
  }

  selectGame(params: {
    roomCode: string;
    hostSocketId: string;
    hostToken: string;
    gameId: GameId;
  }): { ok: true; room: RoomPublicState } | { ok: false; error: string } {
    const room = this.getRoom(params.roomCode);
    if (!room) return { ok: false, error: 'Room not found' };
    if (room.hostSocketId !== params.hostSocketId || room.hostToken !== params.hostToken) {
      return { ok: false, error: 'Only the room host can change the game' };
    }
    if (room.phase !== 'lobby') {
      return { ok: false, error: 'Return to lobby before changing games' };
    }

    const game = getGameDefinition(params.gameId);
    const currentCount = room.players.listPlayers().length;
    if (currentCount > game.maxPlayers) {
      return {
        ok: false,
        error: `${game.name} supports up to ${game.maxPlayers} players, but ${currentCount} have already joined.`,
      };
    }

    const prevModeKind = getGameDefinition(room.gameId).modeKind;
    room.gameId = game.id;
    room.maxPlayers = game.maxPlayers;
    room.players.setMaxPlayers(game.maxPlayers, game.id);

    if (prevModeKind !== game.modeKind) {
      room.simulation.close?.();
      room.simulation = createSimulationForGame(room.players, game.id);
    }
    room.simulation.setGameId(game.id);
    return { ok: true, room: this.toPublicState(room) };
  }

  addBot(params: {
    roomCode: string;
    hostSocketId: string;
    hostToken: string;
    count?: number;
  }): { ok: true; room: RoomPublicState } | { ok: false; error: string } {
    const room = this.getRoom(params.roomCode);
    if (!room) return { ok: false, error: 'Room not found' };
    if (room.hostSocketId !== params.hostSocketId || room.hostToken !== params.hostToken) {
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
    if (room.hostSocketId !== params.hostSocketId || room.hostToken !== params.hostToken) {
      return { ok: false, error: 'Only the room host can remove AI bots' };
    }
    if (room.phase !== 'lobby') {
      return { ok: false, error: 'Return to lobby before removing AI bots' };
    }
    const removed = room.players.removeBot(params.playerId);
    if (!removed) return { ok: false, error: 'No AI bot to remove' };
    return { ok: true, room: this.toPublicState(room) };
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
    if (room.hostSocketId !== params.hostSocketId || room.hostToken !== params.hostToken) {
      return { ok: false, error: 'Only the room host can control the game state' };
    }

    room.phase = params.phase;
    room.lastStepAtPerf = performance.now();
    if (params.resetPositions) {
      room.simulation.resetPlayerPositions();
      room.simulation.resetTick();
    } else if (params.phase !== 'playing') {
      for (const player of room.players.getAllInternal()) {
        player.inputDx = 0;
        player.inputDy = 0;
        player.vx = 0;
        player.vy = 0;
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
  }
}
