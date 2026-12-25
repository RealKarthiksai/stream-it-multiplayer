export interface CalibratedMotion {
  orientation: { x: number; y: number; z: number; w: number };
  rawOrientation: { alpha: number; beta: number; gamma: number };
  angularVelocity: { x: number; y: number; z: number };
  acceleration: { x: number; y: number; z: number };
  gesture: GestureKind;
}

export type GestureKind = 'none' | 'slash-left' | 'slash-right' | 'slash-up' | 'slash-down' | 'thrust' | 'guard';

const EPS = 1e-6;

export function degToRad(deg: number): number {
  return (deg * Math.PI) / 180;
}

export function normalizeQuat(q: { x: number; y: number; z: number; w: number }): { x: number; y: number; z: number; w: number } {
  const len = Math.sqrt(q.x * q.x + q.y * q.y + q.z * q.z + q.w * q.w);
  if (len < EPS) return { x: 0, y: 0, z: 0, w: 1 };
  const inv = 1 / len;
  return { x: q.x * inv, y: q.y * inv, z: q.z * inv, w: q.w * inv };
}

/**
 * Convert W3C DeviceOrientationEvent Euler angles (in radians) using intrinsic Z-X'-Y''
 * order (`alpha` around Z, `beta` around X', `gamma` around Y'') into a normalized quaternion,
 * optionally compensating for screen orientation angle (in radians).
 */
export function quatFromOrientation(
  alpha: number,
  beta: number,
  gamma: number,
  screenAngleRad = 0
): { x: number; y: number; z: number; w: number } {
  const ca = Math.cos(alpha * 0.5);
  const sa = Math.sin(alpha * 0.5);
  const cb = Math.cos(beta * 0.5);
  const sb = Math.sin(beta * 0.5);
  const cg = Math.cos(gamma * 0.5);
  const sg = Math.sin(gamma * 0.5);

  const deviceQuat = {
    x: ca * sb * cg - sa * cb * sg,
    y: ca * cb * sg + sa * sb * cg,
    z: sa * cb * cg + ca * sb * sg,
    w: ca * cb * cg - sa * sb * sg,
  };

  if (screenAngleRad === 0) {
    return normalizeQuat(deviceQuat);
  }

  const halfScreen = -screenAngleRad * 0.5;
  const screenQuat = {
    x: 0,
    y: 0,
    z: Math.sin(halfScreen),
    w: Math.cos(halfScreen),
  };

  return normalizeQuat(quatMultiply(deviceQuat, screenQuat));
}

export function quatInverse(q: { x: number; y: number; z: number; w: number }): { x: number; y: number; z: number; w: number } {
  const n = q.x * q.x + q.y * q.y + q.z * q.z + q.w * q.w;
  if (n < EPS) return { x: 0, y: 0, z: 0, w: 1 };
  const inv = 1 / n;
  return { x: -q.x * inv, y: -q.y * inv, z: -q.z * inv, w: q.w * inv };
}

export function quatMultiply(a: { x: number; y: number; z: number; w: number }, b: { x: number; y: number; z: number; w: number }): { x: number; y: number; z: number; w: number } {
  return {
    x: a.w * b.x + a.x * b.w + a.y * b.z - a.z * b.y,
    y: a.w * b.y - a.x * b.z + a.y * b.w + a.z * b.x,
    z: a.w * b.z + a.x * b.y - a.y * b.x + a.z * b.w,
    w: a.w * b.w - a.x * b.x - a.y * b.y - a.z * b.z,
  };
}

export function quatRelative(qNeutral: { x: number; y: number; z: number; w: number }, qCur: { x: number; y: number; z: number; w: number }): { x: number; y: number; z: number; w: number } {
  const invNeutral = quatInverse(qNeutral);
  return quatMultiply(invNeutral, qCur);
}

export function quatToEulerDeg(q: { x: number; y: number; z: number; w: number }): { alphaDeg: number; betaDeg: number; gammaDeg: number } {
  const sinr_cosp = 2 * (q.w * q.x + q.y * q.z);
  const cosr_cosp = 1 - 2 * (q.x * q.x + q.y * q.y);
  const roll = Math.atan2(sinr_cosp, cosr_cosp);

  const sinp = 2 * (q.w * q.y - q.z * q.x);
  let pitch = Math.asin(clamp(sinp, -1, 1));

  const siny_cosp = 2 * (q.w * q.z + q.x * q.y);
  const cosy_cosp = 1 - 2 * (q.y * q.y + q.z * q.z);
  const yaw = Math.atan2(siny_cosp, cosy_cosp);

  return {
    alphaDeg: ((roll * 180) / Math.PI) % 360,
    betaDeg: (pitch * 180) / Math.PI,
    gammaDeg: ((yaw * 180) / Math.PI) % 360,
  };
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

export class MotionCalibration {
  private neutral: { x: number; y: number; z: number; w: number } | null = null;
  private screenAngleRad = 0;

  setScreenAngleDeg(angleDeg: number): void {
    this.screenAngleRad = degToRad(angleDeg);
  }

  private applyScreenAngleToQuat(q: { x: number; y: number; z: number; w: number }): { x: number; y: number; z: number; w: number } {
    const normalized = normalizeQuat(q);
    if (this.screenAngleRad === 0) return normalized;
    const halfScreen = -this.screenAngleRad * 0.5;
    const screenQuat = {
      x: 0,
      y: 0,
      z: Math.sin(halfScreen),
      w: Math.cos(halfScreen),
    };
    return normalizeQuat(quatMultiply(normalized, screenQuat));
  }

  private applyScreenAngleToVec(v: { x: number; y: number; z: number }): { x: number; y: number; z: number } {
    if (this.screenAngleRad === 0) return { ...v };
    const c = Math.cos(this.screenAngleRad);
    const s = Math.sin(this.screenAngleRad);
    return {
      x: v.x * c - v.y * s,
      y: v.x * s + v.y * c,
      z: v.z,
    };
  }

  captureNeutral(reading: { orientation: { x: number; y: number; z: number; w: number }; rawOrientation: { alpha: number; beta: number; gamma: number } }): void {
    const n = this.applyScreenAngleToQuat(reading.orientation);
    this.neutral = { ...n };
  }

  reset(): void {
    this.neutral = null;
  }

  isCalibrated(): boolean {
    return this.neutral != null;
  }

  apply(reading: { orientation: { x: number; y: number; z: number; w: number }; rawOrientation: { alpha: number; beta: number; gamma: number }; angularVelocity: { x: number; y: number; z: number }; acceleration: { x: number; y: number; z: number } }): CalibratedMotion {
    const raw = reading.rawOrientation;
    let orient = this.applyScreenAngleToQuat(reading.orientation);

    if (this.neutral) {
      const rel = quatRelative(this.neutral, orient);
      orient = normalizeQuat(rel);
    }

    return {
      orientation: orient,
      rawOrientation: { alpha: raw.alpha, beta: raw.beta, gamma: raw.gamma },
      angularVelocity: this.applyScreenAngleToVec(reading.angularVelocity),
      acceleration: this.applyScreenAngleToVec(reading.acceleration),
      gesture: 'none',
    };
  }
}
