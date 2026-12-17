import crypto from 'node:crypto';
import {
  ARENA_HEIGHT,
  ARENA_PADDING,
  ARENA_WIDTH,
  INPUT_STALE_MS,
  PLAYER_RADIUS,
  type ArenaObstacle,
  type GameId,
  type GameSnapshot,
  type PowerUpPublicState,
  type ProjectilePublicState,
  type RoomPhase,
  type ShockwavePublicState,
  type SumoPowerUpKind,
  type TauntCode,
  type TauntPublicState,
} from '../../shared/types/index.js';
import type { PlayerActionKind } from '../../shared/events/index.js';
import { getArenaObstacles } from '../../shared/game/layouts.js';
import { getSpawnPoint } from '../../shared/game/spawns.js';
import { clamp, resolveCircleVsObstacle } from '../../shared/game/geometry.js';
import { SUMO_RULES } from '../../shared/game/sumo.js';
import type { InternalPlayer, PlayerRegistry } from '../players/PlayerRegistry.js';
import type { GameSimulation, SimulationStepResult } from './types.js';

interface InternalShockwave extends ShockwavePublicState {
  ageMs: number;
  ttlMs: number;
  /** Multiplier applied to the push (mega shove). */
  pushScale: number;
  /** Rivals the wave front has already reached, so each body is shoved once. */
  hitIds: Set<string>;
}

interface InternalPowerUp extends Omit<PowerUpPublicState, 'kind'> {
  kind: SumoPowerUpKind;
  ttlMs: number;
}

interface InternalTaunt extends TauntPublicState {
  ttlMs: number;
}

interface SafeRect {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
}

interface Velocity {
  x: number;
  y: number;
}

/** The wave front expands over this window; push and draw both use this radius. */
const SHOCKWAVE_EXPAND_MS = 420;
const SHOCKWAVE_TTL_MS = 460;
const POWER_UP_PICKUP_RADIUS = PLAYER_RADIUS + 14;
const TAUNT_TTL_MS = 1600;
const TAUNT_COOLDOWN_MS = 700;
const HUD_SYNC_MS = 250;
const MIN_SPEED_TO_FACE = 12;
const POWER_UP_KINDS: readonly SumoPowerUpKind[] = ['mega', 'turbo', 'shield'];

/** Deterministic drop spots so drops are fair and testable. */
const POWER_UP_SPOTS: readonly { x: number; y: number }[] = [
  { x: 540, y: 300 },
  { x: 660, y: 300 },
  { x: 540, y: 420 },
  { x: 660, y: 420 },
  { x: 470, y: 360 },
  { x: 730, y: 360 },
  { x: 600, y: 250 },
  { x: 600, y: 470 },
];

export class SumoSimulation implements GameSimulation {
  private readonly registry: PlayerRegistry;
  private gameId: GameId;
  private obstacles: ArenaObstacle[];
  private shockwaves: InternalShockwave[] = [];
  private powerUps: InternalPowerUp[] = [];
  private taunts: InternalTaunt[] = [];
  private readonly knockVel = new Map<string, Velocity>();
  private readonly moveVel = new Map<string, Velocity>();
  private readonly outMs = new Map<string, number>();
  private readonly lastShover = new Map<string, { id: string; at: number }>();
  private readonly comboState = new Map<string, { streak: number; at: number }>();
  private readonly lastTauntAt = new Map<string, number>();
  private tickCount = 0;
  private elapsedMatchMs = 0;
  private hudSyncAccumMs = 0;
  private ringInset = SUMO_RULES.initialRingInset;
  private eliminations = 0;
  private suddenDeath = false;
  private powerUpSpawnAccumMs = 0;
  private powerUpSpotCursor = 0;
  private powerUpKindCursor = 0;
  private winnerId: string | null = null;
  private winnerName: string | null = null;

  constructor(registry: PlayerRegistry, gameId: GameId) {
    this.registry = registry;
    this.gameId = gameId;
    this.obstacles = getArenaObstacles(gameId);
    this.registry.setGameId(gameId);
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

  getObstacles(): ArenaObstacle[] {
    return this.obstacles;
  }

  /** Sumo has no bullets; the field stays empty so host rendering drops projectiles. */
  getProjectiles(): ProjectilePublicState[] {
    return [];
  }

  getShockwaves(): ShockwavePublicState[] {
    return this.shockwaves.map((wave) => ({
      id: wave.id,
      ownerId: wave.ownerId,
      colorHex: wave.colorHex,
      x: Math.round(wave.x),
      y: Math.round(wave.y),
      radius: Math.round(wave.radius),
      maxRadius: Math.round(wave.maxRadius),
    }));
  }

  getPowerUps(): PowerUpPublicState[] {
    return this.powerUps.map((powerUp) => ({
      id: powerUp.id,
      kind: powerUp.kind,
      x: Math.round(powerUp.x),
      y: Math.round(powerUp.y),
      ttlMs: Math.round(powerUp.ttlMs),
    }));
  }

  getTaunts(): TauntPublicState[] {
    return this.taunts.map((taunt) => ({
      id: taunt.id,
      playerId: taunt.playerId,
      colorHex: taunt.colorHex,
      code: taunt.code,
      ageMs: Math.round(taunt.ageMs),
    }));
  }

  pushTaunt(playerId: string, code: TauntCode): boolean {
    const player = this.registry.getInternalById(playerId);
    if (!player || !player.connected) return false;
    const now = Date.now();
    if (now - (this.lastTauntAt.get(playerId) ?? 0) < TAUNT_COOLDOWN_MS) return false;
    this.lastTauntAt.set(playerId, now);
    this.taunts.push({
      id: crypto.randomUUID(),
      playerId,
      colorHex: player.colorHex,
      code,
      ageMs: 0,
      ttlMs: TAUNT_TTL_MS,
    });
    return true;
  }

  isSuddenDeath(): boolean {
    return this.suddenDeath;
  }

  getTimeLeftMs(): number {
    return Math.max(0, Math.round(SUMO_RULES.roundDurationMs - this.elapsedMatchMs));
  }

  triggerTaunt(playerId: string, code: TauntCode): boolean {
    return this.pushTaunt(playerId, code);
  }

  getClockState(): { timeLeftMs: number; suddenDeath: boolean; scoreLimit: number } {
    return {
      timeLeftMs: this.getTimeLeftMs(),
      suddenDeath: this.suddenDeath,
      scoreLimit: SUMO_RULES.scoreLimit,
    };
  }

  populateSnapshot(snapshot: GameSnapshot): void {
    snapshot.shockwaves = this.getShockwaves();
    snapshot.powerUps = this.getPowerUps();
    snapshot.taunts = this.getTaunts();
    snapshot.suddenDeath = this.suddenDeath;
    snapshot.timeLeftMs = this.getTimeLeftMs();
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
    if (!player || !player.connected || !player.alive || player.hp <= 0) return false;
    if (seq <= player.lastActionSeq) return false;
    player.lastActionSeq = seq;

    if (action === 'dash') {
      if (player.dashCooldownMs > 0) return false;
      const inputMag = Math.hypot(player.inputDx, player.inputDy);
      const dirX = inputMag > 0.15 ? player.inputDx / inputMag : Math.cos(player.angle);
      const dirY = inputMag > 0.15 ? player.inputDy / inputMag : Math.sin(player.angle);
      player.dashDirX = dirX;
      player.dashDirY = dirY;
      player.dashActiveMs = SUMO_RULES.slamDurationMs;
      player.dashCooldownMs = player.turboMs > 0 ? SUMO_RULES.slamCooldownMs * 0.6 : SUMO_RULES.slamCooldownMs;
      player.angle = Math.atan2(dirY, dirX);
      return true;
    }

    // 'fire' is repurposed: an un-aimed shockwave that shoves as its front travels.
    if (player.fireCooldownMs > 0 || player.ammo <= 0) return false;
    player.ammo -= 1;
    player.fireCooldownMs = SUMO_RULES.pulseCooldownMs;

    const mega = player.megaMs > 0;
    if (mega) player.megaMs = 0;

    this.shockwaves.push({
      id: crypto.randomUUID(),
      ownerId: player.id,
      colorHex: player.colorHex,
      x: player.x,
      y: player.y,
      radius: 0,
      maxRadius: SUMO_RULES.pulseMaxRadius * (mega ? SUMO_RULES.megaRadiusScale : 1),
      pushScale: mega ? SUMO_RULES.megaPushScale : 1,
      ageMs: 0,
      ttlMs: SHOCKWAVE_TTL_MS,
      hitIds: new Set<string>(),
    });

    return true;
  }

  resetTick(): void {
    this.tickCount = 0;
    this.elapsedMatchMs = 0;
    this.hudSyncAccumMs = 0;
    this.ringInset = SUMO_RULES.initialRingInset;
    this.eliminations = 0;
    this.suddenDeath = false;
    this.powerUpSpawnAccumMs = 0;
    this.powerUpSpotCursor = 0;
    this.powerUpKindCursor = 0;
    this.winnerId = null;
    this.winnerName = null;
    this.shockwaves = [];
    this.powerUps = [];
    this.taunts = [];
    this.outMs.clear();
    this.lastShover.clear();
    this.comboState.clear();
    this.lastTauntAt.clear();
  }

  resetPlayerPositions(): void {
    this.registry.resetCombatState(this.gameId);
    this.knockVel.clear();
    this.moveVel.clear();
    this.outMs.clear();
    this.lastShover.clear();
    this.comboState.clear();
    this.shockwaves = [];
    this.powerUps = [];
    this.taunts = [];
    this.powerUpSpawnAccumMs = 0;
    this.powerUpSpotCursor = 0;
    this.powerUpKindCursor = 0;
    this.hudSyncAccumMs = 0;
    this.ringInset = SUMO_RULES.initialRingInset;
    this.elapsedMatchMs = 0;
    this.eliminations = 0;
    this.suddenDeath = false;
    this.winnerId = null;
    this.winnerName = null;

    const safe = this.safeRect();
    for (const player of this.registry.getActiveInternal()) {
      const spawn = getSpawnPoint(
        player.activeSlotIndex ?? player.slotIndex,
        this.registry.getMaxPlayers()
      );
      player.x = this.insideRing(spawn.x, safe.minX, safe.maxX);
      player.y = this.insideRing(spawn.y, safe.minY, safe.maxY);
      player.vx = 0;
      player.vy = 0;
      player.angle = spawn.angle;
      player.inputDx = 0;
      player.inputDy = 0;
      player.lastActionSeq = -1;
      player.dashActiveMs = 0;
      player.shieldCharges = 0;
      player.megaMs = 0;
      player.turboMs = 0;
      player.comboStreak = 0;
      this.knockVel.set(player.id, { x: 0, y: 0 });
      this.moveVel.set(player.id, { x: 0, y: 0 });
      this.outMs.set(player.id, 0);
    }
  }

  /** Ring-aware bot pilot: chase the closest rival, pulse at range, dash in close. */
  private stepBotAi(bot: InternalPlayer, dtMs: number, players: InternalPlayer[]): void {
    bot.botDecisionMs -= dtMs;
    const enemies = players.filter(
      (candidate) => candidate.id !== bot.id && candidate.connected && candidate.alive && candidate.hp > 0
    );
    if (enemies.length === 0) {
      bot.inputDx = 0;
      bot.inputDy = 0;
      return;
    }

    let nearest = enemies[0]!;
    let bestDist = Math.hypot(nearest.x - bot.x, nearest.y - bot.y);
    for (let i = 1; i < enemies.length; i++) {
      const candidate = enemies[i]!;
      const dist = Math.hypot(candidate.x - bot.x, candidate.y - bot.y);
      if (dist < bestDist) {
        bestDist = dist;
        nearest = candidate;
      }
    }

    const tx = nearest.x - bot.x;
    const ty = nearest.y - bot.y;
    const angle = Math.atan2(ty, tx);

    if (bot.botDecisionMs <= 0) {
      bot.botDecisionMs = 140 + Math.random() * 160;
      const strafe = Math.sin((this.elapsedMatchMs + bot.slotIndex * 113) * 0.0025) * 0.7;
      const desired = bestDist > 240 ? 0.85 : bestDist < 130 ? -0.6 : 0.2;
      const dx = Math.cos(angle) * desired - Math.sin(angle) * strafe;
      const dy = Math.sin(angle) * desired + Math.cos(angle) * strafe;
      // Steer back toward the safe ring so bots do not walk into the burn.
      const safe = this.safeRect();
      const cx = (safe.minX + safe.maxX) / 2;
      const cy = (safe.minY + safe.maxY) / 2;
      const margin = 70;
      let steerX = dx;
      let steerY = dy;
      if (bot.x < safe.minX + margin) steerX += 0.9;
      else if (bot.x > safe.maxX - margin) steerX -= 0.9;
      if (bot.y < safe.minY + margin) steerY += 0.9;
      else if (bot.y > safe.maxY - margin) steerY -= 0.9;
      if (steerX === dx && steerY === dy && Math.hypot(bot.x - cx, bot.y - cy) > 260) {
        const toCenter = Math.atan2(cy - bot.y, cx - bot.x);
        steerX += Math.cos(toCenter) * 0.6;
        steerY += Math.sin(toCenter) * 0.6;
      }
      const mag = Math.hypot(steerX, steerY) || 1;
      bot.inputDx = clamp(steerX / mag, -1, 1);
      bot.inputDy = clamp(steerY / mag, -1, 1);
    }
    bot.lastInputReceivedAt = Date.now();

    if (bestDist < 520 && bot.fireCooldownMs <= 0 && bot.ammo > 0 && Math.random() < 0.18) {
      bot.angle = angle;
      this.triggerAction(bot.id, 'fire', bot.lastActionSeq + 1);
    } else if (bestDist < 120 && bot.dashCooldownMs <= 0 && Math.random() < 0.08) {
      this.triggerAction(bot.id, 'dash', bot.lastActionSeq + 1);
    }
  }

  step(phase: RoomPhase, dtSeconds: number, now: number = Date.now()): SimulationStepResult {
    this.tickCount += 1;
    const players = this.registry.getActiveInternal();

    if (phase !== 'playing') {
      for (const player of players) {
        player.vx = 0;
        player.vy = 0;
      }
      return { matchEnded: false, combatChanged: false };
    }

    const rules = SUMO_RULES;
    const dtMs = dtSeconds * 1000;
    const arenaMinX = ARENA_PADDING + PLAYER_RADIUS;
    const arenaMaxX = ARENA_WIDTH - ARENA_PADDING - PLAYER_RADIUS;
    const arenaMinY = ARENA_PADDING + PLAYER_RADIUS;
    const arenaMaxY = ARENA_HEIGHT - ARENA_PADDING - PLAYER_RADIUS;
    let combatChanged = false;
    let matchEnded = false;

    this.elapsedMatchMs += dtMs;
    if (this.elapsedMatchMs > rules.shrinkDelayMs) {
      this.ringInset = Math.min(
        rules.maxRingInset,
        this.ringInset + rules.shrinkRatePxPerSec * dtSeconds
      );
    }
    if (!this.suddenDeath && this.ringInset >= rules.maxRingInset - 0.001) {
      this.suddenDeath = true;
      combatChanged = true;
    }

    const burnGraceMs = this.suddenDeath ? rules.suddenDeathBurnGraceMs : rules.burnGraceMs;
    const pulseRegenMs =
      rules.pulseRegenMs * (this.suddenDeath ? rules.suddenDeathPulseRegenScale : 1);

    for (const player of players) {
      if (player.fireCooldownMs > 0) player.fireCooldownMs = Math.max(0, player.fireCooldownMs - dtMs);
      if (player.dashCooldownMs > 0) player.dashCooldownMs = Math.max(0, player.dashCooldownMs - dtMs);
      if (player.invulnMs > 0) player.invulnMs = Math.max(0, player.invulnMs - dtMs);
      if (player.dashActiveMs > 0) player.dashActiveMs = Math.max(0, player.dashActiveMs - dtMs);
      if (player.megaMs > 0) player.megaMs = Math.max(0, player.megaMs - dtMs);
      if (player.turboMs > 0) player.turboMs = Math.max(0, player.turboMs - dtMs);

      if (player.hp <= 0) {
        player.alive = false;
        player.respawnMs = 0;
        player.vx = 0;
        player.vy = 0;
        continue;
      }

      if (!player.alive) {
        player.vx = 0;
        player.vy = 0;
        if (!player.connected) continue;
        player.respawnMs = Math.max(0, player.respawnMs - dtMs);
        if (player.respawnMs <= 0) {
          this.respawnInternal(player);
          combatChanged = true;
        }
        continue;
      }

      if (!player.connected) {
        player.vx = 0;
        player.vy = 0;
        continue;
      }

      if (player.ammo < player.maxAmmo) {
        player.ammoRegenTimerMs += dtMs;
        if (player.ammoRegenTimerMs >= pulseRegenMs) {
          player.ammoRegenTimerMs -= pulseRegenMs;
          player.ammo = Math.min(player.maxAmmo, player.ammo + 1);
          combatChanged = true;
        }
      } else {
        player.ammoRegenTimerMs = 0;
      }

      if (player.isBot) {
        this.stepBotAi(player, dtMs, players);
      } else if (
        (player.inputDx !== 0 || player.inputDy !== 0) &&
        now - player.lastInputReceivedAt > INPUT_STALE_MS
      ) {
        player.inputDx = 0;
        player.inputDy = 0;
      }

      // Knockback carries real momentum and bleeds off over a few frames
      const knock = this.knockVel.get(player.id) ?? { x: 0, y: 0 };
      const decay = Math.exp(-rules.knockDecayPerSec * dtSeconds);
      knock.x *= decay;
      knock.y *= decay;
      if (Math.hypot(knock.x, knock.y) < 2) {
        knock.x = 0;
        knock.y = 0;
      }
      this.knockVel.set(player.id, knock);

      const move = this.moveVel.get(player.id) ?? { x: 0, y: 0 };
      const inputMag = Math.hypot(player.inputDx, player.inputDy);
      const moveSpeed = rules.moveSpeed * (player.turboMs > 0 ? 1 + rules.turboSpeedBonus : 1);
      let targetX = 0;
      let targetY = 0;
      if (player.dashActiveMs > 0) {
        targetX = player.dashDirX * moveSpeed * rules.slamSpeedMultiplier;
        targetY = player.dashDirY * moveSpeed * rules.slamSpeedMultiplier;
      } else if (inputMag > 0.001) {
        targetX = (player.inputDx / inputMag) * moveSpeed;
        targetY = (player.inputDy / inputMag) * moveSpeed;
      }
      const steer = 1 - Math.exp(-rules.steerRate * dtSeconds);
      move.x += (targetX - move.x) * steer;
      move.y += (targetY - move.y) * steer;
      this.moveVel.set(player.id, move);

      const totalX = move.x + knock.x;
      const totalY = move.y + knock.y;
      player.x = clamp(player.x + totalX * dtSeconds, arenaMinX, arenaMaxX);
      player.y = clamp(player.y + totalY * dtSeconds, arenaMinY, arenaMaxY);
      for (const obstacle of this.obstacles) {
        resolveCircleVsObstacle(player, PLAYER_RADIUS, obstacle);
      }
      player.x = clamp(player.x, arenaMinX, arenaMaxX);
      player.y = clamp(player.y, arenaMinY, arenaMaxY);
      if (Math.hypot(totalX, totalY) > MIN_SPEED_TO_FACE) {
        player.angle = Math.atan2(totalY, totalX);
      }
      player.vx = totalX;
      player.vy = totalY;

      const safe = this.safeRect();
      const outside =
        player.x < safe.minX || player.x > safe.maxX || player.y < safe.minY || player.y > safe.maxY;
      if (outside && player.invulnMs <= 0) {
        const outMs = (this.outMs.get(player.id) ?? 0) + dtMs;
        this.outMs.set(player.id, outMs);
        if (outMs >= burnGraceMs) {
          const result = this.ringOutInternal(player, now);
          combatChanged = true;
          if (result.matchEnded) matchEnded = true;
        }
      } else if (!outside) {
        this.outMs.set(player.id, 0);
      }
    }

    if (this.updateShockwaves(players, dtMs, now)) combatChanged = true;

    const brawlers = players.filter(
      (player) => player.connected && player.alive && player.hp > 0
    );
    for (let i = 0; i < brawlers.length; i++) {
      const a = brawlers[i]!;
      for (let j = i + 1; j < brawlers.length; j++) {
        const b = brawlers[j]!;
        if (this.resolveBodyCollision(a, b, now)) combatChanged = true;
      }
    }

    if (this.updatePowerUps(players, dtMs)) combatChanged = true;

    for (const taunt of this.taunts) taunt.ageMs += dtMs;
    this.taunts = this.taunts.filter((taunt) => taunt.ageMs < taunt.ttlMs);

    for (const [playerId, combo] of this.comboState) {
      if (now - combo.at <= rules.comboWindowMs) continue;
      combo.streak = 0;
      const player = this.registry.getInternalById(playerId);
      if (player && player.comboStreak !== 0) {
        player.comboStreak = 0;
        combatChanged = true;
      }
    }

    if (!this.winnerId && this.elapsedMatchMs >= rules.roundDurationMs) {
      this.awardTimeoutWinner();
      combatChanged = true;
      matchEnded = true;
    }

    // Throttled room sync so phone HUD chips and the clock stay live at ~4Hz
    this.hudSyncAccumMs += dtMs;
    if (this.hudSyncAccumMs >= HUD_SYNC_MS) {
      this.hudSyncAccumMs = 0;
      combatChanged = true;
    }

    return { matchEnded, combatChanged };
  }

  /**
   * The pulse is a travelling wave: the same radius that is drawn is the radius
   * that reaches (and shoves) bodies, so what you see is what hits you.
   */
  private updateShockwaves(players: InternalPlayer[], dtMs: number, now: number): boolean {
    let combatChanged = false;

    for (const wave of this.shockwaves) {
      wave.ageMs += dtMs;
      const previousRadius = wave.radius;
      wave.radius = wave.maxRadius * Math.min(1, wave.ageMs / SHOCKWAVE_EXPAND_MS);
      if (wave.radius <= previousRadius) continue;

      for (const target of players) {
        if (target.id === wave.ownerId || wave.hitIds.has(target.id)) continue;
        if (!target.connected || !target.alive || target.hp <= 0) continue;

        const dx = target.x - wave.x;
        const dy = target.y - wave.y;
        const dist = Math.hypot(dx, dy);
        if (dist > wave.radius || dist < 0.001) continue;

        wave.hitIds.add(target.id);
        const falloff = Math.max(0, 1 - dist / wave.maxRadius);
        const power =
          (SUMO_RULES.pulseBasePush * falloff + SUMO_RULES.pulseCloseBonus * falloff * falloff) *
          wave.pushScale;
        this.applyKnock(target, dx / dist, dy / dist, power);
        this.markShover(target.id, wave.ownerId, now);
        combatChanged = true;
      }
    }

    this.shockwaves = this.shockwaves.filter((wave) => wave.ageMs < wave.ttlMs);
    return combatChanged;
  }

  private updatePowerUps(players: InternalPlayer[], dtMs: number): boolean {
    const rules = SUMO_RULES;
    let combatChanged = false;

    const before = this.powerUps.length;
    for (const powerUp of this.powerUps) powerUp.ttlMs -= dtMs;
    this.powerUps = this.powerUps.filter((powerUp) => powerUp.ttlMs > 0);
    if (this.powerUps.length !== before) combatChanged = true;

    this.powerUpSpawnAccumMs += dtMs;
    if (this.powerUpSpawnAccumMs >= rules.powerUpSpawnMs) {
      this.powerUpSpawnAccumMs -= rules.powerUpSpawnMs;
      if (this.powerUps.length < rules.maxPowerUps) {
        const spot = this.nextPowerUpSpot();
        if (spot) {
          const kind = POWER_UP_KINDS[this.powerUpKindCursor % POWER_UP_KINDS.length]!;
          this.powerUpKindCursor += 1;
          this.powerUps.push({
            id: crypto.randomUUID(),
            kind,
            x: spot.x,
            y: spot.y,
            ttlMs: rules.powerUpTtlMs,
          });
          combatChanged = true;
        }
      }
    }

    const collected = new Set<string>();
    for (const player of players) {
      if (!player.connected || !player.alive || player.hp <= 0) continue;
      for (const powerUp of this.powerUps) {
        if (collected.has(powerUp.id)) continue;
        if (Math.hypot(player.x - powerUp.x, player.y - powerUp.y) > POWER_UP_PICKUP_RADIUS) continue;
        collected.add(powerUp.id);
        this.applyPowerUp(player, powerUp.kind);
        combatChanged = true;
      }
    }
    if (collected.size > 0) {
      this.powerUps = this.powerUps.filter((powerUp) => !collected.has(powerUp.id));
    }

    return combatChanged;
  }

  private applyPowerUp(player: InternalPlayer, kind: SumoPowerUpKind): void {
    if (kind === 'mega') {
      player.megaMs = SUMO_RULES.megaPulseMs;
      player.ammo = player.maxAmmo;
      player.ammoRegenTimerMs = 0;
      return;
    }
    if (kind === 'turbo') {
      player.turboMs = SUMO_RULES.turboMs;
      player.dashCooldownMs = 0;
      return;
    }
    player.shieldCharges = 1;
  }

  private nextPowerUpSpot(): { x: number; y: number } | null {
    const safe = this.safeRect();
    const margin = PLAYER_RADIUS + 24;
    for (let i = 0; i < POWER_UP_SPOTS.length; i++) {
      const index = (this.powerUpSpotCursor + i) % POWER_UP_SPOTS.length;
      const spot = POWER_UP_SPOTS[index]!;
      const fitsX = spot.x > safe.minX + margin && spot.x < safe.maxX - margin;
      const fitsY = spot.y > safe.minY + margin && spot.y < safe.maxY - margin;
      if (!fitsX || !fitsY) continue;
      this.powerUpSpotCursor = (index + 1) % POWER_UP_SPOTS.length;
      return { x: spot.x, y: spot.y };
    }
    return null;
  }

  private resolveBodyCollision(a: InternalPlayer, b: InternalPlayer, now: number): boolean {
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const minDist = PLAYER_RADIUS * 2;
    const distSq = dx * dx + dy * dy;
    if (distSq > 0.0001 && distSq >= minDist * minDist) return false;

    if (distSq <= 0.0001) {
      b.x += minDist * 0.5;
      a.x -= minDist * 0.5;
      return false;
    }

    const dist = Math.sqrt(distSq);
    const nx = dx / dist;
    const ny = dy / dist;
    const overlap = minDist - dist;
    a.x -= nx * overlap * 0.5;
    a.y -= ny * overlap * 0.5;
    b.x += nx * overlap * 0.5;
    b.y += ny * overlap * 0.5;

    let changed = false;
    const aDashing = a.dashActiveMs > 0;
    const bDashing = b.dashActiveMs > 0;

    if (aDashing) {
      const alignment = Math.max(0, a.dashDirX * nx + a.dashDirY * ny);
      if (alignment > 0.15) {
        const power = SUMO_RULES.slamImpulse * alignment;
        this.applyKnock(b, nx, ny, power);
        this.applyKnock(a, -nx, -ny, power * 0.25);
        this.markShover(b.id, a.id, now);
        a.dashActiveMs = 0;
        changed = true;
      }
    }

    if (bDashing) {
      const alignment = Math.max(0, b.dashDirX * -nx + b.dashDirY * -ny);
      if (alignment > 0.15) {
        const power = SUMO_RULES.slamImpulse * alignment;
        this.applyKnock(a, -nx, -ny, power);
        this.applyKnock(b, nx, ny, power * 0.25);
        this.markShover(a.id, b.id, now);
        b.dashActiveMs = 0;
        changed = true;
      }
    }

    if (changed) return true;

    // Shoulder-to-shoulder shoving: transfer the closing speed, no damage
    const closing = Math.max(0, (a.vx - b.vx) * nx + (a.vy - b.vy) * ny);
    if (closing > 20) {
      this.applyKnock(b, nx, ny, closing * 0.55);
      this.applyKnock(a, -nx, -ny, closing * 0.35);
      this.markShover(b.id, a.id, now);
      return true;
    }

    return false;
  }

  private ringOutInternal(player: InternalPlayer, now: number): SimulationStepResult {
    const rules = SUMO_RULES;

    // Power-up save: the shield pops instead of costing a life
    if (player.shieldCharges > 0) {
      player.shieldCharges = 0;
      this.respawnInsideRing(player);
      player.invulnMs = Math.max(player.invulnMs, rules.respawnInvulnMs);
      this.outMs.set(player.id, 0);
      return { matchEnded: false, combatChanged: true };
    }

    player.hp = Math.max(0, player.hp - 1);
    player.deaths += 1;
    player.alive = false;
    player.vx = 0;
    player.vy = 0;
    player.dashActiveMs = 0;
    player.megaMs = 0;
    player.turboMs = 0;
    this.knockVel.set(player.id, { x: 0, y: 0 });
    this.moveVel.set(player.id, { x: 0, y: 0 });
    this.outMs.set(player.id, 0);

    const credited = this.lastShover.get(player.id);
    this.lastShover.delete(player.id);
    if (credited && credited.id !== player.id && now - credited.at <= rules.shoverCreditMs) {
      const scorer = this.registry.getInternalById(credited.id);
      if (scorer && scorer.connected && scorer.hp > 0 && scorer.id !== player.id) {
        const previous = this.comboState.get(scorer.id);
        const streak =
          previous && now - previous.at <= rules.comboWindowMs
            ? Math.min(rules.comboMaxStreak, previous.streak + 1)
            : 1;
        this.comboState.set(scorer.id, { streak, at: now });
        scorer.comboStreak = streak;
        scorer.score += Math.min(streak, rules.comboMaxStreak);
        if (scorer.score >= rules.scoreLimit) {
          this.winnerId = scorer.id;
          this.winnerName = scorer.name;
          return { matchEnded: true, combatChanged: true };
        }
      }
    }

    if (player.hp <= 0) {
      this.eliminations += 1;
      player.respawnMs = 0;
      player.comboStreak = 0;
    } else {
      player.respawnMs = rules.respawnDelayMs;
    }

    return { matchEnded: this.evaluateLastSurvivor(), combatChanged: true };
  }

  private evaluateLastSurvivor(): boolean {
    if (this.winnerId || this.eliminations === 0) return false;
    const contenders = this.registry.getActiveInternal().filter(
      (player) => player.connected && player.hp > 0
    );
    if (contenders.length > 1) return false;
    const survivor = contenders[0] ?? null;
    if (survivor) {
      this.winnerId = survivor.id;
      this.winnerName = survivor.name;
    }
    return true;
  }

  private awardTimeoutWinner(): void {
    const contenders = this.registry.getActiveInternal().filter(
      (player) => player.connected
    );
    let best: InternalPlayer | null = null;
    let tied = false;
    for (const player of contenders) {
      if (!best || player.score > best.score) {
        best = player;
        tied = false;
      } else if (player.score === best.score) {
        tied = true;
      }
    }
    if (!best || tied) return;
    this.winnerId = best.id;
    this.winnerName = best.name;
  }

  private respawnInternal(player: InternalPlayer): void {
    this.respawnInsideRing(player);
    player.alive = true;
    player.respawnMs = 0;
    player.invulnMs = SUMO_RULES.respawnInvulnMs;
    player.ammo = player.maxAmmo;
    player.ammoRegenTimerMs = 0;
    player.dashActiveMs = 0;
    player.vx = 0;
    player.vy = 0;
    player.megaMs = 0;
    player.turboMs = 0;
    this.outMs.set(player.id, 0);
  }

  private respawnInsideRing(player: InternalPlayer): void {
    const safe = this.safeRect();
    const spawn = getSpawnPoint(
      player.activeSlotIndex ?? player.slotIndex,
      this.registry.getMaxPlayers()
    );
    player.x = this.insideRing(spawn.x, safe.minX, safe.maxX);
    player.y = this.insideRing(spawn.y, safe.minY, safe.maxY);
    player.angle = spawn.angle;
    this.knockVel.set(player.id, { x: 0, y: 0 });
    this.moveVel.set(player.id, { x: 0, y: 0 });
  }

  private applyKnock(player: InternalPlayer, nx: number, ny: number, power: number): void {
    const knock = this.knockVel.get(player.id) ?? { x: 0, y: 0 };
    knock.x += nx * power;
    knock.y += ny * power;
    const mag = Math.hypot(knock.x, knock.y);
    if (mag > SUMO_RULES.maxKnockSpeed) {
      const scale = SUMO_RULES.maxKnockSpeed / mag;
      knock.x *= scale;
      knock.y *= scale;
    }
    this.knockVel.set(player.id, knock);
  }

  private markShover(targetId: string, shoverId: string, now: number): void {
    this.lastShover.set(targetId, { id: shoverId, at: now });
  }

  private safeRect(): SafeRect {
    return {
      minX: ARENA_PADDING + this.ringInset,
      maxX: ARENA_WIDTH - ARENA_PADDING - this.ringInset,
      minY: ARENA_PADDING + this.ringInset,
      maxY: ARENA_HEIGHT - ARENA_PADDING - this.ringInset,
    };
  }

  private insideRing(value: number, min: number, max: number): number {
    const margin = PLAYER_RADIUS + 6;
    return clamp(value, min + margin, max - margin);
  }
}
