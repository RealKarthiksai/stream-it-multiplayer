import type {
  ControllerHudPayload,
  PartyActionKind,
  PlayerActionKind,
} from '../../shared/events/index.js';
import type {
  ArenaObstacle,
  GameId,
  GameSnapshot,
  ProjectilePublicState,
  RoomPhase,
} from '../../shared/types/index.js';

export interface SimulationStepResult {
  matchEnded: boolean;
  combatChanged: boolean;
}

export interface GameSimulation {
  setGameId(gameId: GameId): void;
  getGameId(): GameId;
  getTick(): number;
  resetTick(): void;
  resetPlayerPositions(): void;
  applyInput(
    playerId: string,
    dx: number,
    dy: number,
    seq: number,
    sentAt?: number,
    receivedAt?: number
  ): boolean;
  triggerAction(playerId: string, action: PlayerActionKind, seq: number): boolean;
  handlePartyAction?(
    playerId: string,
    payload: { kind: PartyActionKind; value?: string; targetId?: string; seq: number }
  ): boolean;
  getPrivateControllerHud?(
    roomCode: string,
    playerId: string
  ): Partial<ControllerHudPayload> | null;
  applyPadState?(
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
    receivedAt?: number
  ): boolean;
  setLoadout?(playerId: string, loadoutId: string): boolean;
  castCrowdVote?(playerId: string, modifierId: string): boolean;
  step(phase: RoomPhase, dtSeconds: number, now?: number): SimulationStepResult;
  getObstacles(): ArenaObstacle[];
  getProjectiles(): ProjectilePublicState[];
  getRingInset(): number;
  getWinner(): { winnerId: string | null; winnerName: string | null };
  populateSnapshot?(snapshot: GameSnapshot): void;
  /** The player's phone dropped, left or was removed: release anything held on their behalf. */
  onPlayerGone?(playerId: string): void;
  onMatchEnd?(): void;
  close?(): void;
}

export function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

export function resolveCircleVsRect(
  entity: { x: number; y: number },
  radius: number,
  rect: ArenaObstacle
): 'x' | 'y' | null {
  const closestX = clamp(entity.x, rect.x, rect.x + rect.w);
  const closestY = clamp(entity.y, rect.y, rect.y + rect.h);
  const dx = entity.x - closestX;
  const dy = entity.y - closestY;
  const distSq = dx * dx + dy * dy;

  if (distSq >= radius * radius) return null;

  if (distSq > 0.0001) {
    const dist = Math.sqrt(distSq);
    const overlap = radius - dist;
    const nx = dx / dist;
    const ny = dy / dist;
    entity.x += nx * overlap;
    entity.y += ny * overlap;
    return Math.abs(nx) >= Math.abs(ny) ? 'x' : 'y';
  }

  const leftPen = entity.x - rect.x;
  const rightPen = rect.x + rect.w - entity.x;
  const topPen = entity.y - rect.y;
  const bottomPen = rect.y + rect.h - entity.y;
  const minPen = Math.min(leftPen, rightPen, topPen, bottomPen);

  if (minPen === leftPen) {
    entity.x = rect.x - radius;
    return 'x';
  }
  if (minPen === rightPen) {
    entity.x = rect.x + rect.w + radius;
    return 'x';
  }
  if (minPen === topPen) {
    entity.y = rect.y - radius;
    return 'y';
  }
  entity.y = rect.y + rect.h + radius;
  return 'y';
}
