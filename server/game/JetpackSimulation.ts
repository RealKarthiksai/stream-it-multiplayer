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
  type JetpackPowerUpKind,
  type PowerUpPublicState,
  type ProjectilePublicState,
  type RoomPhase,
  type ShockwavePublicState,
  type TauntCode,
  type TauntPublicState,
  type WeaponCratePublicState,
} from '../../shared/types/index.js';
import type { PlayerActionKind } from '../../shared/events/index.js';
import { getArenaObstacles } from '../../shared/game/layouts.js';
import {
  JETPACK_CRATE_RULES,
  JETPACK_POWER_UP_ORDER,
  JETPACK_POWER_UP_RULES,
  JETPACK_RULES,
  JETPACK_WEAPONS,
  JETPACK_WEAPON_ORDER,
  type JetpackWeaponId,
  type JetpackWeaponSpec,
} from '../../shared/game/jetpack.js';
import type { InternalPlayer, PlayerRegistry } from '../players/PlayerRegistry.js';
import type { GameSimulation, SimulationStepResult } from './types.js';

interface InternalShot extends ProjectilePublicState {
  ageMs: number;
  ttlMs: number;
  fuseMs: number;
  /** Per-pellet damage, so the shotgun and sniper differ without new rules. */
  damage: number;
  /** Launch speed of this shot, so knockback is normalised per weapon. */
  speed: number;
  /** Rockets detonate at the impact point instead of damaging on contact. */
  explosive?: boolean;
}

interface InternalExplosion extends ShockwavePublicState {
  ageMs: number;
  ttlMs: number;
}

interface InternalCrate extends WeaponCratePublicState {
  /** Deterministic so the host, tests and players see the same rotation. */
  weapon: JetpackWeaponId;
}

interface InternalPowerUp {
  id: string;
  kind: JetpackPowerUpKind;
  x: number;
  y: number;
  ttlMs: number;
}

interface InternalTaunt {
  id: string;
  playerId: string;
  colorHex: string;
  code: TauntCode;
  ageMs: number;
  ttlMs: number;
}

interface Knock {
  x: number;
  y: number;
  power: number;
}

const EXPLOSION_EXPAND_MS = 200;
const EXPLOSION_TTL_MS = 340;
const GRENADE_BOUNCE_DAMPING = 0.45;
const TAUNT_COOLDOWN_MS = 2400;
const TAUNT_TTL_MS = 1600;

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function approach(current: number, target: number, maxDelta: number): number {
  if (current < target) return Math.min(target, current + maxDelta);
  if (current > target) return Math.max(target, current - maxDelta);
  return target;
}

function normalizeAngle(angle: number): number {
  let value = angle;
  while (value > Math.PI) value -= Math.PI * 2;
  while (value < -Math.PI) value += Math.PI * 2;
  return value;
}

export class JetpackSimulation implements GameSimulation {
  private readonly registry: PlayerRegistry;
  private gameId: GameId;
  private obstacles: ArenaObstacle[];
  private shots: InternalShot[] = [];
  private explosions: InternalExplosion[] = [];
  private tickCount = 0;
  private winnerId: string | null = null;
  private winnerName: string | null = null;
  private crates: InternalCrate[] = [];
  private crateTimerMs = JETPACK_CRATE_RULES.intervalMs;
  private crateCycle = 0;
  private powerUps: InternalPowerUp[] = [];
  private powerUpTimerMs = JETPACK_POWER_UP_RULES.spawnMs * 0.45;
  private powerUpCycle = 0;
  private taunts: InternalTaunt[] = [];
  private readonly lastTauntAt = new Map<string, number>();
  private elapsedMs = 0;
  private suddenDeath = false;
  private timerExpired = false;

  constructor(registry: PlayerRegistry, gameId: GameId) {
    this.registry = registry;
    this.gameId = gameId;
    this.obstacles = getArenaObstacles(gameId);
    this.registry.setGameId(gameId);
    this.seedCrates();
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

  getProjectiles(): ProjectilePublicState[] {
    return this.shots.map((shot) => ({
      id: shot.id,
      ownerId: shot.ownerId,
      colorHex: shot.colorHex,
      x: Math.round(shot.x),
      y: Math.round(shot.y),
      vx: Math.round(shot.vx),
      vy: Math.round(shot.vy),
      radius: shot.radius,
      bouncesLeft: shot.bouncesLeft,
      kind: shot.kind,
    }));
  }

  getShockwaves(): ShockwavePublicState[] {
    return this.explosions.map((explosion) => ({
      id: explosion.id,
      ownerId: explosion.ownerId,
      colorHex: explosion.colorHex,
      x: Math.round(explosion.x),
      y: Math.round(explosion.y),
      radius: Math.round(explosion.radius),
      maxRadius: explosion.maxRadius,
    }));
  }

  getWeaponCrates(): WeaponCratePublicState[] {
    return this.crates.map((crate) => ({
      id: crate.id,
      weapon: crate.weapon,
      colorHex: crate.colorHex,
      x: Math.round(crate.x),
      y: Math.round(crate.y),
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
    return Math.max(0, Math.round(JETPACK_RULES.matchDurationMs - this.elapsedMs));
  }

  triggerTaunt(playerId: string, code: TauntCode): boolean {
    return this.pushTaunt(playerId, code);
  }

  getClockState(): { timeLeftMs: number; suddenDeath: boolean; scoreLimit: number } {
    return {
      timeLeftMs: this.getTimeLeftMs(),
      suddenDeath: this.suddenDeath,
      scoreLimit: JETPACK_RULES.scoreLimit,
    };
  }

  populateSnapshot(snapshot: GameSnapshot): void {
    snapshot.shockwaves = this.getShockwaves();
    snapshot.powerUps = this.getPowerUps();
    snapshot.taunts = this.getTaunts();
    snapshot.weaponCrates = this.getWeaponCrates();
    snapshot.suddenDeath = this.suddenDeath;
    snapshot.timeLeftMs = this.getTimeLeftMs();
  }

  getRingInset(): number {
    return 0;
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
    receivedAt?: number,
    aim?: { x: number; y: number }
  ): boolean {
    const updated = this.registry.updateInput(playerId, dx, dy, seq, sentAt, receivedAt);
    if (updated && aim) {
      this.registry.updateAim(playerId, aim.x, aim.y);
    }
    return updated;
  }

  triggerAction(playerId: string, action: PlayerActionKind, seq: number): boolean {
    const player = this.registry.getInternalById(playerId);
    if (!player || !player.connected || !player.alive || player.hp <= 0) return false;
    if (seq <= player.lastActionSeq) return false;
    player.lastActionSeq = seq;

    if (action === 'fire') {
      if (player.fireCooldownMs > 0) return false;
      const weapon = JETPACK_WEAPONS[player.weapon] ?? JETPACK_WEAPONS.assault;
      if (weapon.melee) return this.swingWeapon(player, weapon);
      const rapid = player.rapidMs > 0;
      player.fireCooldownMs = Math.max(
        40,
        weapon.cadenceMs * (rapid ? JETPACK_POWER_UP_RULES.rapidFireCadenceScale : 1)
      );

      // Soft aim snap: a thumb pad can hold its own against a mouse
      const aim = this.resolveAim(player);
      const baseAngle = Math.atan2(aim.y, aim.x);
      player.angle = baseAngle;
      const spawnDist = PLAYER_RADIUS + 6;
      const buffScale =
        (player.damageBoostMs > 0 ? JETPACK_POWER_UP_RULES.overchargeDamageScale : 1) *
        (this.suddenDeath ? JETPACK_RULES.suddenDeathDamageScale : 1);
      const damage = (weapon.explosive ? JETPACK_RULES.rocketBlastDamage : weapon.damage) * buffScale;

      for (let pellet = 0; pellet < weapon.pellets; pellet++) {
        const spread =
          weapon.pellets > 1 || weapon.spreadRadians > 0
            ? (Math.random() - 0.5) * weapon.spreadRadians
            : 0;
        const shotAngle = baseAngle + spread;
        const dirX = Math.cos(shotAngle);
        const dirY = Math.sin(shotAngle);
        this.shots.push({
          id: crypto.randomUUID(),
          ownerId: player.id,
          colorHex: player.colorHex,
          x: player.x + dirX * spawnDist,
          y: player.y + dirY * spawnDist,
          vx: dirX * weapon.bulletSpeed,
          vy: dirY * weapon.bulletSpeed,
          radius: weapon.bulletRadius,
          bouncesLeft: weapon.bounces ?? 0,
          kind: 'bullet',
          ageMs: 0,
          ttlMs: weapon.bulletTtlMs,
          fuseMs: 0,
          damage,
          speed: weapon.bulletSpeed,
          ...(weapon.explosive ? { explosive: true } : {}),
        });
      }
      return true;
    }

    if (action === 'grenade') {
      if (player.ammo <= 0) return false;
      player.ammo -= 1;

      const aim = this.aimVector(player);
      this.shots.push({
        id: crypto.randomUUID(),
        ownerId: player.id,
        colorHex: player.colorHex,
        x: player.x + aim.x * (PLAYER_RADIUS + 4),
        y: player.y + aim.y * (PLAYER_RADIUS + 4),
        vx: aim.x * JETPACK_RULES.grenadeSpeed,
        vy: aim.y * JETPACK_RULES.grenadeSpeed,
        radius: JETPACK_RULES.grenadeRadius,
        bouncesLeft: 3,
        kind: 'grenade',
        ageMs: 0,
        ttlMs: JETPACK_RULES.grenadeFuseMs,
        fuseMs: JETPACK_RULES.grenadeFuseMs,
        damage: 0,
        speed: JETPACK_RULES.grenadeSpeed,
      });
      return true;
    }

    if (action === 'melee') {
      if (player.meleeCooldownMs > 0) return false;
      player.meleeCooldownMs = JETPACK_RULES.meleeCooldownMs;

      const aim = this.aimVector(player);
      const aimAngle = Math.atan2(aim.y, aim.x);
      let best: InternalPlayer | null = null;
      let bestDist = Number.POSITIVE_INFINITY;

      for (const other of this.registry.getActiveInternal()) {
        if (other.id === player.id) continue;
        if (!other.connected || !other.alive || other.hp <= 0) continue;
        const dx = other.x - player.x;
        const dy = other.y - player.y;
        const dist = Math.hypot(dx, dy);
        if (dist > JETPACK_RULES.meleeRange + PLAYER_RADIUS) continue;
        if (Math.abs(normalizeAngle(Math.atan2(dy, dx) - aimAngle)) > 1.15) continue;
        if (dist < bestDist) {
          best = other;
          bestDist = dist;
        }
      }

      if (!best) return true;
      const dx = best.x - player.x;
      const dy = best.y - player.y;
      const dist = Math.max(0.001, Math.hypot(dx, dy));
      this.applyDamage(best, JETPACK_RULES.meleeDamage, player.id, {
        x: dx / dist,
        y: dy / dist - 0.3,
        power: JETPACK_RULES.meleeKnockback,
      });
      return true;
    }

    return false;
  }

  resetTick(): void {
    this.tickCount = 0;
    this.winnerId = null;
    this.winnerName = null;
    this.shots = [];
    this.explosions = [];
    this.elapsedMs = 0;
    this.suddenDeath = false;
    this.timerExpired = false;
    this.taunts = [];
    this.lastTauntAt.clear();
    this.powerUps = [];
    this.powerUpTimerMs = JETPACK_POWER_UP_RULES.spawnMs * 0.45;
    this.seedCrates();
  }

  resetPlayerPositions(): void {
    this.registry.resetCombatState(this.gameId);
    this.shots = [];
    this.explosions = [];
    this.crates = [];
    this.powerUps = [];
    this.taunts = [];
    this.lastTauntAt.clear();
    this.elapsedMs = 0;
    this.suddenDeath = false;
    this.timerExpired = false;
    this.seedCrates();
    this.winnerId = null;
    this.winnerName = null;

    for (const player of this.registry.getActiveInternal()) {
      const spawn = this.spawnPointFor(
        player.activeSlotIndex ?? player.slotIndex,
        this.registry.getMaxPlayers()
      );
      player.x = spawn.x;
      player.y = spawn.y;
      player.vx = 0;
      player.vy = 0;
      player.angle = spawn.angle;
      player.inputDx = 0;
      player.inputDy = 0;
      player.lastActionSeq = -1;
      player.aimX = Math.cos(spawn.angle);
      player.aimY = Math.sin(spawn.angle);
      player.jetting = false;
      player.jetFuel = JETPACK_RULES.jetFuel;
      player.maxJetFuel = JETPACK_RULES.jetFuel;
      player.fireCooldownMs = 0;
      player.meleeCooldownMs = 0;
      player.weapon = 'assault';
      player.shieldHp = 0;
      player.rapidMs = 0;
      player.damageBoostMs = 0;
    }
  }

  step(phase: RoomPhase, dtSeconds: number, now: number = Date.now()): SimulationStepResult {
    this.tickCount += 1;
    const players = this.registry.getActiveInternal();

    if (phase !== 'playing') {
      for (const player of players) {
        player.vx = 0;
        player.vy = 0;
        player.jetting = false;
      }
      return { matchEnded: false, combatChanged: false };
    }

    const rules = JETPACK_RULES;
    const dtMs = dtSeconds * 1000;
    const groundY = ARENA_HEIGHT - ARENA_PADDING - PLAYER_RADIUS;
    const minX = ARENA_PADDING + PLAYER_RADIUS;
    const maxX = ARENA_WIDTH - ARENA_PADDING - PLAYER_RADIUS;
    const minY = ARENA_PADDING + PLAYER_RADIUS;
    let combatChanged = false;
    let matchEnded = false;

    this.elapsedMs += dtMs;

    for (const player of players) {
      if (player.fireCooldownMs > 0) player.fireCooldownMs = Math.max(0, player.fireCooldownMs - dtMs);
      if (player.meleeCooldownMs > 0) {
        player.meleeCooldownMs = Math.max(0, player.meleeCooldownMs - dtMs);
      }
      if (player.invulnMs > 0) player.invulnMs = Math.max(0, player.invulnMs - dtMs);
      if (player.rapidMs > 0) player.rapidMs = Math.max(0, player.rapidMs - dtMs);
      if (player.damageBoostMs > 0) {
        player.damageBoostMs = Math.max(0, player.damageBoostMs - dtMs);
      }
      // Buff timers are drawn on the phone HUD, so a decaying timer is a visible change.
      if (player.rapidMs > 0 || player.damageBoostMs > 0) combatChanged = true;

      if (player.hp <= 0) {
        player.alive = false;
      }

      if (!player.alive) {
        player.vx = 0;
        player.vy = 0;
        player.jetting = false;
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
        player.jetting = false;
        continue;
      }

      if (player.ammo < player.maxAmmo) {
        player.ammoRegenTimerMs += dtMs;
        if (player.ammoRegenTimerMs >= rules.grenadeRegenMs) {
          player.ammoRegenTimerMs -= rules.grenadeRegenMs;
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

      const fuelBefore = player.jetFuel;
      const jettingBefore = player.jetting;
      let grounded = player.y >= groundY - 0.5;

      // Horizontal control: crisp on the ground, floatier in the air
      const targetVx = player.inputDx * rules.moveSpeed;
      player.vx = approach(
        player.vx,
        targetVx,
        (grounded ? rules.groundAccel : rules.airAccel) * dtSeconds
      );

      let jetting = false;
      const wantsUp = player.inputDy <= rules.jetLaunchThreshold;

      if (wantsUp && grounded) {
        player.vy = -rules.jumpSpeed;
        grounded = false;
      } else if (wantsUp && player.jetFuel > 0) {
        player.vy -= rules.jetThrust * dtSeconds;
        player.jetFuel = Math.max(0, player.jetFuel - rules.jetDrainPerSec * dtSeconds);
        jetting = true;
      }

      player.vy = clamp(
        player.vy + rules.gravity * dtSeconds,
        -rules.jetMaxRiseSpeed,
        rules.maxFallSpeed
      );

      if (grounded) {
        player.jetFuel = Math.min(rules.jetFuel, player.jetFuel + rules.jetRefuelPerSec * dtSeconds);
      }

      player.x = clamp(player.x + player.vx * dtSeconds, minX, maxX);
      player.y = clamp(player.y + player.vy * dtSeconds, minY, groundY);

      if (player.y >= groundY) {
        player.y = groundY;
        if (player.vy > 0) player.vy = 0;
        grounded = true;
      } else {
        for (const platform of this.obstacles) {
          if (this.landOnPlatform(player, platform)) grounded = true;
        }
      }

      player.jetting = jetting;
      if (player.jetting !== jettingBefore || Math.abs(player.jetFuel - fuelBefore) >= 0.5) {
        // Fuel drain/refuel drives the phone's JET bar; flush it even without a shot.
        combatChanged = true;
      }
      player.angle = Math.atan2(player.aimY, player.aimX);
      player.vx = clamp(player.vx, -rules.moveSpeed * 3, rules.moveSpeed * 3);
      player.vy = clamp(player.vy, -rules.jetMaxRiseSpeed * 2, rules.maxFallSpeed);
    }

    if (this.updateShots(players, dtSeconds)) combatChanged = true;
    if (this.stepWeaponCrates(players, dtMs)) combatChanged = true;
    if (this.updatePowerUps(players, dtMs)) combatChanged = true;

    for (const explosion of this.explosions) {
      explosion.ageMs += dtMs;
      explosion.radius = explosion.maxRadius * Math.min(1, explosion.ageMs / EXPLOSION_EXPAND_MS);
    }
    this.explosions = this.explosions.filter(
      (explosion) => explosion.ageMs < explosion.ttlMs
    );

    for (const taunt of this.taunts) taunt.ageMs += dtMs;
    this.taunts = this.taunts.filter((taunt) => taunt.ageMs < taunt.ttlMs);

    if (this.checkMatchClock(players)) combatChanged = true;
    if (this.winnerId) matchEnded = true;

    return { matchEnded, combatChanged };
  }

  /** Simple seek-and-fire pilot so host-added bots actually fly and fight. */
  private stepBotAi(bot: InternalPlayer, dtMs: number, players: InternalPlayer[]): void {
    bot.botDecisionMs -= dtMs;
    const enemies = players.filter(
      (candidate) =>
        candidate.id !== bot.id && candidate.connected && candidate.alive && candidate.hp > 0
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

    const dx = nearest.x - bot.x;
    const dy = nearest.y - bot.y;
    const dist = Math.max(1, Math.hypot(dx, dy));
    bot.aimX = dx / dist;
    bot.aimY = dy / dist;

    if (bot.botDecisionMs <= 0) {
      bot.botDecisionMs = 120 + Math.random() * 140;
      const strafe = Math.sin((this.elapsedMs + bot.slotIndex * 97) * 0.003) * 0.55;
      const approach = Math.abs(dx) > 140 ? Math.sign(dx) * 0.9 : 0;
      bot.inputDx = clamp(approach + strafe * 0.35, -1, 1);
    }
    // Fly when the target is above; otherwise let gravity handle it.
    bot.inputDy = dy < -50 && bot.jetFuel > 2 ? -1 : 0;
    bot.lastInputReceivedAt = Date.now();

    if (bestDist < 70 && bot.meleeCooldownMs <= 0 && Math.random() < 0.12) {
      this.triggerAction(bot.id, 'melee', bot.lastActionSeq + 1);
      return;
    }
    if (bestDist < 420 && bot.ammo > 0 && Math.random() < 0.02) {
      this.triggerAction(bot.id, 'grenade', bot.lastActionSeq + 1);
      return;
    }
    if (bestDist < 620 && bot.fireCooldownMs <= 0 && Math.random() < 0.28) {
      this.triggerAction(bot.id, 'fire', bot.lastActionSeq + 1);
    }
  }

  /**
   * Three-minute round. When the buzzer goes, the higher score wins; a level
   * score rolls straight into sudden death where the next knockout ends it.
   */
  private checkMatchClock(players: InternalPlayer[]): boolean {
    if (this.timerExpired) return false;
    if (this.elapsedMs < JETPACK_RULES.matchDurationMs) return false;

    this.timerExpired = true;
    let leader: InternalPlayer | null = null;
    let tied = false;
    for (const player of players) {
      if (!leader || player.score > leader.score) {
        leader = player;
        tied = false;
      } else if (player.score === leader.score) {
        tied = true;
      }
    }

    if (leader && !tied && leader.score > 0) {
      this.winnerId = leader.id;
      this.winnerName = leader.name;
      return false;
    }

    this.suddenDeath = true;
    return true;
  }

  /** Two crates are always in play, cycling through every gun in the roster. */
  private seedCrates(): void {
    this.crateCycle = 0;
    this.crateTimerMs = JETPACK_CRATE_RULES.intervalMs;
    this.crates = [this.spawnCrate(), this.spawnCrate()];
  }

  private spawnCrate(): InternalCrate {
    const weapon = JETPACK_WEAPON_ORDER[this.crateCycle % JETPACK_WEAPON_ORDER.length]!;
    this.crateCycle += 1;

    // Crates hover over the six platforms, so floor duels never auto-swap
    const platforms = this.obstacles;
    const platform = platforms[this.crateCycle % Math.max(1, platforms.length)];
    const x = platform ? platform.x + platform.w / 2 : ARENA_WIDTH * 0.5;
    const y = platform ? platform.y - 20 : ARENA_HEIGHT - ARENA_PADDING - 24;

    return {
      id: crypto.randomUUID(),
      weapon,
      colorHex: JETPACK_WEAPONS[weapon].colorHex,
      x,
      y,
    };
  }

  private stepWeaponCrates(players: InternalPlayer[], dtMs: number): boolean {
    let changed = false;

    this.crateTimerMs -= dtMs;
    if (this.crateTimerMs <= 0) {
      this.crateTimerMs = JETPACK_CRATE_RULES.intervalMs;
      if (this.crates.length < JETPACK_CRATE_RULES.maxCrates) {
        this.crates.push(this.spawnCrate());
        changed = true;
      }
    }

    const survivors: InternalCrate[] = [];
    for (const crate of this.crates) {
      let taken = false;
      for (const player of players) {
        if (!player.connected || !player.alive || player.hp <= 0) continue;
        if (player.weapon === crate.weapon) continue;
        const reach = JETPACK_CRATE_RULES.pickupRadius + PLAYER_RADIUS;
        if (Math.hypot(player.x - crate.x, player.y - crate.y) > reach) continue;
        this.registry.setWeapon(player.id, crate.weapon);
        taken = true;
        changed = true;
        break;
      }
      if (!taken) survivors.push(crate);
    }
    this.crates = survivors;
    return changed;
  }

  /** Overshield, rapid fire, overcharge and nano-repair drops. */
  private updatePowerUps(players: InternalPlayer[], dtMs: number): boolean {
    let changed = false;

    for (const powerUp of this.powerUps) powerUp.ttlMs -= dtMs;
    const before = this.powerUps.length;
    this.powerUps = this.powerUps.filter((powerUp) => powerUp.ttlMs > 0);
    if (this.powerUps.length !== before) changed = true;

    this.powerUpTimerMs -= dtMs;
    if (this.powerUpTimerMs <= 0) {
      this.powerUpTimerMs = JETPACK_POWER_UP_RULES.spawnMs;
      if (this.powerUps.length < JETPACK_POWER_UP_RULES.maxPowerUps) {
        this.powerUps.push(this.spawnPowerUp());
        changed = true;
      }
    }

    const collected = new Set<string>();
    for (const player of players) {
      if (!player.connected || !player.alive || player.hp <= 0) continue;
      for (const powerUp of this.powerUps) {
        if (collected.has(powerUp.id)) continue;
        const reach = JETPACK_POWER_UP_RULES.pickupRadius + PLAYER_RADIUS;
        if (Math.hypot(player.x - powerUp.x, player.y - powerUp.y) > reach) continue;
        collected.add(powerUp.id);
        this.applyPowerUp(player, powerUp.kind);
        changed = true;
      }
    }
    if (collected.size > 0) {
      this.powerUps = this.powerUps.filter((powerUp) => !collected.has(powerUp.id));
    }

    return changed;
  }

  private spawnPowerUp(): InternalPowerUp {
    const kind = JETPACK_POWER_UP_ORDER[this.powerUpCycle % JETPACK_POWER_UP_ORDER.length]!;
    this.powerUpCycle += 1;
    const platforms = this.obstacles;
    const platform = platforms[this.powerUpCycle % Math.max(1, platforms.length)];
    const x = platform ? platform.x + platform.w * 0.5 : ARENA_WIDTH * 0.5;
    const y = platform
      ? Math.max(ARENA_PADDING + 40, platform.y - 54)
      : ARENA_HEIGHT * 0.45;

    return { id: crypto.randomUUID(), kind, x, y, ttlMs: JETPACK_POWER_UP_RULES.ttlMs };
  }

  /**
   * Sword-style trigger: swings a wide arc in front of the soldier and can clip
   * several rivals at once, so a katana rush is the counter to a sniper nest.
   */
  private swingWeapon(player: InternalPlayer, weapon: JetpackWeaponSpec): boolean {
    const rapid = player.rapidMs > 0;
    player.fireCooldownMs = Math.max(
      60,
      weapon.cadenceMs * (rapid ? JETPACK_POWER_UP_RULES.rapidFireCadenceScale : 1)
    );

    const aim = this.resolveAim(player);
    const aimAngle = Math.atan2(aim.y, aim.x);
    player.angle = aimAngle;

    const reach = (weapon.meleeRange ?? JETPACK_RULES.meleeRange) + PLAYER_RADIUS;
    const buffScale =
      (player.damageBoostMs > 0 ? JETPACK_POWER_UP_RULES.overchargeDamageScale : 1) *
      (this.suddenDeath ? JETPACK_RULES.suddenDeathDamageScale : 1);

    for (const other of this.registry.getActiveInternal()) {
      if (other.id === player.id) continue;
      if (!other.connected || !other.alive || other.hp <= 0) continue;
      const dx = other.x - player.x;
      const dy = other.y - player.y;
      const dist = Math.hypot(dx, dy);
      if (dist > reach) continue;
      if (Math.abs(normalizeAngle(Math.atan2(dy, dx) - aimAngle)) > 1.25) continue;
      this.applyDamage(other, weapon.damage * buffScale, player.id, {
        x: dist > 0.001 ? dx / dist : aim.x,
        y: (dist > 0.001 ? dy / dist : aim.y) - 0.25,
        power: weapon.meleeKnockback ?? JETPACK_RULES.meleeKnockback,
      });
    }

    return true;
  }

  private applyPowerUp(player: InternalPlayer, kind: JetpackPowerUpKind): void {
    const rules = JETPACK_POWER_UP_RULES;
    if (kind === 'overshield') {
      player.shieldHp = Math.min(100, player.shieldHp + rules.shieldPoints);
      return;
    }
    if (kind === 'rapid') {
      player.rapidMs = rules.rapidFireMs;
      return;
    }
    if (kind === 'overcharge') {
      player.damageBoostMs = rules.overchargeMs;
      return;
    }
    player.hp = Math.min(player.maxHp, player.hp + rules.nanoHeal);
    player.jetFuel = player.maxJetFuel;
  }

  private updateShots(players: InternalPlayer[], dtSeconds: number): boolean {
    if (this.shots.length === 0) return false;

    const rules = JETPACK_RULES;
    let combatChanged = false;
    const survivors: InternalShot[] = [];
    const minX = ARENA_PADDING;
    const maxX = ARENA_WIDTH - ARENA_PADDING;
    const minY = ARENA_PADDING;
    const groundY = ARENA_HEIGHT - ARENA_PADDING;

    for (const shot of this.shots) {
      shot.ageMs += dtSeconds * 1000;

      if (shot.ageMs >= shot.ttlMs) {
        if (shot.kind === 'grenade') {
          combatChanged = this.explodeAt({
            x: shot.x,
            y: shot.y,
            ownerId: shot.ownerId,
            colorHex: shot.colorHex,
            radius: rules.grenadeBlastRadius,
            damage: rules.grenadeDamage,
            knockback: rules.grenadeKnockback,
          }) || combatChanged;
        } else if (shot.explosive) {
          combatChanged = this.explodeAt({
            x: shot.x,
            y: shot.y,
            ownerId: shot.ownerId,
            colorHex: shot.colorHex,
            radius: rules.rocketBlastRadius,
            damage: shot.damage,
            knockback: rules.rocketBlastKnockback,
          }) || combatChanged;
        }
        continue;
      }

      if (shot.kind === 'grenade') {
        shot.vy += rules.gravity * dtSeconds;
        shot.x += shot.vx * dtSeconds;
        shot.y += shot.vy * dtSeconds;

        if (shot.x < minX + shot.radius) {
          shot.x = minX + shot.radius;
          shot.vx = Math.abs(shot.vx) * GRENADE_BOUNCE_DAMPING;
        } else if (shot.x > maxX - shot.radius) {
          shot.x = maxX - shot.radius;
          shot.vx = -Math.abs(shot.vx) * GRENADE_BOUNCE_DAMPING;
        }
        if (shot.y < minY + shot.radius) {
          shot.y = minY + shot.radius;
          shot.vy = Math.abs(shot.vy) * GRENADE_BOUNCE_DAMPING;
        } else if (shot.y > groundY - shot.radius) {
          shot.y = groundY - shot.radius;
          shot.vy = -Math.abs(shot.vy) * GRENADE_BOUNCE_DAMPING;
          shot.vx *= 0.9;
        }

        for (const platform of this.obstacles) {
          if (shot.x < platform.x || shot.x > platform.x + platform.w) continue;
          if (shot.y < platform.y || shot.y > platform.y + platform.h) continue;
          shot.y = shot.vy > 0 ? platform.y - shot.radius : platform.y + platform.h + shot.radius;
          shot.vy = -shot.vy * GRENADE_BOUNCE_DAMPING;
        }

        survivors.push(shot);
        continue;
      }

      let spent = false;
      const bounceX = () => {
        shot.vx = -shot.vx;
        shot.bouncesLeft -= 1;
      };
      const bounceY = () => {
        shot.vy = -shot.vy;
        shot.bouncesLeft -= 1;
      };

      // Fast bullets can cross a whole player in a single tick (sniper ~1200 px/s = 20 px per
      // 60Hz tick, radius 10 px), so move in small sub-steps and test collisions each slice.
      const totalDist = Math.hypot(shot.vx, shot.vy) * dtSeconds;
      const maxStep = Math.max(4, shot.radius + PLAYER_RADIUS * 0.75);
      const subSteps = Math.max(1, Math.min(24, Math.ceil(totalDist / maxStep)));
      const stepDt = dtSeconds / subSteps;

      for (let step = 0; step < subSteps && !spent; step++) {
        const prevX = shot.x;
        const prevY = shot.y;
        shot.x += shot.vx * stepDt;
        shot.y += shot.vy * stepDt;

        if (shot.x < minX + shot.radius) {
          shot.x = minX + shot.radius;
          if (shot.bouncesLeft > 0) bounceX();
          else spent = true;
        } else if (shot.x > maxX - shot.radius) {
          shot.x = maxX - shot.radius;
          if (shot.bouncesLeft > 0) bounceX();
          else spent = true;
        }

        if (!spent) {
          if (shot.y < minY + shot.radius) {
            shot.y = minY + shot.radius;
            if (shot.bouncesLeft > 0) bounceY();
            else spent = true;
          } else if (shot.y > groundY - shot.radius) {
            shot.y = groundY - shot.radius;
            if (shot.bouncesLeft > 0) bounceY();
            else spent = true;
          }
        }

        if (!spent) {
          for (const platform of this.obstacles) {
            const hitX = shot.x > platform.x - shot.radius && shot.x < platform.x + platform.w + shot.radius;
            const hitY = shot.y > platform.y - shot.radius && shot.y < platform.y + platform.h + shot.radius;
            if (!hitX || !hitY) continue;
            if (shot.bouncesLeft <= 0) {
              spent = true;
              break;
            }
            // Bank off the face the bullet actually came from, so ricochets read
            // like the wall did the deflecting.
            const cameFromSide =
              prevX <= platform.x || prevX >= platform.x + platform.w;
            const cameFromTop = prevY <= platform.y || prevY >= platform.y + platform.h;
            if (cameFromTop && !cameFromSide) {
              shot.y = prevY <= platform.y ? platform.y - shot.radius : platform.y + platform.h + shot.radius;
              bounceY();
            } else if (cameFromSide && !cameFromTop) {
              shot.x = prevX <= platform.x ? platform.x - shot.radius : platform.x + platform.w + shot.radius;
              bounceX();
            } else if (cameFromTop) {
              shot.y = prevY <= platform.y ? platform.y - shot.radius : platform.y + platform.h + shot.radius;
              bounceY();
            } else {
              shot.x = prevX <= platform.x ? platform.x - shot.radius : platform.x + platform.w + shot.radius;
              bounceX();
            }
          }
        }

        if (!spent) {
          for (const target of players) {
            if (target.id === shot.ownerId) continue;
            if (!target.connected || !target.alive || target.hp <= 0) continue;
            if (Math.hypot(target.x - shot.x, target.y - shot.y) > PLAYER_RADIUS + shot.radius) {
              continue;
            }
            spent = true;
            combatChanged = true;
            if (!shot.explosive) {
              const launchSpeed = shot.speed > 0 ? shot.speed : rules.bulletSpeed;
              this.applyDamage(target, shot.damage, shot.ownerId, {
                x: shot.vx / launchSpeed,
                y: shot.vy / launchSpeed,
                power: 60 + shot.damage * 2.4,
              });
            }
            break;
          }
        }
      }

      if (spent && shot.explosive) {
        combatChanged = this.explodeAt({
          x: shot.x,
          y: shot.y,
          ownerId: shot.ownerId,
          colorHex: shot.colorHex,
          radius: rules.rocketBlastRadius,
          damage: shot.damage,
          knockback: rules.rocketBlastKnockback,
        }) || combatChanged;
      }

      if (!spent) survivors.push(shot);
    }

    this.shots = survivors;
    return combatChanged;
  }

  private explodeAt(params: {
    x: number;
    y: number;
    ownerId: string;
    colorHex: string;
    radius: number;
    damage: number;
    knockback: number;
  }): boolean {
    this.explosions.push({
      id: crypto.randomUUID(),
      ownerId: params.ownerId,
      colorHex: params.colorHex,
      x: params.x,
      y: params.y,
      radius: 0,
      maxRadius: params.radius,
      ageMs: 0,
      ttlMs: EXPLOSION_TTL_MS,
    });

    for (const target of this.registry.getActiveInternal()) {
      if (!target.connected || !target.alive || target.hp <= 0) continue;
      if (target.invulnMs > 0) continue;
      const dx = target.x - params.x;
      const dy = target.y - params.y;
      const dist = Math.hypot(dx, dy);
      if (dist > params.radius) continue;
      const falloff = 1 - dist / params.radius;
      const nx = dist > 0.001 ? dx / dist : 0;
      const ny = dist > 0.001 ? dy / dist : -1;
      this.applyDamage(target, params.damage * falloff, params.ownerId, {
        x: nx,
        y: ny - 0.35,
        power: params.knockback * falloff,
      });
    }

    return true;
  }

  private applyDamage(
    target: InternalPlayer,
    amount: number,
    attackerId: string,
    knock: Knock
  ): boolean {
    if (!target.alive || target.hp <= 0 || target.invulnMs > 0) return false;

    let remaining = amount;
    if (target.shieldHp > 0) {
      const absorbed = Math.min(target.shieldHp, remaining);
      target.shieldHp -= absorbed;
      remaining -= absorbed;
    }

    target.hp = Math.max(0, target.hp - remaining);
    const knockPower = knock.power;
    target.vx += knock.x * knockPower;
    target.vy += knock.y * knockPower;

    if (target.hp <= 0) {
      this.eliminate(target, attackerId);
    }
    return true;
  }

  private eliminate(target: InternalPlayer, attackerId: string): void {
    target.alive = false;
    target.respawnMs = JETPACK_RULES.respawnDelayMs;
    target.deaths += 1;
    target.vx = 0;
    target.vy = 0;
    target.jetting = false;
    target.shieldHp = 0;
    target.rapidMs = 0;
    target.damageBoostMs = 0;

    if (!attackerId || attackerId === target.id) return;
    const attacker = this.registry.getInternalById(attackerId);
    if (!attacker) return;
    attacker.score += 1;

    // Sudden death: the first knockout after the buzzer takes the match
    if (this.suddenDeath && !this.winnerId) {
      this.winnerId = attacker.id;
      this.winnerName = attacker.name;
      return;
    }
    if (attacker.score >= JETPACK_RULES.scoreLimit && !this.winnerId) {
      this.winnerId = attacker.id;
      this.winnerName = attacker.name;
    }
  }

  private landOnPlatform(player: InternalPlayer, platform: ArenaObstacle): boolean {
    const half = PLAYER_RADIUS;
    const left = platform.x - half;
    const right = platform.x + platform.w + half;
    const top = platform.y - half;
    const bottom = platform.y + platform.h + half;

    if (player.x <= left || player.x >= right || player.y <= top || player.y >= bottom) {
      return false;
    }

    const penLeft = player.x - left;
    const penRight = right - player.x;
    const penTop = player.y - top;
    const penBottom = bottom - player.y;
    const minPen = Math.min(penLeft, penRight, penTop, penBottom);

    if (minPen === penTop) {
      player.y = top;
      if (player.vy > 0) player.vy = 0;
      return true;
    }
    if (minPen === penBottom) {
      player.y = bottom;
      if (player.vy < 0) player.vy = 0;
      return false;
    }
    if (minPen === penLeft) {
      player.x = left;
      if (player.vx > 0) player.vx = 0;
      return false;
    }
    player.x = right;
    if (player.vx < 0) player.vx = 0;
    return false;
  }

  private respawnInternal(player: InternalPlayer): void {
    const spawn = this.spawnPointFor(
      player.activeSlotIndex ?? player.slotIndex,
      this.registry.getMaxPlayers()
    );
    player.x = spawn.x;
    player.y = spawn.y;
    player.vx = 0;
    player.vy = 0;
    player.angle = spawn.angle;
    player.alive = true;
    player.hp = player.maxHp;
    player.respawnMs = 0;
    player.invulnMs = JETPACK_RULES.respawnInvulnMs;
    player.ammo = player.maxAmmo;
    player.ammoRegenTimerMs = 0;
    player.jetting = false;
    player.jetFuel = JETPACK_RULES.jetFuel;
    player.fireCooldownMs = 0;
    player.meleeCooldownMs = 0;
    player.weapon = 'assault';
    player.shieldHp = 0;
    player.rapidMs = 0;
    player.damageBoostMs = 0;
  }

  private aimVector(player: InternalPlayer): { x: number; y: number } {
    const magnitude = Math.hypot(player.aimX, player.aimY);
    if (magnitude < 0.001) return { x: Math.cos(player.angle), y: Math.sin(player.angle) };
    return { x: player.aimX / magnitude, y: player.aimY / magnitude };
  }

  private resolveAim(player: InternalPlayer): { x: number; y: number } {
    const base = this.aimVector(player);
    const baseAngle = Math.atan2(base.y, base.x);
    let bestAngle: number | null = null;
    let bestDelta = JETPACK_RULES.aimAssistRadians;

    for (const other of this.registry.getActiveInternal()) {
      if (other.id === player.id) continue;
      if (!other.connected || !other.alive || other.hp <= 0) continue;
      const dx = other.x - player.x;
      const dy = other.y - player.y;
      const dist = Math.hypot(dx, dy);
      if (dist < 1 || dist > JETPACK_RULES.aimRange) continue;
      const delta = Math.abs(normalizeAngle(Math.atan2(dy, dx) - baseAngle));
      if (delta < bestDelta) {
        bestDelta = delta;
        bestAngle = Math.atan2(dy, dx);
      }
    }

    if (bestAngle === null) return base;
    return { x: Math.cos(bestAngle), y: Math.sin(bestAngle) };
  }

  private spawnPointFor(
    slotIndex: number,
    maxPlayers: number
  ): { x: number; y: number; angle: number } {
    const groundY = ARENA_HEIGHT - ARENA_PADDING - PLAYER_RADIUS;
    const marginX = ARENA_PADDING + 90;
    const span = ARENA_WIDTH - marginX * 2;
    const slots = Math.max(1, maxPlayers);
    const t = slots === 1 ? 0.5 : (slotIndex + 0.5) / slots;
    const x = marginX + span * t;
    // Face the middle of the arena
    const angle = x <= ARENA_WIDTH / 2 ? 0 : Math.PI;
    return { x, y: groundY, angle };
  }
}
