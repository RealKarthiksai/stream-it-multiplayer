export type GestureKind = 'none' | 'slash-left' | 'slash-right' | 'slash-up' | 'slash-down' | 'thrust' | 'guard';

export interface GestureRecognizerOptions {
  /** RMS magnitude of angular velocity that counts as a fast swing. */
  swingThresholdRadPerSec?: number;
  /** RMS magnitude of acceleration that contributes to a swing. */
  accelThreshold?: number;
  /** Minimum ms between two gesture commits. */
  cooldownMs?: number;
  /** Guard heuristic: strong negative z (toward screen) with low swing. */
  guardThreshold?: number;
}

const DEFAULT_OPTIONS: Required<GestureRecognizerOptions> = {
  swingThresholdRadPerSec: 2.2,
  accelThreshold: 10.0,
  cooldownMs: 180,
  guardThreshold: -5.5,
};

export class GestureRecognizer {
  private options: Required<GestureRecognizerOptions>;
  private lastGestureMs = 0;
  private lastGesture: GestureKind = 'none';

  constructor(options: GestureRecognizerOptions = {}) {
    this.options = { ...DEFAULT_OPTIONS, ...options };
  }

  reset(): void {
    this.lastGestureMs = 0;
    this.lastGesture = 'none';
  }

  update(nowMs: number, reading: {
    orientation: { x: number; y: number; z: number; w: number };
    angularVelocity: { x: number; y: number; z: number };
    acceleration: { x: number; y: number; z: number };
  }): GestureKind {
    const { angularVelocity, acceleration } = reading;
    const av = magnitude3(angularVelocity);
    const acc = magnitude3(acceleration);

    const withinCooldown = nowMs - this.lastGestureMs < this.options.cooldownMs;

    if (withinCooldown) {
      return this.lastGesture;
    }

    const result = this.detectGesture(av, acc, angularVelocity, acceleration);

    if (result !== 'none') {
      this.lastGesture = result;
      this.lastGestureMs = nowMs;
    } else {
      this.lastGesture = 'none';
    }

    return result;
  }

  private detectGesture(
    av: number,
    acc: number,
    angularVelocity: { x: number; y: number; z: number },
    acceleration: { x: number; y: number; z: number }
  ): GestureKind {
    // Guard: strong negative Z acceleration (device pushed toward user) overrides other gestures.
    // This can fire during high-angular-velocity situations if the device is being thrust back.
    if (acceleration.z < this.options.guardThreshold) {
      return 'guard';
    }

    if (av < this.options.swingThresholdRadPerSec && acc < this.options.accelThreshold) {
      return 'none';
    }

    // Determine primary axis of motion from angular velocity.
    const ax = Math.abs(angularVelocity.x);
    const ay = Math.abs(angularVelocity.y);
    const az = Math.abs(angularVelocity.z);

    if (ax >= ay && ax >= az) {
      return angularVelocity.x > 0 ? 'slash-up' : 'slash-down';
    }
    if (ay >= ax && ay >= az) {
      return angularVelocity.y > 0 ? 'slash-right' : 'slash-left';
    }
    // Thrust: mostly z-axis rotation with forward acceleration (now guaranteed non-guard).
    if (az >= ax && az >= ay) {
      return 'thrust';
    }

    return 'none';
  }
}

function magnitude3(v: { x: number; y: number; z: number }): number {
  return Math.sqrt(v.x * v.x + v.y * v.y + v.z * v.z);
}
