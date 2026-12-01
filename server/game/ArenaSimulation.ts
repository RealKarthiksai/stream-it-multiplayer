import crypto from 'node:crypto';
import {
  ARENA_HEIGHT,
  ARENA_PADDING,
  ARENA_WIDTH,
  DEFAULT_GAME_ID,
  INPUT_STALE_MS,
  PLAYER_RADIUS,
  PLAYER_SPEED,
  type ArenaObstacle,
  type GameId,
  type ProjectilePublicState,
  type RoomPhase,
} from '../../shared/types/index.js';
import type { PlayerActionKind } from '../../shared/events/index.js';
import { getArenaObstacles, getModeRules } from '../../shared/game/layouts.js';
import { getSpawnPoint } from '../../shared/game/spawns.js';
import type { InternalPlayer, PlayerRegistry } from '../players/PlayerRegistry.js';

export { getSpawnPoint };

interface InternalProjectile extends ProjectilePublicState {
  ttlMs: number;
  ageMs: number;
  initialBounces: number;
}

export interface SimulationStepResult {
  matchEnded: boolean;
  combatChanged: boolean;
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function resolveCircleVsObstacle(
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

  // Center is inside obstacle rect: push out along nearest edge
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

export class ArenaSimulation {
  private readonly registry: PlayerRegistry;
  private gameId: GameId;
  private obstacles: ArenaObstacle[];
  private projectiles: InternalProjectile[] = [];
  private tickCount = 0;
  private elapsedMatchMs = 0;
  private ringInset = 0;
  private winnerId: string | null = null;
  private winnerName: string | null = null;

  constructor(registry: PlayerRegistry, gameId: GameId = DEFAULT_GAME_ID) {
    this.registry = registry;
    this.gameId = gameId;
    this.obstacles = getArenaObstacles(gameId);
  }

  setGameId(gameId: GameId): void {
    this.gameId = gameId;
    this.obstacles = getArenaObstacles(gameId);
    this.registry.setGameId(gameId);
    this.resetPlayerPositions();
    this.resetTick();
  }

  getGameId(): GameId {
    return this.gameId;
  }

  getTick(): number {
    return this.tickCount;
  }

  resetTick(): void {
    this.tickCount = 0;
    this.elapsedMatchMs = 0;
    this.ringInset = 0;
    this.winnerId = null;
    this.winnerName = null;
    this.projectiles = [];
  }

  getObstacles(): ArenaObstacle[] {
    return this.obstacles;
  }

  getProjectiles(): ProjectilePublicState[] {
    return this.projectiles.map((p) => ({
      id: p.id,
      ownerId: p.ownerId,
      colorHex: p.colorHex,
      x: p.x,
      y: p.y,
      vx: p.vx,
      vy: p.vy,
      radius: p.radius,
      bouncesLeft: p.bouncesLeft,
    }));
  }

  getRingInset(): number {
    return Math.round(this.ringInset);
  }

  getWinner(): { winnerId: string | null; winnerName: string | null } {
    return { winnerId: this.winnerId, winnerName: this.winnerName };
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

  triggerAction(playerId: string, action: PlayerActionKind, seq: number): boolean {
    const player = this.registry.getInternalById(playerId);
    if (!player || !player.connected || !player.alive) return false;
    if (seq <= player.lastActionSeq) return false;
    player.lastActionSeq = seq;

    const rules = getModeRules(this.gameId);

    if (action === 'fire') {
      if (player.fireCooldownMs > 0 || player.ammo <= 0) return false;
      player.ammo -= 1;
      player.fireCooldownMs = rules.fireCooldownMs;

      const cos = Math.cos(player.angle);
      const sin = Math.sin(player.angle);
      const spawnDist = PLAYER_RADIUS + rules.projectileRadius + 4;

      const proj: InternalProjectile = {
        id: crypto.randomUUID(),
        ownerId: player.id,
        colorHex: player.colorHex,
        x: player.x + cos * spawnDist,
        y: player.y + sin * spawnDist,
        vx: cos * rules.projectileSpeed,
        vy: sin * rules.projectileSpeed,
        radius: rules.projectileRadius,
        bouncesLeft: rules.bounces,
        initialBounces: rules.bounces,
        ttlMs: rules.projectileTtlMs,
        ageMs: 0,
      };

      // Handle point-blank firing into an obstacle cleanly
      for (const obs of this.obstacles) {
        const axis = resolveCircleVsObstacle(proj, proj.radius, obs);
        if (axis) {
          if (proj.bouncesLeft <= 0) return true;
          proj.bouncesLeft -= 1;
          if (axis === 'x') proj.vx = -proj.vx;
          else proj.vy = -proj.vy;
        }
      }

      this.projectiles.push(proj);
      return true;
    }

    if (action === 'dash') {
      if (player.dashCooldownMs > 0) return false;
      const moveMag = Math.hypot(player.inputDx, player.inputDy);
      const dirX = moveMag > 0.15 ? player.inputDx / moveMag : Math.cos(player.angle);
      const dirY = moveMag > 0.15 ? player.inputDy / moveMag : Math.sin(player.angle);
      player.dashDirX = dirX;
      player.dashDirY = dirY;
      player.dashActiveMs = rules.dashDurationMs;
      player.dashCooldownMs = rules.dashCooldownMs;
      player.invulnMs = Math.max(player.invulnMs, 140);
      return true;
    }

    return false;
  }

  resetPlayerPositions(): void {
    const maxPlayers = this.registry.getMaxPlayers();
    this.registry.resetCombatState(this.gameId);
    this.projectiles = [];
    this.ringInset = 0;
    this.elapsedMatchMs = 0;
    this.winnerId = null;
    this.winnerName = null;

    for (const player of this.registry.getAllInternal()) {
      const spawn = getSpawnPoint(player.slotIndex, maxPlayers);
      player.x = spawn.x;
      player.y = spawn.y;
      player.vx = 0;
      player.vy = 0;
      player.angle = spawn.angle;
      player.inputDx = 0;
      player.inputDy = 0;
      player.lastActionSeq = -1;
    }
  }

  private eliminatePlayer(target: InternalPlayer, attackerId: string | null): boolean {
    const rules = getModeRules(this.gameId);
    target.hp = 0;
    target.alive = false;
    target.respawnMs = rules.respawnDelayMs;
    target.deaths += 1;
    target.vx = 0;
    target.vy = 0;
    target.dashActiveMs = 0;

    if (attackerId && attackerId !== target.id) {
      const attacker = this.registry.getInternalById(attackerId);
      if (attacker) {
        attacker.score += 1;
        if (attacker.score >= rules.scoreLimit && !this.winnerId) {
          this.winnerId = attacker.id;
          this.winnerName = attacker.name;
          return true;
        }
      }
    }
    return false;
  }

  step(phase: RoomPhase, dtSeconds: number, now: number = Date.now()): SimulationStepResult {
    this.tickCount += 1;
    const minX = ARENA_PADDING + PLAYER_RADIUS;
    const maxX = ARENA_WIDTH - ARENA_PADDING - PLAYER_RADIUS;
    const minY = ARENA_PADDING + PLAYER_RADIUS;
    const maxY = ARENA_HEIGHT - ARENA_PADDING - PLAYER_RADIUS;

    if (phase !== 'playing') {
      for (const player of this.registry.getAllInternal()) {
        player.vx = 0;
        player.vy = 0;
      }
      return { matchEnded: false, combatChanged: false };
    }

    const dtMs = dtSeconds * 1000;
    const rules = getModeRules(this.gameId);
    const maxPlayers = this.registry.getMaxPlayers();
    let combatChanged = false;
    let matchEnded = false;

    this.elapsedMatchMs += dtMs;
    if (rules.shrinkRatePxPerSec > 0 && this.elapsedMatchMs > rules.shrinkDelayMs) {
      this.ringInset = Math.min(
        rules.maxRingInset,
        this.ringInset + rules.shrinkRatePxPerSec * dtSeconds
      );
    }

    const alivePlayers: InternalPlayer[] = [];

    for (const player of this.registry.getAllInternal()) {
      if (!player.connected) {
        player.vx = 0;
        player.vy = 0;
        continue;
      }

      if (player.fireCooldownMs > 0) player.fireCooldownMs = Math.max(0, player.fireCooldownMs - dtMs);
      if (player.dashCooldownMs > 0) player.dashCooldownMs = Math.max(0, player.dashCooldownMs - dtMs);
      if (player.invulnMs > 0) player.invulnMs = Math.max(0, player.invulnMs - dtMs);
      if (player.ringHitCooldownMs > 0) {
        player.ringHitCooldownMs = Math.max(0, player.ringHitCooldownMs - dtMs);
      }

      // Ammo recharge
      if (player.ammo < player.maxAmmo) {
        player.ammoRegenTimerMs += dtMs;
        if (player.ammoRegenTimerMs >= rules.ammoRegenMs) {
          player.ammoRegenTimerMs -= rules.ammoRegenMs;
          player.ammo += 1;
          combatChanged = true;
        }
      } else {
        player.ammoRegenTimerMs = 0;
      }

      // Respawn timer
      if (!player.alive) {
        player.vx = 0;
        player.vy = 0;
        player.respawnMs = Math.max(0, player.respawnMs - dtMs);
        if (player.respawnMs <= 0) {
          const spawn = getSpawnPoint(player.slotIndex, maxPlayers);
          player.x = spawn.x;
          player.y = spawn.y;
          player.angle = spawn.angle;
          player.hp = rules.maxHp;
          player.maxHp = rules.maxHp;
          player.ammo = rules.maxAmmo;
          player.alive = true;
          player.invulnMs = 1100;
          combatChanged = true;
        }
        continue;
      }

      if (
        (player.inputDx !== 0 || player.inputDy !== 0) &&
        now - player.lastInputReceivedAt > INPUT_STALE_MS
      ) {
        player.inputDx = 0;
        player.inputDy = 0;
      }

      if (player.dashActiveMs > 0) {
        player.dashActiveMs = Math.max(0, player.dashActiveMs - dtMs);
        const dashSpeed = PLAYER_SPEED * rules.dashSpeedMultiplier;
        player.vx = player.dashDirX * dashSpeed;
        player.vy = player.dashDirY * dashSpeed;
      } else {
        player.vx = player.inputDx * PLAYER_SPEED;
        player.vy = player.inputDy * PLAYER_SPEED;
      }

      if (player.vx !== 0 || player.vy !== 0) {
        player.x = clamp(player.x + player.vx * dtSeconds, minX, maxX);
        player.y = clamp(player.y + player.vy * dtSeconds, minY, maxY);
        player.angle = Math.atan2(player.vy, player.vx);
      }

      for (const obs of this.obstacles) {
        resolveCircleVsObstacle(player, PLAYER_RADIUS, obs);
      }
      player.x = clamp(player.x, minX, maxX);
      player.y = clamp(player.y, minY, maxY);

      // Shrinking hazard ring zap (Mega Arena)
      if (this.ringInset > 0 && player.invulnMs <= 0 && player.ringHitCooldownMs <= 0) {
        const ringMinX = minX + this.ringInset;
        const ringMaxX = maxX - this.ringInset;
        const ringMinY = minY + this.ringInset;
        const ringMaxY = maxY - this.ringInset;
        if (
          player.x < ringMinX ||
          player.x > ringMaxX ||
          player.y < ringMinY ||
          player.y > ringMaxY
        ) {
          player.ringHitCooldownMs = 700;
          player.hp = Math.max(0, player.hp - 1);
          combatChanged = true;
          if (player.hp <= 0) {
            if (this.eliminatePlayer(player, null)) {
              matchEnded = true;
            }
            continue;
          }
        }
      }

      alivePlayers.push(player);
    }

    // Player-vs-player collision & dash knockback
    for (let i = 0; i < alivePlayers.length; i++) {
      const a = alivePlayers[i]!;
      for (let j = i + 1; j < alivePlayers.length; j++) {
        const b = alivePlayers[j]!;
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const minDist = PLAYER_RADIUS * 2;
        const distSq = dx * dx + dy * dy;
        if (distSq > 0.0001 && distSq < minDist * minDist) {
          const dist = Math.sqrt(distSq);
          const nx = dx / dist;
          const ny = dy / dist;
          const overlap = minDist - dist;
          const aDashing = a.dashActiveMs > 0;
          const bDashing = b.dashActiveMs > 0;
          const pushA = bDashing && !aDashing ? 0.85 : aDashing && !bDashing ? 0.15 : 0.5;
          const pushB = 1 - pushA;
          const extraKnock = aDashing || bDashing ? 14 : 0;

          a.x = clamp(a.x - nx * (overlap * pushA + (bDashing ? extraKnock : 0)), minX, maxX);
          a.y = clamp(a.y - ny * (overlap * pushA + (bDashing ? extraKnock : 0)), minY, maxY);
          b.x = clamp(b.x + nx * (overlap * pushB + (aDashing ? extraKnock : 0)), minX, maxX);
          b.y = clamp(b.y + ny * (overlap * pushB + (aDashing ? extraKnock : 0)), minY, maxY);
        }
      }
    }

    // Sub-stepped projectiles for reliable wall ricochets & hit detection
    const subSteps = 2;
    const subDt = dtSeconds / subSteps;
    const activeProjectiles: InternalProjectile[] = [];

    for (const proj of this.projectiles) {
      proj.ageMs += dtMs;
      if (proj.ageMs >= proj.ttlMs) continue;

      let destroyed = false;
      const pMinX = ARENA_PADDING + proj.radius;
      const pMaxX = ARENA_WIDTH - ARENA_PADDING - proj.radius;
      const pMinY = ARENA_PADDING + proj.radius;
      const pMaxY = ARENA_HEIGHT - ARENA_PADDING - proj.radius;

      for (let stepIdx = 0; stepIdx < subSteps && !destroyed; stepIdx++) {
        proj.x += proj.vx * subDt;
        proj.y += proj.vy * subDt;

        // Outer boundary bounce
        let bouncedWall = false;
        if (proj.x < pMinX) {
          proj.x = pMinX;
          proj.vx = Math.abs(proj.vx);
          bouncedWall = true;
        } else if (proj.x > pMaxX) {
          proj.x = pMaxX;
          proj.vx = -Math.abs(proj.vx);
          bouncedWall = true;
        }
        if (proj.y < pMinY) {
          proj.y = pMinY;
          proj.vy = Math.abs(proj.vy);
          bouncedWall = true;
        } else if (proj.y > pMaxY) {
          proj.y = pMaxY;
          proj.vy = -Math.abs(proj.vy);
          bouncedWall = true;
        }

        if (bouncedWall) {
          if (proj.bouncesLeft <= 0) {
            destroyed = true;
            break;
          }
          proj.bouncesLeft -= 1;
        }

        // Obstacle bounce
        for (const obs of this.obstacles) {
          const axis = resolveCircleVsObstacle(proj, proj.radius, obs);
          if (axis) {
            if (proj.bouncesLeft <= 0) {
              destroyed = true;
              break;
            }
            proj.bouncesLeft -= 1;
            if (axis === 'x') proj.vx = -proj.vx;
            else proj.vy = -proj.vy;
          }
        }
        if (destroyed) break;

        // Player hit check
        for (const target of alivePlayers) {
          if (target.invulnMs > 0) continue;
          const isSelf = target.id === proj.ownerId;
          // Own shot can only hit self after ricocheting at least once
          if (isSelf && proj.bouncesLeft === proj.initialBounces) continue;

          const hitR = PLAYER_RADIUS + proj.radius;
          const dx = target.x - proj.x;
          const dy = target.y - proj.y;
          if (dx * dx + dy * dy <= hitR * hitR) {
            destroyed = true;
            target.hp = Math.max(0, target.hp - 1);
            combatChanged = true;

            if (target.hp <= 0) {
              if (this.eliminatePlayer(target, proj.ownerId)) {
                matchEnded = true;
              }
            } else {
              target.invulnMs = 220;
            }
            break;
          }
        }
      }

      if (!destroyed) {
        activeProjectiles.push(proj);
      }
    }

    this.projectiles = activeProjectiles;

    return { matchEnded, combatChanged };
  }
}
