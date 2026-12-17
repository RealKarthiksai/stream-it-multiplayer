import { useCallback, useEffect, useRef, useState } from 'react';
import {
  MotionController,
  MotionCalibration,
  GestureRecognizer,
  type MotionSensorReading,
} from '../motion/index.js';
import type { MotionPacket } from '../../../../shared/types/index.js';
import type { ControllerSocket } from './useControllerSocket.js';
export interface UseMotionControllerState {
  ready: boolean;
  enabled: boolean;
  calibrated: boolean;
  reading: MotionSensorReading | null;
  packet: MotionPacket | null;
  permissionStatus: 'none' | 'granted' | 'denied' | 'unknown';
  rttMs: number | null;
  gesture: 'none' | 'slash-left' | 'slash-right' | 'slash-up' | 'slash-down' | 'thrust' | 'guard';
}

export function useMotionController(
  socket: ControllerSocket | null,
  roomCode: string | null
): UseMotionControllerState & {
  enable: () => Promise<boolean>;
  calibrate: () => void;
  reset: () => void;
} {
  const [state, setState] = useState<UseMotionControllerState>({
    ready: false,
    enabled: false,
    calibrated: false,
    reading: null,
    packet: null,
    permissionStatus: 'unknown',
    rttMs: null,
    gesture: 'none',
  });

  const controllerRef = useRef<MotionController | null>(null);
  const calibrationRef = useRef(new MotionCalibration());
  const gestureRef = useRef(new GestureRecognizer());
  const permissionRef = useRef<'none' | 'granted' | 'denied' | 'unknown'>('unknown');
  const packetSeqRef = useRef(0);
  const lastEmitAtRef = useRef(0);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    if (!window.isSecureContext) {
      permissionRef.current = 'none';
      setState((s) => ({ ...s, permissionStatus: 'none' }));
      return;
    }
    const method = (DeviceOrientationEvent as unknown as { requestPermission?: () => Promise<string> }).requestPermission;
    if (typeof method !== 'function') {
      permissionRef.current = 'granted';
      setState((s) => ({ ...s, permissionStatus: 'granted' }));
      return;
    }
    method()
      .then((p) => {
        if (p === 'granted') {
          permissionRef.current = 'granted';
        } else {
          permissionRef.current = 'denied';
        }
        setState((s) => ({ ...s, permissionStatus: permissionRef.current }));
      })
      .catch(() => {
        permissionRef.current = 'denied';
        setState((s) => ({ ...s, permissionStatus: 'denied' }));
      });
  }, []);

  const enable = useCallback(async () => {
    const controller = new MotionController({ emitIntervalMs: 16, smoothing: 0.32 });
    controllerRef.current = controller;

    const ok = await controller.enable();
    if (!ok) {
      setState((s) => ({ ...s, ready: false, enabled: false }));
      return false;
    }
    setState((s) => ({ ...s, ready: true, enabled: true }));

    controller.subscribe((reading) => {
      const calibrated = calibrationRef.current.apply(reading);
      const now = Date.now();
      const gesture = gestureRef.current.update(now, {
        orientation: calibrated.orientation,
        angularVelocity: calibrated.angularVelocity,
        acceleration: calibrated.acceleration,
      });
      calibrated.gesture = gesture as 'none' | 'slash-left' | 'slash-right' | 'slash-up' | 'slash-down' | 'thrust' | 'guard';
      const packet: MotionPacket = {
      seq: packetSeqRef.current++,
      orientation: calibrated.orientation,
      rawOrientation: calibrated.rawOrientation,
      angularVelocity: calibrated.angularVelocity,
      acceleration: calibrated.acceleration,
      gesture: calibrated.gesture,
      timestamp: Date.now(),
      latencyMs: state.rttMs ?? 0,
    };
      setState((s) => ({ ...s, reading, packet, calibrated: calibrationRef.current.isCalibrated(), gesture }));
      if (socket && roomCode && now - lastEmitAtRef.current > 16) {
        lastEmitAtRef.current = now;
        // Emit with roomCode as the schema requires it
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        socket.emit('player:motion', { roomCode, ...packet } as any);
      }
    });

    return true;
  }, [socket, roomCode, state.rttMs]);

  const calibrate = useCallback(() => {
    const controller = controllerRef.current;
    if (!controller) return;
    const reading = controller.getReading();
    if (!reading) return;
    calibrationRef.current.captureNeutral(reading);
    setState((s) => ({ ...s, calibrated: true }));
  }, []);

  const reset = useCallback(() => {
    calibrationRef.current.reset();
    gestureRef.current.reset();
    setState((s) => ({ ...s, calibrated: false, gesture: 'none' }));
  }, []);

  return {
    ...state,
    enable,
    calibrate,
    reset,
  };
}
