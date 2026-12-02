import crypto from 'node:crypto';
import {
  ARENA_HEIGHT,
  ARENA_PADDING,
  ARENA_WIDTH,
  INPUT_STALE_MS,
  PLAYER_RADIUS,
  PLAYER_SPEED,
  type ArenaObstacle,
  type GameId,
  type MapId,
  type ProjectilePublicState,
  type RoomPhase,
  type WeaponDef,
  type WeaponId,
} from '../../shared/types/index.js';
import type { PlayerActionKind } from '../../shared/events/index.js';
import { getArenaObstaclesForMap, getModeRules, type GameModeRules, getWeaponDef } from '../../shared/game/layouts.js';
import { getSpawnPoint } from '../../shared/game/spawns.js';
import type { InternalPlayer, PlayerRegistry } from '../players/PlayerRegistry.js';
import {
  clamp,
  resolveCircleVsRect,
  type GameSimulation,
  type SimulationStepResult,
} from './types.js';
import {
  computeComebackBonus,
  createInitialPracticeRound,
  createRecapHook,
  getRoundArcState,
} from '../../shared/game/rematchLoop.js';

export { getSpawnPoint };
export type { SimulationStepResult };
export type { RoundResult };

interface InternalProjectile extends ProjectilePublicState {
  ttlMs: number;
  ageMs: number;
  initialBounces: number;
  ownerId: string;
}

export class ArenaSimulation implements GameSimulation {
  private readonly registry: PlayerRegistry;
  private gameId: GameId;
  private mapId: MapId = 'classic';
  private obstacles: ArenaObstacle[] = [];
  private projectiles: InternalProjectile[] = [];
  private tickCount = 0;
  private elapsedMatchMs = 0;
  private ringInset = 0;
  private winnerId: string | null = null;
  private winnerName: string | null = null;
  /** Round-based match state: first to `roundsToWin` round wins takes the match. */
  private roundWins = new Map<string, number>();
  private roundsToWin = 2;
  private currentRound = 1;
  private roundActive = true;
  /** Per-player weapon loadout (WeaponId). Defaults to 'standard'. */
  private playerWeapons = new Map<string, WeaponId>();
  private mixedSkillCatchUp = true;
  private practiceRoundActive = false;

  constructor(registry: PlayerRegistry, gameId: GameId = 'mega-arena') {
    this.registry = registry;
    this.gameId = gameId;
    this.obstacles = getArenaObstaclesForMap(gameId, this.mapId);
    for (const p of registry.getActiveInternal()) {
      this.playerWeapons.set(p.id, 'standard');
      this.roundWins.set(p.id, 0);
    }
  }

  setGameId(gameId: GameId): void {
    this.gameId = gameId;
    this.obstacles = getArenaObstaclesForMap(gameId, this.mapId);
    this.registry.setGameId(gameId);
    this.resetPlayerPositions();
    this.resetTick();
  }

  setLoadout(playerId: string, loadoutId: string): boolean {
    const player = this.registry.getInternalById(playerId);
    if (!player) return false;
    const weapon = getWeaponDef(loadoutId);
    this.playerWeapons.set(playerId, weapon.id as WeaponId);
    player.loadoutId = loadoutId;
    this.registry.setLoadout(playerId, loadoutId);
    return true;
  }

  setMap(mapId: MapId): void {
    this.mapId = mapId;
    this.obstacles = getArenaObstaclesForMap(this.gameId, mapId);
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
    this.roundWins = new Map();
    for (const p of this.registry.getActiveInternal()) {
      this.roundWins.set(p.id, 0);
    }
    this.currentRound = 1;
    this.roundActive = true;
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

  getRoundWins(): ReadonlyMap<string, number> {
    return this.roundWins;
  }

  getCurrentRound(): number {
    return this.currentRound;
  }

  getRoundsToWin(): number {
    return this.roundsToWin;
  }

  getRoundArc(): ReturnType<typeof getRoundArcState> {
    return getRoundArcState(this.elapsedMatchMs);
  }

  setMixedSkillCatchUp(enabled: boolean): void {
    this.mixedSkillCatchUp = enabled;
  }

  getComebackBonus(playerId: string): number {
    if (!this.mixedSkillCatchUp) return 0;
    const player = this.registry.getInternalById(playerId);
    if (!player) return 0;
    const leaderScore = Math.max(
      0,
      ...this.registry.getActiveInternal().map((candidate) => candidate.score)
    );
    return computeComebackBonus(player.score, leaderScore);
  }

  startInitialPracticeRound(): { practice: true; botGuided: true; durationTargetSeconds: number } {
    this.practiceRoundActive = true;
    if (!this.registry.getActiveInternal().some((player) => player.isBot)) {
      this.registry.addBot();
    }
    this.resetPlayerPositions();
    return createInitialPracticeRound();
  }

  isPracticeRoundActive(): boolean {
    return this.practiceRoundActive;
  }

  getRecapHook(): {
    decisiveMoment: string;
    mvpId: string | null;
    highlights: readonly string[];
  } | null {
    if (!this.winnerId) return null;
    const winner = this.registry.getInternalById(this.winnerId);
    const mvp = [...this.registry.getActiveInternal()].sort(
      (left, right) => right.score - left.score
    )[0];
    return createRecapHook({
      decisiveMoment: `${winner?.name ?? 'Player'} won the decisive round`,
      mvpId: mvp?.id ?? null,
      highlights: mvp
        ? [`${mvp.name} led with ${mvp.score} points`]
        : [],
    });
  }

  isRoundActive(): boolean {
    return this.roundActive;
  }

  getWeaponDef(playerId: string): WeaponDef {
    const weaponId = this.playerWeapons.get(playerId);
    return getWeaponDef(weaponId ?? null);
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
    const weapon = this.getWeaponDef(playerId);
    const fireCooldownMs = Math.round(rules.fireCooldownMs * weapon.fireCooldownMult);
    const maxAmmo = Math.max(1, Math.round(rules.maxAmmo * weapon.ammoMult));

    if (action === 'fire' || action === 'attack') {
      if (player.fireCooldownMs > 0 || player.ammo <= 0) return false;
      player.ammo -= 1;
      player.fireCooldownMs = fireCooldownMs;
      player.maxAmmo = maxAmmo;

      const cos = Math.cos(player.angle);
      const sin = Math.sin(player.angle);
      const spawnDist = PLAYER_RADIUS + rules.projectileRadius * weapon.projectileRadiusMult + 4;

      const proj: InternalProjectile = {
        id: crypto.randomUUID(),
        ownerId: player.id,
        colorHex: player.colorHex,
        x: player.x + cos * spawnDist,
        y: player.y + sin * spawnDist,
        vx: cos * rules.projectileSpeed * weapon.projectileSpeedMult,
        vy: sin * rules.projectileSpeed * weapon.projectileSpeedMult,
        radius: rules.projectileRadius * weapon.projectileRadiusMult,
        bouncesLeft: weapon.bounces,
        initialBounces: weapon.bounces,
        ttlMs: rules.projectileTtlMs,
        ageMs: 0,
      };

      for (const obs of this.obstacles) {
        const axis = resolveCircleVsRect(proj, proj.radius, obs);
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

  triggerAction(playerId: string, action: PlayerActionKind, seq: number): boolean {
    const player = this.registry.getInternalById(playerId);
    if (!player || !player.connected || !player.alive) return false;
    if (seq <= player.lastActionSeq) return false;
    player.lastActionSeq = seq;

    const rules = getModeRules(this.gameId);

    if (action === 'fire' || action === 'attack') {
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

      for (const obs of this.obstacles) {
        const axis = resolveCircleVsRect(proj, proj.radius, obs);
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

    for (const player of this.registry.getActiveInternal()) {
      const spawn = getSpawnPoint(player.activeSlotIndex ?? player.slotIndex, maxPlayers);
      player.x = spawn.x;
      player.y = spawn.y;
      player.vx = 0;
      player.vy = 0;
      player.angle = spawn.angle;
      player.inputDx = 0;
      player.inputDy = 0;
      player.lastActionSeq = -1;
      player.botDecisionMs = 0;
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

  private awardRoundWin(winnerId: string): boolean {
    if (!winnerId) return false;
    const current = this.roundWins.get(winnerId) ?? 0;
    this.roundWins.set(winnerId, current + 1);

    if (current + 1 >= this.roundsToWin) {
      this.winnerId = winnerId;
      const winner = this.registry.getInternalById(winnerId);
      this.winnerName = winner?.name ?? null;
      this.roundActive = false;
      return true;
    }

    this.currentRound += 1;
    this.roundActive = true;
    return false;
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

    const attacker = attackerId ? this.registry.getInternalById(attackerId) : null;
    if (attacker && attackerId !== target.id) {
      attacker.score += 1;
    }

    // Check if round is over: only one or zero players alive.
    const alive = this.registry.getActiveInternal().filter((p) => p.alive);
    if (alive.length <= 1 && this.roundActive) {
      const survivor = alive[0] ?? null;
      return this.awardRoundWin(survivor?.id ?? null);
    }
    return false;
  }

  private stepBotAi(bot: InternalPlayer, dtMs: number, allPlayers: InternalPlayer[]): void {
    bot.botDecisionMs -= dtMs;
    const enemies = allPlayers.filter((p) => p.id !== bot.id && p.alive && p.connected);
    if (enemies.length === 0) {
      bot.inputDx = 0;
      bot.inputDy = 0;
      return;
    }

    let nearest = enemies[0]!;
    let bestDist = Math.hypot(nearest.x - bot.x, nearest.y - bot.y);
    for (let i = 1; i < enemies.length; i++) {
      const candidate = enemies[i]!;
      const d = Math.hypot(candidate.x - bot.x, candidate.y - bot.y);
      if (d < bestDist) {
        bestDist = d;
        nearest = candidate;
      }
    }

    const tx = nearest.x - bot.x;
    const ty = nearest.y - bot.y;
    const angle = Math.atan2(ty, tx);

    if (bot.botDecisionMs <= 0) {
      bot.botDecisionMs = 150 + Math.random() * 140;
      const strafe = Math.sin(this.elapsedMatchMs * 0.002 + bot.slotIndex) * 0.65;
      const desired = bestDist > 260 ? 0.85 : bestDist < 140 ? -0.75 : 0.15;
      const dx = Math.cos(angle) * desired - Math.sin(angle) * strafe;
      const dy = Math.sin(angle) * desired + Math.cos(angle) * strafe;
      const mag = Math.hypot(dx, dy) || 1;
      bot.inputDx = dx / mag;
      bot.inputDy = dy / mag;
      bot.lastInputReceivedAt = Date.now();
    }

    if (bestDist < 520 && bot.fireCooldownMs <= 0 && bot.ammo > 0 && Math.random() < 0.18) {
      bot.angle = angle;
      this.triggerAction(bot.id, 'fire', bot.lastActionSeq + 1);
    } else if (bestDist < 120 && bot.dashCooldownMs <= 0 && Math.random() < 0.08) {
      this.triggerAction(bot.id, 'dash', bot.lastActionSeq + 1);
    }
  }

  step(phase: RoomPhase, dtSeconds: number, now: number = Date.now()): SimulationStepResult {
    this.tickCount += 1;
    const minX = ARENA_PADDING + PLAYER_RADIUS;
    const maxX = ARENA_WIDTH - ARENA_PADDING - PLAYER_RADIUS;
    const minY = ARENA_PADDING + PLAYER_RADIUS;
    const maxY = ARENA_HEIGHT - ARENA_PADDING - PLAYER_RADIUS;

    if (phase !== 'playing') {
      for (const player of this.registry.getActiveInternal()) {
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

    const allInternal = this.registry.getActiveInternal();
    const alivePlayers: InternalPlayer[] = [];

    for (const player of allInternal) {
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

      if (!player.alive) {
        player.vx = 0;
        player.vy = 0;
        player.respawnMs = Math.max(0, player.respawnMs - dtMs);
        if (player.respawnMs <= 0) {
          const spawn = getSpawnPoint(player.activeSlotIndex ?? player.slotIndex, maxPlayers);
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

      if (player.isBot) {
        this.stepBotAi(player, dtMs, allInternal);
      } else if (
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
        resolveCircleVsRect(player, PLAYER_RADIUS, obs);
      }
      player.x = clamp(player.x, minX, maxX);
      player.y = clamp(player.y, minY, maxY);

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

        for (const obs of this.obstacles) {
          const axis = resolveCircleVsRect(proj, proj.radius, obs);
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

        for (const target of alivePlayers) {
          if (target.invulnMs > 0) continue;
          const isSelf = target.id === proj.ownerId;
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
