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
  setScreenAngleDeg: (angleDeg: number) => void;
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
  const socketRef = useRef(socket);
  socketRef.current = socket;
  const roomCodeRef = useRef(roomCode);
  roomCodeRef.current = roomCode;
  const rttMsRef = useRef(state.rttMs);
  rttMsRef.current = state.rttMs;
  const unmountedRef = useRef(false);

  const enable = useCallback(async () => {
    if (controllerRef.current) {
      controllerRef.current.destroy();
      controllerRef.current = null;
    }

    const controller = new MotionController({
      emitIntervalMs: 16,
      smoothing: 0.32,
      compensateScreenOrientation: false,
    });
    controllerRef.current = controller;

    const ok = await controller.enable();
    if (unmountedRef.current) {
      controller.destroy();
      if (controllerRef.current === controller) {
        controllerRef.current = null;
      }
      return false;
    }
    if (!ok) {
      controller.destroy();
      if (controllerRef.current === controller) {
        controllerRef.current = null;
      }
      const nextPerm = typeof window !== 'undefined' && !window.isSecureContext ? 'none' : 'denied';
      permissionRef.current = nextPerm;
      setState((s) => ({ ...s, ready: false, enabled: false, permissionStatus: nextPerm }));
      return false;
    }

    permissionRef.current = 'granted';
    setState((s) => ({ ...s, ready: true, enabled: true, permissionStatus: 'granted' }));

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
        timestamp: now,
        latencyMs: rttMsRef.current ?? 0,
      };
      setState((s) => ({ ...s, reading, packet, calibrated: calibrationRef.current.isCalibrated(), gesture }));
      const activeSocket = socketRef.current;
      const activeRoomCode = roomCodeRef.current;
      if (activeSocket && activeRoomCode && now - lastEmitAtRef.current >= 14) {
        lastEmitAtRef.current = now;
        // Emit with roomCode as the schema requires it
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        activeSocket.emit('player:motion', { roomCode: activeRoomCode, ...packet } as any);
      }
    });

    return true;
  }, []);

  useEffect(() => {
    unmountedRef.current = false;
    if (typeof window !== 'undefined') {
      if (!window.isSecureContext) {
        permissionRef.current = 'none';
        setState((s) => ({ ...s, permissionStatus: 'none' }));
      } else {
        const orientationReq = (DeviceOrientationEvent as unknown as { requestPermission?: () => Promise<string> }).requestPermission;
        const motionReq = (DeviceMotionEvent as unknown as { requestPermission?: () => Promise<string> }).requestPermission;
        const requiresGesture = typeof orientationReq === 'function' || typeof motionReq === 'function';
        if (!requiresGesture) {
          permissionRef.current = 'granted';
          setState((s) => ({ ...s, permissionStatus: 'granted' }));
          void enable();
        } else {
          permissionRef.current = 'unknown';
          setState((s) => ({ ...s, permissionStatus: 'unknown' }));
        }
      }
    }

    return () => {
      unmountedRef.current = true;
      if (controllerRef.current) {
        controllerRef.current.destroy();
        controllerRef.current = null;
      }
    };
  }, [enable]);

  const calibrate = useCallback(() => {
    const controller = controllerRef.current;
    if (!controller) return;
    const reading = controller.getReading();
    if (!reading) return;
    calibrationRef.current.captureNeutral(reading);
    setState((s) => ({ ...s, calibrated: true }));
  }, []);

  const reset = useCallback(() => {
    if (controllerRef.current) {
      controllerRef.current.destroy();
      controllerRef.current = null;
    }
    calibrationRef.current.reset();
    gestureRef.current.reset();
    setState((s) => ({
      ...s,
      ready: false,
      enabled: false,
      calibrated: false,
      reading: null,
      packet: null,
      gesture: 'none',
    }));
  }, []);

  const setScreenAngleDeg = useCallback((angleDeg: number) => {
    calibrationRef.current.setScreenAngleDeg(angleDeg);
  }, []);

  return {
    ...state,
    enable,
    calibrate,
    reset,
    setScreenAngleDeg,
  };
}
