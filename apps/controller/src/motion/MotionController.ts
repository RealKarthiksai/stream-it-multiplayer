import { degToRad, normalizeQuat, quatFromOrientation } from './MotionCalibration.js';

const emaDefault = 0.32;
const ANGULAR_VELOCITY_DEADZONE_RAD_S = 0.15;

export interface MotionSensorReading {
  orientation: { x: number; y: number; z: number; w: number };
  rawOrientation: { alpha: number; beta: number; gamma: number };
  angularVelocity: { x: number; y: number; z: number };
  acceleration: { x: number; y: number; z: number };
  available: boolean;
}

export interface MotionControllerOptions {
  /** Target emit interval in ms. The driver polls the latest sensor sample on this cadence. */
  emitIntervalMs?: number;
  /** EMA smoothing factor for orientation, angular velocity and acceleration. */
  smoothing?: number;
  /** Whether MotionController applies screen.orientation.angle compensation directly. */
  compensateScreenOrientation?: boolean;
}

function rawToOrientation(raw: { alpha: number; beta: number; gamma: number }): { alpha: number; beta: number; gamma: number } {
  return {
    alpha: degToRad(raw.alpha),
    beta: degToRad(raw.beta),
    gamma: degToRad(raw.gamma),
  };
}

function getScreenAngleDeg(): number {
  if (typeof window === 'undefined') return 0;
  return (
    window.screen?.orientation?.angle ??
    (window as unknown as { orientation?: number }).orientation ??
    0
  );
}

function smooth(reported: number, previous: number, factor: number): number {
  return previous + (reported - previous) * factor;
}

function applyDeadzone(value: number, threshold: number): number {
  return Math.abs(value) < threshold ? 0 : value;
}

export class MotionController {
  private readonly emitIntervalMs: number;
  private readonly smoothing: number;
  private readonly compensateScreenOrientation: boolean;
  private orientationEMA: { x: number; y: number; z: number; w: number } | null = null;
  private angularVelocityEMA: { x: number; y: number; z: number } | null = null;
  private accelerationEMA: { x: number; y: number; z: number } | null = null;
  private rawOrientation: { alpha: number; beta: number; gamma: number } = { alpha: 0, beta: 0, gamma: 0 };
  private rawAngularVelocity: { x: number; y: number; z: number } = { x: 0, y: 0, z: 0 };
  private rawAcceleration: { x: number; y: number; z: number } = { x: 0, y: 0, z: 0 };
  private hasOrientationData = false;
  private hasMotionData = false;
  private orientationDirty = false;
  private motionDirty = false;
  private latestReading: MotionSensorReading | null = null;
  private supported = false;
  private pollingTimer: ReturnType<typeof setInterval> | null = null;
  private listeners: Set<(reading: MotionSensorReading) => void> = new Set();
  private sensorCleanup: (() => void) | null = null;

  constructor(options: MotionControllerOptions = {}) {
    this.emitIntervalMs = options.emitIntervalMs ?? 16;
    this.smoothing = Math.max(0, Math.min(1, options.smoothing ?? emaDefault));
    this.compensateScreenOrientation = options.compensateScreenOrientation ?? true;
  }

  async enable(): Promise<boolean> {
    if (typeof window === 'undefined') return false;
    if (!window.isSecureContext) return false;
    const orientationRequest = (DeviceOrientationEvent as unknown as { requestPermission?: () => Promise<string> }).requestPermission;
    if (typeof orientationRequest === 'function') {
      const granted = await orientationRequest().then((p) => p === 'granted').catch(() => false);
      if (!granted) return false;
    }
    const motionRequest = (DeviceMotionEvent as unknown as { requestPermission?: () => Promise<string> }).requestPermission;
    if (typeof motionRequest === 'function') {
      const granted = await motionRequest().then((p) => p === 'granted').catch(() => false);
      if (!granted) return false;
    }
    this.supported = this.detectSupport();
    if (!this.supported) return false;
    this.start();
    return true;
  }

  private detectSupport(): boolean {
    if (typeof window === 'undefined') return false;
    const hasOrientation = typeof DeviceOrientationEvent !== 'undefined';
    const hasMotion = typeof DeviceMotionEvent !== 'undefined';
    const hasSensorApi = typeof (window as unknown as { Gyroscope?: unknown }).Gyroscope !== 'undefined' || typeof (window as unknown as { Accelerometer?: unknown }).Accelerometer !== 'undefined';
    return hasOrientation || hasMotion || hasSensorApi;
  }

  private start(): void {
    if (this.pollingTimer) return;
    this.attachGlobalListeners();
    this.pollingTimer = setInterval(() => this.flush(), this.emitIntervalMs);
  }

  private stop(): void {
    if (this.pollingTimer) {
      clearInterval(this.pollingTimer);
      this.pollingTimer = null;
    }
    this.detachGlobalListeners();
  }

  private attachGlobalListeners(): void {
    if (typeof window === 'undefined') return;

    const onDeviceOrientation = (event: DeviceOrientationEvent) => {
      if (event.alpha == null || event.beta == null || event.gamma == null) return;
      this.rawOrientation = { alpha: event.alpha, beta: event.beta, gamma: event.gamma };
      this.hasOrientationData = true;
      this.orientationDirty = true;
    };

    const onDeviceMotion = (event: DeviceMotionEvent) => {
      if (event.rotationRate == null && event.acceleration == null) return;

      if (event.rotationRate) {
        const rr = event.rotationRate;
        this.rawAngularVelocity = {
          x: degToRad(rr.beta ?? 0),
          y: degToRad(rr.gamma ?? 0),
          z: degToRad(rr.alpha ?? 0),
        };
      }
      if (event.acceleration) {
        this.rawAcceleration = {
          x: event.acceleration.x ?? 0,
          y: event.acceleration.y ?? 0,
          z: event.acceleration.z ?? 0,
        };
      } else {
        this.rawAcceleration = { x: 0, y: 0, z: 0 };
      }
      this.hasMotionData = true;
      this.motionDirty = true;
    };

    window.addEventListener('deviceorientation', onDeviceOrientation, true);
    window.addEventListener('devicemotion', onDeviceMotion, true);

    this._onDeviceOrientation = onDeviceOrientation;
    this._onDeviceMotion = onDeviceMotion;

    this.trySensorApi();
  }

  private _onDeviceOrientation: (event: DeviceOrientationEvent) => void = () => {};
  private _onDeviceMotion: (event: DeviceMotionEvent) => void = () => {};

  private detachGlobalListeners(): void {
    if (typeof window === 'undefined') return;
    window.removeEventListener('deviceorientation', this._onDeviceOrientation, true);
    window.removeEventListener('devicemotion', this._onDeviceMotion, true);
    this._onDeviceOrientation = () => {};
    this._onDeviceMotion = () => {};
    this.disposeSensorApi();
  }

  private trySensorApi(): void {
    if (typeof window === 'undefined') return;
    const namespace = window as unknown as Record<string, unknown>;

    const startSensor = (ctor: unknown): (() => void) | null => {
      if (typeof ctor !== 'function') return null;
      try {
        const sensor = new (ctor as new (options: { frequency?: number }) => {
          start: () => void;
          stop: () => void;
          addEventListener: (ev: string, cb: (e: unknown) => void) => void;
          removeEventListener: (ev: string, cb: (e: unknown) => void) => void;
        })({ frequency: 100 });
        const onReading = () => {
          this.hasMotionData = true;
        };
        sensor.addEventListener('reading', onReading);
        sensor.start();
        return () => {
          sensor.removeEventListener('reading', onReading);
          sensor.stop();
        };
      } catch {
        return null;
      }
    };

    this.sensorCleanup = (() => {
      const gyro = startSensor(namespace.Gyroscope);
      const accel = startSensor(namespace.Accelerometer);
      return () => {
        gyro?.();
        accel?.();
      };
    })();
  }

  private disposeSensorApi(): void {
    this.sensorCleanup?.();
    this.sensorCleanup = null;
  }

  private emptyReading(): MotionSensorReading {
    return {
      orientation: { x: 0, y: 0, z: 0, w: 1 },
      rawOrientation: { alpha: 0, beta: 0, gamma: 0 },
      angularVelocity: { x: 0, y: 0, z: 0 },
      acceleration: { x: 0, y: 0, z: 0 },
      available: false,
    };
  }

  private flush(): void {
    if (!this.hasOrientationData && !this.hasMotionData) return;

    const f = this.smoothing;

    if (this.orientationDirty) {
      const rad = rawToOrientation(this.rawOrientation);
      const screenAngleRad = this.compensateScreenOrientation ? degToRad(getScreenAngleDeg()) : 0;
      const quat = quatFromOrientation(rad.alpha, rad.beta, rad.gamma, screenAngleRad);
      if (this.orientationEMA == null) {
        this.orientationEMA = normalizeQuat(quat);
      } else {
        const oema = this.orientationEMA;
        const dot = oema.x * quat.x + oema.y * quat.y + oema.z * quat.z + oema.w * quat.w;
        const aligned = dot < 0
          ? { x: -quat.x, y: -quat.y, z: -quat.z, w: -quat.w }
          : quat;
        this.orientationEMA = normalizeQuat({
          x: smooth(aligned.x, oema.x, f),
          y: smooth(aligned.y, oema.y, f),
          z: smooth(aligned.z, oema.z, f),
          w: smooth(aligned.w, oema.w, f),
        });
      }
      this.orientationDirty = false;
    }

    if (this.motionDirty) {
      if (this.angularVelocityEMA == null) {
        this.angularVelocityEMA = { ...this.rawAngularVelocity };
      } else {
        const avema = this.angularVelocityEMA;
        this.angularVelocityEMA = {
          x: smooth(this.rawAngularVelocity.x, avema.x, f),
          y: smooth(this.rawAngularVelocity.y, avema.y, f),
          z: smooth(this.rawAngularVelocity.z, avema.z, f),
        };
      }

      if (this.accelerationEMA == null) {
        this.accelerationEMA = { ...this.rawAcceleration };
      } else {
        const aema = this.accelerationEMA;
        this.accelerationEMA = {
          x: smooth(this.rawAcceleration.x, aema.x, f),
          y: smooth(this.rawAcceleration.y, aema.y, f),
          z: smooth(this.rawAcceleration.z, aema.z, f),
        };
      }
      this.motionDirty = false;
    }

    const av = this.angularVelocityEMA ?? { x: 0, y: 0, z: 0 };
    const filteredAv = {
      x: applyDeadzone(av.x, ANGULAR_VELOCITY_DEADZONE_RAD_S),
      y: applyDeadzone(av.y, ANGULAR_VELOCITY_DEADZONE_RAD_S),
      z: applyDeadzone(av.z, ANGULAR_VELOCITY_DEADZONE_RAD_S),
    };

    const next: MotionSensorReading = {
      orientation: this.orientationEMA ?? { x: 0, y: 0, z: 0, w: 1 },
      rawOrientation: { ...this.rawOrientation },
      angularVelocity: filteredAv,
      acceleration: this.accelerationEMA ?? { x: 0, y: 0, z: 0 },
      available: true,
    };

    this.latestReading = next;
    for (const listener of this.listeners) {
      listener(next);
    }
  }

  subscribe(listener: (reading: MotionSensorReading) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  getReading(): MotionSensorReading | null {
    return this.latestReading;
  }

  isSupported(): boolean {
    return this.supported;
  }

  destroy(): void {
    this.stop();
    this.listeners.clear();
    this.latestReading = null;
    this.orientationEMA = null;
    this.angularVelocityEMA = null;
    this.accelerationEMA = null;
    this.rawOrientation = { alpha: 0, beta: 0, gamma: 0 };
    this.rawAngularVelocity = { x: 0, y: 0, z: 0 };
    this.rawAcceleration = { x: 0, y: 0, z: 0 };
    this.hasOrientationData = false;
    this.hasMotionData = false;
    this.orientationDirty = false;
    this.motionDirty = false;
    this.supported = false;
  }
}
