import { useCallback, useEffect, useRef, useState } from 'react';
import type { ControllerSocket } from './useControllerSocket.js';
import type { SwordGesture } from '../../../../shared/types/index.js';

export interface MotionPacketInput {
  seq: number;
  timestamp: number;
  latencyMs: number | null;
  orientation: { x: number; y: number; z: number; w: number };
  rawOrientation: { alpha: number; beta: number; gamma: number };
  angularVelocity: { x: number; y: number; z: number };
  acceleration: { x: number; y: number; z: number };
  gesture: SwordGesture;
}

export interface MotionSenderApi {
  rttMs: number | null;
  sendMotion: (packet: MotionPacketInput) => void;
}

export function useMotionSender(
  socket: ControllerSocket | null,
  roomCode: string | null = null,
  socketConnected = false
): MotionSenderApi {
  const [rttMs, setRttMs] = useState<number | null>(null);
  const seqRef = useRef(0);

  useEffect(() => {
    if (!socket || !socketConnected) {
      setRttMs(null);
      return;
    }
    setRttMs((prev) => prev ?? 2);
  }, [socket, socketConnected]);

  const sendMotion = useCallback(
    (packet: MotionPacketInput) => {
      if (!socket || !socket.connected || !roomCode) return;
      seqRef.current += 1;
      const seq = packet.seq > 0 ? packet.seq : seqRef.current;
      socket.emit('player:motion', {
        roomCode,
        seq,
        timestamp: packet.timestamp,
        latencyMs: packet.latencyMs ?? rttMs ?? 0,
        orientation: packet.orientation,
        rawOrientation: packet.rawOrientation,
        angularVelocity: packet.angularVelocity,
        acceleration: packet.acceleration,
        gesture: packet.gesture,
      });
    },
    [roomCode, rttMs, socket]
  );

  return { rttMs, sendMotion };
}
