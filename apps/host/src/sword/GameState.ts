/**
 * Stage 3 duel state for Sword Duel.
 *
 * Holds player/opponent HP and stamina, equipped weapon, dropped weapon state
 * on the arena floor, and the recent hit/damage event log. Pure data + helpers
 * (no Rapier or browser imports).
 */

import type { Quat, Vec3 } from './WeaponController.js';
import type { ColliderKind, HitReactionType } from './HitDetection.js';
import type { WeaponId } from './WeaponPhysics.js';

export type CombatantRole = 'player' | 'opponent';

export const MAX_HP = 100;
export const MAX_STAMINA = 100;
export const MAX_POSTURE = 100;
export const MAX_RECENT_EVENTS = 8;

/** Timestamp used when a combatant has never started a guard. */
export const NEVER_GUARDED_AT_MS = -1e9;

export interface CombatantState {
  id: string;
  name: string;
  hp: number;
  maxHp: number;
  stamina: number;
  maxStamina: number;
  /** Posture 0..100; blocking drains it and 0 breaks the guard. */
  posture: number;
  maxPosture: number;
  weapon: WeaponId | null;
  /** 0..1 flash amount used for hit feedback; decays over time. */
  hitFlash: number;
  /** 0..1 flash used for parry / clash sparks; decays over time. */
  parryFlash: number;
  /** True while this combatant holds a guard stance. */
  guarding: boolean;
  /** Time (ms) when the current guard started, for the parry window. */
  guardStartedAtMs: number;
  /** Remaining stagger timer in milliseconds (posture break / parry). */
  staggeredMs: number;
  reaction: HitReactionType | null;
  /** Remaining reaction timer in milliseconds. */
  reactionMs: number;
  /** Current knockback velocity (world units per second). */
  knockbackVelocity: Vec3;
  /** Current knockback displacement applied to the rendered body. */
  knockbackOffset: Vec3;
  defeated: boolean;
}

export interface DroppedWeaponState {
  /** Stable id used by rendering and physics. */
  id: string;
  weapon: WeaponId;
  position: Vec3;
  rotation: Quat;
}

export interface HitEventRecord {
  id: number;
  atMs: number;
  attacker: 'player' | 'opponent';
  target: 'player' | 'opponent';
  weaponId: WeaponId;
  collider: ColliderKind;
  damage: number;
  impactSpeed: number;
  reaction: HitReactionType;
  knockback: Vec3;
  point: Vec3;
}

export interface DuelState {
  timeMs: number;
  player: CombatantState;
  opponent: CombatantState;
  equippedWeapon: WeaponId | null;
  droppedWeapons: DroppedWeaponState[];
  recentEvents: HitEventRecord[];
  lastImpactSpeed: number;
  lastDamage: number;
  nextEventId: number;
  winner: 'player' | 'opponent' | null;
}

export interface GameStateOptions {
  playerName?: string;
  opponentName?: string;
  playerWeapon?: WeaponId | null;
  opponentWeapon?: WeaponId | null;
  /** Spare weapon left on the floor for pickup. Defaults to a Heavy Blade. */
  spareWeapon?: WeaponId | null;
}

export function createInitialDuelState(options: GameStateOptions = {}): DuelState {
  const playerWeapon = options.playerWeapon === undefined ? 'arming-sword' : options.playerWeapon;
  const opponentWeapon = options.opponentWeapon === undefined ? 'heavy-blade' : options.opponentWeapon;
  const spareWeapon = options.spareWeapon === undefined ? 'heavy-blade' : options.spareWeapon;

  const droppedWeapons: DroppedWeaponState[] = [];
  if (spareWeapon) {
    droppedWeapons.push({
      id: 'spare',
      weapon: spareWeapon,
      position: { x: -1.85, y: 0.14, z: -0.35 },
      rotation: { x: 0, y: 0, z: 0.7071068, w: 0.7071068 },
    });
  }

  return {
    timeMs: 0,
    player: {
      id: 'player',
      name: options.playerName ?? 'PLAYER',
      hp: MAX_HP,
      maxHp: MAX_HP,
      stamina: MAX_STAMINA,
      maxStamina: MAX_STAMINA,
      posture: MAX_POSTURE,
      maxPosture: MAX_POSTURE,
      weapon: playerWeapon,
      hitFlash: 0,
      parryFlash: 0,
      guarding: false,
      guardStartedAtMs: NEVER_GUARDED_AT_MS,
      staggeredMs: 0,
      reaction: null,
      reactionMs: 0,
      knockbackVelocity: { x: 0, y: 0, z: 0 },
      knockbackOffset: { x: 0, y: 0, z: 0 },
      defeated: false,
    },
    opponent: {
      id: 'opponent',
      name: options.opponentName ?? 'RIVAL',
      hp: MAX_HP,
      maxHp: MAX_HP,
      stamina: MAX_STAMINA,
      maxStamina: MAX_STAMINA,
      posture: MAX_POSTURE,
      maxPosture: MAX_POSTURE,
      weapon: opponentWeapon,
      hitFlash: 0,
      parryFlash: 0,
      guarding: false,
      guardStartedAtMs: NEVER_GUARDED_AT_MS,
      staggeredMs: 0,
      reaction: null,
      reactionMs: 0,
      knockbackVelocity: { x: 0, y: 0, z: 0 },
      knockbackOffset: { x: 0, y: 0, z: 0 },
      defeated: false,
    },
    equippedWeapon: playerWeapon,
    droppedWeapons,
    recentEvents: [],
    lastImpactSpeed: 0,
    lastDamage: 0,
    nextEventId: 1,
    winner: null,
  };
}

/** Mutable holder around the duel state with event and floor-weapon helpers. */
export class GameState {
  state: DuelState;

  constructor(options: GameStateOptions = {}) {
    this.state = createInitialDuelState(options);
  }

  reset(options: GameStateOptions = {}): void {
    this.state = createInitialDuelState(options);
  }

  recordHit(event: Omit<HitEventRecord, 'id'>): HitEventRecord {
    const record: HitEventRecord = { ...event, id: this.state.nextEventId };
    this.state.nextEventId += 1;
    this.state.recentEvents = [record, ...this.state.recentEvents].slice(0, MAX_RECENT_EVENTS);
    this.state.lastImpactSpeed = event.impactSpeed;
    this.state.lastDamage = event.damage;
    return record;
  }

  addDroppedWeapon(entry: DroppedWeaponState): void {
    this.state.droppedWeapons = this.state.droppedWeapons.filter((d) => d.id !== entry.id);
    this.state.droppedWeapons.push({
      ...entry,
      position: { ...entry.position },
      rotation: { ...entry.rotation },
    });
  }

  removeDroppedWeapon(id: string): DroppedWeaponState | null {
    const found = this.state.droppedWeapons.find((d) => d.id === id) ?? null;
    if (found) {
      this.state.droppedWeapons = this.state.droppedWeapons.filter((d) => d.id !== id);
    }
    return found;
  }

  findNearestDropped(position: Vec3, maxDistance = 2.2): DroppedWeaponState | null {
    let best: DroppedWeaponState | null = null;
    let bestDist = maxDistance;
    for (const dropped of this.state.droppedWeapons) {
      const dx = dropped.position.x - position.x;
      const dz = dropped.position.z - position.z;
      const dist = Math.sqrt(dx * dx + dz * dz);
      if (dist <= bestDist) {
        bestDist = dist;
        best = dropped;
      }
    }
    return best;
  }

  getRecentEvents(): HitEventRecord[] {
    return this.state.recentEvents;
  }
}
