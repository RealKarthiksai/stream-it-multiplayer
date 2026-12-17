import type { GameSimulation } from './types.js';
import type { GameId, GameSnapshot, RoomPhase } from '../../shared/types/index.js';

export interface SwordPlayerState {
  playerId: string;
  name: string;
  colorHex: string;
  hp: number;
  maxHp: number;
  alive: boolean;
  respawnMs: number;
  score: number;
  kills: number;
  controlledByMotion: boolean;
  lastMotion: {
    seq: number;
    timestamp: number;
    latencyMs: number | null;
    gesture: string;
  } | null;
}

export class SwordDuelSimulation implements GameSimulation {
  private gameId: GameId = 'sword-duel';
  private tick = 0;
  private players: Map<string, SwordPlayerState> = new Map();
  private obstacles: { x: number; y: number; w: number; h: number }[] = [];
  private projectiles: { id: string; x: number; y: number; vx: number; vy: number; ownerId: string; ttlMs: number; radius: number; colorHex: string; bouncesLeft: number }[] = [];
  private ringInset = 0;
  private winner: { winnerId: string | null; winnerName: string | null } = { winnerId: null, winnerName: null };

  setGameId(gameId: GameId): void {
    this.gameId = gameId;
  }

  getGameId(): GameId {
    return this.gameId;
  }

  getTick(): number {
    return this.tick;
  }

  resetTick(): void {
    this.tick = 0;
  }

  resetPlayerPositions(): void {
    // No-op for sword-duel in stage 1
  }

  applyInput(playerId: string, dx: number, dy: number, seq: number, sentAt?: number, receivedAt?: number, aim?: { x: number; y: number }): boolean {
    // Sword-duel uses motion controls in stage 1; pad input is not used
    return false;
  }

  triggerAction(playerId: string, action: string, seq: number): boolean {
    // Actions are processed via motion in stage 1
    return false;
  }

  getObstacles(): { x: number; y: number; w: number; h: number }[] {
    return this.obstacles;
  }

  getProjectiles(): { id: string; x: number; y: number; vx: number; vy: number; ownerId: string; ttlMs: number; radius: number; colorHex: string; bouncesLeft: number }[] {
    return this.projectiles;
  }

  getRingInset(): number {
    return this.ringInset;
  }

  getWinner(): { winnerId: string | null; winnerName: string | null } {
    return this.winner;
  }

  populateSnapshot(_snapshot: GameSnapshot): void {
    // Players are populated by RoomManager.toGameSnapshot from room.players.listActivePlayers().
    // This simulation only needs to provide obstacles, projectiles, ringInset, and winner.
  }

  handleMotion(playerId: string, payload: { seq: number; timestamp: number; latencyMs: number | null; gesture: string }): void {
    const player = this.players.get(playerId);
    if (!player) return;

    player.lastMotion = {
      seq: payload.seq,
      timestamp: payload.timestamp,
      latencyMs: payload.latencyMs,
      gesture: payload.gesture,
    };
  }

  resetPlayers(players: Array<{ id: string; name: string; colorHex: string; maxHp: number }>): void {
    this.players.clear();
    for (const p of players) {
      this.players.set(p.id, {
        playerId: p.id,
        name: p.name,
        colorHex: p.colorHex,
        hp: p.maxHp,
        maxHp: p.maxHp,
        alive: true,
        respawnMs: 0,
        score: 0,
        kills: 0,
        controlledByMotion: true,
        lastMotion: null,
      });
    }
  }

  startGame(): void {
    this.winner = { winnerId: null, winnerName: null };
    this.projectiles = [];
  }

  step(_phase: RoomPhase, _dtSeconds: number, _now?: number): { matchEnded: boolean; combatChanged: boolean } {
    // Stage 1: no simulation logic, just relay motion
    return { matchEnded: false, combatChanged: false };
  }
}
