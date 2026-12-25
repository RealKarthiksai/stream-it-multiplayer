import crypto from 'node:crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SESSION_PROTOCOL_VERSION, scrubLogValue } from '../../shared/session/protocol.js';
import {
  SessionControlError,
  SessionControlService,
} from '../../server/sessionControl/SessionControlService.js';
import { SessionMetrics, type StructuredLogEntry } from '../../server/sessionControl/SessionMetrics.js';
import {
  TurnCredentialError,
  TurnCredentialService,
} from '../../server/sessionControl/TurnCredentialService.js';

describe('TurnCredentialService', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('mints ephemeral coturn HMAC-SHA1 time-limited credentials when TURN URLs and secret are set', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-01-01T00:00:00.000Z'));
    const nowUnix = Math.floor(Date.now() / 1000);

    const service = new TurnCredentialService({
      NODE_ENV: 'production',
      PULSE_TURN_URLS: 'turn:turn1.example.com:3478?transport=udp, turns:turn2.example.com:5349?transport=tcp',
      PULSE_STUN_URLS: 'stun:stun.example.com:3478',
      PULSE_TURN_SHARED_SECRET: 'coturn-hmac-secret',
      PULSE_TURN_TTL_SECONDS: '600',
    });

    const issued = service.issueCredentials({
      sessionId: 'sess-123',
      deviceId: 'dev-456',
    });

    const expectedExpiry = nowUnix + 600;
    const expectedUsername = `${expectedExpiry}:sess-123:dev-456`;
    const expectedCredential = crypto
      .createHmac('sha1', 'coturn-hmac-secret')
      .update(expectedUsername)
      .digest('base64');

    expect(issued.devMode).toBe(false);
    expect(issued.turnConfigured).toBe(true);
    expect(issued.ttlSeconds).toBe(600);
    expect(issued.expiresAt).toBe(expectedExpiry);
    expect(issued.iceServers).toEqual([
      { urls: 'stun:stun.example.com:3478' },
      {
        urls: 'turn:turn1.example.com:3478?transport=udp',
        username: expectedUsername,
        credential: expectedCredential,
      },
      {
        urls: 'turns:turn2.example.com:5349?transport=tcp',
        username: expectedUsername,
        credential: expectedCredential,
      },
    ]);
  });

  it('throws TURN_SECRET_MISSING when PULSE_TURN_URLS is set without PULSE_TURN_SHARED_SECRET', () => {
    const service = new TurnCredentialService({
      NODE_ENV: 'production',
      PULSE_TURN_URLS: 'turn:turn.example.com:3478',
      PULSE_TURN_SHARED_SECRET: '   ',
    });

    expect(() =>
      service.issueCredentials({ sessionId: 'sess-1', deviceId: 'dev-1' })
    ).toThrowError(TurnCredentialError);

    try {
      service.issueCredentials({ sessionId: 'sess-1', deviceId: 'dev-1' });
    } catch (err) {
      expect(err).toBeInstanceOf(TurnCredentialError);
      expect((err as TurnCredentialError).code).toBe('TURN_SECRET_MISSING');
    }
  });

  it('reports devMode: true when PULSE_TURN_URLS is empty', () => {
    const service = new TurnCredentialService({
      NODE_ENV: 'development',
      PULSE_TURN_URLS: '',
      PULSE_STUN_URLS: 'stun:stun.l.google.com:19302',
    });

    const issued = service.issueCredentials({
      sessionId: 'sess-dev',
      deviceId: 'dev-dev',
    });

    expect(issued.devMode).toBe(true);
    expect(issued.turnConfigured).toBe(false);
    expect(issued.expiresAt).toBeNull();
    expect(issued.iceServers).toEqual([{ urls: 'stun:stun.l.google.com:19302' }]);
    expect(issued.warning).toMatch(/ICE dev mode is active/i);
  });
});

describe('scrubLogValue', () => {
  it('redacts sensitive credential/token keys and SDP candidate/connection IP lines', () => {
    const rawSdp = [
      'v=0',
      'o=- 123456 2 IN IP4 127.0.0.1',
      's=-',
      'c=IN IP4 192.168.1.42',
      'm=application 9 UDP/DTLS/SCTP webrtc-datachannel',
      'a=ice-ufrag:abcd',
      'a=candidate:1 1 UDP 2122260223 192.168.1.42 54321 typ host',
      'a=candidate:2 1 UDP 1686052607 203.0.113.9 54322 typ srflx raddr 192.168.1.42 rport 54321',
    ].join('\r\n');

    const input = {
      token: 'raw-token-value',
      joinToken: 'raw-join-token',
      hostToken: 'raw-host-token',
      credential: 'raw-turn-credential',
      password: 'raw-password',
      secret: 'raw-secret',
      sessionId: 'sess-safe-id',
      nested: {
        sdp: rawSdp,
        iceCandidates: ['a=candidate:3 1 UDP 123 10.0.0.5 9000 typ host'],
        authSecret: 'nested-secret',
      },
    };

    const scrubbed = scrubLogValue(input);

    expect(scrubbed.token).toBe('[redacted]');
    expect(scrubbed.joinToken).toBe('[redacted]');
    expect(scrubbed.hostToken).toBe('[redacted]');
    expect(scrubbed.credential).toBe('[redacted]');
    expect(scrubbed.password).toBe('[redacted]');
    expect(scrubbed.secret).toBe('[redacted]');
    expect(scrubbed.sessionId).toBe('sess-safe-id');
    expect(scrubbed.nested.authSecret).toBe('[redacted]');

    expect(scrubbed.nested.sdp).not.toContain('192.168.1.42');
    expect(scrubbed.nested.sdp).not.toContain('203.0.113.9');
    expect(scrubbed.nested.sdp).toContain('c=[redacted]');
    expect(scrubbed.nested.sdp).toContain('a=candidate:[redacted]');
    expect(scrubbed.nested.sdp).toContain('a=ice-ufrag:abcd');
    expect(scrubbed.nested.iceCandidates).toEqual(['a=candidate:[redacted]']);
  });
});

describe('SessionControlService', () => {
  const createdServices: SessionControlService[] = [];

  function makeService(options: {
    startMs?: number;
    sessionTtlMs?: number;
    idleTtlMs?: number;
    pairingTtlMs?: number;
    maxPairingAttempts?: number;
  } = {}) {
    let currentNow = options.startMs ?? 1_000_000;
    const logs: StructuredLogEntry[] = [];
    const metrics = new SessionMetrics({
      silent: true,
      logSink: (entry) => logs.push(entry),
    });
    const service = new SessionControlService({
      metrics,
      now: () => currentNow,
      cleanupIntervalMs: 0,
      sessionTtlMs: options.sessionTtlMs ?? 60_000,
      idleTtlMs: options.idleTtlMs ?? 30_000,
      pairingTtlMs: options.pairingTtlMs ?? 10_000,
      maxPairingAttempts: options.maxPairingAttempts ?? 5,
    });
    createdServices.push(service);
    return {
      service,
      metrics,
      logs,
      advance: (ms: number) => {
        currentNow += ms;
      },
      now: () => currentNow,
    };
  }

  afterEach(() => {
    for (const svc of createdServices.splice(0)) {
      svc.dispose();
    }
  });

  it('creates sessions and returns metadata for valid sessions while rejecting unknown sessions', () => {
    const { service } = makeService();
    const created = service.createSession({
      gameId: 'mega-arena',
      hostType: 'laptop',
      supportedTransports: ['webrtc', 'websocket'],
      deviceLabel: 'Host Laptop',
    });

    expect(created.protocolVersion).toBe(SESSION_PROTOCOL_VERSION);
    expect(created.sessionId).toBeTruthy();
    expect(created.hostToken).toBeTruthy();
    expect(created.pairingCode).toMatch(/^[A-Z2-9]{6}$/);

    const metadata = service.getSessionMetadata(created.sessionId);
    expect(metadata.sessionId).toBe(created.sessionId);
    expect(metadata.hostType).toBe('laptop');
    expect(metadata.hostDeviceId).toBe(created.hostDeviceId);
    expect(metadata.devices).toHaveLength(1);
    expect(metadata.devices[0]?.role).toBe('host');

    const auth = service.authenticateToken(created.hostToken, created.sessionId);
    expect(auth.role).toBe('host');
    expect(auth.deviceId).toBe(created.hostDeviceId);

    // Unauthorized access checks: wrong session or unknown session
    expect(() => service.getSessionMetadata('non-existent-session')).toThrowError(
      SessionControlError
    );
    try {
      service.getSessionMetadata('non-existent-session');
    } catch (err) {
      expect((err as SessionControlError).code).toBe('SESSION_NOT_FOUND');
    }

    const other = service.createSession({
      gameId: 'sumo',
      hostType: 'cloud',
      supportedTransports: ['turn-relay'],
    });
    expect(() => service.authenticateToken(created.hostToken, other.sessionId)).toThrowError(
      SessionControlError
    );
    try {
      service.authenticateToken(created.hostToken, other.sessionId);
    } catch (err) {
      expect((err as SessionControlError).code).toBe('ROLE_FORBIDDEN');
    }
  });

  it('mints role-scoped join tokens with TTL and restricts minting to host', () => {
    const { service, advance, now } = makeService({
      sessionTtlMs: 120_000,
      idleTtlMs: 120_000,
    });
    const created = service.createSession({
      gameId: 'mega-arena',
      hostType: 'laptop',
      supportedTransports: ['webrtc'],
    });

    const displayMint = service.mintJoinToken({
      sessionId: created.sessionId,
      actorToken: created.hostToken,
      role: 'display',
      ttlSeconds: 45,
      deviceLabel: 'TV Display',
    });

    expect(displayMint.role).toBe('display');
    expect(displayMint.ttlSeconds).toBe(45);
    expect(displayMint.expiresAt).toBe(now() + 45_000);

    const displayAuth = service.authenticateToken(displayMint.joinToken, created.sessionId);
    expect(displayAuth.role).toBe('display');
    expect(displayAuth.deviceId).toBe(displayMint.deviceId);

    // Non-host token cannot mint join tokens
    try {
      service.mintJoinToken({
        sessionId: created.sessionId,
        actorToken: displayMint.joinToken,
        role: 'controller',
      });
      expect.unreachable('Expected ROLE_FORBIDDEN');
    } catch (err) {
      expect((err as SessionControlError).code).toBe('ROLE_FORBIDDEN');
    }

    // Token expires after its TTL
    advance(45_000);
    try {
      service.authenticateToken(displayMint.joinToken, created.sessionId);
      expect.unreachable('Expected TOKEN_EXPIRED');
    } catch (err) {
      expect((err as SessionControlError).code).toBe('TOKEN_EXPIRED');
    }
  });

  it('exchanges valid pairing codes, rejects expired codes, and locks out after 5 failed attempts', () => {
    const { service, advance } = makeService({
      pairingTtlMs: 10_000,
      sessionTtlMs: 120_000,
      idleTtlMs: 120_000,
      maxPairingAttempts: 5,
    });
    const created = service.createSession({
      gameId: 'mega-arena',
      hostType: 'laptop',
      supportedTransports: ['webrtc'],
    });

    // Valid exchange (with lowercase and whitespace)
    const exchanged = service.exchangePairingCode({
      pairingCode: ` ${created.pairingCode.toLowerCase()} `,
      role: 'controller',
      deviceLabel: 'Phone 1',
      clientKey: 'good-client',
    });
    expect(exchanged.sessionId).toBe(created.sessionId);
    expect(exchanged.role).toBe('controller');
    expect(service.authenticateToken(exchanged.joinToken, created.sessionId).role).toBe(
      'controller'
    );

    // 5 failed attempts trigger PAIRING_LOCKED on the next attempt
    for (let i = 0; i < 5; i++) {
      try {
        service.exchangePairingCode({
          pairingCode: 'WRONG9',
          role: 'controller',
          clientKey: 'brute-force-client',
        });
        expect.unreachable('Expected PAIRING_INVALID');
      } catch (err) {
        expect((err as SessionControlError).code).toBe('PAIRING_INVALID');
      }
    }

    try {
      service.exchangePairingCode({
        pairingCode: created.pairingCode,
        role: 'controller',
        clientKey: 'brute-force-client',
      });
      expect.unreachable('Expected PAIRING_LOCKED');
    } catch (err) {
      expect((err as SessionControlError).code).toBe('PAIRING_LOCKED');
    }

    // Expired pairing code
    advance(10_000);
    try {
      service.exchangePairingCode({
        pairingCode: created.pairingCode,
        role: 'controller',
        clientKey: 'fresh-client',
      });
      expect.unreachable('Expected PAIRING_EXPIRED');
    } catch (err) {
      expect((err as SessionControlError).code).toBe('PAIRING_EXPIRED');
    }
  });

  it('authenticates tokens and rejects wrong role, expired, and revoked tokens', () => {
    const { service, advance } = makeService({ sessionTtlMs: 120_000, idleTtlMs: 120_000 });
    const sessionA = service.createSession({
      gameId: 'mega-arena',
      hostType: 'laptop',
      supportedTransports: ['webrtc'],
    });
    const sessionB = service.createSession({
      gameId: 'sumo',
      hostType: 'laptop',
      supportedTransports: ['webrtc'],
    });

    const controller = service.mintJoinToken({
      sessionId: sessionA.sessionId,
      actorToken: sessionA.hostToken,
      role: 'controller',
      ttlSeconds: 30,
    });
    const display = service.mintJoinToken({
      sessionId: sessionA.sessionId,
      actorToken: sessionA.hostToken,
      role: 'display',
      ttlSeconds: 60,
    });

    // Cross-session / wrong role checks -> ROLE_FORBIDDEN
    try {
      service.authenticateToken(controller.joinToken, sessionB.sessionId);
      expect.unreachable('Expected ROLE_FORBIDDEN');
    } catch (err) {
      expect((err as SessionControlError).code).toBe('ROLE_FORBIDDEN');
    }

    try {
      service.closeSession({
        sessionId: sessionA.sessionId,
        actorToken: controller.joinToken,
      });
      expect.unreachable('Expected ROLE_FORBIDDEN');
    } catch (err) {
      expect((err as SessionControlError).code).toBe('ROLE_FORBIDDEN');
    }

    // Revoked token -> TOKEN_REVOKED
    service.revokeDevice({
      sessionId: sessionA.sessionId,
      actorToken: sessionA.hostToken,
      deviceId: display.deviceId,
    });
    try {
      service.authenticateToken(display.joinToken, sessionA.sessionId);
      expect.unreachable('Expected TOKEN_REVOKED');
    } catch (err) {
      expect((err as SessionControlError).code).toBe('TOKEN_REVOKED');
    }

    // Expired token -> TOKEN_EXPIRED
    advance(30_000);
    try {
      service.authenticateToken(controller.joinToken, sessionA.sessionId);
      expect.unreachable('Expected TOKEN_EXPIRED');
    } catch (err) {
      expect((err as SessionControlError).code).toBe('TOKEN_EXPIRED');
    }
  });

  it('handles joinParticipant reconnects by replacing socketId without ghost duplicate devices', () => {
    const { service, metrics } = makeService();
    const created = service.createSession({
      gameId: 'mega-arena',
      hostType: 'laptop',
      supportedTransports: ['webrtc'],
    });
    const controller = service.mintJoinToken({
      sessionId: created.sessionId,
      actorToken: created.hostToken,
      role: 'controller',
    });

    const firstJoin = service.joinParticipant({
      sessionId: created.sessionId,
      deviceId: controller.deviceId,
      role: 'controller',
      socketId: 'sock-1',
      tokenId: controller.tokenId,
    });

    expect(firstJoin.reconnected).toBe(false);
    expect(firstJoin.replacedSocketId).toBeNull();
    expect(firstJoin.session.devices.filter((d) => d.deviceId === controller.deviceId)).toHaveLength(
      1
    );

    const secondJoin = service.joinParticipant({
      sessionId: created.sessionId,
      deviceId: controller.deviceId,
      role: 'controller',
      socketId: 'sock-2',
      tokenId: controller.tokenId,
    });

    expect(secondJoin.reconnected).toBe(true);
    expect(secondJoin.replacedSocketId).toBe('sock-1');

    const deviceEntries = secondJoin.session.devices.filter(
      (d) => d.deviceId === controller.deviceId
    );
    expect(deviceEntries).toHaveLength(1);
    expect(deviceEntries[0]?.socketId).toBe('sock-2');
    expect(deviceEntries[0]?.connected).toBe(true);
    expect(metrics.snapshot().reconnects).toBe(1);
  });

  it('revokes devices, closes sessions, and expires abandoned sessions', () => {
    const { service, advance } = makeService({
      sessionTtlMs: 50_000,
      idleTtlMs: 20_000,
    });

    const s1 = service.createSession({
      gameId: 'mega-arena',
      hostType: 'laptop',
      supportedTransports: ['webrtc'],
    });
    const ctrl = service.mintJoinToken({
      sessionId: s1.sessionId,
      actorToken: s1.hostToken,
      role: 'controller',
    });
    service.joinParticipant({
      sessionId: s1.sessionId,
      deviceId: s1.hostDeviceId,
      role: 'host',
      socketId: 'host-sock-1',
      tokenId: s1.hostTokenId,
    });
    service.joinParticipant({
      sessionId: s1.sessionId,
      deviceId: ctrl.deviceId,
      role: 'controller',
      socketId: 'ctrl-sock-1',
      tokenId: ctrl.tokenId,
    });

    const revoked = service.revokeDevice({
      sessionId: s1.sessionId,
      actorToken: s1.hostToken,
      deviceId: ctrl.deviceId,
    });
    expect(revoked.socketId).toBe('ctrl-sock-1');
    expect(service.isDeviceSocketAuthorized(s1.sessionId, ctrl.deviceId, ctrl.tokenId)).toBe(false);

    const closed = service.closeSession({
      sessionId: s1.sessionId,
      actorToken: s1.hostToken,
    });
    expect(closed.socketIds).toEqual(['host-sock-1']);

    try {
      service.getSessionMetadata(s1.sessionId);
      expect.unreachable('Expected SESSION_CLOSED');
    } catch (err) {
      expect((err as SessionControlError).code).toBe('SESSION_CLOSED');
    }

    // Idle session expiration
    const s2 = service.createSession({
      gameId: 'sumo',
      hostType: 'cloud',
      supportedTransports: ['turn-relay'],
    });
    service.joinParticipant({
      sessionId: s2.sessionId,
      deviceId: s2.hostDeviceId,
      role: 'host',
      socketId: 'host-sock-2',
      tokenId: s2.hostTokenId,
    });

    advance(20_000);
    const expired = service.expireAbandonedSessions();
    expect(expired.expiredSessionIds).toContain(s2.sessionId);
    expect(expired.socketIds).toContain('host-sock-2');

    try {
      service.authenticateToken(s2.hostToken, s2.sessionId);
      expect.unreachable('Expected SESSION_EXPIRED');
    } catch (err) {
      expect((err as SessionControlError).code).toBe('SESSION_EXPIRED');
    }
  });
});
