import type React from 'react';
import { motion } from 'motion/react'; // eslint-disable-line @typescript-eslint/no-unused-vars
import type { GameSnapshot, RoomPhase, RoomPublicState } from '../../../../shared/types/index.js';
import type { HostMotionStatePayload } from '../hooks/useHostSocket.js';

function fmtQuat(q: { x: number; y: number; z: number; w: number }) {
  return `${q.x.toFixed(3)}, ${q.y.toFixed(3)}, ${q.z.toFixed(3)}, ${q.w.toFixed(3)}`;
}

function fmtVec(v: { x: number; y: number; z: number }) {
  return `${v.x.toFixed(2)}, ${v.y.toFixed(2)}, ${v.z.toFixed(2)}`;
}

function fmtOrientation(o: { alpha: number; beta: number; gamma: number }) {
  return `${((o.alpha * 180) / Math.PI).toFixed(1)}°, ${((o.beta * 180) / Math.PI).toFixed(1)}°, ${((o.gamma * 180) / Math.PI).toFixed(1)}°`;
}

const GESTURE_LABELS: Record<string, string> = {
  none: 'NONE',
  'slash-left': 'SLASH LEFT',
  'slash-right': 'SLASH RIGHT',
  'slash-up': 'SLASH UP',
  'slash-down': 'SLASH DOWN',
  thrust: 'THRUST',
  guard: 'GUARD',
};

type MotionPlayerRowProps = {
  playerId: string;
  playerName: string;
  colorHex: string;
  motionState: HostMotionStatePayload | null;
  index: number;
};

function MotionPlayerRow({ playerId, playerName, colorHex, motionState, index }: MotionPlayerRowProps) {
  const connected = motionState !== null;
  const lastAt = motionState ? new Date(motionState.timestamp) : null;
  const m = motionState ?? null;

  return (
    <motion.div
      layout
      className={`host-motion-player ${connected ? 'live' : 'idle'}`}
      data-player-id={playerId}
      data-testid={`host-motion-player-${index}`}
    >
      <div className="host-motion-head">
        <span className="host-motion-dot" style={{ backgroundColor: colorHex, boxShadow: `0 0 12px ${colorHex}` }} />
        <span className="host-motion-name">{playerName}</span>
        <span className="host-motion-status">
          {connected ? 'MOTION LIVE' : 'NO MOTION'}
        </span>
      </div>

      {connected && motionState && (
        <>
          <div className="host-motion-latency" data-testid={`host-motion-latency-${index}`}>
            <span className="host-motion-latency-label">LATENCY</span>
            <span className="host-motion-latency-value">
              {motionState.latencyMs != null ? `${motionState.latencyMs} ms` : '—'}
            </span>
            <span className="host-motion-latency-sep">•</span>
            <span className="host-motion-latency-label">SEQ</span>
            <span className="host-motion-latency-value host-motion-mono">{motionState.seq}</span>
            <span className="host-motion-latency-sep">•</span>
            <span className="host-motion-latency-label">LAST</span>
            <span className="host-motion-latency-value host-motion-mono">
              {lastAt ? lastAt.toLocaleTimeString() : '—'}
            </span>
          </div>

          <div className="host-motion-quat" data-testid={`host-motion-quat-${index}`}>
            <span className="host-motion-label">QUATERNION (normalized)</span>
            <span className="host-motion-value host-motion-mono">{fmtQuat(motionState.orientation)}</span>
          </div>

          <div className="host-motion-raw" data-testid={`host-motion-raw-${index}`}>
            <span className="host-motion-label">RAW ORIENTATION</span>
            <span className="host-motion-value host-motion-mono">{fmtOrientation(motionState.rawOrientation)}</span>
          </div>

          <div className="host-motion-angular" data-testid={`host-motion-angular-${index}`}>
            <span className="host-motion-label">ANGULAR VELOCITY</span>
            <span className="host-motion-value host-motion-mono">{fmtVec(motionState.angularVelocity)}</span>
          </div>

          <div className="host-motion-accel" data-testid={`host-motion-accel-${index}`}>
            <span className="host-motion-label">ACCELERATION</span>
            <span className="host-motion-value host-motion-mono">{fmtVec(motionState.acceleration)}</span>
          </div>

          <div className="host-motion-gesture" data-testid={`host-motion-gesture-${index}`}>
            <span className="host-motion-label">GESTURE</span>
            <motion.span
              key={motionState!.gesture}
              className={`host-motion-gesture-value ${motionState!.gesture === 'none' ? 'none' : 'hit'}`}
              initial={{ scale: 0.7, opacity: 0.4 }}
              animate={{ scale: 1, opacity: 1 }}
              transition={{ type: 'spring', stiffness: 360, damping: 18 }}
            >
              {GESTURE_LABELS[motionState.gesture]}
            </motion.span>
          </div>
        </>
      )}

      {!connected && (
        <div className="host-motion-empty" data-testid={`host-motion-empty-${index}`}>
          Waiting for controller motion packets...
        </div>
      )}
    </motion.div>
  );
}

export interface HostMotionTelemetryProps {
  room: RoomPublicState | null;
  snapshot: GameSnapshot | null;
  motionByPlayer: Map<string, HostMotionStatePayload>;
  pingByPlayer: Record<string, number>;
  phase: RoomPhase;
}

export function HostMotionTelemetry({
  room,
  snapshot,
  motionByPlayer,
  pingByPlayer,
  phase,
}: HostMotionTelemetryProps) {
  const motionByPlayerMap = motionByPlayer ?? new Map();

  const gameId = snapshot?.gameId ?? room?.gameId;
  const isSwordDuel = gameId === 'sword-duel';
  const players = (snapshot?.players ?? room?.players ?? []) as Array<{
    id: string;
    name: string;
    colorHex: string;
    connected: boolean;
  }>;

  if (!isSwordDuel) return null;

  return (
    <div className="host-motion-telemetry" data-testid="host-motion-telemetry">
      <div className="host-motion-telemetry-head">
        <span className="host-motion-telemetry-title">MOTION TELEMETRY</span>
        <span className="host-motion-telemetry-sub">
          Stage 1 • phone gyro → host • {phase}
        </span>
        {pingByPlayer && Object.keys(pingByPlayer).length > 0 && (
          <span className="host-motion-telemetry-ping">
            PINGS: {Object.entries(pingByPlayer).map(([id, ms]) => `${id} ${ms}ms`).join(' • ')}
          </span>
        )}
      </div>

      <div className="host-motion-grid">
        {players.map((player, index) => (
          <MotionPlayerRow
            key={player.id}
            playerId={player.id}
            playerName={player.name}
            colorHex={player.colorHex}
            motionState={motionByPlayerMap.get(player.id) ?? null}
            index={index}
          />
        ))}
      </div>

      {players.length === 0 && (
        <div className="host-motion-empty-global" data-testid="host-motion-empty-global">
          No players in room.
        </div>
      )}
    </div>
  );
}
