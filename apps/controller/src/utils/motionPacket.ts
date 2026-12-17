import type { MotionPacket, NormalizedQuaternion, RawOrientation, Vector3, SwordGesture } from '../../../../shared/types/index.js';
export type { MotionPacket, NormalizedQuaternion, RawOrientation, Vector3, SwordGesture } from '../../../../shared/types/index.js';

export function motionFromReading(
  reading: {
    orientation: { x: number; y: number; z: number; w: number };
    rawOrientation: { alpha: number; beta: number; gamma: number };
    angularVelocity: { x: number; y: number; z: number };
    acceleration: { x: number; y: number; z: number };
    gesture: SwordGesture;
  },
  seq: number
): Omit<MotionPacket, 'gesture'> & { gesture: SwordGesture } {
  return {
    seq,
    timestamp: Date.now(),
    latencyMs: 0,
    orientation: normalizeQuat(reading.orientation),
    rawOrientation: { alpha: reading.rawOrientation.alpha, beta: reading.rawOrientation.beta, gamma: reading.rawOrientation.gamma },
    angularVelocity: { x: reading.angularVelocity.x, y: reading.angularVelocity.y, z: reading.angularVelocity.z },
    acceleration: { x: reading.acceleration.x, y: reading.acceleration.y, z: reading.acceleration.z },
    gesture: reading.gesture,
  };
}

function normalizeQuat(q: { x: number; y: number; z: number; w: number }): NormalizedQuaternion {
  const len = Math.sqrt(q.x * q.x + q.y * q.y + q.z * q.z + q.w * q.w);
  if (len < 1e-6) return { x: 0, y: 0, z: 0, w: 1 };
  const inv = 1 / len;
  return { x: q.x * inv, y: q.y * inv, z: q.z * inv, w: q.w * inv };
}
