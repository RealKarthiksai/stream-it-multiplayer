/**
 * Stage 2 weapon controller for Sword Duel.
 *
 * Converts phone motion packets (normalized quaternion, angular velocity, gesture)
 * into a hand pivot position, a target sword quaternion, smoothed slerp pose and
 * swing momentum / angular speed. Also supports a keyboard + mouse fallback:
 *   - mouse aim (pointer position in -1..1)
 *   - WASD / Arrow keys move the hand pivot
 *   - Space / left click slash
 *   - Shift / right click guard
 *
 * This module is intentionally pure math (no Three.js import) so it can be
 * unit tested in Node and reused by the renderer.
 */

export type SwordGesture =
  | 'none'
  | 'slash-left'
  | 'slash-right'
  | 'slash-up'
  | 'slash-down'
  | 'thrust'
  | 'guard';

export interface Quat {
  x: number;
  y: number;
  z: number;
  w: number;
}

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export interface MotionInput {
  orientation?: Quat | null;
  angularVelocity?: Vec3 | null;
  gesture?: SwordGesture;
}

export interface KeyboardInput {
  up?: boolean;
  down?: boolean;
  left?: boolean;
  right?: boolean;
  slash?: boolean;
  guard?: boolean;
}

export interface PointerInput {
  /** Normalized horizontal aim in -1..1 (left to right). */
  x: number;
  /** Normalized vertical aim in -1..1 (bottom to top). */
  y: number;
  slash?: boolean;
  guard?: boolean;
}

export interface WeaponInput {
  motion?: MotionInput | null;
  keyboard?: KeyboardInput | null;
  pointer?: PointerInput | null;
}

export interface WeaponPose {
  /** Smoothed hand pivot position in world space. */
  pivot: Vec3;
  /** Smoothed sword quaternion. */
  quaternion: Quat;
  /** Unslerped target quaternion for the current input. */
  targetQuaternion: Quat;
  /** World-space unit direction of the blade (+Y in sword local space). */
  direction: Vec3;
  /** Euler rotation of the smoothed quaternion, in degrees. */
  eulerDeg: Vec3;
  /** Angular speed in rad/s (max of phone gyro and pose delta). */
  angularSpeed: number;
  /** Swing momentum vector; decays over time. */
  swingMomentum: Vec3;
  /** Active gesture from the phone, or inferred from fallback input. */
  gesture: SwordGesture;
  /** Where the pose came from this frame. */
  source: 'motion' | 'fallback';
}

export interface WeaponControllerOptions {
  /** Exponential approach rate for quaternion slerp (1/s). */
  slerpRate?: number;
  /** Exponential approach rate for pivot smoothing (1/s). */
  pivotRate?: number;
  /** Exponential decay rate for swing momentum (1/s). */
  momentumDecay?: number;
  /** Exponential decay rate for angular speed (1/s). */
  speedDecay?: number;
  /** Guard raises the hand by this amount. */
  guardLift?: number;
  /** Keyboard move speed in world units per second. */
  moveSpeed?: number;
  /** Minimum time between fallback slash impulses in ms. */
  slashCooldownMs?: number;
}

export const BLADE_AXIS: Readonly<Vec3> = Object.freeze({ x: 0, y: 1, z: 0 });
export const IDENTITY_QUAT: Readonly<Quat> = Object.freeze({ x: 0, y: 0, z: 0, w: 1 });
export const BASE_PIVOT: Readonly<Vec3> = Object.freeze({ x: 0, y: 1.35, z: 0.35 });
export const MAX_ANGULAR_SPEED = 60;

const EPS = 1e-8;
const GESTURE_IMPULSE = 6.0;
const GESTURE_BOOST_SPEED = 8.5;
const PHONE_ANGULAR_SCALE = 0.4;
const MAX_FALLBACK_STEP = 0.05;

const SLASH_SPEED: Record<SwordGesture, number> = {
  none: 0,
  'slash-left': 8.5,
  'slash-right': 8.5,
  'slash-up': 8.5,
  'slash-down': 8.5,
  thrust: 9.5,
  guard: 0,
};

const GESTURE_MOMENTUM_DIR: Record<SwordGesture, Vec3> = {
  none: { x: 0, y: 0, z: 0 },
  'slash-left': { x: -1, y: 0.15, z: 0 },
  'slash-right': { x: 1, y: 0.15, z: 0 },
  'slash-up': { x: 0, y: 1, z: 0 },
  'slash-down': { x: 0, y: -1, z: 0 },
  thrust: { x: 0, y: 0, z: 1 },
  guard: { x: 0, y: 0, z: 0 },
};

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function identityQuat(): Quat {
  return { x: 0, y: 0, z: 0, w: 1 };
}

function zeroVec(): Vec3 {
  return { x: 0, y: 0, z: 0 };
}

export function quatLength(q: Quat): number {
  return Math.sqrt(q.x * q.x + q.y * q.y + q.z * q.z + q.w * q.w);
}

export function normalizeQuat(q: Quat): Quat {
  const len = quatLength(q);
  if (!Number.isFinite(len) || len < EPS) return identityQuat();
  const inv = 1 / len;
  return { x: q.x * inv, y: q.y * inv, z: q.z * inv, w: q.w * inv };
}

export function quatMultiply(a: Quat, b: Quat): Quat {
  return {
    x: a.w * b.x + a.x * b.w + a.y * b.z - a.z * b.y,
    y: a.w * b.y - a.x * b.z + a.y * b.w + a.z * b.x,
    z: a.w * b.z + a.x * b.y - a.y * b.x + a.z * b.w,
    w: a.w * b.w - a.x * b.x - a.y * b.y - a.z * b.z,
  };
}

export function quatFromAxisAngle(axis: Vec3, angleRad: number): Quat {
  const n = normalizeVec(axis);
  const half = angleRad / 2;
  const s = Math.sin(half);
  return normalizeQuat({ x: n.x * s, y: n.y * s, z: n.z * s, w: Math.cos(half) });
}

export function slerpQuat(aInput: Quat, bInput: Quat, t: number): Quat {
  const a = normalizeQuat(aInput);
  let b = normalizeQuat(bInput);
  const alpha = clamp(t, 0, 1);

  let dot = a.x * b.x + a.y * b.y + a.z * b.z + a.w * b.w;
  if (dot < 0) {
    b = { x: -b.x, y: -b.y, z: -b.z, w: -b.w };
    dot = -dot;
  }
  dot = clamp(dot, -1, 1);

  if (dot > 0.9995) {
    return normalizeQuat({
      x: a.x + (b.x - a.x) * alpha,
      y: a.y + (b.y - a.y) * alpha,
      z: a.z + (b.z - a.z) * alpha,
      w: a.w + (b.w - a.w) * alpha,
    });
  }

  const theta0 = Math.acos(dot);
  const sinTheta0 = Math.sin(theta0);
  const s0 = Math.sin((1 - alpha) * theta0) / sinTheta0;
  const s1 = Math.sin(alpha * theta0) / sinTheta0;
  return normalizeQuat({
    x: a.x * s0 + b.x * s1,
    y: a.y * s0 + b.y * s1,
    z: a.z * s0 + b.z * s1,
    w: a.w * s0 + b.w * s1,
  });
}

export function angleBetweenQuats(a: Quat, b: Quat): number {
  const na = normalizeQuat(a);
  const nb = normalizeQuat(b);
  const dot = Math.abs(na.x * nb.x + na.y * nb.y + na.z * nb.z + na.w * nb.w);
  return 2 * Math.acos(clamp(dot, -1, 1));
}

export function rotateVec(qInput: Quat, v: Vec3): Vec3 {
  const q = normalizeQuat(qInput);
  const tx = 2 * (q.y * v.z - q.z * v.y);
  const ty = 2 * (q.z * v.x - q.x * v.z);
  const tz = 2 * (q.x * v.y - q.y * v.x);
  return {
    x: v.x + q.w * tx + (q.y * tz - q.z * ty),
    y: v.y + q.w * ty + (q.z * tx - q.x * tz),
    z: v.z + q.w * tz + (q.x * ty - q.y * tx),
  };
}

export function normalizeVec(v: Vec3): Vec3 {
  const len = Math.sqrt(v.x * v.x + v.y * v.y + v.z * v.z);
  if (!Number.isFinite(len) || len < EPS) return { x: 0, y: 1, z: 0 };
  return { x: v.x / len, y: v.y / len, z: v.z / len };
}

export function vecLength(v: Vec3): number {
  return Math.sqrt(v.x * v.x + v.y * v.y + v.z * v.z);
}

export function quatFromUnitVectors(from: Vec3, to: Vec3): Quat {
  const f = normalizeVec(from);
  const t = normalizeVec(to);
  const dot = f.x * t.x + f.y * t.y + f.z * t.z;
  const r = dot + 1;

  if (r < 1e-6) {
    // Opposite vectors: rotate 180 degrees around any axis perpendicular to f.
    const axis =
      Math.abs(f.x) > Math.abs(f.z)
        ? { x: -f.y, y: f.x, z: 0 }
        : { x: 0, y: -f.z, z: f.y };
    const n = normalizeVec(axis);
    return normalizeQuat({ x: n.x, y: n.y, z: n.z, w: 0 });
  }

  return normalizeQuat({
    x: f.y * t.z - f.z * t.y,
    y: f.z * t.x - f.x * t.z,
    z: f.x * t.y - f.y * t.x,
    w: r,
  });
}

export function quatToEulerDeg(qInput: Quat): Vec3 {
  const q = normalizeQuat(qInput);
  const { x, y, z, w } = q;

  const m11 = 1 - 2 * (y * y + z * z);
  const m12 = 2 * (x * y - z * w);
  const m13 = 2 * (x * z + y * w);
  const m22 = 1 - 2 * (x * x + z * z);
  const m23 = 2 * (y * z - x * w);
  const m32 = 2 * (y * z + x * w);
  const m33 = 1 - 2 * (x * x + y * y);

  const ey = Math.asin(clamp(m13, -1, 1));
  let ex: number;
  let ez: number;
  if (Math.abs(m13) < 0.9999999) {
    ex = Math.atan2(-m23, m33);
    ez = Math.atan2(-m12, m11);
  } else {
    ex = Math.atan2(m32, m22);
    ez = 0;
  }

  const radToDeg = 180 / Math.PI;
  return { x: ex * radToDeg, y: ey * radToDeg, z: ez * radToDeg };
}

function gestureRotation(gesture: SwordGesture): Quat {
  switch (gesture) {
    case 'slash-right':
      return quatFromAxisAngle({ x: 0, y: 0, z: 1 }, -0.65);
    case 'slash-left':
      return quatFromAxisAngle({ x: 0, y: 0, z: 1 }, 0.65);
    case 'slash-up':
      return quatFromAxisAngle({ x: 1, y: 0, z: 0 }, 0.45);
    case 'slash-down':
      return quatFromAxisAngle({ x: 1, y: 0, z: 0 }, -0.85);
    case 'thrust':
      return quatFromAxisAngle({ x: 1, y: 0, z: 0 }, -0.65);
    case 'guard':
      return quatFromAxisAngle({ x: 1, y: 0, z: 0 }, 0.55);
    default:
      return identityQuat();
  }
}

function applyGestureToQuat(base: Quat, gesture: SwordGesture): Quat {
  if (gesture === 'none') return normalizeQuat(base);
  return normalizeQuat(quatMultiply(normalizeQuat(base), gestureRotation(gesture)));
}

function hasValidOrientation(motion: MotionInput | null | undefined): boolean {
  if (!motion || !motion.orientation) return false;
  const o = motion.orientation;
  return (
    isFiniteNumber(o.x) &&
    isFiniteNumber(o.y) &&
    isFiniteNumber(o.z) &&
    isFiniteNumber(o.w) &&
    quatLength(o) > EPS
  );
}

function finiteVec(v: Vec3 | null | undefined): Vec3 {
  if (!v) return zeroVec();
  return {
    x: isFiniteNumber(v.x) ? v.x : 0,
    y: isFiniteNumber(v.y) ? v.y : 0,
    z: isFiniteNumber(v.z) ? v.z : 0,
  };
}

function inferFallbackGesture(aim: Vec3): SwordGesture {
  if (Math.abs(aim.x) >= Math.abs(aim.y)) {
    return aim.x >= 0 ? 'slash-right' : 'slash-left';
  }
  return aim.y >= 0 ? 'slash-up' : 'slash-down';
}

export class WeaponController {
  private readonly slerpRate: number;
  private readonly pivotRate: number;
  private readonly momentumDecay: number;
  private readonly speedDecay: number;
  private readonly guardLift: number;
  private readonly moveSpeed: number;
  private readonly slashCooldownMs: number;

  private smoothedQuat: Quat = identityQuat();
  private smoothedPivot: Vec3 = { ...BASE_PIVOT };
  private prevTargetQuat: Quat = identityQuat();
  private targetQuat: Quat = identityQuat();
  private hasPrevTarget = false;

  private angularSpeed = 0;
  private momentum: Vec3 = zeroVec();
  private lungeOffset: Vec3 = zeroVec();
  private fallbackOffset: Vec3 = zeroVec();

  private lastGesture: SwordGesture = 'none';
  private lastSource: 'motion' | 'fallback' = 'fallback';
  private slashLatch = false;
  private lastSlashGesture: SwordGesture = 'none';
  private lastSlashAt = -Infinity;
  private clockMs = 0;

  constructor(options: WeaponControllerOptions = {}) {
    this.slerpRate = options.slerpRate ?? 14;
    this.pivotRate = options.pivotRate ?? 10;
    this.momentumDecay = options.momentumDecay ?? 4.5;
    this.speedDecay = options.speedDecay ?? 5;
    this.guardLift = options.guardLift ?? 0.22;
    this.moveSpeed = options.moveSpeed ?? 1.8;
    this.slashCooldownMs = options.slashCooldownMs ?? 140;
  }

  reset(): void {
    this.smoothedQuat = identityQuat();
    this.smoothedPivot = { ...BASE_PIVOT };
    this.prevTargetQuat = identityQuat();
    this.targetQuat = identityQuat();
    this.hasPrevTarget = false;
    this.angularSpeed = 0;
    this.momentum = zeroVec();
    this.lungeOffset = zeroVec();
    this.fallbackOffset = zeroVec();
    this.lastGesture = 'none';
    this.lastSource = 'fallback';
    this.slashLatch = false;
    this.lastSlashGesture = 'none';
    this.lastSlashAt = -Infinity;
    this.clockMs = 0;
  }

  getPose(): WeaponPose {
    const direction = normalizeVec(rotateVec(this.smoothedQuat, { ...BLADE_AXIS }));
    return {
      pivot: { ...this.smoothedPivot },
      quaternion: { ...this.smoothedQuat },
      targetQuaternion: { ...this.targetQuat },
      direction,
      eulerDeg: quatToEulerDeg(this.smoothedQuat),
      angularSpeed: this.angularSpeed,
      swingMomentum: { ...this.momentum },
      gesture: this.lastGesture,
      source: this.lastSource,
    };
  }

  update(input: WeaponInput, dtSeconds: number): WeaponPose {
    const dt = isFiniteNumber(dtSeconds) && dtSeconds > 0 ? Math.min(dtSeconds, 0.1) : 0;
    this.clockMs += dt * 1000;

    const useMotion = hasValidOrientation(input.motion);
    let source: 'motion' | 'fallback' = useMotion ? 'motion' : 'fallback';
    let targetQuat: Quat;
    let targetPivot: Vec3;
    let speedQuatTarget: Quat = identityQuat();

    let gesture: SwordGesture = 'none';
    let rawSpeed = 0;
    let momentumInput: Vec3 = zeroVec();
    let impulseThisFrame: Vec3 = zeroVec();
    let boostedSpeed = 0;
    let guardActive = false;

    if (useMotion && input.motion) {
      const motion = input.motion;
      const phoneQuat = normalizeQuat(motion.orientation as Quat);
      speedQuatTarget = phoneQuat;
      gesture = motion.gesture ?? 'none';
      guardActive = gesture === 'guard';

      targetQuat = applyGestureToQuat(phoneQuat, gesture);

      const bladeDir = normalizeVec(rotateVec(phoneQuat, { ...BLADE_AXIS }));
      targetPivot = {
        x: clamp(bladeDir.x * 0.6, -0.9, 0.9),
        y: clamp(BASE_PIVOT.y + bladeDir.y * 0.28, 0.95, 1.85),
        z: clamp(BASE_PIVOT.z - bladeDir.z * 0.32, -0.15, 0.75),
      };
      if (guardActive) {
        targetPivot.y += this.guardLift;
        targetPivot.z -= 0.1;
      } else if (gesture === 'thrust') {
        targetPivot.z -= 0.65;
      } else if (gesture !== 'none') {
        targetPivot.z -= 0.6;
      }

      const av = finiteVec(motion.angularVelocity);
      const avSpeed = Math.min(vecLength(av), MAX_ANGULAR_SPEED);
      rawSpeed = avSpeed;
      momentumInput = av;

      if (gesture !== 'none' && gesture !== 'guard' && gesture !== this.lastGesture) {
        const info = GESTURE_MOMENTUM_DIR[gesture];
        impulseThisFrame = {
          x: info.x * GESTURE_IMPULSE,
          y: info.y * GESTURE_IMPULSE,
          z: info.z * GESTURE_IMPULSE,
        };
        boostedSpeed = SLASH_SPEED[gesture] > 0 ? SLASH_SPEED[gesture] : GESTURE_BOOST_SPEED;
      }
      this.lastGesture = gesture;
    } else {
      source = 'fallback';
      const keyboard = input.keyboard ?? {};
      const pointer = input.pointer ?? null;

      const px = pointer ? clamp(isFiniteNumber(pointer.x) ? pointer.x : 0, -1, 1) : 0;
      const py = pointer ? clamp(isFiniteNumber(pointer.y) ? pointer.y : 0, -1, 1) : 0;
      guardActive = Boolean(keyboard.guard || pointer?.guard);

      const rawAim = normalizeVec({
        x: px * 1.15,
        y: 0.65 + py * 0.85,
        z: -0.45,
      });
      speedQuatTarget = quatFromUnitVectors({ ...BLADE_AXIS }, rawAim);
      let aim = rawAim;
      if (guardActive) {
        aim = normalizeVec({
          x: aim.x * 0.45,
          y: Math.max(aim.y, 0.8),
          z: aim.z * 0.5 + 0.4,
        });
      }

      const dx = (keyboard.right ? 1 : 0) - (keyboard.left ? 1 : 0);
      const dy = (keyboard.up ? 1 : 0) - (keyboard.down ? 1 : 0);
      const moveDt = Math.min(dt, MAX_FALLBACK_STEP);
      this.fallbackOffset.x = clamp(
        this.fallbackOffset.x + dx * this.moveSpeed * moveDt,
        -1.1,
        1.1
      );
      this.fallbackOffset.y = clamp(
        this.fallbackOffset.y + dy * this.moveSpeed * moveDt,
        -0.55,
        0.75
      );

      const slashActive = Boolean(keyboard.slash || pointer?.slash);
      let displayedGesture: SwordGesture = 'none';

      if (
        !guardActive &&
        slashActive &&
        !this.slashLatch &&
        this.clockMs - this.lastSlashAt >= this.slashCooldownMs
      ) {
        this.lastSlashGesture = inferFallbackGesture(aim);
        this.lastSlashAt = this.clockMs;
        const info = GESTURE_MOMENTUM_DIR[this.lastSlashGesture];
        impulseThisFrame = {
          x: info.x * GESTURE_IMPULSE,
          y: info.y * GESTURE_IMPULSE,
          z: info.z * GESTURE_IMPULSE,
        };
        boostedSpeed = SLASH_SPEED[this.lastSlashGesture] || GESTURE_BOOST_SPEED;
        this.lungeOffset = {
          x: aim.x * 0.25,
          y: aim.y * 0.08,
          z: -0.65,
        };
      }
      this.slashLatch = slashActive;

      const recentlySlashing = this.clockMs - this.lastSlashAt <= 350;
      if (guardActive) {
        displayedGesture = 'guard';
      } else if (recentlySlashing) {
        displayedGesture = this.lastSlashGesture;
      }
      gesture = displayedGesture;

      targetQuat = applyGestureToQuat(quatFromUnitVectors({ ...BLADE_AXIS }, aim), guardActive ? 'guard' : displayedGesture);
      targetPivot = {
        x: BASE_PIVOT.x + this.fallbackOffset.x + this.lungeOffset.x,
        y: BASE_PIVOT.y + this.fallbackOffset.y + this.lungeOffset.y,
        z: BASE_PIVOT.z + this.lungeOffset.z,
      };
      if (guardActive) {
        targetPivot.y += this.guardLift;
        targetPivot.z -= 0.08;
      }
      this.lastGesture = displayedGesture;
    }

    this.lastSource = source;

    // Measured angular speed from target pose change.
    let measuredSpeed = 0;
    if (this.hasPrevTarget && dt > 0) {
      measuredSpeed = Math.min(angleBetweenQuats(this.prevTargetQuat, speedQuatTarget) / dt, MAX_ANGULAR_SPEED);
    }
    this.prevTargetQuat = { ...speedQuatTarget };
    this.targetQuat = { ...targetQuat };
    this.hasPrevTarget = true;

    // Momentum decay + phone angular velocity contribution + gesture impulse.
    const decayF = Math.exp(-this.momentumDecay * dt);
    const avBlend = 1 - Math.exp(-12 * dt);
    this.momentum = {
      x: this.momentum.x * decayF + momentumInput.x * PHONE_ANGULAR_SCALE * avBlend + impulseThisFrame.x,
      y: this.momentum.y * decayF + momentumInput.y * PHONE_ANGULAR_SCALE * avBlend + impulseThisFrame.y,
      z: this.momentum.z * decayF + momentumInput.z * PHONE_ANGULAR_SCALE * avBlend + impulseThisFrame.z,
    };
    if (guardActive) {
      this.momentum = {
        x: this.momentum.x * 0.5,
        y: this.momentum.y * 0.5,
        z: this.momentum.z * 0.5,
      };
    }

    // Angular speed decay, measured speed, gyro speed and gesture boost.
    const speedDecayF = Math.exp(-this.speedDecay * dt);
    const speedTarget = guardActive ? Math.min(rawSpeed * 0.2, measuredSpeed * 0.25) : Math.max(rawSpeed, measuredSpeed);
    this.angularSpeed = Math.min(
      Math.max(this.angularSpeed * speedDecayF, speedTarget, boostedSpeed),
      MAX_ANGULAR_SPEED
    );

    // Lunge decay.
    const lungeDecayF = Math.exp(-9 * dt);
    this.lungeOffset = {
      x: this.lungeOffset.x * lungeDecayF,
      y: this.lungeOffset.y * lungeDecayF,
      z: this.lungeOffset.z * lungeDecayF,
    };

    // Smooth slerp + pivot approach.
    const slerpAlpha = dt > 0 ? 1 - Math.exp(-this.slerpRate * dt) : 0;
    const pivotAlpha = dt > 0 ? 1 - Math.exp(-this.pivotRate * dt) : 0;
    this.smoothedQuat = slerpQuat(this.smoothedQuat, targetQuat, slerpAlpha);
    this.smoothedPivot = {
      x: this.smoothedPivot.x + (targetPivot.x - this.smoothedPivot.x) * pivotAlpha,
      y: this.smoothedPivot.y + (targetPivot.y - this.smoothedPivot.y) * pivotAlpha,
      z: this.smoothedPivot.z + (targetPivot.z - this.smoothedPivot.z) * pivotAlpha,
    };

    return {
      pivot: { ...this.smoothedPivot },
      quaternion: { ...this.smoothedQuat },
      targetQuaternion: { ...this.targetQuat },
      direction: normalizeVec(rotateVec(this.smoothedQuat, { ...BLADE_AXIS })),
      eulerDeg: quatToEulerDeg(this.smoothedQuat),
      angularSpeed: this.angularSpeed,
      swingMomentum: { ...this.momentum },
      gesture: this.lastGesture,
      source,
    };
  }
}
