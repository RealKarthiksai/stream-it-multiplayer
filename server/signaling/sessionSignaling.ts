import type { Namespace, Server as SocketIOServer, Socket } from 'socket.io';
import { z } from 'zod';
import {
  ControllerTestEventSchema,
  HeartbeatRequestSchema,
  SignalAnswerSchema,
  SignalIceRestartSchema,
  SignalIceSchema,
  SignalOfferSchema,
  SignalReadySchema,
  type SessionRole,
} from '../../shared/session/protocol.js';
import { isLoopbackAddress } from '../http/createHttpServer.js';
import { RateLimiter } from '../security/RateLimiter.js';
import {
  SessionControlError,
  type AuthenticatedToken,
  type SessionControlService,
} from '../sessionControl/SessionControlService.js';
import type { SessionMetrics } from '../sessionControl/SessionMetrics.js';

export const SESSION_SIGNAL_NAMESPACE = '/session-signal';
const DEFAULT_MAX_PAYLOAD_BYTES = 131_072;
const QUERY_TOKEN_KEY_PATTERN = /(token|secret|auth|credential|password)/i;

export interface SessionSocketData {
  sessionId?: string;
  deviceId?: string;
  tokenId?: string;
  role?: SessionRole;
  pendingAuth?: AuthenticatedToken;
  pendingDeviceLabel?: string;
}

export interface AttachSessionSignalingOptions {
  service: SessionControlService;
  metrics: SessionMetrics;
  env?: NodeJS.ProcessEnv;
  maxPayloadBytes?: number;
}

export interface SessionSignalingHandle {
  namespace: Namespace;
  disconnectSocket: (socketId: string, code?: string, message?: string) => void;
  closeSessionRoom: (sessionId: string, closedAt: number, socketIds?: string[]) => void;
  disconnectExpiredSockets: (socketIds: string[]) => void;
}

const SocketSessionJoinSchema = z.object({
  token: z.string().trim().min(1).max(512),
  sessionId: z.string().trim().min(1).max(128).optional(),
  deviceLabel: z.string().trim().min(1).max(64).optional(),
});

const SocketSessionLeaveSchema = z
  .object({
    sessionId: z.string().trim().min(1).max(128).optional(),
    reason: z.string().trim().min(1).max(128).optional(),
  })
  .optional()
  .default({});

const SocketSessionCloseSchema = z
  .object({
    sessionId: z.string().trim().min(1).max(128).optional(),
  })
  .optional()
  .default({});

function roomName(sessionId: string): string {
  return `session:${sessionId}`;
}

function hasQueryToken(query: Record<string, unknown>): boolean {
  return Object.keys(query).some((key) => QUERY_TOKEN_KEY_PATTERN.test(key));
}

function emitSignalError(
  socket: Socket,
  code: string,
  message: string,
  event?: string,
  ack?: (res: unknown) => void
): void {
  socket.emit('signal:error', { code, message, ...(event ? { event } : {}) });
  ack?.({ ok: false, code, error: message });
}

interface SocketRateLimiters {
  allow(event: string): boolean;
}

function createPerSocketLimiters(): SocketRateLimiters {
  const iceLimiter = new RateLimiter(120, 5_000);
  const offerLimiter = new RateLimiter(20, 5_000);
  const controllerLimiter = new RateLimiter(150, 5_000);
  const heartbeatLimiter = new RateLimiter(30, 10_000);
  const defaultLimiter = new RateLimiter(30, 5_000);

  return {
    allow(event: string): boolean {
      if (event === 'signal:ice') return iceLimiter.check('s').allowed;
      if (event === 'signal:offer' || event === 'signal:answer' || event === 'signal:ice-restart') {
        return offerLimiter.check('s').allowed;
      }
      if (event === 'controller:test-event') return controllerLimiter.check('s').allowed;
      if (event === 'session:heartbeat') return heartbeatLimiter.check('s').allowed;
      return defaultLimiter.check('s').allowed;
    },
  };
}

export function attachSessionSignaling(
  io: SocketIOServer,
  options: AttachSessionSignalingOptions
): SessionSignalingHandle {
  const { service, metrics } = options;
  const env = options.env ?? process.env;
  const maxPayloadBytes = options.maxPayloadBytes ?? DEFAULT_MAX_PAYLOAD_BYTES;
  const namespace = io.of(SESSION_SIGNAL_NAMESPACE);

  namespace.use((socket, next) => {
    const requireTls =
      env.PULSE_REQUIRE_TLS === '1' ||
      (env.NODE_ENV === 'production' && env.PULSE_ALLOW_INSECURE_HTTP !== '1');
    if (requireTls) {
      const remoteAddress = socket.request.socket.remoteAddress;
      const encrypted = Boolean((socket.request.socket as { encrypted?: boolean }).encrypted);
      if (!isLoopbackAddress(remoteAddress) && !encrypted) {
        metrics.recordAuthFailure();
        next(new Error('TLS_REQUIRED'));
        return;
      }
    }

    if (hasQueryToken(socket.handshake.query as Record<string, unknown>)) {
      metrics.recordAuthFailure();
      metrics.log('warn', 'rejected query string token on signaling handshake', {
        socketId: socket.id,
      });
      next(new Error('QUERY_TOKEN_FORBIDDEN'));
      return;
    }

    const auth = (socket.handshake.auth ?? {}) as Record<string, unknown>;
    const rawToken = typeof auth.token === 'string' ? auth.token.trim() : '';
    if (rawToken.length > 0) {
      const expectedSessionId =
        typeof auth.sessionId === 'string' && auth.sessionId.trim().length > 0
          ? auth.sessionId.trim()
          : undefined;
      try {
        const verified = service.authenticateToken(rawToken, expectedSessionId);
        const data = socket.data as SessionSocketData;
        data.pendingAuth = verified;
        if (typeof auth.deviceLabel === 'string' && auth.deviceLabel.trim().length > 0) {
          data.pendingDeviceLabel = auth.deviceLabel.trim().slice(0, 64);
        }
      } catch (err) {
        const code = err instanceof SessionControlError ? err.code : 'INVALID_TOKEN';
        next(new Error(code));
        return;
      }
    }

    next();
  });

  const completeJoin = (
    socket: Socket,
    auth: AuthenticatedToken,
    deviceLabel?: string
  ) => {
    const data = socket.data as SessionSocketData;
    const joined = service.joinParticipant({
      sessionId: auth.sessionId,
      deviceId: auth.deviceId,
      role: auth.role,
      socketId: socket.id,
      tokenId: auth.tokenId,
      deviceLabel,
    });

    if (joined.replacedSocketId) {
      const stale = namespace.sockets.get(joined.replacedSocketId);
      if (stale) {
        stale.emit('signal:error', {
          code: 'SESSION_REPLACED',
          message: 'Replaced by a reconnecting socket for the same device',
        });
        stale.disconnect(true);
      }
    }

    data.sessionId = auth.sessionId;
    data.deviceId = auth.deviceId;
    data.tokenId = auth.tokenId;
    data.role = auth.role;
    data.pendingAuth = undefined;
    data.pendingDeviceLabel = undefined;

    const room = roomName(auth.sessionId);
    void socket.join(room);
    socket.emit('session:joined', {
      sessionId: auth.sessionId,
      deviceId: auth.deviceId,
      role: auth.role,
      reconnected: joined.reconnected,
      session: joined.session,
    });
    socket.to(room).emit('session:peer-joined', {
      sessionId: auth.sessionId,
      deviceId: auth.deviceId,
      role: auth.role,
      reconnected: joined.reconnected,
    });
    return joined;
  };

  const disconnectRoomSockets = (sessionId: string, socketIds: readonly string[] = []): void => {
    const targets = new Set<string>(socketIds);
    const room = namespace.adapter.rooms.get(roomName(sessionId));
    if (room) {
      for (const id of room) targets.add(id);
    }
    for (const id of targets) {
      const sock = namespace.sockets.get(id);
      if (sock) {
        const data = sock.data as SessionSocketData;
        data.sessionId = undefined;
        sock.disconnect(true);
      }
    }
  };

  namespace.on('connection', (socket) => {
    const data = socket.data as SessionSocketData;
    const limiters = createPerSocketLimiters();

    if (data.pendingAuth) {
      try {
        completeJoin(socket, data.pendingAuth, data.pendingDeviceLabel);
      } catch (err) {
        const code = err instanceof SessionControlError ? err.code : 'INVALID_TOKEN';
        const message = err instanceof Error ? err.message : 'Unable to join session';
        emitSignalError(socket, code, message, 'connection');
        socket.disconnect(true);
        return;
      }
    }

    const onSafe = <T extends z.ZodTypeAny>(
      event: string,
      schema: T,
      handler: (payload: z.infer<T>, ack?: (res: unknown) => void) => void
    ) => {
      socket.on(event, (...args: unknown[]) => {
        const last = args[args.length - 1];
        const ack = typeof last === 'function' ? (last as (res: unknown) => void) : undefined;
        const rawPayload = args[0] === ack && ack ? {} : (args[0] ?? {});

        let serializedBytes = 0;
        try {
          serializedBytes = Buffer.byteLength(JSON.stringify(rawPayload), 'utf8');
        } catch {
          emitSignalError(socket, 'INVALID_INPUT', 'Malformed payload', event, ack);
          return;
        }
        if (serializedBytes > maxPayloadBytes) {
          emitSignalError(socket, 'INVALID_INPUT', 'Payload exceeds byte limit', event, ack);
          return;
        }
        if (!limiters.allow(event)) {
          emitSignalError(socket, 'RATE_LIMITED', 'Too many requests', event, ack);
          return;
        }

        const parsed = schema.safeParse(rawPayload);
        if (!parsed.success) {
          emitSignalError(
            socket,
            'INVALID_INPUT',
            parsed.error.issues[0]?.message ?? 'Invalid payload',
            event,
            ack
          );
          return;
        }

        try {
          handler(parsed.data, ack);
        } catch (err) {
          if (err instanceof SessionControlError) {
            emitSignalError(socket, err.code, err.message, event, ack);
            return;
          }
          emitSignalError(socket, 'INTERNAL', 'Signaling error', event, ack);
        }
      });
    };

    const requireAuthenticated = (event: string, ack?: (res: unknown) => void): boolean => {
      if (!data.sessionId || !data.deviceId || !data.role) {
        metrics.recordAuthFailure();
        emitSignalError(socket, 'INVALID_TOKEN', 'Socket is not authenticated', event, ack);
        return false;
      }
      if (!service.isDeviceSocketAuthorized(data.sessionId, data.deviceId, data.tokenId)) {
        metrics.recordAuthFailure();
        emitSignalError(
          socket,
          'TOKEN_REVOKED',
          'Session closed, expired, or device revoked',
          event,
          ack
        );
        data.sessionId = undefined;
        socket.disconnect(true);
        return false;
      }
      return true;
    };

    onSafe('session:join', SocketSessionJoinSchema, (payload, ack) => {
      if (data.sessionId && data.deviceId) {
        if (payload.sessionId && payload.sessionId !== data.sessionId) {
          metrics.recordCrossSessionBlocked();
          emitSignalError(
            socket,
            'CROSS_SESSION_FORBIDDEN',
            'Cannot join another session on an authenticated socket',
            'session:join',
            ack
          );
          return;
        }
        const auth = service.authenticateToken(payload.token, data.sessionId);
        if (auth.deviceId !== data.deviceId) {
          metrics.recordAuthFailure();
          emitSignalError(socket, 'ROLE_FORBIDDEN', 'Token device mismatch', 'session:join', ack);
          return;
        }
        const session = service.touchDevice(data.sessionId, data.deviceId, payload.deviceLabel);
        ack?.({
          ok: true,
          sessionId: data.sessionId,
          deviceId: data.deviceId,
          role: data.role,
          reconnected: false,
          replacedSocketId: null,
          session,
        });
        return;
      }

      const auth = service.authenticateToken(payload.token, payload.sessionId);
      const joined = completeJoin(socket, auth, payload.deviceLabel);
      ack?.({ ok: true, ...joined });
    });

    type RelayablePayload = {
      sessionId: string;
      senderDeviceId: string;
      targetRole?: SessionRole;
      targetDeviceId?: string;
    };

    const registerRelayEvent = <S extends z.ZodType<RelayablePayload>>(
      event: string,
      schema: S,
      options: { requireController?: boolean; onValid?: () => void } = {}
    ) => {
      onSafe(event, schema, (payload, ack) => {
        if (!requireAuthenticated(event, ack)) return;

        if (payload.sessionId !== data.sessionId) {
          metrics.recordCrossSessionBlocked();
          emitSignalError(
            socket,
            'CROSS_SESSION_FORBIDDEN',
            'Cross-session signaling is forbidden',
            event,
            ack
          );
          return;
        }

        if (payload.senderDeviceId !== data.deviceId) {
          metrics.recordAuthFailure();
          emitSignalError(
            socket,
            'ROLE_FORBIDDEN',
            'senderDeviceId does not match authenticated device',
            event,
            ack
          );
          return;
        }

        if (options.requireController && data.role !== 'controller') {
          metrics.recordAuthFailure();
          emitSignalError(
            socket,
            'ROLE_FORBIDDEN',
            'Only controller devices may send controller:test-event',
            event,
            ack
          );
          return;
        }

        options.onValid?.();

        const room = roomName(data.sessionId);
        if (payload.targetDeviceId) {
          const targetSocketId = service.getSocketIdForDevice(
            data.sessionId,
            payload.targetDeviceId
          );
          if (targetSocketId) {
            const targetSocket = namespace.sockets.get(targetSocketId);
            const targetData = targetSocket?.data as SessionSocketData | undefined;
            if (
              targetSocket &&
              targetData?.sessionId === data.sessionId &&
              (!payload.targetRole || targetData.role === payload.targetRole)
            ) {
              targetSocket.emit(event, payload);
            }
          }
        } else if (payload.targetRole) {
          const memberIds = namespace.adapter.rooms.get(room);
          if (memberIds) {
            for (const memberId of memberIds) {
              if (memberId === socket.id) continue;
              const member = namespace.sockets.get(memberId);
              const memberData = member?.data as SessionSocketData | undefined;
              if (
                member &&
                memberData?.sessionId === data.sessionId &&
                memberData.role === payload.targetRole
              ) {
                member.emit(event, payload);
              }
            }
          }
        } else {
          socket.to(room).emit(event, payload);
        }

        ack?.({ ok: true });
      });
    };

    registerRelayEvent('signal:offer', SignalOfferSchema);
    registerRelayEvent('signal:answer', SignalAnswerSchema);
    registerRelayEvent('signal:ice', SignalIceSchema);
    registerRelayEvent('signal:ice-restart', SignalIceRestartSchema, {
      onValid: () => {
        metrics.recordIceRestart();
      },
    });
    registerRelayEvent('signal:host-ready', SignalReadySchema);
    registerRelayEvent('signal:display-ready', SignalReadySchema);
    registerRelayEvent('signal:stream-metadata', SignalReadySchema);
    registerRelayEvent('controller:test-event', ControllerTestEventSchema, {
      requireController: true,
    });

    onSafe('session:heartbeat', HeartbeatRequestSchema, (payload, ack) => {
      if (!requireAuthenticated('session:heartbeat', ack)) return;
      if (payload.sessionId && payload.sessionId !== data.sessionId) {
        metrics.recordCrossSessionBlocked();
        emitSignalError(
          socket,
          'CROSS_SESSION_FORBIDDEN',
          'Cross-session heartbeat is forbidden',
          'session:heartbeat',
          ack
        );
        return;
      }
      if (payload.deviceId !== data.deviceId) {
        metrics.recordAuthFailure();
        emitSignalError(
          socket,
          'ROLE_FORBIDDEN',
          'Heartbeat deviceId does not match authenticated device',
          'session:heartbeat',
          ack
        );
        return;
      }
      const res = service.heartbeat({
        sessionId: data.sessionId!,
        deviceId: data.deviceId!,
        timestamp: payload.timestamp,
      });
      ack?.(res);
    });

    onSafe('session:leave', SocketSessionLeaveSchema, (payload, ack) => {
      if (!requireAuthenticated('session:leave', ack)) return;
      if (payload.sessionId && payload.sessionId !== data.sessionId) {
        metrics.recordCrossSessionBlocked();
        emitSignalError(
          socket,
          'CROSS_SESSION_FORBIDDEN',
          'Cross-session leave is forbidden',
          'session:leave',
          ack
        );
        return;
      }
      const sessionId = data.sessionId!;
      const deviceId = data.deviceId!;
      service.leaveParticipant({
        sessionId,
        deviceId,
        socketId: socket.id,
        reason: payload.reason,
      });
      const room = roomName(sessionId);
      void socket.leave(room);
      socket.to(room).emit('session:peer-left', {
        sessionId,
        deviceId,
        reason: payload.reason ?? 'leave',
      });
      data.sessionId = undefined;
      ack?.({ ok: true, sessionId, deviceId });
      socket.disconnect(true);
    });

    onSafe('session:close', SocketSessionCloseSchema, (payload, ack) => {
      if (!requireAuthenticated('session:close', ack)) return;
      if (payload.sessionId && payload.sessionId !== data.sessionId) {
        metrics.recordCrossSessionBlocked();
        emitSignalError(
          socket,
          'CROSS_SESSION_FORBIDDEN',
          'Cross-session close is forbidden',
          'session:close',
          ack
        );
        return;
      }
      if (data.role !== 'host') {
        metrics.recordAuthFailure();
        emitSignalError(
          socket,
          'ROLE_FORBIDDEN',
          'Only the host can close the session',
          'session:close',
          ack
        );
        return;
      }
      const sessionId = data.sessionId!;
      const result = service.closeSession({
        sessionId,
        actorDeviceId: data.deviceId,
      });
      namespace.to(roomName(sessionId)).emit('signal:session-closed', {
        sessionId,
        closedAt: result.closedAt,
      });
      ack?.({ ok: true, ...result });
      disconnectRoomSockets(sessionId, result.socketIds);
    });

    socket.on('disconnect', (reason) => {
      const sessionId = data.sessionId;
      const deviceId = data.deviceId;
      if (!sessionId || !deviceId) return;
      const res = service.leaveParticipant({
        sessionId,
        deviceId,
        socketId: socket.id,
        reason,
      });
      if (!res.ignored) {
        socket.to(roomName(sessionId)).emit('session:peer-left', {
          sessionId,
          deviceId,
          reason,
        });
      }
      data.sessionId = undefined;
    });
  });

  return {
    namespace,
    disconnectSocket: (socketId: string, code?: string, message?: string) => {
      const sock = namespace.sockets.get(socketId);
      if (!sock) return;
      if (code) {
        sock.emit('signal:error', { code, message: message ?? code });
      }
      const data = sock.data as SessionSocketData;
      data.sessionId = undefined;
      sock.disconnect(true);
    },
    closeSessionRoom: (sessionId: string, closedAt: number, socketIds: string[] = []) => {
      namespace.to(roomName(sessionId)).emit('signal:session-closed', { sessionId, closedAt });
      disconnectRoomSockets(sessionId, socketIds);
    },
    disconnectExpiredSockets: (socketIds: string[]) => {
      for (const id of socketIds) {
        const sock = namespace.sockets.get(id);
        if (sock) {
          sock.emit('signal:error', {
            code: 'SESSION_EXPIRED',
            message: 'Session has expired',
          });
          const data = sock.data as SessionSocketData;
          data.sessionId = undefined;
          sock.disconnect(true);
        }
      }
    },
  };
}
