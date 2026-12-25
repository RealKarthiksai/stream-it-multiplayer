import express, { type NextFunction, type Request, type Response, type Router } from 'express';
import { z } from 'zod';
import {
  ClientTelemetryReportSchema,
  CreateSessionRequestSchema,
  ExchangePairingCodeRequestSchema,
  HeartbeatRequestSchema,
  MintJoinTokenRequestSchema,
  RevokeDeviceRequestSchema,
} from '../../shared/session/protocol.js';
import { RateLimiter } from '../security/RateLimiter.js';
import { tokensEqual } from '../security/tokens.js';
import {
  SessionControlError,
  type SessionControlService,
} from '../sessionControl/SessionControlService.js';
import type { SessionMetrics } from '../sessionControl/SessionMetrics.js';
import {
  TurnCredentialError,
  type TurnCredentialService,
} from '../sessionControl/TurnCredentialService.js';
import { isLoopbackAddress } from './createHttpServer.js';

export interface SessionControlRouterDeps {
  service: SessionControlService;
  metrics: SessionMetrics;
  turnCredentialService: TurnCredentialService;
  env?: NodeJS.ProcessEnv;
  createLimiter?: RateLimiter;
  pairingLimiter?: RateLimiter;
  generalLimiter?: RateLimiter;
  onDeviceRevoked?: (socketId: string, sessionId: string, deviceId: string) => void;
  onParticipantLeft?: (sessionId: string, deviceId: string, socketId?: string) => void;
  onSessionClosed?: (sessionId: string, closedAt: number, socketIds: string[]) => void;
}

const RestJoinBodySchema = z
  .object({
    socketId: z.string().trim().min(1).max(128).optional(),
    deviceLabel: z.string().trim().min(1).max(64).optional(),
  })
  .optional()
  .default({});

const RestLeaveBodySchema = z
  .object({
    socketId: z.string().trim().min(1).max(128).optional(),
    reason: z.string().trim().min(1).max(128).optional(),
  })
  .optional()
  .default({});

function clientKey(req: Request): string {
  return req.ip ?? req.socket.remoteAddress ?? 'unknown';
}

function getParam(req: Request, name: string): string {
  const value = req.params[name];
  if (Array.isArray(value)) return value[0] ?? '';
  return value ?? '';
}

function isRequestSecure(req: Request): boolean {
  const socketEncrypted = Boolean((req.socket as { encrypted?: boolean }).encrypted);
  return Boolean(req.secure || socketEncrypted);
}

function extractCreatorCredential(req: Request): string | null {
  const auth = req.headers.authorization;
  if (typeof auth === 'string') {
    const match = /^Bearer\s+(.+)$/i.exec(auth.trim());
    if (match?.[1]) return match[1].trim();
  }
  const headerKey = req.headers['x-pulse-creator-key'];
  if (typeof headerKey === 'string' && headerKey.trim().length > 0) {
    return headerKey.trim();
  }
  return null;
}

function extractSessionToken(req: Request): string | null {
  const auth = req.headers.authorization;
  if (typeof auth === 'string') {
    const match = /^Bearer\s+(.+)$/i.exec(auth.trim());
    if (match?.[1]) return match[1].trim();
  }
  const headerToken = req.headers['x-pulse-session-token'];
  if (typeof headerToken === 'string' && headerToken.trim().length > 0) {
    return headerToken.trim();
  }
  return null;
}

function sendRateLimited(res: Response, retryAfterMs: number): void {
  res.status(429).json({
    ok: false,
    code: 'RATE_LIMITED',
    error: 'Too many requests',
    retryAfterMs,
  });
}

function sendValidationError(res: Response, err: z.ZodError): void {
  res.status(400).json({
    ok: false,
    code: 'INVALID_INPUT',
    error: err.issues[0]?.message ?? 'Invalid request payload',
  });
}

function handleRouteError(res: Response, err: unknown): void {
  if (err instanceof SessionControlError) {
    res.status(err.statusCode).json({
      ok: false,
      code: err.code,
      error: err.message,
    });
    return;
  }
  res.status(500).json({
    ok: false,
    code: 'INTERNAL',
    error: 'Internal server error',
  });
}

export function createSessionControlRouter(deps: SessionControlRouterDeps): Router {
  const router = express.Router();
  const { service, metrics, turnCredentialService } = deps;
  const env = deps.env ?? process.env;

  const createLimiter = deps.createLimiter ?? new RateLimiter(30, 60_000);
  const pairingLimiter = deps.pairingLimiter ?? new RateLimiter(20, 60_000);
  const generalLimiter = deps.generalLimiter ?? new RateLimiter(240, 10_000);

  router.use((_req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    next();
  });

  // Enforce TLS for non-loopback requests when required or in production without explicit opt-out.
  router.use((req: Request, res: Response, next: NextFunction) => {
    const requireTls =
      env.PULSE_REQUIRE_TLS === '1' ||
      (env.NODE_ENV === 'production' && env.PULSE_ALLOW_INSECURE_HTTP !== '1');
    if (requireTls && !isLoopbackAddress(req.socket.remoteAddress) && !isRequestSecure(req)) {
      metrics.recordAuthFailure();
      res.status(403).json({
        ok: false,
        code: 'TLS_REQUIRED',
        error: 'HTTPS is required for non-loopback session control requests',
      });
      return;
    }
    next();
  });

  router.use((req: Request, res: Response, next: NextFunction) => {
    const limit = generalLimiter.check(clientKey(req));
    if (!limit.allowed) {
      sendRateLimited(res, limit.retryAfterMs);
      return;
    }
    next();
  });

  const requireCreatorAuth = (req: Request, res: Response, next: NextFunction): void => {
    const secret = env.PULSE_SESSION_CREATOR_SECRET?.trim() ?? '';
    const isProd = env.NODE_ENV === 'production';
    const allowDevCreator = env.PULSE_ALLOW_DEV_CREATOR === '1';

    if (secret.length > 0 || isProd) {
      if (secret.length === 0) {
        metrics.recordAuthFailure();
        res.status(401).json({
          ok: false,
          code: 'INVALID_TOKEN',
          error: 'PULSE_SESSION_CREATOR_SECRET is required in production',
        });
        return;
      }
      const presented = extractCreatorCredential(req);
      if (!presented || !tokensEqual(presented, secret)) {
        metrics.recordAuthFailure();
        res.status(401).json({
          ok: false,
          code: 'INVALID_TOKEN',
          error: 'Invalid or missing creator credentials',
        });
        return;
      }
      next();
      return;
    }

    if (allowDevCreator || isLoopbackAddress(req.socket.remoteAddress)) {
      next();
      return;
    }

    metrics.recordAuthFailure();
    res.status(403).json({
      ok: false,
      code: 'ROLE_FORBIDDEN',
      error: 'Creator authentication required for non-loopback requests',
    });
  };

  router.post('/', requireCreatorAuth, (req: Request, res: Response) => {
    const limit = createLimiter.check(clientKey(req));
    if (!limit.allowed) {
      sendRateLimited(res, limit.retryAfterMs);
      return;
    }
    const parsed = CreateSessionRequestSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      sendValidationError(res, parsed.error);
      return;
    }
    try {
      const correlationId = metrics.newCorrelationId();
      const created = service.createSession({ ...parsed.data, correlationId });
      res.status(201).json({ ok: true, ...created });
    } catch (err) {
      handleRouteError(res, err);
    }
  });

  router.post('/pairing/exchange', (req: Request, res: Response) => {
    const key = clientKey(req);
    const limit = pairingLimiter.check(key);
    if (!limit.allowed) {
      sendRateLimited(res, limit.retryAfterMs);
      return;
    }
    const parsed = ExchangePairingCodeRequestSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      sendValidationError(res, parsed.error);
      return;
    }
    try {
      const correlationId = metrics.newCorrelationId();
      const exchanged = service.exchangePairingCode({
        ...parsed.data,
        clientKey: key,
        correlationId,
      });
      res.status(200).json({ ok: true, ...exchanged });
    } catch (err) {
      handleRouteError(res, err);
    }
  });

  const requireSessionAuth = (req: Request, res: Response) => {
    const sessionId = getParam(req, 'sessionId');
    const token = extractSessionToken(req);
    if (!token) {
      metrics.recordAuthFailure();
      res.status(401).json({
        ok: false,
        code: 'INVALID_TOKEN',
        error: 'Missing session authentication token',
      });
      return null;
    }
    try {
      const correlationId = metrics.newCorrelationId();
      const auth = service.authenticateToken(token, sessionId, correlationId);
      return { auth, token, sessionId, correlationId };
    } catch (err) {
      handleRouteError(res, err);
      return null;
    }
  };

  router.get('/:sessionId', (req: Request, res: Response) => {
    const ctx = requireSessionAuth(req, res);
    if (!ctx) return;
    try {
      const session = service.getSessionMetadata(ctx.sessionId);
      res.status(200).json({ ok: true, session });
    } catch (err) {
      handleRouteError(res, err);
    }
  });

  router.post('/:sessionId/tokens', (req: Request, res: Response) => {
    const ctx = requireSessionAuth(req, res);
    if (!ctx) return;
    const parsed = MintJoinTokenRequestSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      sendValidationError(res, parsed.error);
      return;
    }
    try {
      const minted = service.mintJoinToken({
        sessionId: ctx.sessionId,
        actorToken: ctx.token,
        ...parsed.data,
        correlationId: ctx.correlationId,
      });
      res.status(201).json({ ok: true, ...minted });
    } catch (err) {
      handleRouteError(res, err);
    }
  });

  router.post('/:sessionId/join', (req: Request, res: Response) => {
    const ctx = requireSessionAuth(req, res);
    if (!ctx) return;
    const parsed = RestJoinBodySchema.safeParse(req.body);
    if (!parsed.success) {
      sendValidationError(res, parsed.error);
      return;
    }
    try {
      if (parsed.data.socketId) {
        const joined = service.joinParticipant({
          sessionId: ctx.sessionId,
          deviceId: ctx.auth.deviceId,
          role: ctx.auth.role,
          socketId: parsed.data.socketId,
          tokenId: ctx.auth.tokenId,
          deviceLabel: parsed.data.deviceLabel,
          correlationId: ctx.correlationId,
        });
        res.status(200).json({ ok: true, ...joined });
        return;
      }
      const session = service.touchDevice(
        ctx.sessionId,
        ctx.auth.deviceId,
        parsed.data.deviceLabel
      );
      res.status(200).json({
        ok: true,
        sessionId: ctx.sessionId,
        deviceId: ctx.auth.deviceId,
        role: ctx.auth.role,
        session,
      });
    } catch (err) {
      handleRouteError(res, err);
    }
  });

  router.post('/:sessionId/heartbeat', (req: Request, res: Response) => {
    const ctx = requireSessionAuth(req, res);
    if (!ctx) return;
    const parsed = HeartbeatRequestSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      sendValidationError(res, parsed.error);
      return;
    }
    if (parsed.data.sessionId && parsed.data.sessionId !== ctx.sessionId) {
      metrics.recordCrossSessionBlocked();
      res.status(403).json({
        ok: false,
        code: 'CROSS_SESSION_FORBIDDEN',
        error: 'Session ID mismatch in heartbeat',
      });
      return;
    }
    if (parsed.data.deviceId !== ctx.auth.deviceId) {
      metrics.recordAuthFailure();
      res.status(403).json({
        ok: false,
        code: 'ROLE_FORBIDDEN',
        error: 'Heartbeat deviceId does not match authenticated device',
      });
      return;
    }
    try {
      const result = service.heartbeat({
        sessionId: ctx.sessionId,
        deviceId: ctx.auth.deviceId,
        timestamp: parsed.data.timestamp,
        correlationId: ctx.correlationId,
      });
      res.status(200).json(result);
    } catch (err) {
      handleRouteError(res, err);
    }
  });

  router.post('/:sessionId/leave', (req: Request, res: Response) => {
    const ctx = requireSessionAuth(req, res);
    if (!ctx) return;
    const parsed = RestLeaveBodySchema.safeParse(req.body);
    if (!parsed.success) {
      sendValidationError(res, parsed.error);
      return;
    }
    try {
      const result = service.leaveParticipant({
        sessionId: ctx.sessionId,
        deviceId: ctx.auth.deviceId,
        socketId: parsed.data.socketId,
        reason: parsed.data.reason,
        correlationId: ctx.correlationId,
      });
      deps.onParticipantLeft?.(ctx.sessionId, ctx.auth.deviceId, parsed.data.socketId);
      res.status(200).json({ ok: true, ...result });
    } catch (err) {
      handleRouteError(res, err);
    }
  });

  router.post('/:sessionId/revoke', (req: Request, res: Response) => {
    const ctx = requireSessionAuth(req, res);
    if (!ctx) return;
    const parsed = RevokeDeviceRequestSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      sendValidationError(res, parsed.error);
      return;
    }
    try {
      const result = service.revokeDevice({
        sessionId: ctx.sessionId,
        actorToken: ctx.token,
        deviceId: parsed.data.deviceId,
        tokenId: parsed.data.tokenId,
        correlationId: ctx.correlationId,
      });
      if (result.socketId) {
        deps.onDeviceRevoked?.(result.socketId, ctx.sessionId, result.deviceId);
      }
      res.status(200).json({ ok: true, ...result });
    } catch (err) {
      handleRouteError(res, err);
    }
  });

  router.post('/:sessionId/close', (req: Request, res: Response) => {
    const ctx = requireSessionAuth(req, res);
    if (!ctx) return;
    try {
      const result = service.closeSession({
        sessionId: ctx.sessionId,
        actorToken: ctx.token,
        correlationId: ctx.correlationId,
      });
      deps.onSessionClosed?.(ctx.sessionId, result.closedAt, result.socketIds);
      res.status(200).json({ ok: true, ...result });
    } catch (err) {
      handleRouteError(res, err);
    }
  });

  router.post('/:sessionId/turn-credentials', (req: Request, res: Response) => {
    const ctx = requireSessionAuth(req, res);
    if (!ctx) return;
    try {
      const creds = turnCredentialService.issueCredentials({
        sessionId: ctx.sessionId,
        deviceId: ctx.auth.deviceId,
      });
      metrics.recordTurnIssued();
      res.status(200).json({ ok: true, ...creds });
    } catch (err) {
      if (err instanceof TurnCredentialError && err.code === 'TURN_SECRET_MISSING') {
        metrics.recordTurnRefused();
        res.status(503).json({
          ok: false,
          code: err.code,
          error: err.message,
        });
        return;
      }
      handleRouteError(res, err);
    }
  });

  router.post('/:sessionId/telemetry', (req: Request, res: Response) => {
    const ctx = requireSessionAuth(req, res);
    if (!ctx) return;
    const parsed = ClientTelemetryReportSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      sendValidationError(res, parsed.error);
      return;
    }
    if (parsed.data.sessionId !== ctx.sessionId) {
      metrics.recordCrossSessionBlocked();
      res.status(403).json({
        ok: false,
        code: 'CROSS_SESSION_FORBIDDEN',
        error: 'Telemetry sessionId does not match route sessionId',
      });
      return;
    }
    if (parsed.data.deviceId !== ctx.auth.deviceId) {
      metrics.recordAuthFailure();
      res.status(403).json({
        ok: false,
        code: 'ROLE_FORBIDDEN',
        error: 'Telemetry deviceId does not match authenticated device',
      });
      return;
    }
    try {
      metrics.recordTelemetry(parsed.data, ctx.correlationId);
      res.status(200).json({ ok: true });
    } catch (err) {
      handleRouteError(res, err);
    }
  });

  router.get('/:sessionId/metrics', (req: Request, res: Response) => {
    const ctx = requireSessionAuth(req, res);
    if (!ctx) return;
    if (ctx.auth.role !== 'host') {
      metrics.recordAuthFailure();
      res.status(403).json({
        ok: false,
        code: 'ROLE_FORBIDDEN',
        error: 'Only the host can view session metrics',
      });
      return;
    }
    res.status(200).json({
      ok: true,
      sessionId: ctx.sessionId,
      metrics: metrics.snapshot(),
    });
  });

  return router;
}
