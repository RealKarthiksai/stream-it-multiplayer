import { useCallback, useEffect, useRef, useState } from 'react';

export interface TlsStatusInfo {
  httpsEnabled: boolean;
  httpPort: number;
  httpsPort: number | null;
  defaultProtocol: 'http' | 'https';
  primaryIp: string | null;
  caFingerprint256: string | null;
  caDownloadPath: string | null;
  trustPath: string;
}

interface DeviceMotionConstructorWithPermission {
  requestPermission?: () => Promise<'granted' | 'denied'>;
}

interface UseGyroMotionOptions {
  disabled: boolean;
  touchStickActive: boolean;
  onVectorChange: (dx: number, dy: number) => void;
  onShakeAction?: () => void;
}

export interface UseGyroMotionResult {
  isSecureContext: boolean;
  supported: boolean;
  enabled: boolean;
  shakeEnabled: boolean;
  permissionState: 'idle' | 'granted' | 'denied' | 'blocked-http' | 'unsupported';
  errorText: string | null;
  tiltVector: { dx: number; dy: number };
  toggleGyro: () => Promise<void>;
  toggleShake: () => void;
  calibrateZero: () => void;
  disableGyro: () => void;
}

const DEADZONE_DEG = 4.5;
const MAX_TILT_DEG = 26;
const SMOOTHING_ALPHA = 0.38;
const SHAKE_THRESHOLD_MPS2 = 17.5;
const SHAKE_COOLDOWN_MS = 480;

function normalizeTiltAxis(deltaDeg: number): number {
  const abs = Math.abs(deltaDeg);
  if (abs <= DEADZONE_DEG) return 0;
  const clamped = Math.min(abs - DEADZONE_DEG, MAX_TILT_DEG - DEADZONE_DEG);
  const normalized = clamped / (MAX_TILT_DEG - DEADZONE_DEG);
  return deltaDeg >= 0 ? normalized : -normalized;
}

/**
 * Manages secure-context smartphone gyro steering (DeviceOrientationEvent) and
 * shake-to-dash gestures (DeviceMotionEvent) with zero calibration and safe cleanup.
 */
export function useGyroMotion({
  disabled,
  touchStickActive,
  onVectorChange,
  onShakeAction,
}: UseGyroMotionOptions): UseGyroMotionResult {
  const isSecureContext =
    typeof window !== 'undefined' ? Boolean(window.isSecureContext) : false;
  const supported =
    typeof window !== 'undefined' &&
    ('DeviceOrientationEvent' in window || 'DeviceMotionEvent' in window);

  const [enabled, setEnabled] = useState(false);
  const [shakeEnabled, setShakeEnabled] = useState(true);
  const [permissionState, setPermissionState] = useState<UseGyroMotionResult['permissionState']>(
    !isSecureContext ? 'blocked-http' : supported ? 'idle' : 'unsupported'
  );
  const [errorText, setErrorText] = useState<string | null>(null);
  const [tiltVector, setTiltVector] = useState<{ dx: number; dy: number }>({ dx: 0, dy: 0 });

  const zeroRef = useRef<{ beta: number; gamma: number } | null>(null);
  const smoothRef = useRef<{ dx: number; dy: number }>({ dx: 0, dy: 0 });
  const lastShakeAtRef = useRef(0);
  const touchStickActiveRef = useRef(touchStickActive);
  touchStickActiveRef.current = touchStickActive;

  const disableGyro = useCallback(() => {
    setEnabled(false);
    zeroRef.current = null;
    smoothRef.current = { dx: 0, dy: 0 };
    setTiltVector({ dx: 0, dy: 0 });
    onVectorChange(0, 0);
  }, [onVectorChange]);

  const calibrateZero = useCallback(() => {
    zeroRef.current = null;
    smoothRef.current = { dx: 0, dy: 0 };
    setTiltVector({ dx: 0, dy: 0 });
  }, []);

  const toggleShake = useCallback(() => {
    setShakeEnabled((prev) => !prev);
  }, []);

  const toggleGyro = useCallback(async () => {
    if (disabled) return;
    if (enabled) {
      disableGyro();
      return;
    }

    if (!window.isSecureContext) {
      setPermissionState('blocked-http');
      setErrorText(
        'Gyro & DeviceMotion are blocked on plain http://. Open the HTTPS controller link below.'
      );
      return;
    }

    if (!('DeviceOrientationEvent' in window) && !('DeviceMotionEvent' in window)) {
      setPermissionState('unsupported');
      setErrorText('This browser does not expose DeviceMotion / DeviceOrientation sensors.');
      return;
    }

    try {
      const orientationCtor = window.DeviceOrientationEvent as unknown as
        | DeviceMotionConstructorWithPermission
        | undefined;
      const motionCtor = window.DeviceMotionEvent as unknown as
        | DeviceMotionConstructorWithPermission
        | undefined;

      if (typeof orientationCtor?.requestPermission === 'function') {
        const res = await orientationCtor.requestPermission();
        if (res !== 'granted') {
          setPermissionState('denied');
          setErrorText('Motion sensor permission was denied in Safari.');
          return;
        }
      }

      if (typeof motionCtor?.requestPermission === 'function') {
        const res = await motionCtor.requestPermission();
        if (res !== 'granted') {
          setPermissionState('denied');
          setErrorText('Accelerometer / DeviceMotion permission was denied in Safari.');
          return;
        }
      }

      setPermissionState('granted');
      setErrorText(null);
      zeroRef.current = null;
      smoothRef.current = { dx: 0, dy: 0 };
      setEnabled(true);
    } catch (err) {
      setPermissionState('denied');
      setErrorText(err instanceof Error ? err.message : 'Unable to enable motion sensors.');
    }
  }, [disableGyro, disabled, enabled]);

  useEffect(() => {
    if (disabled && enabled) {
      disableGyro();
    }
  }, [disableGyro, disabled, enabled]);

  useEffect(() => {
    if (!enabled) return;

    const handleOrientation = (e: DeviceOrientationEvent) => {
      if (typeof e.beta !== 'number' || typeof e.gamma !== 'number') return;
      if (!zeroRef.current) {
        zeroRef.current = { beta: e.beta, gamma: e.gamma };
      }

      let dBeta = e.beta - zeroRef.current.beta;
      if (dBeta > 180) dBeta -= 360;
      if (dBeta < -180) dBeta += 360;
      let dGamma = e.gamma - zeroRef.current.gamma;
      if (dGamma > 90) dGamma -= 180;
      if (dGamma < -90) dGamma += 180;

      const screenAngleDeg =
        window.screen?.orientation?.angle ??
        (window as unknown as { orientation?: number }).orientation ??
        0;
      const screenAngleRad = (screenAngleDeg * Math.PI) / 180;
      const cos = Math.cos(screenAngleRad);
      const sin = Math.sin(screenAngleRad);
      const tiltX = dGamma * cos + dBeta * sin;
      const tiltY = -dGamma * sin + dBeta * cos;

      const rawDx = normalizeTiltAxis(tiltX);
      const rawDy = normalizeTiltAxis(tiltY);

      const nextDx =
        smoothRef.current.dx + (rawDx - smoothRef.current.dx) * SMOOTHING_ALPHA;
      const nextDy =
        smoothRef.current.dy + (rawDy - smoothRef.current.dy) * SMOOTHING_ALPHA;

      const mag = Math.hypot(nextDx, nextDy);
      const clampedDx = mag > 1 ? nextDx / mag : Math.abs(nextDx) < 0.02 ? 0 : nextDx;
      const clampedDy = mag > 1 ? nextDy / mag : Math.abs(nextDy) < 0.02 ? 0 : nextDy;

      smoothRef.current = { dx: clampedDx, dy: clampedDy };
      setTiltVector({ dx: clampedDx, dy: clampedDy });

      if (!touchStickActiveRef.current) {
        onVectorChange(clampedDx, clampedDy);
      }
    };

    const handleMotion = (e: DeviceMotionEvent) => {
      if (!shakeEnabled || !onShakeAction) return;
      const lin = e.acceleration;
      let peakMps2 = 0;
      if (lin && typeof lin.x === 'number' && typeof lin.y === 'number' && typeof lin.z === 'number') {
        peakMps2 = Math.hypot(lin.x, lin.y, lin.z);
      } else if (
        e.accelerationIncludingGravity &&
        typeof e.accelerationIncludingGravity.x === 'number' &&
        typeof e.accelerationIncludingGravity.y === 'number' &&
        typeof e.accelerationIncludingGravity.z === 'number'
      ) {
        const total = Math.hypot(
          e.accelerationIncludingGravity.x,
          e.accelerationIncludingGravity.y,
          e.accelerationIncludingGravity.z
        );
        peakMps2 = Math.abs(total - 9.81);
      }

      const now = performance.now();
      if (peakMps2 >= SHAKE_THRESHOLD_MPS2 && now - lastShakeAtRef.current >= SHAKE_COOLDOWN_MS) {
        lastShakeAtRef.current = now;
        onShakeAction();
      }
    };

    const handleVisibility = () => {
      if (document.hidden) disableGyro();
    };

    const handleOrientationChange = () => {
      zeroRef.current = null;
      smoothRef.current = { dx: 0, dy: 0 };
    };

    window.addEventListener('deviceorientation', handleOrientation);
    window.addEventListener('devicemotion', handleMotion);
    window.addEventListener('orientationchange', handleOrientationChange);
    window.screen?.orientation?.addEventListener?.('change', handleOrientationChange);
    window.addEventListener('pagehide', disableGyro);
    document.addEventListener('visibilitychange', handleVisibility);

    return () => {
      window.removeEventListener('deviceorientation', handleOrientation);
      window.removeEventListener('devicemotion', handleMotion);
      window.removeEventListener('orientationchange', handleOrientationChange);
      window.screen?.orientation?.removeEventListener?.('change', handleOrientationChange);
      window.removeEventListener('pagehide', disableGyro);
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, [disableGyro, enabled, onShakeAction, onVectorChange, shakeEnabled]);

  return {
    isSecureContext,
    supported,
    enabled,
    shakeEnabled,
    permissionState,
    errorText,
    tiltVector,
    toggleGyro,
    toggleShake,
    calibrateZero,
    disableGyro,
  };
}
