/**
 * Stage 4 deterministic enemy AI for Sword Duel.
 *
 * A pure, deterministic state machine (no Math.random, no timers) that drives
 * the rival's sword pose and produces an AI state label for the HUD.
 *
 * Personalities:
 *   - aggressive: attacks often, steps forward, rarely blocks
 *   - defensive:  blocks / tries to parry player swings, counters after
 *   - tactical:   tracks recent player attack directions, adapts defense when
 *                 the player repeats a direction and varies its own attacks
 */

import {
  normalizeQuat,
  normalizeVec,
  quatFromUnitVectors,
  type Quat,
  type Vec3,
} from './WeaponController.js';

export type EnemyPersonality = 'aggressive' | 'defensive' | 'tactical';

export type EnemyAIState =
  | 'idle'
  | 'approach'
  | 'windup'
  | 'attack'
  | 'recover'
  | 'guard'
  | 'parry_attempt'
  | 'counter'
  | 'staggered';

export type AttackDirection =
  | 'slash-left'
  | 'slash-right'
  | 'slash-up'
  | 'slash-down'
  | 'thrust';

export const ATTACK_DIRECTIONS: AttackDirection[] = [
  'slash-left',
  'slash-right',
  'slash-up',
  'slash-down',
  'thrust',
];

export interface EnemyWeaponPose {
  position: Vec3;
  quaternion: Quat;
  swinging: boolean;
  guarding: boolean;
  /** 0..1 telegraph progress for the windup. */
  windupProgress: number;
  attackDirection: AttackDirection | null;
}

export interface EnemyAIInput {
  dtSeconds: number;
  /** True while the player is in an active swing. */
  playerAttacking?: boolean;
  /** Direction of the player's current swing. */
  playerAttackDirection?: AttackDirection | null;
  playerGuarding?: boolean;
  playerDefeated?: boolean;
  /** True while the combat state reports the enemy as staggered. */
  enemyStaggered?: boolean;
}

export interface EnemyAIOutput {
  state: EnemyAIState;
  personality: EnemyPersonality;
  pose: EnemyWeaponPose;
  /** True during the active attack window (blade can deal damage). */
  attacking: boolean;
  guarding: boolean;
  attackDirection: AttackDirection | null;
  windupProgress: number;
  stateElapsedMs: number;
  clockMs: number;
  /** True when the tactical AI adapted defense to a repeated direction. */
  adapted: boolean;
}

export interface EnemyAIOptions {
  /** Forward movement speed while approaching (world units per second). */
  approachSpeed?: number;
  /** Distance at which the enemy starts to attack. */
  attackRange?: number;
  /** Starting distance from the player. */
  startDistance?: number;
  /** Distance between the enemy hand pivot and the player at attack range. */
  attackDistance?: number;
}

interface PersonalityConfig {
  windupMs: number;
  attackMs: number;
  recoverMs: number;
  idleMs: number;
  counterWindupMs: number;
  parryAttemptMs: number;
  guardHoldMs: number;
  staggerMs: number;
  attackRange: number;
  approachSpeed: number;
  startsInApproach: boolean;
  attackCycle: AttackDirection[];
  /** Block every Nth incoming attack; 0 = never (aggressive uses 4). */
  blockEveryNthThreat: number;
}

const PERSONALITY_CONFIG: Record<EnemyPersonality, PersonalityConfig> = {
  aggressive: {
    windupMs: 300,
    attackMs: 220,
    recoverMs: 340,
    idleMs: 140,
    counterWindupMs: 180,
    parryAttemptMs: 0,
    guardHoldMs: 260,
    staggerMs: 380,
    attackRange: 1.35,
    approachSpeed: 1.6,
    startsInApproach: true,
    attackCycle: ['slash-right', 'slash-left', 'slash-down', 'thrust', 'slash-right', 'slash-up'],
    blockEveryNthThreat: 4,
  },
  defensive: {
    windupMs: 420,
    attackMs: 200,
    recoverMs: 440,
    idleMs: 720,
    counterWindupMs: 200,
    parryAttemptMs: 150,
    guardHoldMs: 900,
    staggerMs: 420,
    attackRange: 1.3,
    approachSpeed: 0.95,
    startsInApproach: true,
    attackCycle: ['slash-left', 'slash-down', 'slash-right', 'thrust'],
    blockEveryNthThreat: 1,
  },
  tactical: {
    windupMs: 360,
    attackMs: 210,
    recoverMs: 400,
    idleMs: 460,
    counterWindupMs: 190,
    parryAttemptMs: 130,
    guardHoldMs: 820,
    staggerMs: 400,
    attackRange: 1.32,
    approachSpeed: 1.2,
    startsInApproach: true,
    attackCycle: ['slash-right', 'thrust', 'slash-up', 'slash-left', 'slash-down'],
    blockEveryNthThreat: 0,
  },
};

const MAX_PLAYER_HISTORY = 8;
const PLAYER_HISTORY_WINDOW = 4;

const BLADE_AXIS: Vec3 = { x: 0, y: 1, z: 0 };
const BASE_DIR: Vec3 = normalizeVec({ x: 0.12, y: 0.92, z: 0.36 });
const GUARD_DIR: Vec3 = normalizeVec({ x: 0.08, y: 1, z: 0.45 });
const WINDUP_DIR: Vec3 = normalizeVec({ x: -0.35, y: 1, z: -0.28 });
const STAGGER_DIR: Vec3 = normalizeVec({ x: -0.5, y: 0.45, z: -0.65 });

const ATTACK_ARCS: Record<AttackDirection, { start: Vec3; end: Vec3 }> = {
  'slash-left': {
    start: { x: 0.8, y: 0.52, z: 0.3 },
    end: { x: -0.85, y: 0.25, z: 0.45 },
  },
  'slash-right': {
    start: { x: -0.8, y: 0.52, z: 0.3 },
    end: { x: 0.85, y: 0.25, z: 0.45 },
  },
  'slash-up': {
    start: { x: 0, y: -0.2, z: 0.5 },
    end: { x: 0, y: 1, z: 0.5 },
  },
  'slash-down': {
    start: { x: 0, y: 1, z: 0.45 },
    end: { x: 0, y: -0.35, z: 0.65 },
  },
  thrust: {
    start: { x: 0, y: 0.2, z: 0.35 },
    end: { x: 0, y: 0.12, z: 1 },
  },
};

const BASE_PIVOT_Y = 1.35;
const BASE_Z = -1.95;
const ATTACK_Z = -0.95;

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function smoothstep(t: number): number {
  const x = clamp(t, 0, 1);
  return x * x * (3 - 2 * x);
}

function lerpVec(a: Vec3, b: Vec3, t: number): Vec3 {
  return {
    x: a.x + (b.x - a.x) * t,
    y: a.y + (b.y - a.y) * t,
    z: a.z + (b.z - a.z) * t,
  };
}

function quatFromDirection(direction: Vec3): Quat {
  return normalizeQuat(quatFromUnitVectors(BLADE_AXIS, normalizeVec(direction)));
}

export class EnemyAI {
  personality: EnemyPersonality;

  private readonly options: Required<EnemyAIOptions>;
  private state: EnemyAIState = 'idle';
  private stateMs = 0;
  private clockMs = 0;

  private distance: number;
  private attackCounter = 0;
  private threatCounter = 0;
  private currentAttackDirection: AttackDirection | null = null;
  private lastAttackDirection: AttackDirection | null = null;

  private playerHistory: AttackDirection[] = [];
  private lastPlayerAttackDirection: AttackDirection | null = null;
  private wasPlayerAttacking = false;
  private adapted = false;

  private pendingStaggerMs = 0;
  private staggerDurationMs = 0;

  constructor(personality: EnemyPersonality = 'aggressive', options: EnemyAIOptions = {}) {
    this.personality = personality;
    this.options = {
      approachSpeed: options.approachSpeed ?? 0,
      attackRange: options.attackRange ?? 0,
      startDistance: options.startDistance ?? 2.6,
      attackDistance: options.attackDistance ?? 1.25,
    };
    this.distance = this.options.startDistance;
    this.reset(personality);
  }

  reset(personality: EnemyPersonality = this.personality): void {
    this.personality = personality;
    this.state = this.config.startsInApproach ? 'approach' : 'idle';
    this.stateMs = 0;
    this.clockMs = 0;
    this.distance = this.options.startDistance;
    this.attackCounter = 0;
    this.threatCounter = 0;
    this.currentAttackDirection = null;
    this.lastAttackDirection = null;
    this.playerHistory = [];
    this.lastPlayerAttackDirection = null;
    this.wasPlayerAttacking = false;
    this.adapted = false;
    this.pendingStaggerMs = 0;
    this.staggerDurationMs = 0;
  }

  setPersonality(personality: EnemyPersonality): void {
    if (personality === this.personality) return;
    this.personality = personality;
    if (this.state !== 'staggered' && this.state !== 'attack' && this.state !== 'windup') {
      this.enterState('idle');
    }
    this.adapted = false;
  }

  getState(): EnemyAIState {
    return this.state;
  }

  getStateElapsedMs(): number {
    return this.stateMs;
  }

  getAttackDirection(): AttackDirection | null {
    return this.currentAttackDirection;
  }

  getPlayerAttackHistory(): AttackDirection[] {
    return [...this.playerHistory];
  }

  /** Force a stagger (for example after a parry or posture break). */
  triggerStagger(durationMs?: number): void {
    if (this.state === 'staggered') return;
    this.pendingStaggerMs = Math.max(1, durationMs ?? this.config.staggerMs);
  }

  /** True when the last played direction appears repeatedly in recent history. */
  private isPlayerDirectionRepeated(): boolean {
    const len = this.playerHistory.length;
    if (len < 2) return false;
    const last = this.playerHistory[len - 1];
    if (!last) return false;
    const windowStart = Math.max(0, len - PLAYER_HISTORY_WINDOW);
    let count = 0;
    for (let i = windowStart; i < len; i++) {
      if (this.playerHistory[i] === last) count += 1;
    }
    return count >= 2;
  }

  private recordPlayerDirection(direction: AttackDirection): void {
    this.playerHistory.push(direction);
    if (this.playerHistory.length > MAX_PLAYER_HISTORY) {
      this.playerHistory.shift();
    }
  }

  private chooseAttackDirection(): AttackDirection {
    const cycle = this.config.attackCycle;
    const len = cycle.length;
    let direction = cycle[this.attackCounter % len] ?? 'slash-right';
    this.attackCounter += 1;

    if (this.personality === 'tactical') {
      // Vary the pattern: never repeat the previous direction.
      let guard = 0;
      while (direction === this.lastAttackDirection && guard < len) {
        direction = cycle[this.attackCounter % len] ?? 'slash-right';
        this.attackCounter += 1;
        guard += 1;
      }
    }

    this.lastAttackDirection = direction;
    return direction;
  }

  private get config(): PersonalityConfig {
    return PERSONALITY_CONFIG[this.personality];
  }

  private enterState(state: EnemyAIState): void {
    this.state = state;
    this.stateMs = 0;
    if (state === 'windup' || state === 'counter') {
      if (state === 'windup') {
        this.currentAttackDirection = this.chooseAttackDirection();
      } else if (!this.currentAttackDirection) {
        this.currentAttackDirection = this.chooseAttackDirection();
      }
    } else if (state === 'attack') {
      if (!this.currentAttackDirection) {
        this.currentAttackDirection = this.chooseAttackDirection();
      }
    } else if (state === 'idle' || state === 'approach' || state === 'guard' || state === 'parry_attempt') {
      this.currentAttackDirection = null;
    }
  }

  private advanceTowardPlayer(dtSeconds: number): void {
    const speed = this.options.approachSpeed > 0 ? this.options.approachSpeed : this.config.approachSpeed;
    this.distance = clamp(this.distance - speed * dtSeconds, this.config.attackRange, this.options.startDistance);
  }

  update(input: EnemyAIInput): EnemyAIOutput {
    const dt = Number.isFinite(input.dtSeconds)
      ? clamp(input.dtSeconds, 0, 0.1)
      : 0;
    const dtMs = dt * 1000;
    this.clockMs += dtMs;
    this.stateMs += dtMs;

    const cfg = this.config;
    const playerAttacking = Boolean(input.playerAttacking);
    const playerDirection = input.playerAttackDirection ?? null;
    const playerDefeated = Boolean(input.playerDefeated);

    // Track the player's attack directions on attack start or direction change.
    if (playerAttacking && playerDirection) {
      if (!this.wasPlayerAttacking || playerDirection !== this.lastPlayerAttackDirection) {
        this.recordPlayerDirection(playerDirection);
        if (!this.wasPlayerAttacking) this.threatCounter += 1;
      }
      this.lastPlayerAttackDirection = playerDirection;
    } else if (!playerAttacking) {
      this.lastPlayerAttackDirection = null;
    }
    const playerAttackStarted = playerAttacking && !this.wasPlayerAttacking;
    this.wasPlayerAttacking = playerAttacking;

    // External stagger requests (parry / posture break) take priority.
    if (this.pendingStaggerMs > 0) {
      this.staggerDurationMs = this.pendingStaggerMs;
      this.pendingStaggerMs = 0;
      this.enterState('staggered');
    } else if (input.enemyStaggered && this.state !== 'staggered') {
      this.staggerDurationMs = cfg.staggerMs;
      this.enterState('staggered');
    }

    const repeated = this.personality === 'tactical' && this.isPlayerDirectionRepeated();
    this.adapted = this.personality === 'tactical' && repeated && playerAttacking;

    const canReact =
      this.state === 'idle' ||
      this.state === 'approach' ||
      this.state === 'guard' ||
      this.state === 'parry_attempt';

    switch (this.state) {
      case 'staggered': {
        if (this.stateMs >= this.staggerDurationMs) {
          this.enterState('recover');
        }
        break;
      }

      case 'idle': {
        if (playerDefeated) break;
        if (this.shouldReactToPlayer(playerAttacking, playerAttackStarted, repeated, canReact)) {
          this.startDefense(playerAttacking, playerAttackStarted, repeated);
          break;
        }
        if (this.distance > cfg.attackRange) {
          this.enterState('approach');
          break;
        }
        if (this.stateMs >= cfg.idleMs) {
          this.enterState('windup');
        }
        break;
      }

      case 'approach': {
        if (playerDefeated) {
          this.enterState('idle');
          break;
        }
        if (this.shouldReactToPlayer(playerAttacking, playerAttackStarted, repeated, canReact)) {
          this.startDefense(playerAttacking, playerAttackStarted, repeated);
          break;
        }
        this.advanceTowardPlayer(dt);
        if (this.distance <= cfg.attackRange) {
          this.enterState('windup');
        }
        break;
      }

      case 'guard':
      case 'parry_attempt': {
        const stateCfg = cfg;
        if (this.state === 'parry_attempt' && this.stateMs >= stateCfg.parryAttemptMs) {
          // Failed timing: fall back to a plain block guard.
          this.enterState('guard');
          break;
        }
        if (playerDefeated) {
          this.enterState('idle');
          break;
        }
        const playerStopped = !playerAttacking;
        const timedOut = this.stateMs >= stateCfg.guardHoldMs;
        if (playerStopped || timedOut) {
          this.enterState('counter');
        }
        break;
      }

      case 'counter': {
        if (this.stateMs >= cfg.counterWindupMs) {
          this.enterState('attack');
        }
        break;
      }

      case 'windup': {
        if (this.stateMs >= cfg.windupMs) {
          this.enterState('attack');
        }
        break;
      }

      case 'attack': {
        if (this.stateMs >= cfg.attackMs) {
          this.enterState('recover');
        }
        break;
      }

      case 'recover': {
        if (this.stateMs >= cfg.recoverMs) {
          this.enterState(this.distance > cfg.attackRange ? 'approach' : 'idle');
        }
        break;
      }
    }

    const pose = this.computePose();
    return {
      state: this.state,
      personality: this.personality,
      pose,
      attacking: this.state === 'attack',
      guarding: pose.guarding,
      attackDirection: pose.attackDirection,
      windupProgress: pose.windupProgress,
      stateElapsedMs: this.stateMs,
      clockMs: this.clockMs,
      adapted: this.adapted,
    };
  }

  /** Get the current pose without advancing the state machine. */
  getPose(): EnemyWeaponPose {
    return this.computePose();
  }

  private shouldReactToPlayer(
    playerAttacking: boolean,
    playerAttackStarted: boolean,
    repeated: boolean,
    canReact: boolean
  ): boolean {
    if (!canReact || !playerAttacking) return false;
    switch (this.personality) {
      case 'defensive':
        // Defensive always blocks/parries incoming attacks.
        return true;
      case 'tactical':
        // Tactical adapts defense when the player repeats a direction.
        return repeated;
      case 'aggressive':
        // Aggressive rarely blocks: only every Nth incoming attack.
        return (
          this.config.blockEveryNthThreat > 0 &&
          this.threatCounter > 0 &&
          this.threatCounter % this.config.blockEveryNthThreat === 0 &&
          (playerAttackStarted || this.state === 'idle' || this.state === 'approach')
        );
      default:
        return false;
    }
  }

  private startDefense(
    playerAttacking: boolean,
    playerAttackStarted: boolean,
    repeated: boolean
  ): void {
    const cfg = this.config;
    if (this.personality === 'defensive') {
      if (playerAttackStarted) {
        this.enterState('parry_attempt');
      } else {
        this.enterState('guard');
      }
      return;
    }
    if (this.personality === 'tactical') {
      if (repeated) {
        if (playerAttackStarted) {
          this.enterState('parry_attempt');
        } else {
          this.enterState('guard');
        }
        return;
      }
      this.enterState('guard');
      return;
    }
    // Aggressive: short deterministic block.
    void playerAttacking;
    void cfg;
    this.enterState('guard');
  }

  private computePose(): EnemyWeaponPose {
    const cfg = this.config;
    const progressFor = (durationMs: number) =>
      durationMs > 0 ? clamp(this.stateMs / durationMs, 0, 1) : 1;

    // Map approach distance to a z offset between BASE_Z (far) and ATTACK_Z (range).
    const span = Math.max(1e-4, this.options.startDistance - cfg.attackRange);
    const approachT = clamp(1 - (this.distance - cfg.attackRange) / span, 0, 1);
    let x = 0;
    let y = BASE_PIVOT_Y;
    let z = BASE_Z + (ATTACK_Z - BASE_Z) * approachT;

    let direction: Vec3 = BASE_DIR;
    let windupProgress = 0;
    let swinging = false;
    let guarding = false;
    let attackDirection: AttackDirection | null = null;

    switch (this.state) {
      case 'idle': {
        direction = BASE_DIR;
        break;
      }
      case 'approach': {
        direction = BASE_DIR;
        // Subtle bob so the approach reads in 3D.
        y += Math.sin(this.clockMs / 140) * 0.02;
        break;
      }
      case 'guard': {
        guarding = true;
        direction = GUARD_DIR;
        y += 0.1;
        z += 0.1;
        break;
      }
      case 'parry_attempt': {
        guarding = true;
        direction = lerpVec(GUARD_DIR, WINDUP_DIR, 0.15 * Math.sin(progressFor(cfg.parryAttemptMs) * Math.PI));
        y += 0.12;
        z += 0.12;
        break;
      }
      case 'staggered': {
        const t = smoothstep(progressFor(this.staggerDurationMs));
        direction = lerpVec(STAGGER_DIR, BASE_DIR, t * 0.65);
        y -= 0.12 * (1 - t);
        z -= 0.32 * (1 - t);
        break;
      }
      case 'windup': {
        const t = progressFor(cfg.windupMs);
        windupProgress = t;
        attackDirection = this.currentAttackDirection ?? 'slash-right';
        const arc = ATTACK_ARCS[attackDirection];
        direction = lerpVec(BASE_DIR, arc.start, smoothstep(Math.min(1, t * 1.15)));
        // Telegraph: draw the blade back and up.
        y += 0.2 * smoothstep(t);
        z -= 0.16 * smoothstep(t);
        break;
      }
      case 'counter': {
        const t = progressFor(cfg.counterWindupMs);
        windupProgress = t;
        attackDirection = this.currentAttackDirection ?? 'slash-right';
        const arc = ATTACK_ARCS[attackDirection];
        direction = lerpVec(BASE_DIR, arc.start, smoothstep(t));
        y += 0.12 * smoothstep(t);
        z -= 0.1 * smoothstep(t);
        break;
      }
      case 'attack': {
        const t = progressFor(cfg.attackMs);
        windupProgress = 1;
        swinging = true;
        attackDirection = this.currentAttackDirection ?? 'slash-right';
        const arc = ATTACK_ARCS[attackDirection];
        direction = lerpVec(arc.start, arc.end, smoothstep(t));
        const lunge = Math.sin(Math.PI * t);
        if (attackDirection === 'thrust') {
          z += 0.5 * lunge;
          y += 0.05 * lunge;
        } else {
          z += 0.28 * lunge;
          y += 0.06 * lunge;
        }
        break;
      }
      case 'recover': {
        const t = progressFor(cfg.recoverMs);
        windupProgress = Math.max(0, 1 - t);
        attackDirection = null;
        const arc = this.currentAttackDirection
          ? ATTACK_ARCS[this.currentAttackDirection]
          : null;
        const from = arc ? arc.end : BASE_DIR;
        direction = lerpVec(from, BASE_DIR, smoothstep(t));
        z += 0.12 * (1 - smoothstep(t));
        break;
      }
    }

    return {
      position: { x, y, z },
      quaternion: quatFromDirection(direction),
      swinging,
      guarding,
      windupProgress,
      attackDirection,
    };
  }
}

export function createEnemyAI(
  personality: EnemyPersonality = 'aggressive',
  options: EnemyAIOptions = {}
): EnemyAI {
  return new EnemyAI(personality, options);
}
