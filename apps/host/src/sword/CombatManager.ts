/**
 * Stage 3 combat manager for Sword Duel.
 *
 * Owns the duel rules on top of GameState:
 *   - Health 0-100 and Stamina 0-100 (swing cost + regeneration)
 *   - hit reactions (light / heavy stagger) and hit flash timers
 *   - guarding, parry window (220 ms), blocking, posture and stagger
 *   - weapon clashes (blade-to-blade, no HP damage, mutual knockback)
 *   - bidirectional hits (player -> opponent and opponent -> player)
 *   - knockback velocity and displacement
 *   - weapon drop / pickup / switch with floor weapons
 *   - hit resolution through HitDetector
 *
 * No Rapier import here; physics contacts are passed in as plain data.
 */

import type { Quat, Vec3 } from './WeaponController.js';
import {
  HitDetector,
  type HitContact,
  type HitDetectorOptions,
  type HitEvent,
} from './HitDetection.js';
import {
  GameState,
  NEVER_GUARDED_AT_MS,
  type CombatantRole,
  type CombatantState,
  type HitEventRecord,
} from './GameState.js';
import { WEAPON_IDS, WEAPON_PRESETS, type WeaponId } from './WeaponPhysics.js';

export interface CombatManagerOptions {
  hitDetector?: HitDetectorOptions;
  /** Stamina restored per second once swing recovery ends. */
  staminaRegenPerSecond?: number;
  /** Delay after a swing before stamina starts regenerating. */
  swingRecoveryMs?: number;
  /** Reaction stagger duration for light hits. */
  lightReactionMs?: number;
  /** Reaction stagger duration for heavy hits. */
  heavyReactionMs?: number;
  /** Knockback velocity damping rate (1/s). */
  knockbackDamping?: number;
  /** Knockback displacement recovery rate (1/s). */
  knockbackRecovery?: number;
  /** Hit flash decay rate (1/s). */
  flashDecay?: number;
  /** Default pickup radius in world units. */
  pickupRadius?: number;
  /** Parry window from the start of a guard, in milliseconds. */
  parryWindowMs?: number;
  /** Fraction of HP damage removed by a block (0.85 = 85% reduction). */
  blockDamageReduction?: number;
  /** Posture restored per second when not guarding. */
  postureRegenPerSecond?: number;
  /** Stagger duration on a parry, in milliseconds. */
  parryStaggerMs?: number;
  /** Stagger duration when posture breaks, in milliseconds. */
  blockBreakStaggerMs?: number;
  /** Minimum time between clash events, in milliseconds. */
  clashCooldownMs?: number;
}

export interface DropResult {
  id: string;
  weapon: WeaponId;
  position: Vec3;
  rotation: Quat;
}

export interface InteractResult {
  action: 'drop' | 'pickup' | 'none';
  weapon: WeaponId | null;
}

export const PARRY_WINDOW_MS = 220;
export const BLOCK_DAMAGE_REDUCTION = 0.85;
export const PARRY_POSTURE_DRAIN = 35;
export const BLOCK_POSTURE_BASE = 8;
export const BLOCK_POSTURE_DAMAGE_SCALE = 1.2;
export const CLASH_KNOCKBACK = 3.4;

const DEFAULT_PLAYER_FLOOR_POSITION: Vec3 = { x: 0, y: 0.14, z: 0.35 };
const LAYING_ROTATION: Quat = { x: 0, y: 0, z: 0.7071068, w: 0.7071068 };

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function copyVec(v: Vec3): Vec3 {
  return { x: v.x, y: v.y, z: v.z };
}

export class CombatManager {
  readonly gameState: GameState;
  readonly detector: HitDetector;

  private readonly staminaRegenPerSecond: number;
  private readonly swingRecoveryMs: number;
  private readonly lightReactionMs: number;
  private readonly heavyReactionMs: number;
  private readonly knockbackDamping: number;
  private readonly knockbackRecovery: number;
  private readonly flashDecay: number;
  private readonly pickupRadius: number;
  private readonly parryWindowMs: number;
  private readonly blockDamageReduction: number;
  private readonly postureRegenPerSecond: number;
  private readonly parryStaggerMs: number;
  private readonly blockBreakStaggerMs: number;
  private readonly clashCooldownMs: number;

  private swingRecoveryRemaining = 0;
  private droppedCounter = 0;
  private lastClashAtMs = -Infinity;

  constructor(gameState: GameState = new GameState(), options: CombatManagerOptions = {}) {
    this.gameState = gameState;
    this.detector = new HitDetector(options.hitDetector);
    this.staminaRegenPerSecond = options.staminaRegenPerSecond ?? 18;
    this.swingRecoveryMs = options.swingRecoveryMs ?? 320;
    this.lightReactionMs = options.lightReactionMs ?? 220;
    this.heavyReactionMs = options.heavyReactionMs ?? 480;
    this.knockbackDamping = options.knockbackDamping ?? 5;
    this.knockbackRecovery = options.knockbackRecovery ?? 2.4;
    this.flashDecay = options.flashDecay ?? 7;
    this.pickupRadius = options.pickupRadius ?? 2.4;
    this.parryWindowMs = options.parryWindowMs ?? PARRY_WINDOW_MS;
    this.blockDamageReduction = clamp(options.blockDamageReduction ?? BLOCK_DAMAGE_REDUCTION, 0, 0.95);
    this.postureRegenPerSecond = options.postureRegenPerSecond ?? 14;
    this.parryStaggerMs = options.parryStaggerMs ?? 420;
    this.blockBreakStaggerMs = options.blockBreakStaggerMs ?? 650;
    this.clashCooldownMs = options.clashCooldownMs ?? 420;
  }

  get state() {
    return this.gameState.state;
  }

  reset(options: Parameters<GameState['reset']>[0] = {}): void {
    this.gameState.reset(options);
    this.detector.reset();
    this.swingRecoveryRemaining = 0;
    this.droppedCounter = 0;
    this.lastClashAtMs = -Infinity;
  }

  private combatant(role: CombatantRole): CombatantState {
    return role === 'player' ? this.state.player : this.state.opponent;
  }

  /** True when the combatant is inside the parry window of its guard. */
  isInParryWindow(role: CombatantRole, nowMs: number = this.state.timeMs): boolean {
    const c = this.combatant(role);
    if (!c.guarding || c.staggeredMs > 0) return false;
    if (c.guardStartedAtMs === NEVER_GUARDED_AT_MS) return false;
    const elapsed = nowMs - c.guardStartedAtMs;
    return elapsed >= 0 && elapsed <= this.parryWindowMs;
  }

  /** Start or stop a guard. Guard start time powers the parry window. */
  setGuarding(role: CombatantRole, guarding: boolean, nowMs: number = this.state.timeMs): void {
    const c = this.combatant(role);
    if (c.defeated) {
      c.guarding = false;
      return;
    }
    if (c.staggeredMs > 0) {
      c.guarding = false;
      return;
    }
    if (guarding) {
      if (!c.guarding) {
        c.guarding = true;
        c.guardStartedAtMs = nowMs;
      }
    } else {
      c.guarding = false;
      c.guardStartedAtMs = NEVER_GUARDED_AT_MS;
    }
  }

  /** True when a combatant is guarding outside the parry window. */
  isBlocking(role: CombatantRole, nowMs: number = this.state.timeMs): boolean {
    const c = this.combatant(role);
    return c.guarding && c.staggeredMs <= 0 && !this.isInParryWindow(role, nowMs);
  }

  getEquippedWeapon(): WeaponId | null {
    return this.state.equippedWeapon;
  }

  getStaminaCost(weaponId?: WeaponId | null): number {
    const id = weaponId ?? this.state.equippedWeapon;
    if (!id) return 0;
    return WEAPON_PRESETS[id].staminaCost;
  }

  /**
   * Spend stamina for a swing. Returns false when unarmed, defeated, or short
   * on stamina. Starts the stamina recovery delay and a new swing id.
   */
  startSwing(): boolean {
    const player = this.state.player;
    if (player.defeated) return false;
    const weapon = player.weapon;
    if (!weapon) return false;
    const cost = WEAPON_PRESETS[weapon].staminaCost;
    if (player.stamina < cost) return false;

    player.stamina = clamp(player.stamina - cost, 0, player.maxStamina);
    this.swingRecoveryRemaining = this.swingRecoveryMs;
    this.detector.beginSwing();
    return true;
  }

  canAffordSwing(): boolean {
    const weapon = this.state.player.weapon;
    if (!weapon) return false;
    return this.state.player.stamina >= WEAPON_PRESETS[weapon].staminaCost;
  }

  /**
   * Evaluate a physics contact and apply the resulting hit, if any.
   * Supports both player -> opponent and opponent -> player contacts.
   */
  applyContact(contact: HitContact, nowMs: number): HitEventRecord | null {
    const attacker: CombatantRole = contact.attacker === 'opponent' ? 'opponent' : 'player';
    const attackerState = this.combatant(attacker);
    if (attackerState.defeated) return null;
    if (!attackerState.weapon) return null;
    const weaponId = contact.weaponId ?? attackerState.weapon;
    if (weaponId !== attackerState.weapon) {
      // Stale contact from a weapon that was just dropped/unequipped.
      return null;
    }

    const target: CombatantRole = attacker === 'player' ? 'opponent' : 'player';
    const preset = WEAPON_PRESETS[weaponId];
    const event = this.detector.evaluate({ ...contact, weaponId, targetId: target }, nowMs, preset);
    if (!event) return null;

    return this.applyHit(event, attacker, nowMs);
  }

  private addKnockback(combatant: CombatantState, knockback: Vec3, scale = 1): void {
    combatant.knockbackVelocity.x += knockback.x * scale;
    combatant.knockbackVelocity.y += knockback.y * scale;
    combatant.knockbackVelocity.z += knockback.z * scale;
  }

  private applyStagger(
    combatant: CombatantState,
    durationMs: number,
    knockback?: Vec3
  ): void {
    combatant.staggeredMs = Math.max(combatant.staggeredMs, durationMs);
    combatant.reaction = 'staggered';
    combatant.reactionMs = Math.max(combatant.reactionMs, durationMs);
    combatant.guarding = false;
    if (knockback) this.addKnockback(combatant, knockback);
  }

  private checkDefeat(target: CombatantRole, targetState: CombatantState, attacker: CombatantRole): void {
    if (targetState.hp <= 0) {
      targetState.hp = 0;
      targetState.defeated = true;
      if (!this.state.winner) {
        this.state.winner = attacker === target ? (target === 'player' ? 'opponent' : 'player') : attacker;
      }
    }
  }

  /** Apply a resolved hit event to the target combatant, including guard defense. */
  applyHit(
    hit: HitEvent,
    attacker: CombatantRole = 'player',
    nowMs: number = hit.atMs
  ): HitEventRecord {
    const target: CombatantRole = hit.targetId === 'player' ? 'player' : 'opponent';
    const targetState = this.combatant(target);
    const attackerState = this.combatant(attacker === target ? (target === 'player' ? 'opponent' : 'player') : attacker);

    const isGuarding = targetState.guarding && targetState.staggeredMs <= 0;
    const inParryWindow = isGuarding && this.isInParryWindow(target, nowMs);

    if (inParryWindow) {
      // Parry: no HP damage, attacker loses posture and staggers.
      targetState.parryFlash = 1;
      targetState.reaction = 'parried';
      targetState.reactionMs = this.lightReactionMs;
      attackerState.posture = clamp(
        attackerState.posture - PARRY_POSTURE_DRAIN,
        0,
        attackerState.maxPosture
      );
      attackerState.stamina = clamp(attackerState.stamina - 8, 0, attackerState.maxStamina);
      this.applyStagger(attackerState, this.parryStaggerMs, {
        x: hit.knockback.x * 0.5,
        y: hit.knockback.y * 0.5,
        z: hit.knockback.z * 0.5,
      });

      return this.gameState.recordHit({
        atMs: nowMs,
        attacker,
        target,
        weaponId: hit.weaponId,
        collider: hit.kind,
        damage: 0,
        impactSpeed: hit.impactSpeed,
        reaction: 'parried',
        knockback: { x: 0, y: 0, z: 0 },
        point: copyVec(hit.point),
      });
    }

    if (isGuarding) {
      // Block: reduced HP damage, posture / stamina drain. Posture 0 breaks guard.
      const rawDamage = Math.max(0, hit.damage);
      const damage = Math.round(rawDamage * (1 - this.blockDamageReduction) * 10) / 10;
      targetState.hp = clamp(targetState.hp - damage, 0, targetState.maxHp);
      targetState.hitFlash = Math.min(1, targetState.hitFlash + 0.55);
      targetState.posture = clamp(
        targetState.posture - (BLOCK_POSTURE_BASE + rawDamage * BLOCK_POSTURE_DAMAGE_SCALE),
        0,
        targetState.maxPosture
      );
      targetState.stamina = clamp(targetState.stamina - 6, 0, targetState.maxStamina);
      this.addKnockback(targetState, hit.knockback, 0.4);
      this.checkDefeat(target, targetState, attacker);

      let reaction: 'blocked' | 'staggered' = 'blocked';
      if (targetState.posture <= 0) {
        targetState.posture = 0;
        reaction = 'staggered';
        this.applyStagger(targetState, this.blockBreakStaggerMs, {
          x: hit.knockback.x * 0.35,
          y: hit.knockback.y * 0.35,
          z: hit.knockback.z * 0.35,
        });
      } else {
        targetState.reaction = 'blocked';
        targetState.reactionMs = this.lightReactionMs;
      }

      return this.gameState.recordHit({
        atMs: nowMs,
        attacker,
        target,
        weaponId: hit.weaponId,
        collider: hit.kind,
        damage,
        impactSpeed: hit.impactSpeed,
        reaction,
        knockback: {
          x: hit.knockback.x * 0.4,
          y: hit.knockback.y * 0.4,
          z: hit.knockback.z * 0.4,
        },
        point: copyVec(hit.point),
      });
    }

    const damage = Math.max(0, hit.damage);
    targetState.hp = clamp(targetState.hp - damage, 0, targetState.maxHp);
    targetState.hitFlash = 1;
    targetState.reaction = hit.reaction;
    targetState.reactionMs = hit.reaction === 'heavy' ? this.heavyReactionMs : this.lightReactionMs;
    this.addKnockback(targetState, hit.knockback);
    this.checkDefeat(target, targetState, attacker);

    return this.gameState.recordHit({
      atMs: nowMs,
      attacker,
      target,
      weaponId: hit.weaponId,
      collider: hit.kind,
      damage,
      impactSpeed: hit.impactSpeed,
      reaction: hit.reaction,
      knockback: copyVec(hit.knockback),
      point: copyVec(hit.point),
    });
  }

  /**
   * Resolve a blade-to-blade weapon clash: 0 HP damage for both sides,
   * mutual knockback, clash flash and a 'clash' event.
   */
  applyClash(
    nowMs: number,
    point: Vec3 = { x: 0, y: 1.35, z: -0.3 },
    weaponId?: WeaponId
  ): HitEventRecord | null {
    if (nowMs - this.lastClashAtMs < this.clashCooldownMs) return null;
    const player = this.state.player;
    const opponent = this.state.opponent;
    if (player.defeated || opponent.defeated) return null;

    this.lastClashAtMs = nowMs;
    const knockback: Vec3 = { x: 0, y: 0.45, z: CLASH_KNOCKBACK };
    this.addKnockback(player, knockback);
    this.addKnockback(opponent, { x: 0, y: 0.45, z: -CLASH_KNOCKBACK });

    player.parryFlash = 1;
    opponent.parryFlash = 1;
    player.reaction = 'clash';
    opponent.reaction = 'clash';
    player.reactionMs = this.lightReactionMs;
    opponent.reactionMs = this.lightReactionMs;

    const id = weaponId ?? player.weapon ?? opponent.weapon ?? 'arming-sword';
    return this.gameState.recordHit({
      atMs: nowMs,
      attacker: 'player',
      target: 'opponent',
      weaponId: id,
      collider: 'blade',
      damage: 0,
      impactSpeed: 6,
      reaction: 'clash',
      knockback: copyVec(knockback),
      point: copyVec(point),
    });
  }

  /** Direct damage helper (used by hazards / opponent attacks). */
  applyDamage(target: CombatantRole, amount: number): void {
    const targetState = target === 'player' ? this.state.player : this.state.opponent;
    if (targetState.defeated || !Number.isFinite(amount) || amount <= 0) return;
    targetState.hp = clamp(targetState.hp - amount, 0, targetState.maxHp);
    targetState.hitFlash = 1;
    if (targetState.hp <= 0) {
      targetState.defeated = true;
      this.state.winner = target === 'player' ? 'opponent' : 'player';
    }
  }

  /** Advance timers, stamina regeneration, reactions and knockback. */
  update(dtSeconds: number): void {
    const dt = Number.isFinite(dtSeconds) && dtSeconds > 0 ? Math.min(dtSeconds, 0.25) : 0;
    const dtMs = dt * 1000;
    if (dt <= 0) return;

    this.state.timeMs += dtMs;

    if (this.swingRecoveryRemaining > 0) {
      this.swingRecoveryRemaining = Math.max(0, this.swingRecoveryRemaining - dtMs);
    } else {
      const player = this.state.player;
      if (!player.defeated) {
        player.stamina = clamp(
          player.stamina + this.staminaRegenPerSecond * dt,
          0,
          player.maxStamina
        );
      }
    }

    // Opponent stamina is kept topped up for display / future AI swings.
    const opponent = this.state.opponent;
    if (!opponent.defeated) {
      opponent.stamina = clamp(
        opponent.stamina + this.staminaRegenPerSecond * dt,
        0,
        opponent.maxStamina
      );
    }

    for (const c of [this.state.player, this.state.opponent]) {
      if (c.defeated) continue;
      if (!c.guarding && c.staggeredMs <= 0) {
        c.posture = clamp(c.posture + this.postureRegenPerSecond * dt, 0, c.maxPosture);
      }
    }

    this.updateCombatant(this.state.player, dt, dtMs);
    this.updateCombatant(this.state.opponent, dt, dtMs);
  }

  private updateCombatant(combatant: CombatantState, dt: number, dtMs: number): void {
    if (combatant.hitFlash > 0) {
      combatant.hitFlash = Math.max(0, combatant.hitFlash * Math.exp(-this.flashDecay * dt));
      if (combatant.hitFlash < 0.01) combatant.hitFlash = 0;
    }

    if (combatant.parryFlash > 0) {
      combatant.parryFlash = Math.max(0, combatant.parryFlash * Math.exp(-this.flashDecay * dt));
      if (combatant.parryFlash < 0.01) combatant.parryFlash = 0;
    }

    if (combatant.staggeredMs > 0) {
      combatant.staggeredMs = Math.max(0, combatant.staggeredMs - dtMs);
      if (combatant.staggeredMs === 0 && combatant.reaction === 'staggered') {
        combatant.reaction = null;
        combatant.reactionMs = 0;
      }
    }

    if (combatant.reactionMs > 0) {
      combatant.reactionMs = Math.max(0, combatant.reactionMs - dtMs);
      if (combatant.reactionMs === 0) combatant.reaction = null;
    }

    const vel = combatant.knockbackVelocity;
    const velocityDecay = Math.exp(-this.knockbackDamping * dt);
    const offsetRecovery = Math.exp(-this.knockbackRecovery * dt);
    const offset = combatant.knockbackOffset;

    offset.x = (offset.x + vel.x * dt) * offsetRecovery;
    offset.y = (offset.y + vel.y * dt) * offsetRecovery;
    offset.z = (offset.z + vel.z * dt) * offsetRecovery;

    vel.x *= velocityDecay;
    vel.y *= velocityDecay;
    vel.z *= velocityDecay;

    if (Math.abs(offset.x) < 1e-4) offset.x = 0;
    if (Math.abs(offset.y) < 1e-4) offset.y = 0;
    if (Math.abs(offset.z) < 1e-4) offset.z = 0;
  }

  // -------------------------------------------------------------------------
  // Weapon drop / pickup / switch
  // -------------------------------------------------------------------------

  /** Drop the equipped weapon onto the arena floor at the given position. */
  dropWeapon(position?: Vec3, rotation?: Quat): DropResult | null {
    const player = this.state.player;
    const weapon = player.weapon;
    if (!weapon) return null;

    this.droppedCounter += 1;
    const id = `dropped-${this.droppedCounter}`;
    const dropPosition: Vec3 = position
      ? { x: position.x, y: Math.max(0.14, position.y), z: position.z }
      : { ...DEFAULT_PLAYER_FLOOR_POSITION };
    const dropRotation: Quat = rotation ?? { ...LAYING_ROTATION };

    this.gameState.addDroppedWeapon({
      id,
      weapon,
      position: dropPosition,
      rotation: dropRotation,
    });

    player.weapon = null;
    this.state.equippedWeapon = null;
    this.detector.reset();
    return { id, weapon, position: dropPosition, rotation: dropRotation };
  }

  /** Pick up the nearest dropped weapon in range. */
  pickupWeapon(
    playerPosition: Vec3 = { x: 0, y: 0, z: 0.35 },
    maxDistance: number = this.pickupRadius
  ): WeaponId | null {
    if (this.state.player.defeated) return null;
    const nearest = this.gameState.findNearestDropped(playerPosition, maxDistance);
    if (!nearest) return null;

    const removed = this.gameState.removeDroppedWeapon(nearest.id);
    if (!removed) return null;

    this.state.player.weapon = removed.weapon;
    this.state.equippedWeapon = removed.weapon;
    this.detector.reset();
    return removed.weapon;
  }

  /**
   * Switch weapons. If a weapon lies on the floor, swap the equipped weapon
   * with it; otherwise toggle to the other preset. Picks up when unarmed.
   */
  switchWeapon(playerPosition: Vec3 = { x: 0, y: 0, z: 0.35 }): WeaponId | null {
    if (this.state.player.defeated) return null;

    const current = this.state.player.weapon;
    if (!current) {
      return this.pickupWeapon(playerPosition, Infinity);
    }

    if (this.state.droppedWeapons.length > 0) {
      const nearest = this.gameState.findNearestDropped(playerPosition, Infinity);
      if (nearest) {
        const previousWeapon = nearest.weapon;
        nearest.weapon = current;
        this.state.player.weapon = previousWeapon;
        this.state.equippedWeapon = previousWeapon;
        this.detector.reset();
        return previousWeapon;
      }
    }

    const currentIndex = WEAPON_IDS.indexOf(current);
    const next = WEAPON_IDS[(currentIndex + 1) % WEAPON_IDS.length] ?? current;
    this.state.player.weapon = next;
    this.state.equippedWeapon = next;
    this.detector.reset();
    return next;
  }

  /**
   * Context action for the E key: drop when armed, pick up when unarmed.
   */
  handleInteract(playerPosition: Vec3 = { x: 0, y: 0, z: 0.35 }): InteractResult {
    if (this.state.player.weapon) {
      const dropped = this.dropWeapon(playerPosition);
      return { action: dropped ? 'drop' : 'none', weapon: dropped?.weapon ?? null };
    }
    const picked = this.pickupWeapon(playerPosition);
    return { action: picked ? 'pickup' : 'none', weapon: picked };
  }
}
