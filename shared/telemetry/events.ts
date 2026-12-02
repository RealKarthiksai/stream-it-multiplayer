export const JOIN_FAILURE_REASONS = [
  'room_not_found',
  'room_full',
  'invalid_room',
  'disconnected',
  'unknown',
] as const;

export type JoinFailureReason = (typeof JOIN_FAILURE_REASONS)[number];

export interface TelemetryIdentity {
  anonymousDeviceId: string;
  sessionId: string;
  timestamp: string;
}

export type TelemetryEvent =
  | (TelemetryIdentity & { type: 'room_created' })
  | (TelemetryIdentity & { type: 'qr_shown' })
  | (TelemetryIdentity & { type: 'join_started' })
  | (TelemetryIdentity & { type: 'join_succeeded' })
  | (TelemetryIdentity & { type: 'join_failed'; reason: JoinFailureReason })
  | (TelemetryIdentity & { type: 'controller_ready' })
  | (TelemetryIdentity & { type: 'match_started' })
  | (TelemetryIdentity & { type: 'match_ended'; durationMs: number; playerCount: number })
  | (TelemetryIdentity & { type: 'rematch_clicked' })
  | (TelemetryIdentity & { type: 'session_ended' });

export type TelemetryEventInput =
  | { type: 'room_created' }
  | { type: 'qr_shown' }
  | { type: 'join_started' }
  | { type: 'join_succeeded' }
  | { type: 'join_failed'; reason: JoinFailureReason }
  | { type: 'controller_ready' }
  | { type: 'match_started' }
  | { type: 'match_ended'; durationMs: number; playerCount: number }
  | { type: 'rematch_clicked' }
  | { type: 'session_ended' };

export function sanitizeTelemetryEvent(value: unknown): TelemetryEvent {
  if (!value || typeof value !== 'object') {
    throw new Error('Invalid telemetry event');
  }

  const event = value as Record<string, unknown>;
  const anonymousDeviceId = event.anonymousDeviceId;
  const sessionId = event.sessionId;
  const timestamp = event.timestamp;
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
  if (
    typeof anonymousDeviceId !== 'string' ||
    !uuid.test(anonymousDeviceId) ||
    typeof sessionId !== 'string' ||
    !uuid.test(sessionId) ||
    typeof timestamp !== 'string' ||
    !Number.isFinite(Date.parse(timestamp))
  ) {
    throw new Error('Invalid telemetry event identity');
  }
  const identity: TelemetryIdentity = { anonymousDeviceId, sessionId, timestamp };

  switch (event.type) {
    case 'room_created':
    case 'qr_shown':
    case 'join_started':
    case 'join_succeeded':
    case 'controller_ready':
    case 'match_started':
    case 'rematch_clicked':
    case 'session_ended':
      return { ...identity, type: event.type };
    case 'join_failed':
      if (!JOIN_FAILURE_REASONS.includes(event.reason as JoinFailureReason)) {
        throw new Error('Invalid telemetry failure reason');
      }
      return { ...identity, type: 'join_failed', reason: event.reason as JoinFailureReason };
    case 'match_ended':
      if (
        typeof event.durationMs !== 'number' ||
        !Number.isFinite(event.durationMs) ||
        event.durationMs < 0 ||
        typeof event.playerCount !== 'number' ||
        !Number.isInteger(event.playerCount) ||
        event.playerCount < 0
      ) {
        throw new Error('Invalid telemetry match summary');
      }
      return {
        ...identity,
        type: 'match_ended',
        durationMs: event.durationMs,
        playerCount: event.playerCount,
      };
    default:
      throw new Error('Unknown telemetry event type');
  }
}
