/**
 * Stage 5 deterministic blended animation manager for Sword Duel.
 *
 * Drives articulated joint rotations for the player warrior and the AI rival.
 * Every state is a pure function of elapsed time, and transitions crossfade
 * from the last sampled pose into the new clip. No Math.random, no timers.
 */

export type AnimationState =
  | 'idle'
  | 'approach'
  | 'windup'
  | 'attack'
  | 'guard'
  | 'hit'
  | 'parried'
  | 'staggered'
  | 'victory'
  | 'defeat';

export const ANIMATION_STATES: AnimationState[] = [
  'idle',
  'approach',
  'windup',
  'attack',
  'guard',
  'hit',
  'parried',
  'staggered',
  'victory',
  'defeat',
];

export interface AnimVec3 {
  x: number;
  y: number;
  z: number;
}

export interface RigPose {
  /** Root offset: x = side sway, y = vertical bob / crouch, z = forward lunge. */
  root: AnimVec3;
  /** Torso: x = pitch/lean, y = twist, z = roll. */
  torso: AnimVec3;
  head: AnimVec3;
  shoulderSword: AnimVec3;
  elbowSword: AnimVec3;
  shoulderShield: AnimVec3;
  elbowShield: AnimVec3;
  legL: AnimVec3;
  legR: AnimVec3;
}

export type JointName = keyof RigPose;

export const JOINT_NAMES: JointName[] = [
  'root',
  'torso',
  'head',
  'shoulderSword',
  'elbowSword',
  'shoulderShield',
  'elbowShield',
  'legL',
  'legR',
];

export interface AnimationManagerOptions {
  /** Default crossfade duration in seconds. */
  blendSeconds?: number;
  /** Crossfade duration for impact reactions (hit / parried). */
  fastBlendSeconds?: number;
}

function v(x: number, y: number, z: number): AnimVec3 {
  return { x, y, z };
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function smoothstep(t: number): number {
  const c = clamp(t, 0, 1);
  return c * c * (3 - 2 * c);
}

function lerp(a: number, b: number, alpha: number): number {
  return a + (b - a) * alpha;
}

function decay(t: number, rate: number): number {
  return Math.exp(-Math.max(0, t) * rate);
}

function cloneVec(src: AnimVec3): AnimVec3 {
  return { x: src.x, y: src.y, z: src.z };
}

export function clonePose(pose: RigPose): RigPose {
  return {
    root: cloneVec(pose.root),
    torso: cloneVec(pose.torso),
    head: cloneVec(pose.head),
    shoulderSword: cloneVec(pose.shoulderSword),
    elbowSword: cloneVec(pose.elbowSword),
    shoulderShield: cloneVec(pose.shoulderShield),
    elbowShield: cloneVec(pose.elbowShield),
    legL: cloneVec(pose.legL),
    legR: cloneVec(pose.legR),
  };
}

export function lerpPose(from: RigPose, to: RigPose, alpha: number): RigPose {
  const a = clamp(alpha, 0, 1);
  const out = {} as RigPose;
  for (const name of JOINT_NAMES) {
    const f = from[name];
    const t = to[name];
    out[name] = v(lerp(f.x, t.x, a), lerp(f.y, t.y, a), lerp(f.z, t.z, a));
  }
  return out;
}

/** Neutral combat-ready stance shared by all clips. */
function basePose(): RigPose {
  return {
    root: v(0, 0, 0),
    torso: v(0.04, 0, 0),
    head: v(0, 0, 0),
    shoulderSword: v(-0.55, 0.12, -0.32),
    elbowSword: v(-0.72, 0, 0),
    shoulderShield: v(-0.42, 0.08, 0.34),
    elbowShield: v(-1.12, 0.18, 0),
    legL: v(0.04, 0, 0.09),
    legR: v(-0.04, 0, -0.09),
  };
}

/** Evaluate the raw clip for a state at a given elapsed time (seconds). */
export function evaluateClip(state: AnimationState, elapsedSeconds: number): RigPose {
  const t = Math.max(0, elapsedSeconds);
  const p = basePose();

  switch (state) {
    case 'idle': {
      const breath = Math.sin(t * 1.9);
      p.root.y = breath * 0.012;
      p.torso.x += breath * 0.02;
      p.head.y = Math.sin(t * 0.8) * 0.07;
      p.shoulderSword.x += Math.sin(t * 1.9 + 0.4) * 0.03;
      p.shoulderShield.x += Math.sin(t * 1.9 + 1.1) * 0.025;
      return p;
    }

    case 'approach': {
      const stride = t * 7.2;
      const swing = Math.sin(stride);
      p.root.y = Math.abs(Math.sin(stride)) * 0.035;
      p.root.x = Math.sin(stride * 0.5) * 0.02;
      p.torso.x += 0.1;
      p.torso.y = swing * 0.08;
      p.legL.x = swing * 0.42 + 0.08;
      p.legR.x = -swing * 0.42 + 0.08;
      p.shoulderSword.x += swing * 0.1 - 0.1;
      p.shoulderShield.x += -swing * 0.08;
      p.head.y = -swing * 0.05;
      return p;
    }

    case 'windup': {
      const ramp = smoothstep(t / 0.26);
      p.root.y = -0.03 * ramp;
      p.root.z = -0.06 * ramp;
      p.torso.x = lerp(p.torso.x, -0.1, ramp);
      p.torso.y = -0.55 * ramp;
      p.head.y = 0.24 * ramp;
      p.shoulderSword = v(
        lerp(p.shoulderSword.x, -2.25, ramp),
        lerp(p.shoulderSword.y, 0.7, ramp),
        lerp(p.shoulderSword.z, -0.55, ramp)
      );
      p.elbowSword.x = lerp(p.elbowSword.x, -0.45, ramp);
      p.shoulderShield = v(
        lerp(p.shoulderShield.x, -0.9, ramp),
        lerp(p.shoulderShield.y, 0.2, ramp),
        lerp(p.shoulderShield.z, 0.5, ramp)
      );
      p.legL.x = 0.18 * ramp;
      p.legR.x = -0.14 * ramp;
      return p;
    }

    case 'attack': {
      const progress = smoothstep(t / 0.3);
      const sweep = Math.sin(progress * Math.PI);
      p.root.y = -0.04 + sweep * 0.05;
      p.root.z = lerp(-0.06, 0.14, progress);
      p.torso.y = lerp(-0.55, 0.55, progress);
      p.torso.x = 0.14 * sweep;
      p.head.y = lerp(0.24, -0.2, progress);
      p.shoulderSword = v(
        lerp(-2.25, 0.55, progress),
        lerp(0.7, -0.45, progress),
        lerp(-0.55, 0.1, progress)
      );
      p.elbowSword.x = lerp(-0.45, -0.12, progress);
      p.shoulderShield = v(-1.05, 0.1, 0.62);
      p.elbowShield.x = -1.2;
      p.legL.x = lerp(0.18, -0.1, progress);
      p.legR.x = lerp(-0.14, 0.24, progress);
      return p;
    }

    case 'guard': {
      const tremble = Math.sin(t * 17) * 0.015;
      p.root.y = -0.06;
      p.root.z = -0.02;
      p.torso.x = 0.16;
      p.torso.y = -0.18;
      p.head.x = 0.06;
      p.head.y = 0.16;
      p.shoulderShield = v(-1.42, 0.12 + tremble, 0.2);
      p.elbowShield.x = -0.55;
      p.shoulderSword = v(-0.85, -0.2, -0.5);
      p.elbowSword.x = -1.35;
      p.legL.x = 0.22;
      p.legR.x = -0.2;
      p.legL.z = 0.15;
      p.legR.z = -0.15;
      return p;
    }

    case 'hit': {
      const k = decay(t, 6.5);
      const kick = Math.sin(Math.min(1, t / 0.08) * Math.PI) * k;
      p.root.y = -0.05 * k;
      p.root.z = -0.14 * k;
      p.torso.x = 0.04 - 0.42 * kick;
      p.torso.y = 0.22 * kick;
      p.torso.z = 0.1 * kick;
      p.head.x = -0.28 * kick;
      p.shoulderSword.x = -0.55 - 0.4 * kick;
      p.shoulderShield.x = -0.42 + 0.35 * kick;
      p.legL.x = 0.04 + 0.12 * k;
      p.legR.x = -0.04 - 0.08 * k;
      return p;
    }

    case 'parried': {
      const k = decay(t, 4.6);
      const kick = Math.sin(Math.min(1, t / 0.1) * Math.PI) * k;
      p.root.z = -0.12 * k;
      p.root.y = 0.02 * kick;
      p.torso.x = 0.04 - 0.28 * kick;
      p.torso.y = -0.48 * kick;
      p.head.y = 0.32 * kick;
      p.shoulderSword = v(-0.55 - 1.5 * kick, 0.12 + 0.9 * kick, -0.32 - 0.6 * kick);
      p.elbowSword.x = -0.72 - 0.5 * kick;
      p.shoulderShield.x = -0.42 - 0.3 * kick;
      p.legL.x = 0.16 * k;
      p.legR.x = -0.12 * k;
      return p;
    }

    case 'staggered': {
      const sway = Math.sin(t * 6.4) * decay(t, 2.1);
      const slump = Math.min(1, t / 0.12) * decay(t, 1.6);
      p.root.x = sway * 0.08;
      p.root.y = -0.1 * slump;
      p.root.z = -0.08 * slump;
      p.torso.x = 0.32 * slump;
      p.torso.y = sway * 0.24;
      p.torso.z = sway * 0.2;
      p.head.x = 0.34 * slump;
      p.head.z = -sway * 0.18;
      p.shoulderSword.x = -0.55 + 0.5 * slump;
      p.elbowSword.x = -0.3;
      p.shoulderShield.x = -0.42 + 0.25 * slump;
      p.elbowShield.x = -0.8;
      p.legL.x = 0.24 * slump;
      p.legR.x = -0.18 * slump;
      return p;
    }

    case 'victory': {
      const bounce = Math.abs(Math.sin(t * 3.1));
      p.root.y = bounce * 0.055;
      p.torso.x = -0.08;
      p.torso.y = Math.sin(t * 1.2) * 0.1;
      p.head.x = -0.18;
      p.shoulderSword = v(-2.86, 0.25, -0.22 + Math.sin(t * 3.1) * 0.06);
      p.elbowSword.x = -0.14;
      p.shoulderShield = v(-1.3, 0.1, 0.78);
      p.elbowShield.x = -0.5;
      p.legL.x = -0.06;
      p.legR.x = 0.06;
      return p;
    }

    case 'defeat': {
      const sink = smoothstep(t / 0.55);
      const sway = Math.sin(t * 1.3) * 0.03;
      p.root.y = -0.4 * sink + sway;
      p.root.z = -0.05 * sink;
      p.torso.x = 0.04 + 0.62 * sink;
      p.torso.y = 0.12 * sink;
      p.torso.z = sway * 0.4;
      p.head.x = 0.48 * sink;
      p.head.y = 0.1 * sink;
      p.shoulderSword = v(
        lerp(p.shoulderSword.x, 0.35, sink),
        lerp(p.shoulderSword.y, -0.15, sink),
        lerp(p.shoulderSword.z, -0.18, sink)
      );
      p.elbowSword.x = lerp(p.elbowSword.x, -0.2, sink);
      p.shoulderShield = v(
        lerp(p.shoulderShield.x, 0.15, sink),
        lerp(p.shoulderShield.y, 0, sink),
        lerp(p.shoulderShield.z, 0.4, sink)
      );
      p.elbowShield.x = lerp(p.elbowShield.x, -0.35, sink);
      p.legL.x = lerp(p.legL.x, 1.15, sink);
      p.legR.x = lerp(p.legR.x, 1.05, sink);
      p.legL.z = 0.12;
      p.legR.z = -0.12;
      return p;
    }

    default:
      return p;
  }
}

export class AnimationManager {
  private state: AnimationState;
  private previousState: AnimationState;
  private elapsed = 0;
  private blendElapsed = 0;
  private blendDuration: number;
  private fromPose: RigPose;
  private pose: RigPose;
  private readonly blendSeconds: number;
  private readonly fastBlendSeconds: number;

  constructor(initialState: AnimationState = 'idle', options: AnimationManagerOptions = {}) {
    this.blendSeconds = Math.max(0.01, options.blendSeconds ?? 0.2);
    this.fastBlendSeconds = Math.max(0.01, options.fastBlendSeconds ?? 0.08);
    this.state = initialState;
    this.previousState = initialState;
    this.blendDuration = this.blendSeconds;
    this.fromPose = evaluateClip(initialState, 0);
    this.pose = clonePose(this.fromPose);
  }

  getState(): AnimationState {
    return this.state;
  }

  getPreviousState(): AnimationState {
    return this.previousState;
  }

  getElapsedSeconds(): number {
    return this.elapsed;
  }

  /** Current blend alpha: 0 at transition start, 1 once the new clip owns the pose. */
  getBlend(): number {
    return smoothstep(clamp(this.blendElapsed / Math.max(this.blendDuration, 1e-4), 0, 1));
  }

  isBlending(): boolean {
    return this.blendElapsed < this.blendDuration;
  }

  /** Transition to a new state. Returns false when already in that state. */
  setState(next: AnimationState): boolean {
    if (next === this.state) return false;
    this.fromPose = clonePose(this.pose);
    this.previousState = this.state;
    this.state = next;
    this.elapsed = 0;
    this.blendElapsed = 0;
    this.blendDuration =
      next === 'hit' || next === 'parried' ? this.fastBlendSeconds : this.blendSeconds;
    return true;
  }

  /** Advance time and return a fresh blended pose. */
  update(dtSeconds: number): RigPose {
    const dt =
      Number.isFinite(dtSeconds) && dtSeconds > 0 ? Math.min(dtSeconds, 0.1) : 0;
    this.elapsed += dt;
    this.blendElapsed += dt;
    const target = evaluateClip(this.state, this.elapsed);
    const alpha = this.getBlend();
    this.pose = lerpPose(this.fromPose, target, alpha);
    return clonePose(this.pose);
  }

  getPose(): RigPose {
    return clonePose(this.pose);
  }

  reset(state: AnimationState = 'idle'): void {
    this.state = state;
    this.previousState = state;
    this.elapsed = 0;
    this.blendElapsed = 0;
    this.blendDuration = this.blendSeconds;
    this.fromPose = evaluateClip(state, 0);
    this.pose = clonePose(this.fromPose);
  }
}
