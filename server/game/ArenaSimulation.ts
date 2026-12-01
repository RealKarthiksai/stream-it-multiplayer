import {
  ARENA_HEIGHT,
  ARENA_PADDING,
  ARENA_WIDTH,
  INPUT_STALE_MS,
  PLAYER_RADIUS,
  PLAYER_SPEED,
  type RoomPhase,
} from '../../shared/types/index.js';
import { getSpawnPoint } from '../../shared/game/spawns.js';
import type { PlayerRegistry } from '../players/PlayerRegistry.js';

export { getSpawnPoint };

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

export class ArenaSimulation {
  private readonly registry: PlayerRegistry;
  private tickCount = 0;

  constructor(registry: PlayerRegistry) {
    this.registry = registry;
  }

  getTick(): number {
    return this.tickCount;
  }

  resetTick(): void {
    this.tickCount = 0;
  }

  applyInput(
    playerId: string,
    dx: number,
    dy: number,
    seq: number,
    sentAt?: number,
    receivedAt?: number
  ): boolean {
    return this.registry.updateInput(playerId, dx, dy, seq, sentAt, receivedAt);
  }

  resetPlayerPositions(): void {
    for (const player of this.registry.getAllInternal()) {
      const spawn = getSpawnPoint(player.slotIndex);
      player.x = spawn.x;
      player.y = spawn.y;
      player.vx = 0;
      player.vy = 0;
      player.angle = spawn.angle;
      player.inputDx = 0;
      player.inputDy = 0;
    }
  }

  step(phase: RoomPhase, dtSeconds: number, now: number = Date.now()): void {
    this.tickCount += 1;
    const minX = ARENA_PADDING + PLAYER_RADIUS;
    const maxX = ARENA_WIDTH - ARENA_PADDING - PLAYER_RADIUS;
    const minY = ARENA_PADDING + PLAYER_RADIUS;
    const maxY = ARENA_HEIGHT - ARENA_PADDING - PLAYER_RADIUS;

    for (const player of this.registry.getAllInternal()) {
      if (phase !== 'playing' || !player.connected) {
        player.vx = 0;
        player.vy = 0;
        continue;
      }

      if (
        (player.inputDx !== 0 || player.inputDy !== 0) &&
        now - player.lastInputReceivedAt > INPUT_STALE_MS
      ) {
        player.inputDx = 0;
        player.inputDy = 0;
      }

      player.vx = player.inputDx * PLAYER_SPEED;
      player.vy = player.inputDy * PLAYER_SPEED;

      if (player.vx !== 0 || player.vy !== 0) {
        player.x = clamp(player.x + player.vx * dtSeconds, minX, maxX);
        player.y = clamp(player.y + player.vy * dtSeconds, minY, maxY);
        player.angle = Math.atan2(player.vy, player.vx);
      }
    }
  }
}
