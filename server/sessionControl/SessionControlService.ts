import crypto from 'node:crypto';
import {
  JoinRoleSchema,
  SESSION_PROTOCOL_VERSION,
  type HostType,
  type JoinRole,
  type SessionRole,
  type TransportType,
} from '../../shared/session/protocol.js';
import { SessionMetrics } from './SessionMetrics.js';

export type SessionControlErrorCode =
  | 'SESSION_NOT_FOUND'
  | 'SESSION_CLOSED'
  | 'SESSION_EXPIRED'
  | 'INVALID_TOKEN'
  | 'TOKEN_EXPIRED'
  | 'TOKEN_REVOKED'
  | 'ROLE_FORBIDDEN'
  | 'PAIRING_INVALID'
  | 'PAIRING_EXPIRED'
  | 'PAIRING_LOCKED'
  | 'DEVICE_NOT_FOUND';

const ERROR_STATUS_CODES: Record<SessionControlErrorCode, number> = {
  SESSION_NOT_FOUND: 404,
  SESSION_CLOSED: 410,
  SESSION_EXPIRED: 410,
  INVALID_TOKEN: 401,
  TOKEN_EXPIRED: 401,
  TOKEN_REVOKED: 401,
  ROLE_FORBIDDEN: 403,
  PAIRING_INVALID: 400,
  PAIRING_EXPIRED: 410,
  PAIRING_LOCKED: 429,
  DEVICE_NOT_FOUND: 404,
};

export class SessionControlError extends Error {
  readonly code: SessionControlErrorCode;
  readonly statusCode: number;

  constructor(code: SessionControlErrorCode, message: string, statusCode?: number) {
    super(message);
    this.name = 'SessionControlError';
    this.code = code;
    this.statusCode = statusCode ?? ERROR_STATUS_CODES[code];
  }
}

export interface SessionDeviceSummary {
  deviceId: string;
  role: SessionRole;
  deviceLabel?: string;
  connected: boolean;
  socketId: string | null;
  joinedAt: number;
  lastSeenAt: number;
}

export interface SessionMetadata {
  protocolVersion: typeof SESSION_PROTOCOL_VERSION;
  sessionId: string;
  gameId: string;
  hostType: HostType;
  supportedTransports: TransportType[];
  hostDeviceId: string;
  hostConnected: boolean;
  createdAt: number;
  expiresAt: number;
  lastActivityAt: number;
  pairingExpiresAt: number;
  activeControllerDeviceId: string | null;
  devices: SessionDeviceSummary[];
}

export interface CreateSessionInput {
  gameId: string;
  hostType: HostType;
  supportedTransports: TransportType[];
  ttlMs?: number;
  deviceLabel?: string;
  correlationId?: string;
}

export interface CreateSessionResult {
  protocolVersion: typeof SESSION_PROTOCOL_VERSION;
  sessionId: string;
  gameId: string;
  hostType: HostType;
  supportedTransports: TransportType[];
  hostDeviceId: string;
  hostTokenId: string;
  hostToken: string;
  pairingCode: string;
  pairingExpiresAt: number;
  createdAt: number;
  expiresAt: number;
}

export interface MintJoinTokenInput {
  sessionId: string;
  actorToken: string;
  role: JoinRole;
  ttlSeconds?: number;
  deviceLabel?: string;
  correlationId?: string;
}

export interface MintJoinTokenResult {
  sessionId: string;
  deviceId: string;
  tokenId: string;
  joinToken: string;
  role: JoinRole;
  ttlSeconds: number;
  expiresAt: number;
}

export interface ExchangePairingCodeInput {
  pairingCode: string;
  role: JoinRole;
  deviceLabel?: string;
  clientKey?: string;
  ttlSeconds?: number;
  correlationId?: string;
}

export interface AuthenticatedToken {
  sessionId: string;
  deviceId: string;
  tokenId: string;
  role: SessionRole;
  expiresAt: number;
}

export interface JoinParticipantInput {
  sessionId: string;
  deviceId: string;
  role: SessionRole;
  socketId: string;
  tokenId?: string;
  deviceLabel?: string;
  correlationId?: string;
}

export interface JoinParticipantResult {
  sessionId: string;
  deviceId: string;
  role: SessionRole;
  socketId: string;
  replacedSocketId: string | null;
  reconnected: boolean;
  session: SessionMetadata;
}

export interface HeartbeatInput {
  sessionId: string;
  deviceId: string;
  timestamp?: number;
  correlationId?: string;
}

export interface HeartbeatResult {
  ok: true;
  sessionId: string;
  deviceId: string;
  serverTime: number;
  expiresAt: number;
}

export interface LeaveParticipantInput {
  sessionId: string;
  deviceId: string;
  socketId?: string;
  reason?: string;
  correlationId?: string;
}

export interface LeaveParticipantResult {
  sessionId: string;
  deviceId: string;
  ignored: boolean;
}

export interface RevokeDeviceInput {
  sessionId: string;
  actorToken?: string;
  actorDeviceId?: string;
  deviceId?: string;
  tokenId?: string;
  correlationId?: string;
}

export interface RevokeDeviceResult {
  sessionId: string;
  deviceId: string;
  tokenId: string | null;
  socketId: string | null;
}

export interface CloseSessionInput {
  sessionId: string;
  actorToken?: string;
  actorDeviceId?: string;
  correlationId?: string;
}

export interface CloseSessionResult {
  sessionId: string;
  closedAt: number;
  socketIds: string[];
}

export interface ExpireSessionsResult {
  expiredSessionIds: string[];
  socketIds: string[];
}

export interface SessionControlServiceOptions {
  metrics?: SessionMetrics;
  sessionTtlMs?: number;
  idleTtlMs?: number;
  pairingTtlMs?: number;
  maxPairingAttempts?: number;
  pairingLockoutMs?: number;
  cleanupIntervalMs?: number;
  tombstoneRetentionMs?: number;
  now?: () => number;
  onSessionExpired?: (result: ExpireSessionsResult) => void;
}

interface InternalDeviceRecord {
  deviceId: string;
  role: SessionRole;
  deviceLabel?: string;
  connected: boolean;
  hasConnectedBefore: boolean;
  socketId: string | null;
  activeTokenId: string | null;
  joinedAt: number;
  lastSeenAt: number;
}

interface InternalTokenRecord {
  tokenId: string;
  tokenHash: string;
  sessionId: string;
  deviceId: string;
  role: SessionRole;
  expiresAt: number;
  revoked: boolean;
}

interface InternalSessionRecord {
  sessionId: string;
  gameId: string;
  hostType: HostType;
  supportedTransports: TransportType[];
  hostDeviceId: string;
  pairingCode: string;
  pairingExpiresAt: number;
  createdAt: number;
  expiresAt: number;
  lastActivityAt: number;
  closedAt: number | null;
  expiredAt: number | null;
  activeControllerDeviceId: string | null;
  devices: Map<string, InternalDeviceRecord>;
  tokenIds: Set<string>;
  revokedTokenIds: Set<string>;
  revokedDeviceIds: Set<string>;
}

interface PairingAttemptState {
  attempts: number;
  resetAt: number;
}

const PAIRING_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const PAIRING_CODE_LENGTH = 6;
const DEFAULT_SESSION_TTL_MS = 4 * 60 * 60 * 1000;
const DEFAULT_IDLE_TTL_MS = 30 * 60 * 1000;
const DEFAULT_PAIRING_TTL_MS = 5 * 60 * 1000;
const DEFAULT_MAX_PAIRING_ATTEMPTS = 5;
const DEFAULT_CLEANUP_INTERVAL_MS = 30_000;
const DEFAULT_TOMBSTONE_RETENTION_MS = 60 * 60 * 1000;
const DEFAULT_JOIN_TOKEN_TTL_SECONDS = 300;
const MIN_JOIN_TOKEN_TTL_SECONDS = 30;
const MAX_JOIN_TOKEN_TTL_SECONDS = 3600;

function generateRandomId(): string {
  return crypto.randomBytes(24).toString('base64url');
}

function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value, 'utf8').digest('hex');
}

function hashesEqual(aHex: string, bHex: string): boolean {
  if (aHex.length !== bHex.length) return false;
  return crypto.timingSafeEqual(Buffer.from(aHex, 'hex'), Buffer.from(bHex, 'hex'));
}

export class SessionControlService {
  readonly metrics: SessionMetrics;
  private readonly sessionTtlMs: number;
  private readonly idleTtlMs: number;
  private readonly pairingTtlMs: number;
  private readonly maxPairingAttempts: number;
  private readonly pairingLockoutMs: number;
  private readonly tombstoneRetentionMs: number;
  private readonly now: () => number;
  private readonly onSessionExpired?: (result: ExpireSessionsResult) => void;

  private readonly sessions = new Map<string, InternalSessionRecord>();
  private readonly pairingIndex = new Map<string, string>();
  private readonly tokensByHash = new Map<string, InternalTokenRecord>();
  private readonly tokensById = new Map<string, InternalTokenRecord>();
  private readonly pairingAttempts = new Map<string, PairingAttemptState>();
  private cleanupTimer: ReturnType<typeof setInterval> | null = null;

  constructor(options: SessionControlServiceOptions = {}) {
    this.metrics = options.metrics ?? new SessionMetrics({ silent: true });
    this.sessionTtlMs = options.sessionTtlMs ?? DEFAULT_SESSION_TTL_MS;
    this.idleTtlMs = options.idleTtlMs ?? DEFAULT_IDLE_TTL_MS;
    this.pairingTtlMs = options.pairingTtlMs ?? DEFAULT_PAIRING_TTL_MS;
    this.maxPairingAttempts = options.maxPairingAttempts ?? DEFAULT_MAX_PAIRING_ATTEMPTS;
    this.pairingLockoutMs = options.pairingLockoutMs ?? this.pairingTtlMs;
    this.tombstoneRetentionMs = options.tombstoneRetentionMs ?? DEFAULT_TOMBSTONE_RETENTION_MS;
    this.now = options.now ?? (() => Date.now());
    this.onSessionExpired = options.onSessionExpired;

    const cleanupIntervalMs = options.cleanupIntervalMs ?? DEFAULT_CLEANUP_INTERVAL_MS;
    if (cleanupIntervalMs > 0) {
      this.cleanupTimer = setInterval(() => {
        const expired = this.expireAbandonedSessions();
        if (expired.expiredSessionIds.length > 0) {
          this.onSessionExpired?.(expired);
        }
      }, cleanupIntervalMs);
      this.cleanupTimer.unref();
    }
  }

  createSession(input: CreateSessionInput): CreateSessionResult {
    const now = this.now();
    const correlationId = input.correlationId ?? this.metrics.newCorrelationId();
    const sessionId = generateRandomId();
    const hostDeviceId = generateRandomId();
    const hostTokenId = generateRandomId();
    const hostToken = generateRandomId();
    const pairingCode = this.generateUniquePairingCode();
    const ttlMs = input.ttlMs ?? this.sessionTtlMs;
    const expiresAt = now + ttlMs;
    const pairingExpiresAt = now + this.pairingTtlMs;

    const devices = new Map<string, InternalDeviceRecord>();
    devices.set(hostDeviceId, {
      deviceId: hostDeviceId,
      role: 'host',
      deviceLabel: input.deviceLabel,
      connected: false,
      hasConnectedBefore: false,
      socketId: null,
      activeTokenId: hostTokenId,
      joinedAt: now,
      lastSeenAt: now,
    });

    const session: InternalSessionRecord = {
      sessionId,
      gameId: input.gameId,
      hostType: input.hostType,
      supportedTransports: [...input.supportedTransports],
      hostDeviceId,
      pairingCode,
      pairingExpiresAt,
      createdAt: now,
      expiresAt,
      lastActivityAt: now,
      closedAt: null,
      expiredAt: null,
      activeControllerDeviceId: null,
      devices,
      tokenIds: new Set([hostTokenId]),
      revokedTokenIds: new Set(),
      revokedDeviceIds: new Set(),
    };

    const hostTokenHash = sha256Hex(hostToken);
    const tokenRecord: InternalTokenRecord = {
      tokenId: hostTokenId,
      tokenHash: hostTokenHash,
      sessionId,
      deviceId: hostDeviceId,
      role: 'host',
      expiresAt,
      revoked: false,
    };

    this.sessions.set(sessionId, session);
    this.pairingIndex.set(pairingCode, sessionId);
    this.tokensByHash.set(hostTokenHash, tokenRecord);
    this.tokensById.set(hostTokenId, tokenRecord);

    this.metrics.recordSessionCreated();
    this.metrics.log(
      'info',
      'session created',
      {
        sessionId,
        gameId: input.gameId,
        hostType: input.hostType,
        hostDeviceId,
        supportedTransports: input.supportedTransports,
        expiresAt,
      },
      correlationId
    );

    return {
      protocolVersion: SESSION_PROTOCOL_VERSION,
      sessionId,
      gameId: input.gameId,
      hostType: input.hostType,
      supportedTransports: [...input.supportedTransports],
      hostDeviceId,
      hostTokenId,
      hostToken,
      pairingCode,
      pairingExpiresAt,
      createdAt: now,
      expiresAt,
    };
  }

  getSessionMetadata(sessionId: string): SessionMetadata {
    const session = this.requireActiveSession(sessionId, this.now());
    return this.toMetadata(session);
  }

  mintJoinToken(input: MintJoinTokenInput): MintJoinTokenResult {
    const now = this.now();
    const correlationId = input.correlationId ?? this.metrics.newCorrelationId();
    const actor = this.authenticateToken(input.actorToken, input.sessionId, correlationId);
    if (actor.role !== 'host') {
      this.metrics.recordAuthFailure();
      throw new SessionControlError('ROLE_FORBIDDEN', 'Only the host can mint join tokens');
    }

    const parsedRole = JoinRoleSchema.safeParse(input.role);
    if (!parsedRole.success) {
      throw new SessionControlError('ROLE_FORBIDDEN', 'Invalid join role');
    }

    const ttlSeconds = input.ttlSeconds ?? DEFAULT_JOIN_TOKEN_TTL_SECONDS;
    if (
      !Number.isInteger(ttlSeconds) ||
      ttlSeconds < MIN_JOIN_TOKEN_TTL_SECONDS ||
      ttlSeconds > MAX_JOIN_TOKEN_TTL_SECONDS
    ) {
      throw new SessionControlError(
        'PAIRING_INVALID',
        `ttlSeconds must be an integer between ${MIN_JOIN_TOKEN_TTL_SECONDS} and ${MAX_JOIN_TOKEN_TTL_SECONDS}`
      );
    }

    const session = this.requireActiveSession(input.sessionId, now);
    const result = this.issueJoinTokenForSession(
      session,
      parsedRole.data,
      ttlSeconds,
      input.deviceLabel,
      now
    );

    this.metrics.recordTokenMinted();
    this.metrics.log(
      'info',
      'join token minted',
      {
        sessionId: session.sessionId,
        deviceId: result.deviceId,
        tokenId: result.tokenId,
        role: result.role,
        expiresAt: result.expiresAt,
      },
      correlationId
    );

    return result;
  }

  exchangePairingCode(input: ExchangePairingCodeInput): MintJoinTokenResult {
    const now = this.now();
    const correlationId = input.correlationId ?? this.metrics.newCorrelationId();
    const clientKey = input.clientKey ?? 'default';

    const lockState = this.pairingAttempts.get(clientKey);
    if (lockState && now < lockState.resetAt && lockState.attempts >= this.maxPairingAttempts) {
      this.metrics.recordAuthFailure();
      this.metrics.log('warn', 'pairing code locked out', { clientKey }, correlationId);
      throw new SessionControlError(
        'PAIRING_LOCKED',
        'Too many failed pairing attempts; try again later'
      );
    }

    const parsedRole = JoinRoleSchema.safeParse(input.role);
    if (!parsedRole.success) {
      throw new SessionControlError('ROLE_FORBIDDEN', 'Invalid join role');
    }

    const normalizedCode = input.pairingCode.trim().toUpperCase();
    const sessionId = this.pairingIndex.get(normalizedCode);
    if (!sessionId) {
      this.recordPairingFailure(clientKey, now, correlationId);
      throw new SessionControlError('PAIRING_INVALID', 'Invalid pairing code');
    }

    const session = this.sessions.get(sessionId);
    if (!session) {
      this.recordPairingFailure(clientKey, now, correlationId);
      throw new SessionControlError('PAIRING_INVALID', 'Invalid pairing code');
    }
    if (session.closedAt !== null) {
      throw new SessionControlError('SESSION_CLOSED', 'Session is closed');
    }
    if (session.expiredAt !== null || this.isSessionExpired(session, now)) {
      this.markSessionExpired(session, now);
      throw new SessionControlError('SESSION_EXPIRED', 'Session has expired');
    }
    if (now >= session.pairingExpiresAt) {
      throw new SessionControlError('PAIRING_EXPIRED', 'Pairing code has expired');
    }

    this.pairingAttempts.delete(clientKey);
    const ttlSeconds = input.ttlSeconds ?? DEFAULT_JOIN_TOKEN_TTL_SECONDS;
    const result = this.issueJoinTokenForSession(
      session,
      parsedRole.data,
      ttlSeconds,
      input.deviceLabel,
      now
    );

    this.metrics.recordPairingExchanged();
    this.metrics.recordTokenMinted();
    this.metrics.log(
      'info',
      'pairing code exchanged',
      {
        sessionId: session.sessionId,
        deviceId: result.deviceId,
        tokenId: result.tokenId,
        role: result.role,
      },
      correlationId
    );

    return result;
  }

  authenticateToken(
    token: string,
    expectedSessionId?: string,
    correlationId?: string
  ): AuthenticatedToken {
    const now = this.now();
    const corrId = correlationId ?? this.metrics.newCorrelationId();

    if (typeof token !== 'string' || token.trim().length === 0) {
      this.metrics.recordAuthFailure();
      throw new SessionControlError('INVALID_TOKEN', 'Missing authentication token');
    }

    const computedHash = sha256Hex(token.trim());
    const record = this.tokensByHash.get(computedHash);
    if (!record || !hashesEqual(record.tokenHash, computedHash)) {
      this.metrics.recordAuthFailure();
      this.metrics.log('warn', 'invalid token presented', { expectedSessionId }, corrId);
      throw new SessionControlError('INVALID_TOKEN', 'Invalid authentication token');
    }

    if (expectedSessionId !== undefined && record.sessionId !== expectedSessionId) {
      this.metrics.recordAuthFailure();
      this.metrics.log(
        'warn',
        'cross-session token rejected',
        { tokenSessionId: record.sessionId, expectedSessionId, deviceId: record.deviceId },
        corrId
      );
      throw new SessionControlError('ROLE_FORBIDDEN', 'Token does not belong to this session');
    }

    const session = this.sessions.get(record.sessionId);
    if (!session) {
      this.metrics.recordAuthFailure();
      throw new SessionControlError('SESSION_NOT_FOUND', 'Session not found');
    }
    if (session.closedAt !== null) {
      this.metrics.recordAuthFailure();
      throw new SessionControlError('SESSION_CLOSED', 'Session is closed');
    }
    if (session.expiredAt !== null || this.isSessionExpired(session, now)) {
      this.markSessionExpired(session, now);
      this.metrics.recordAuthFailure();
      throw new SessionControlError('SESSION_EXPIRED', 'Session has expired');
    }

    if (
      record.revoked ||
      session.revokedTokenIds.has(record.tokenId) ||
      session.revokedDeviceIds.has(record.deviceId)
    ) {
      this.metrics.recordAuthFailure();
      this.metrics.log(
        'warn',
        'revoked token presented',
        { sessionId: record.sessionId, deviceId: record.deviceId, tokenId: record.tokenId },
        corrId
      );
      throw new SessionControlError('TOKEN_REVOKED', 'Token has been revoked');
    }

    if (now >= record.expiresAt) {
      this.metrics.recordAuthFailure();
      this.metrics.log(
        'warn',
        'expired token presented',
        { sessionId: record.sessionId, deviceId: record.deviceId, tokenId: record.tokenId },
        corrId
      );
      throw new SessionControlError('TOKEN_EXPIRED', 'Token has expired');
    }

    return {
      sessionId: record.sessionId,
      deviceId: record.deviceId,
      tokenId: record.tokenId,
      role: record.role,
      expiresAt: record.expiresAt,
    };
  }

  joinParticipant(input: JoinParticipantInput): JoinParticipantResult {
    const now = this.now();
    const correlationId = input.correlationId ?? this.metrics.newCorrelationId();
    const session = this.requireActiveSession(input.sessionId, now);

    if (session.revokedDeviceIds.has(input.deviceId)) {
      throw new SessionControlError('TOKEN_REVOKED', 'Device has been revoked');
    }

    let device = session.devices.get(input.deviceId);
    if (!device) {
      device = {
        deviceId: input.deviceId,
        role: input.role,
        deviceLabel: input.deviceLabel,
        connected: false,
        hasConnectedBefore: false,
        socketId: null,
        activeTokenId: input.tokenId ?? null,
        joinedAt: now,
        lastSeenAt: now,
      };
      session.devices.set(input.deviceId, device);
    } else if (device.role !== input.role) {
      throw new SessionControlError('ROLE_FORBIDDEN', 'Device role mismatch');
    }

    const replacedSocketId =
      device.socketId && device.socketId !== input.socketId ? device.socketId : null;
    const reconnected = device.hasConnectedBefore || replacedSocketId !== null;

    device.socketId = input.socketId;
    device.connected = true;
    device.hasConnectedBefore = true;
    device.lastSeenAt = now;
    if (input.tokenId) device.activeTokenId = input.tokenId;
    if (input.deviceLabel !== undefined) device.deviceLabel = input.deviceLabel;
    session.lastActivityAt = now;

    if (device.role === 'controller' && !session.activeControllerDeviceId) {
      session.activeControllerDeviceId = device.deviceId;
    }

    if (reconnected) {
      this.metrics.recordReconnect();
    } else {
      this.metrics.recordJoin();
    }

    this.metrics.log(
      'info',
      reconnected ? 'participant reconnected' : 'participant joined',
      {
        sessionId: session.sessionId,
        deviceId: device.deviceId,
        role: device.role,
        socketId: input.socketId,
        replacedSocketId,
      },
      correlationId
    );

    return {
      sessionId: session.sessionId,
      deviceId: device.deviceId,
      role: device.role,
      socketId: input.socketId,
      replacedSocketId,
      reconnected,
      session: this.toMetadata(session),
    };
  }

  touchDevice(sessionId: string, deviceId: string, deviceLabel?: string): SessionMetadata {
    const now = this.now();
    const session = this.requireActiveSession(sessionId, now);
    if (session.revokedDeviceIds.has(deviceId)) {
      throw new SessionControlError('TOKEN_REVOKED', 'Device has been revoked');
    }
    const device = session.devices.get(deviceId);
    if (!device) {
      throw new SessionControlError('DEVICE_NOT_FOUND', 'Device not found in session');
    }
    device.lastSeenAt = now;
    if (deviceLabel !== undefined) device.deviceLabel = deviceLabel;
    session.lastActivityAt = now;
    return this.toMetadata(session);
  }

  heartbeat(input: HeartbeatInput): HeartbeatResult {
    const now = this.now();
    const session = this.requireActiveSession(input.sessionId, now);
    if (session.revokedDeviceIds.has(input.deviceId)) {
      throw new SessionControlError('TOKEN_REVOKED', 'Device has been revoked');
    }
    const device = session.devices.get(input.deviceId);
    if (!device) {
      throw new SessionControlError('DEVICE_NOT_FOUND', 'Device not found in session');
    }
    device.lastSeenAt = now;
    session.lastActivityAt = now;

    return {
      ok: true,
      sessionId: session.sessionId,
      deviceId: input.deviceId,
      serverTime: now,
      expiresAt: session.expiresAt,
    };
  }

  leaveParticipant(input: LeaveParticipantInput): LeaveParticipantResult {
    const now = this.now();
    const correlationId = input.correlationId ?? this.metrics.newCorrelationId();
    const session = this.sessions.get(input.sessionId);
    if (!session || session.closedAt !== null || session.expiredAt !== null) {
      return { sessionId: input.sessionId, deviceId: input.deviceId, ignored: true };
    }

    const device = session.devices.get(input.deviceId);
    if (!device) {
      return { sessionId: input.sessionId, deviceId: input.deviceId, ignored: true };
    }

    if (input.socketId && device.socketId && device.socketId !== input.socketId) {
      return { sessionId: input.sessionId, deviceId: input.deviceId, ignored: true };
    }

    const wasConnected = device.connected;
    device.connected = false;
    device.socketId = null;
    device.lastSeenAt = now;
    session.lastActivityAt = now;

    if (wasConnected) {
      this.metrics.recordDisconnect();
      this.metrics.log(
        'info',
        'participant left',
        {
          sessionId: session.sessionId,
          deviceId: input.deviceId,
          role: device.role,
          reason: input.reason ?? 'leave',
        },
        correlationId
      );
    }

    return { sessionId: session.sessionId, deviceId: input.deviceId, ignored: false };
  }

  revokeDevice(input: RevokeDeviceInput): RevokeDeviceResult {
    const now = this.now();
    const correlationId = input.correlationId ?? this.metrics.newCorrelationId();
    const session = this.requireHostActor(input.sessionId, input.actorToken, input.actorDeviceId, now, correlationId);

    if (!input.deviceId && !input.tokenId) {
      throw new SessionControlError('PAIRING_INVALID', 'deviceId or tokenId is required');
    }

    let targetDeviceId = input.deviceId;
    let targetToken: InternalTokenRecord | undefined;

    if (input.tokenId) {
      const found = this.tokensById.get(input.tokenId);
      if (found && found.sessionId === session.sessionId) {
        targetToken = found;
        if (!targetDeviceId) targetDeviceId = found.deviceId;
      } else if (!targetDeviceId) {
        throw new SessionControlError('DEVICE_NOT_FOUND', 'Token not found in session');
      }
    }

    if (!targetDeviceId) {
      throw new SessionControlError('DEVICE_NOT_FOUND', 'Device not found in session');
    }

    if (targetDeviceId === session.hostDeviceId) {
      throw new SessionControlError('ROLE_FORBIDDEN', 'Host device cannot be revoked; close the session instead');
    }

    const device = session.devices.get(targetDeviceId);
    const hasTokensForDevice = this.hasSessionTokensForDevice(session, targetDeviceId);
    if (!device && !hasTokensForDevice && !targetToken) {
      throw new SessionControlError('DEVICE_NOT_FOUND', 'Device not found in session');
    }

    session.revokedDeviceIds.add(targetDeviceId);
    for (const tokenId of session.tokenIds) {
      const tokenRecord = this.tokensById.get(tokenId);
      if (tokenRecord && tokenRecord.deviceId === targetDeviceId) {
        tokenRecord.revoked = true;
        session.revokedTokenIds.add(tokenRecord.tokenId);
      }
    }

    if (targetToken) {
      targetToken.revoked = true;
      session.revokedTokenIds.add(targetToken.tokenId);
    }

    const socketId = device?.socketId ?? null;
    if (device) {
      device.connected = false;
      device.socketId = null;
      device.activeTokenId = null;
    }
    if (session.activeControllerDeviceId === targetDeviceId) {
      session.activeControllerDeviceId = null;
    }

    this.metrics.log(
      'info',
      'device revoked',
      {
        sessionId: session.sessionId,
        deviceId: targetDeviceId,
        tokenId: targetToken?.tokenId ?? null,
        socketId,
      },
      correlationId
    );

    return {
      sessionId: session.sessionId,
      deviceId: targetDeviceId,
      tokenId: targetToken?.tokenId ?? null,
      socketId,
    };
  }

  closeSession(input: CloseSessionInput): CloseSessionResult {
    const now = this.now();
    const correlationId = input.correlationId ?? this.metrics.newCorrelationId();
    const session = this.requireHostActor(input.sessionId, input.actorToken, input.actorDeviceId, now, correlationId);

    const socketIds: string[] = [];
    for (const device of session.devices.values()) {
      if (device.socketId) socketIds.push(device.socketId);
      device.connected = false;
      device.socketId = null;
      device.activeTokenId = null;
    }

    session.closedAt = now;
    this.pairingIndex.delete(session.pairingCode);
    this.revokeAllSessionTokens(session);

    this.metrics.log(
      'info',
      'session closed',
      { sessionId: session.sessionId, closedSocketCount: socketIds.length },
      correlationId
    );

    return {
      sessionId: session.sessionId,
      closedAt: now,
      socketIds,
    };
  }

  expireAbandonedSessions(now = this.now()): ExpireSessionsResult {
    const expiredSessionIds: string[] = [];
    const socketIds: string[] = [];

    for (const session of this.sessions.values()) {
      if (session.closedAt === null && session.expiredAt === null && this.isSessionExpired(session, now)) {
        const closedSockets = this.markSessionExpired(session, now);
        expiredSessionIds.push(session.sessionId);
        socketIds.push(...closedSockets);
      } else {
        const endedAt = session.closedAt ?? session.expiredAt;
        if (endedAt !== null && now - endedAt >= this.tombstoneRetentionMs) {
          this.purgeSessionTombstone(session);
        }
      }
    }

    for (const [key, state] of this.pairingAttempts) {
      if (now >= state.resetAt) {
        this.pairingAttempts.delete(key);
      }
    }

    return { expiredSessionIds, socketIds };
  }

  isDeviceSocketAuthorized(sessionId: string, deviceId: string, tokenId?: string): boolean {
    const now = this.now();
    const session = this.sessions.get(sessionId);
    if (!session || session.closedAt !== null || session.expiredAt !== null) return false;
    if (this.isSessionExpired(session, now)) {
      this.markSessionExpired(session, now);
      return false;
    }
    if (session.revokedDeviceIds.has(deviceId)) return false;
    if (tokenId) {
      if (session.revokedTokenIds.has(tokenId)) return false;
      const tokenRecord = this.tokensById.get(tokenId);
      if (!tokenRecord || tokenRecord.revoked || now >= tokenRecord.expiresAt) return false;
    }
    return true;
  }

  getSocketIdForDevice(sessionId: string, deviceId: string): string | null {
    const session = this.sessions.get(sessionId);
    if (!session || session.closedAt !== null || session.expiredAt !== null) return null;
    const device = session.devices.get(deviceId);
    return device?.connected ? device.socketId : null;
  }

  dispose(): void {
    if (this.cleanupTimer) {
      clearInterval(this.cleanupTimer);
      this.cleanupTimer = null;
    }
  }

  private generateUniquePairingCode(): string {
    for (let attempt = 0; attempt < 32; attempt++) {
      let code = '';
      for (let i = 0; i < PAIRING_CODE_LENGTH; i++) {
        code += PAIRING_CODE_ALPHABET[crypto.randomInt(PAIRING_CODE_ALPHABET.length)];
      }
      if (!this.pairingIndex.has(code)) return code;
    }
    throw new Error('Unable to allocate unique pairing code');
  }

  private issueJoinTokenForSession(
    session: InternalSessionRecord,
    role: JoinRole,
    ttlSeconds: number,
    deviceLabel: string | undefined,
    now: number
  ): MintJoinTokenResult {
    const deviceId = generateRandomId();
    const tokenId = generateRandomId();
    const joinToken = generateRandomId();
    const tokenHash = sha256Hex(joinToken);
    const expiresAt = now + ttlSeconds * 1000;

    session.devices.set(deviceId, {
      deviceId,
      role,
      deviceLabel,
      connected: false,
      hasConnectedBefore: false,
      socketId: null,
      activeTokenId: tokenId,
      joinedAt: now,
      lastSeenAt: now,
    });

    const tokenRecord: InternalTokenRecord = {
      tokenId,
      tokenHash,
      sessionId: session.sessionId,
      deviceId,
      role,
      expiresAt,
      revoked: false,
    };

    session.tokenIds.add(tokenId);
    session.lastActivityAt = now;
    this.tokensByHash.set(tokenHash, tokenRecord);
    this.tokensById.set(tokenId, tokenRecord);

    return {
      sessionId: session.sessionId,
      deviceId,
      tokenId,
      joinToken,
      role,
      ttlSeconds,
      expiresAt,
    };
  }

  private requireActiveSession(sessionId: string, now: number): InternalSessionRecord {
    const session = this.sessions.get(sessionId);
    if (!session) {
      throw new SessionControlError('SESSION_NOT_FOUND', 'Session not found');
    }
    if (session.closedAt !== null) {
      throw new SessionControlError('SESSION_CLOSED', 'Session is closed');
    }
    if (session.expiredAt !== null || this.isSessionExpired(session, now)) {
      this.markSessionExpired(session, now);
      throw new SessionControlError('SESSION_EXPIRED', 'Session has expired');
    }
    return session;
  }

  private requireHostActor(
    sessionId: string,
    actorToken: string | undefined,
    actorDeviceId: string | undefined,
    now: number,
    correlationId: string
  ): InternalSessionRecord {
    if (actorToken !== undefined) {
      const auth = this.authenticateToken(actorToken, sessionId, correlationId);
      if (auth.role !== 'host') {
        this.metrics.recordAuthFailure();
        throw new SessionControlError('ROLE_FORBIDDEN', 'Host role is required');
      }
      return this.requireActiveSession(sessionId, now);
    }

    if (actorDeviceId !== undefined) {
      const session = this.requireActiveSession(sessionId, now);
      if (session.revokedDeviceIds.has(actorDeviceId)) {
        this.metrics.recordAuthFailure();
        throw new SessionControlError('TOKEN_REVOKED', 'Device has been revoked');
      }
      const actorDevice = session.devices.get(actorDeviceId);
      if (!actorDevice || actorDevice.role !== 'host') {
        this.metrics.recordAuthFailure();
        throw new SessionControlError('ROLE_FORBIDDEN', 'Host role is required');
      }
      return session;
    }

    this.metrics.recordAuthFailure();
    throw new SessionControlError('INVALID_TOKEN', 'Authentication token is required');
  }

  private isSessionExpired(session: InternalSessionRecord, now: number): boolean {
    if (now >= session.expiresAt) return true;
    if (this.idleTtlMs > 0 && now - session.lastActivityAt >= this.idleTtlMs) return true;
    return false;
  }

  private markSessionExpired(session: InternalSessionRecord, now: number): string[] {
    if (session.expiredAt !== null) return [];
    const socketIds: string[] = [];
    for (const device of session.devices.values()) {
      if (device.socketId) socketIds.push(device.socketId);
      device.connected = false;
      device.socketId = null;
      device.activeTokenId = null;
    }
    session.expiredAt = now;
    this.pairingIndex.delete(session.pairingCode);
    this.revokeAllSessionTokens(session);

    this.metrics.log(
      'info',
      'session expired',
      { sessionId: session.sessionId, disconnectedSockets: socketIds.length },
      this.metrics.newCorrelationId()
    );
    return socketIds;
  }

  private revokeAllSessionTokens(session: InternalSessionRecord): void {
    for (const tokenId of session.tokenIds) {
      const record = this.tokensById.get(tokenId);
      if (record) {
        record.revoked = true;
      }
      session.revokedTokenIds.add(tokenId);
    }
  }

  private hasSessionTokensForDevice(session: InternalSessionRecord, deviceId: string): boolean {
    for (const tokenId of session.tokenIds) {
      const record = this.tokensById.get(tokenId);
      if (record && record.deviceId === deviceId) return true;
    }
    return false;
  }

  private purgeSessionTombstone(session: InternalSessionRecord): void {
    this.pairingIndex.delete(session.pairingCode);
    for (const tokenId of session.tokenIds) {
      const record = this.tokensById.get(tokenId);
      if (record) {
        this.tokensByHash.delete(record.tokenHash);
        this.tokensById.delete(tokenId);
      }
    }
    this.sessions.delete(session.sessionId);
  }

  private recordPairingFailure(clientKey: string, now: number, correlationId: string): void {
    const current = this.pairingAttempts.get(clientKey);
    const next: PairingAttemptState =
      !current || now >= current.resetAt
        ? { attempts: 1, resetAt: now + this.pairingLockoutMs }
        : { attempts: current.attempts + 1, resetAt: current.resetAt };
    this.pairingAttempts.set(clientKey, next);

    this.metrics.recordAuthFailure();
    this.metrics.log(
      'warn',
      'pairing code rejected',
      { clientKey, attempts: next.attempts },
      correlationId
    );
  }

  private toMetadata(session: InternalSessionRecord): SessionMetadata {
    const hostDevice = session.devices.get(session.hostDeviceId);
    const devices: SessionDeviceSummary[] = [];
    for (const device of session.devices.values()) {
      devices.push({
        deviceId: device.deviceId,
        role: device.role,
        ...(device.deviceLabel !== undefined ? { deviceLabel: device.deviceLabel } : {}),
        connected: device.connected,
        socketId: device.socketId,
        joinedAt: device.joinedAt,
        lastSeenAt: device.lastSeenAt,
      });
    }

    return {
      protocolVersion: SESSION_PROTOCOL_VERSION,
      sessionId: session.sessionId,
      gameId: session.gameId,
      hostType: session.hostType,
      supportedTransports: [...session.supportedTransports],
      hostDeviceId: session.hostDeviceId,
      hostConnected: Boolean(hostDevice?.connected),
      createdAt: session.createdAt,
      expiresAt: session.expiresAt,
      lastActivityAt: session.lastActivityAt,
      pairingExpiresAt: session.pairingExpiresAt,
      activeControllerDeviceId: session.activeControllerDeviceId,
      devices,
    };
  }
}
