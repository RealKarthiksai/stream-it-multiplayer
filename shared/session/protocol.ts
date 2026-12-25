import { z } from 'zod';

export const SESSION_PROTOCOL_VERSION = '1.0.0';

export const SessionRoleSchema = z.enum(['host', 'display', 'controller', 'observer']);
export type SessionRole = z.infer<typeof SessionRoleSchema>;

export const JoinRoleSchema = z.enum(['display', 'controller', 'observer']);
export type JoinRole = z.infer<typeof JoinRoleSchema>;

export const HostTypeSchema = z.enum(['laptop', 'cloud', 'phone']);
export type HostType = z.infer<typeof HostTypeSchema>;

export const TransportTypeSchema = z.enum(['webrtc', 'turn-relay', 'websocket']);
export type TransportType = z.infer<typeof TransportTypeSchema>;

const SessionIdSchema = z.string().trim().min(1).max(128);
const DeviceIdSchema = z.string().trim().min(1).max(128);
const DeviceLabelSchema = z.string().trim().min(1).max(64);

export const CreateSessionRequestSchema = z.object({
  gameId: z.string().trim().min(1).max(128),
  hostType: HostTypeSchema,
  supportedTransports: z.array(TransportTypeSchema).min(1).max(8),
});
export type CreateSessionRequest = z.infer<typeof CreateSessionRequestSchema>;

export const MintJoinTokenRequestSchema = z.object({
  role: JoinRoleSchema,
  ttlSeconds: z.number().int().min(30).max(3600).optional(),
  deviceLabel: DeviceLabelSchema.optional(),
});
export type MintJoinTokenRequest = z.infer<typeof MintJoinTokenRequestSchema>;

export const ExchangePairingCodeRequestSchema = z.object({
  pairingCode: z.string().trim().min(1).max(64),
  role: JoinRoleSchema,
  deviceLabel: DeviceLabelSchema.optional(),
});
export type ExchangePairingCodeRequest = z.infer<typeof ExchangePairingCodeRequestSchema>;

export const HeartbeatRequestSchema = z.object({
  deviceId: DeviceIdSchema,
  sessionId: SessionIdSchema.optional(),
  timestamp: z.number().finite().optional(),
});
export type HeartbeatRequest = z.infer<typeof HeartbeatRequestSchema>;

export const RevokeDeviceRequestSchema = z
  .object({
    deviceId: DeviceIdSchema.optional(),
    tokenId: z.string().trim().min(1).max(256).optional(),
  })
  .refine((value) => value.deviceId !== undefined || value.tokenId !== undefined, {
    message: 'deviceId or tokenId is required',
  });
export type RevokeDeviceRequest = z.infer<typeof RevokeDeviceRequestSchema>;

const signalingBaseShape = {
  protocolVersion: z.literal(SESSION_PROTOCOL_VERSION),
  sessionId: SessionIdSchema,
  senderDeviceId: DeviceIdSchema,
  targetRole: SessionRoleSchema.optional(),
  targetDeviceId: DeviceIdSchema.optional(),
};

export const SignalOfferSchema = z.object({
  type: z.literal('offer'),
  ...signalingBaseShape,
  sdp: z.string().min(1).max(65536),
});
export type SignalOffer = z.infer<typeof SignalOfferSchema>;

export const SignalAnswerSchema = z.object({
  type: z.literal('answer'),
  ...signalingBaseShape,
  sdp: z.string().min(1).max(65536),
});
export type SignalAnswer = z.infer<typeof SignalAnswerSchema>;

export const SignalIceSchema = z.object({
  type: z.literal('ice'),
  ...signalingBaseShape,
  candidate: z.string().min(1).max(4096),
  sdpMid: z.string().nullable().optional(),
  sdpMLineIndex: z.number().int().nullable().optional(),
});
export type SignalIce = z.infer<typeof SignalIceSchema>;

export const SignalIceRestartSchema = z.object({
  type: z.literal('ice-restart'),
  ...signalingBaseShape,
});
export type SignalIceRestart = z.infer<typeof SignalIceRestartSchema>;

export const SignalReadySchema = z.object({
  type: z.literal('ready'),
  ...signalingBaseShape,
  status: z.enum(['host-ready', 'display-ready']),
  streamMetadata: z.record(z.string(), z.unknown()).optional(),
});
export type SignalReady = z.infer<typeof SignalReadySchema>;

export const ControllerTestEventSchema = z.object({
  type: z.literal('controller-test'),
  ...signalingBaseShape,
  action: z.string().trim().min(1).max(64),
  seq: z.number().int().min(0),
  timestamp: z.number().finite(),
});
export type ControllerTestEvent = z.infer<typeof ControllerTestEventSchema>;

export const SignalingMessageSchema = z.discriminatedUnion('type', [
  SignalOfferSchema,
  SignalAnswerSchema,
  SignalIceSchema,
  SignalIceRestartSchema,
  SignalReadySchema,
  ControllerTestEventSchema,
]);
export type SignalingMessage = z.infer<typeof SignalingMessageSchema>;

export const TelemetryIceStateSchema = z.enum([
  'new',
  'checking',
  'connected',
  'completed',
  'disconnected',
  'failed',
  'closed',
  'unknown',
]);
export type TelemetryIceState = z.infer<typeof TelemetryIceStateSchema>;

export const SelectedCandidateTypeSchema = z.enum(['host', 'srflx', 'prflx', 'relay', 'unknown']);
export type SelectedCandidateType = z.infer<typeof SelectedCandidateTypeSchema>;

export const TransportProtocolSchema = z.enum(['udp', 'tcp', 'tls', 'unknown']);
export type TelemetryTransportProtocol = z.infer<typeof TransportProtocolSchema>;

/**
 * Privacy-minimized aggregates derived from RTCPeerConnection.getStats().
 * Strict so raw IPs, host candidates or tokens cannot ride along unnoticed.
 */
export const ClientTelemetryReportSchema = z
  .object({
    protocolVersion: z.literal(SESSION_PROTOCOL_VERSION),
    sessionId: SessionIdSchema,
    deviceId: DeviceIdSchema,
    role: SessionRoleSchema,
    iceState: TelemetryIceStateSchema,
    selectedCandidateType: SelectedCandidateTypeSchema,
    transportProtocol: TransportProtocolSchema,
    rttMs: z.number().finite().min(0).max(60000),
    packetsLost: z.number().int().min(0),
    jitterMs: z.number().finite().min(0).max(60000),
    bytesSent: z.number().int().min(0),
    bytesReceived: z.number().int().min(0),
    reconnectCount: z.number().int().min(0),
    connectionDurationMs: z.number().finite().min(0),
    timestamp: z.number().finite(),
  })
  .strict();
export type ClientTelemetryReport = z.infer<typeof ClientTelemetryReportSchema>;

const REDACTED = '[redacted]';
const SENSITIVE_KEY_PATTERN = /(token|credential|password|secret)/i;

function scrubSdpLines(value: string): string {
  if (!/(^|\r?\n)(a=|c=)/.test(value)) return value;
  return value
    .split(/\r?\n/)
    .map((line) => {
      const trimmed = line.trim();
      if (trimmed.startsWith('a=candidate:')) return 'a=candidate:[redacted]';
      if (trimmed.startsWith('c=')) return 'c=[redacted]';
      return line;
    })
    .join('\n');
}

function scrubInner(value: unknown, seen: WeakSet<object>): unknown {
  if (value === null || value === undefined) return value;
  if (typeof value === 'string') return scrubSdpLines(value);
  if (typeof value !== 'object') return value;
  if (value instanceof Date) return value.toISOString();
  if (seen.has(value)) return '[circular]';

  seen.add(value);
  if (Array.isArray(value)) {
    return value.map((item) => scrubInner(item, seen));
  }

  const out: Record<string, unknown> = {};
  for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
    out[key] = SENSITIVE_KEY_PATTERN.test(key) ? REDACTED : scrubInner(entry, seen);
  }
  return out;
}

/**
 * Returns a copy safe to log: sensitive keys are redacted and raw SDP
 * candidate/connection IP lines are stripped.
 */
export function scrubLogValue<T>(value: T): T {
  return scrubInner(value, new WeakSet<object>()) as T;
}
