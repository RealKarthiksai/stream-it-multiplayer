const emaDefault = 0.32;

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
}

function degToRad(deg: number): number {
  return (deg * Math.PI) / 180;
}

function rawToOrientation(raw: { alpha: number; beta: number; gamma: number }): { alpha: number; beta: number; gamma: number } {
  return {
    alpha: degToRad(raw.alpha),
    beta: degToRad(raw.beta),
    gamma: degToRad(raw.gamma),
  };
}

function quatFromOrientation(alpha: number, beta: number, gamma: number): { x: number; y: number; z: number; w: number } {
  const ca = Math.cos(alpha * 0.5);
  const sa = Math.sin(alpha * 0.5);
  const cb = Math.cos(beta * 0.5);
  const sb = Math.sin(beta * 0.5);
  const cg = Math.cos(gamma * 0.5);
  const sg = Math.sin(gamma * 0.5);

  return {
    x: sa * cb * cg - ca * sb * sg,
    y: ca * sb * cg + sa * cb * sg,
    z: ca * cb * sg - sa * sb * cg,
    w: ca * cb * cg + sa * sb * sg,
  };
}

function smooth(reported: number, previous: number, factor: number): number {
  return previous + (reported - previous) * factor;
}

export class MotionController {
  private readonly emitIntervalMs: number;
  private readonly smoothing: number;
  private orientationEMA: { x: number; y: number; z: number; w: number } | null = null;
  private angularVelocityEMA: { x: number; y: number; z: number } | null = null;
  private accelerationEMA: { x: number; y: number; z: number } | null = null;
  private rawOrientation: { alpha: number; beta: number; gamma: number } = { alpha: 0, beta: 0, gamma: 0 };
  private latestReading: MotionSensorReading | null = null;
  private supported = false;
  private pollingTimer: ReturnType<typeof setInterval> | null = null;
  private listeners: Set<(reading: MotionSensorReading) => void> = new Set();
  private sensorCleanup: (() => void) | null = null;

  constructor(options: MotionControllerOptions = {}) {
    this.emitIntervalMs = options.emitIntervalMs ?? 16;
    this.smoothing = Math.max(0, Math.min(1, options.smoothing ?? emaDefault));
  }

  async enable(): Promise<boolean> {
    if (typeof window === 'undefined') return false;
    if (!window.isSecureContext) return false;
    if (typeof (DeviceOrientationEvent as unknown as { requestPermission?: () => Promise<string> }).requestPermission === 'function') {
      const method = (DeviceOrientationEvent as unknown as { requestPermission: () => Promise<string> }).requestPermission;
      const granted = await method().then((p) => p === 'granted').catch(() => false);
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
      this.latestReading = this.latestReading ?? this.emptyReading();
      this.latestReading.rawOrientation = this.rawOrientation;
      this.latestReading.available = true;
    };

    const onDeviceMotion = (event: DeviceMotionEvent) => {
      if (event.rotationRate == null && event.acceleration == null && event.accelerationIncludingGravity == null) return;
      this.latestReading = this.latestReading ?? this.emptyReading();
      this.latestReading.available = true;

      if (event.rotationRate) {
        const rr = event.rotationRate;
        this.latestReading.angularVelocity = {
          x: rr.alpha ?? 0,
          y: rr.beta ?? 0,
          z: rr.gamma ?? 0,
        };
      }
      const accelSource = event.acceleration ?? event.accelerationIncludingGravity;
      if (accelSource) {
        this.latestReading.acceleration = {
          x: accelSource.x ?? 0,
          y: accelSource.y ?? 0,
          z: accelSource.z ?? 0,
        };
      }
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
        sensor.addEventListener('reading', () => {
          this.latestReading = this.latestReading ?? this.emptyReading();
          this.latestReading.available = true;
        });
        sensor.start();
        return () => {
          sensor.removeEventListener('reading', () => {});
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
    if (!this.latestReading) return;
    const src = this.latestReading;
    if (!src.available) return;

    const quat = quatFromOrientation(src.rawOrientation.alpha, src.rawOrientation.beta, src.rawOrientation.gamma);
    if (this.orientationEMA == null) {
      this.orientationEMA = { ...quat };
      this.angularVelocityEMA = { ...src.angularVelocity };
      this.accelerationEMA = { ...src.acceleration };
    } else {
      const f = this.smoothing;
      const oema = this.orientationEMA;
      const avema = this.angularVelocityEMA;
      const aema = this.accelerationEMA;
      if (oema && avema && aema) {
        this.orientationEMA = {
          x: smooth(quat.x, oema.x, f),
          y: smooth(quat.y, oema.y, f),
          z: smooth(quat.z, oema.z, f),
          w: smooth(quat.w, oema.w, f),
        };
        this.angularVelocityEMA = {
          x: smooth(src.angularVelocity.x, avema.x, f),
          y: smooth(src.angularVelocity.y, avema.y, f),
          z: smooth(src.angularVelocity.z, avema.z, f),
        };
        this.accelerationEMA = {
          x: smooth(src.acceleration.x, aema.x, f),
          y: smooth(src.acceleration.y, aema.y, f),
          z: smooth(src.acceleration.z, aema.z, f),
        };
      }
    }

    const next: MotionSensorReading = {
      orientation: this.orientationEMA ?? { x: 0, y: 0, z: 0, w: 1 },
      rawOrientation: { ...src.rawOrientation },
      angularVelocity: this.angularVelocityEMA ?? { x: 0, y: 0, z: 0 },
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
    this.supported = false;
  }
}
