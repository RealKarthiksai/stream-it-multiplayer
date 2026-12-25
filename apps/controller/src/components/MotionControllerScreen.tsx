import { useCallback, useEffect, useRef, useState } from 'react';
import type React from 'react';
import { motion } from 'motion/react';
import { useMotionController } from '../hooks/useMotionController.js';
import type { MotionSensorReading } from '../motion/index.js';
import type { MotionPacket } from '../../../../shared/types/index.js';
import type { ControllerSocket } from '../hooks/useControllerSocket.js';

function fmtQuat(q: { x: number; y: number; z: number; w: number }) {
  return `${q.x.toFixed(3)}, ${q.y.toFixed(3)}, ${q.z.toFixed(3)}, ${q.w.toFixed(3)}`;
}

function fmtVec(v: { x: number; y: number; z: number }) {
  return `${v.x.toFixed(2)}, ${v.y.toFixed(2)}, ${v.z.toFixed(2)}`;
}

function fmtOrientation(o: { alpha: number; beta: number; gamma: number }) {
  return `${ov(o.alpha)}, ${ov(o.beta)}, ${ov(o.gamma)}`;
}

function ov(v: number) {
  return v.toFixed(1);
}

const GESTURE_LABELS: Record<string, string> = {
  'none': 'NONE',
  'slash-left': 'SLASH LEFT',
  'slash-right': 'SLASH RIGHT',
  'slash-up': 'SLASH UP',
  'slash-down': 'SLASH DOWN',
  'thrust': 'THRUST',
  'guard': 'GUARD',
};

type LocalMotionProps = {
  socket: ControllerSocket | null;
  roomCode: string;
  playerName?: string;
  playerColor: string;
  onAttack: (seq: number) => void;
  onGuard: (seq: number) => void;
  onLeave: () => void;
};

export function MotionControllerScreen({
  socket,
  roomCode,
  playerName,
  playerColor,
  onAttack,
  onGuard,
  onLeave,
}: LocalMotionProps) {
  const motion = useMotionController(socket, roomCode);
  const [hudReading, setHudReading] = useState<MotionSensorReading | null>(null);
  const [hudPacket, setHudPacket] = useState<MotionPacket | null>(null);
  const [fallbackGesture, setFallbackGesture] = useState<MotionPacket['gesture'] | null>(null);
  const seqRef = useRef(0);

  useEffect(() => {
    if (!motion.reading) return;
    setHudReading(motion.reading);
  }, [motion.reading]);

  useEffect(() => {
    if (!motion.packet) return;
    setHudPacket(motion.packet);
    setFallbackGesture(null);
  }, [motion.packet]);

  const emitAttack = useCallback(() => {
    if (!socket?.connected) return;
    seqRef.current += 1;
    setFallbackGesture('slash-down');
    setHudPacket((prev) => ({
      seq: seqRef.current,
      timestamp: Date.now(),
      latencyMs: motion.rttMs ?? 0,
      orientation: prev?.orientation ?? { x: 0, y: 0, z: 0, w: 1 },
      rawOrientation: prev?.rawOrientation ?? { alpha: 0, beta: 0, gamma: 0 },
      angularVelocity: prev?.angularVelocity ?? { x: 0, y: 0, z: 0 },
      acceleration: prev?.acceleration ?? { x: 0, y: 0, z: 0 },
      gesture: 'slash-down',
    }));
    onAttack(seqRef.current);
  }, [motion.rttMs, onAttack, socket]);

  const emitGuard = useCallback(() => {
    if (!socket?.connected) return;
    seqRef.current += 1;
    setFallbackGesture('guard');
    setHudPacket((prev) => ({
      seq: seqRef.current,
      timestamp: Date.now(),
      latencyMs: motion.rttMs ?? 0,
      orientation: prev?.orientation ?? { x: 0, y: 0, z: 0, w: 1 },
      rawOrientation: prev?.rawOrientation ?? { alpha: 0, beta: 0, gamma: 0 },
      angularVelocity: prev?.angularVelocity ?? { x: 0, y: 0, z: 0 },
      acceleration: prev?.acceleration ?? { x: 0, y: 0, z: 0 },
      gesture: 'guard',
    }));
    onGuard(seqRef.current);
  }, [motion.rttMs, onGuard, socket]);

  // Hold GUARD to keep sending guard packets so the host keeps the guard active.
  const guardHoldRef = useRef<number | null>(null);
  const stopGuardHold = useCallback(() => {
    if (guardHoldRef.current !== null) {
      window.clearInterval(guardHoldRef.current);
      guardHoldRef.current = null;
    }
  }, []);
  const startGuardHold = useCallback(
    (e: React.PointerEvent<HTMLButtonElement>) => {
      if (!socket?.connected) return;
      e.preventDefault();
      stopGuardHold();
      emitGuard();
      guardHoldRef.current = window.setInterval(emitGuard, 450);
    },
    [emitGuard, socket, stopGuardHold]
  );
  useEffect(() => stopGuardHold, [stopGuardHold]);

  const activeGesture = fallbackGesture ?? motion.gesture ?? 'none';

  const gestureClass = (): string => {
    if (activeGesture === 'guard') return 'motion-hud-guard';
    if (activeGesture !== 'none') return 'motion-hud-gesture';
    return '';
  };

  const connectionLabel = (): string => {
    if (!socket) return 'NOT CONNECTED';
    if (!socket.connected) return 'DISCONNECTED';
    return motion.ready ? 'MOTION LIVE' : 'AWAITING SENSOR';
  };

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const syncScreenAngle = () => {
      const angle =
        window.screen?.orientation?.angle ??
        (window as unknown as { orientation?: number }).orientation ??
        0;
      motion.setScreenAngleDeg(angle);
    };
    syncScreenAngle();
    window.addEventListener('orientationchange', syncScreenAngle);
    window.screen?.orientation?.addEventListener?.('change', syncScreenAngle);
    return () => {
      window.removeEventListener('orientationchange', syncScreenAngle);
      window.screen?.orientation?.removeEventListener?.('change', syncScreenAngle);
    };
  }, [motion.setScreenAngleDeg]);

  const requestPermission = useCallback(async () => {
    await motion.enable();
  }, [motion.enable]);

  const permissionButton = (): React.ReactNode => {
    if (motion.permissionStatus === 'granted' && motion.enabled) return null;
    if (motion.permissionStatus === 'denied') {
      return (
        <div className="motion-permission-denied">
          <p>Motion permission denied.</p>
          <button type="button" className="motion-btn motion-btn-secondary" onClick={() => window.location.reload()}>
            RETRY AFTER SETTINGS
          </button>
        </div>
      );
    }
    const label =
      motion.permissionStatus === 'none'
        ? 'MOTION UNAVAILABLE'
        : motion.permissionStatus === 'granted'
          ? 'ENABLE MOTION'
          : 'REQUEST MOTION PERMISSION';
    return (
      <button
        type="button"
        className="motion-btn motion-btn-primary"
        disabled={motion.permissionStatus === 'none'}
        onClick={requestPermission}
      >
        {label}
      </button>
    );
  };

  const rawOrientation = hudReading?.rawOrientation;
  const rawAlpha = rawOrientation ? fmtOrientation(rawOrientation).split(',')[0]?.trim() ?? '—' : '—';
  const rawBeta = rawOrientation ? fmtOrientation(rawOrientation).split(',')[1]?.trim() ?? '—' : '—';
  const rawGamma = rawOrientation ? fmtOrientation(rawOrientation).split(',')[2]?.trim() ?? '—' : '—';

  const orientation = hudPacket?.orientation;
  const quatStr = orientation ? fmtQuat(orientation) : '—';

  const angularVelocity = hudReading?.angularVelocity;
  const avStr = angularVelocity ? fmtVec(angularVelocity) : '—';

  const acceleration = hudReading?.acceleration;
  const accelStr = acceleration ? fmtVec(acceleration) : '—';

  return (
    <div className="motion-shell" data-screen="motion-sword">
      <div className="motion-card" data-testid="motion-screen">
        <div className="motion-top">
          <div className="motion-id">
            <span className="motion-pawn" style={{ backgroundColor: playerColor }} />
            <span className="motion-name" data-testid="motion-player-name">{playerName ?? 'PLAYER'}</span>
          </div>
          <div className="motion-status" data-testid="motion-status">
            <span className={`motion-status-dot ${socket && socket.connected && motion.ready ? 'live' : ''}`} />
            {connectionLabel()}
            {socket && socket.connected && motion.rttMs != null ? ` • ${motion.rttMs}ms RTT` : ''}
          </div>
          <button type="button" className="motion-btn motion-btn-ghost" onClick={onLeave} data-testid="motion-leave-btn">
            LEAVE
          </button>
        </div>

        <div className="motion-permission-row" data-testid="motion-permission-area">
          {permissionButton()}
        </div>

        <div className="motion-calibration-row">
          <button
            type="button"
            className="motion-btn motion-btn-secondary"
            disabled={!motion.ready || !motion.enabled}
            onClick={() => motion.calibrate()}
            data-testid="motion-calibrate-btn"
          >
            CALIBRATE
          </button>
          <button
            type="button"
            className="motion-btn motion-btn-ghost"
            disabled={!motion.ready}
            onClick={() => motion.reset()}
            data-testid="motion-reset-btn"
          >
            RESET
          </button>
          <span className="motion-calib-state" data-testid="motion-calib-state">
            {motion.calibrated ? 'CALIBRATED' : 'NOT CALIBRATED'}
          </span>
        </div>

        <div className="motion-actions" data-testid="motion-actions">
          <button
            type="button"
            className="motion-btn motion-btn-attack"
            disabled={!socket?.connected}
            onClick={emitAttack}
            onContextMenu={(e) => e.preventDefault()}
            data-testid="motion-attack-btn"
          >
            <span className="motion-glyph">⚔</span>
            <span className="motion-label">ATTACK</span>
          </button>
          <button
            type="button"
            className="motion-btn motion-btn-guard"
            disabled={!socket?.connected}
            onClick={emitGuard}
            onPointerDown={startGuardHold}
            onPointerUp={stopGuardHold}
            onPointerLeave={stopGuardHold}
            onPointerCancel={stopGuardHold}
            onContextMenu={(e) => e.preventDefault()}
            data-testid="motion-guard-btn"
          >
            <span className="motion-glyph">🛡</span>
            <span className="motion-label">GUARD</span>
          </button>
        </div>

        <div className={`motion-hud ${gestureClass()}`} data-testid="motion-hud">
          <div className="motion-hud-row">
            <span className="motion-hud-label">GESTURE</span>
            <span className="motion-hud-value" data-testid="motion-gesture">
              {GESTURE_LABELS[activeGesture]}
            </span>
          </div>

          <div className="motion-hud-row">
            <span className="motion-hud-label">SENSOR</span>
            <span className="motion-hud-value" data-testid="motion-sensor">
              {motion.reading?.available ? 'AVAILABLE' : 'UNAVAILABLE'}
            </span>
          </div>

          <div className="motion-hud-row">
            <span className="motion-hud-label">LATENCY</span>
            <span className="motion-hud-value" data-testid="motion-latency">
              {motion.rttMs != null ? `${motion.rttMs} ms` : '—'}
            </span>
          </div>

          <div className="motion-hud-section">
            <div className="motion-hud-section-label">RAW ORIENTATION (deg)</div>
            <div className="motion-hud-row">
              <span className="motion-hud-label">ALPHA</span>
              <span className="motion-hud-value" data-testid="motion-alpha">
                {rawAlpha}
              </span>
            </div>
            <div className="motion-hud-row">
              <span className="motion-hud-label">BETA</span>
              <span className="motion-hud-value" data-testid="motion-beta">
                {rawBeta}
              </span>
            </div>
            <div className="motion-hud-row">
              <span className="motion-hud-label">GAMMA</span>
              <span className="motion-hud-value" data-testid="motion-gamma">
                {rawGamma}
              </span>
            </div>
          </div>

          <div className="motion-hud-section">
            <div className="motion-hud-section-label">NORMALIZED QUATERNION</div>
            <div className="motion-hud-row">
              <span className="motion-hud-label">x, y, z, w</span>
              <span className="motion-hud-value motion-monospace" data-testid="motion-quat">
                {quatStr}
              </span>
            </div>
          </div>

          <div className="motion-hud-section">
            <div className="motion-hud-section-label">ANGULAR VELOCITY</div>
            <div className="motion-hud-row">
              <span className="motion-hud-label">x, y, z</span>
              <span className="motion-hud-value motion-monospace" data-testid="motion-av">
                {avStr}
              </span>
            </div>
          </div>

          <div className="motion-hud-section">
            <div className="motion-hud-section-label">ACCELERATION</div>
            <div className="motion-hud-row">
              <span className="motion-hud-label">x, y, z</span>
              <span className="motion-hud-value motion-monospace" data-testid="motion-accel">
                {accelStr}
              </span>
            </div>
          </div>
        </div>

        {!motion.ready && motion.enabled === false && (
          <div className="motion-hint" data-testid="motion-hint">
            Enable motion to stream phone gyro to the host.
          </div>
        )}
      </div>
    </div>
  );
}
