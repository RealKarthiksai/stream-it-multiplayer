import crypto from 'node:crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { io as createClient, type Socket } from 'socket.io-client';
import { RTCIceCandidate, RTCPeerConnection, RTCSessionDescription } from 'werift';
import { createGameServer, type RunningGameServer } from '../../server/app.js';
import { SESSION_SIGNAL_NAMESPACE } from '../../server/signaling/sessionSignaling.js';
import type { SessionMetadata } from '../../server/sessionControl/SessionControlService.js';
import { SESSION_PROTOCOL_VERSION } from '../../shared/session/protocol.js';

interface HttpResponse<T> {
  status: number;
  body: T;
}

async function httpJson<T>(
  baseUrl: string,
  path: string,
  options: { method?: string; token?: string; body?: unknown } = {}
): Promise<HttpResponse<T>> {
  const headers: Record<string, string> = {};
  if (options.token) {
    headers.authorization = `Bearer ${options.token}`;
  }
  if (options.body !== undefined) {
    headers['content-type'] = 'application/json';
  }
  const res = await fetch(`${baseUrl}${path}`, {
    method: options.method ?? 'GET',
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });
  const body = (await res.json()) as T;
  return { status: res.status, body };
}

function connectSignalSocket(
  baseUrl: string,
  auth?: { token: string; sessionId?: string; deviceLabel?: string }
): Promise<Socket> {
  return new Promise((resolve, reject) => {
    const socket = createClient(`${baseUrl}${SESSION_SIGNAL_NAMESPACE}`, {
      transports: ['websocket'],
      forceNew: true,
      reconnection: false,
      ...(auth ? { auth } : {}),
    });
    const onError = (err: Error) => {
      socket.off('connect', onConnect);
      socket.disconnect();
      reject(err);
    };
    const onConnect = () => {
      socket.off('connect_error', onError);
      resolve(socket);
    };
    socket.once('connect', onConnect);
    socket.once('connect_error', onError);
  });
}

function emitWithAck<T>(socket: Socket, event: string, payload: unknown): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`Ack timeout for ${event}`)), 4000);
    socket.emit(event, payload, (res: T) => {
      clearTimeout(timer);
      resolve(res);
    });
  });
}

function waitForEvent<T>(socket: Socket, event: string, timeoutMs = 4000): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      socket.off(event, handler);
      reject(new Error(`Timed out waiting for socket event "${event}"`));
    }, timeoutMs);
    const handler = (payload: T) => {
      clearTimeout(timer);
      resolve(payload);
    };
    socket.once(event, handler);
  });
}

function waitForPeerConnected(pc: RTCPeerConnection, timeoutMs = 5000): Promise<void> {
  if (pc.connectionState === 'connected') return Promise.resolve();
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(`Peer connection timeout (state=${pc.connectionState})`));
    }, timeoutMs);
    const prev = pc.onconnectionstatechange;
    pc.onconnectionstatechange = () => {
      prev?.();
      if (pc.connectionState === 'connected') {
        clearTimeout(timer);
        resolve();
      }
    };
  });
}

describe('Session control & /session-signal integration', () => {
  const servers: RunningGameServer[] = [];
  const sockets: Socket[] = [];
  const peers: RTCPeerConnection[] = [];
  const savedEnv: Record<string, string | undefined> = {};

  function setTempEnv(key: string, value: string | undefined) {
    if (!(key in savedEnv)) {
      savedEnv[key] = process.env[key];
    }
    if (value === undefined) {
      delete process.env[key];
    } else {
      process.env[key] = value;
    }
  }

  afterEach(async () => {
    vi.restoreAllMocks();
    for (const [key, value] of Object.entries(savedEnv)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
      delete savedEnv[key];
    }
    for (const pc of peers.splice(0)) {
      await pc.close().catch(() => undefined);
    }
    for (const s of sockets.splice(0)) {
      s.disconnect();
    }
    for (const srv of servers.splice(0)) {
      await srv.close();
    }
  });

  async function startTestServer(options: { silentLogs?: boolean } = {}) {
    const server = await createGameServer({
      port: 0,
      host: '127.0.0.1',
      serveStatic: false,
      enableExternalGames: false,
      silentLogs: options.silentLogs ?? true,
    });
    servers.push(server);
    return { server, baseUrl: `http://127.0.0.1:${server.port}` };
  }

  it('creates laptop-hosted session, exchanges signaling + ICE over /session-signal, and sends DataChannel message', async () => {
    const { baseUrl } = await startTestServer();

    const createdRes = await httpJson<{
      ok: true;
      sessionId: string;
      hostDeviceId: string;
      hostToken: string;
      pairingCode: string;
    }>(baseUrl, '/api/sessions', {
      method: 'POST',
      body: {
        gameId: 'mega-arena',
        hostType: 'laptop',
        supportedTransports: ['webrtc', 'websocket'],
      },
    });
    expect(createdRes.status).toBe(201);
    const { sessionId, hostDeviceId, hostToken } = createdRes.body;

    const displayTokenRes = await httpJson<{
      ok: true;
      deviceId: string;
      joinToken: string;
      role: string;
    }>(baseUrl, `/api/sessions/${sessionId}/tokens`, {
      method: 'POST',
      token: hostToken,
      body: { role: 'display', ttlSeconds: 120, deviceLabel: 'Living Room TV' },
    });
    expect(displayTokenRes.status).toBe(201);
    expect(displayTokenRes.body.role).toBe('display');
    const { deviceId: displayDeviceId, joinToken: displayToken } = displayTokenRes.body;

    const hostSocket = await connectSignalSocket(baseUrl);
    const displaySocket = await connectSignalSocket(baseUrl);
    sockets.push(hostSocket, displaySocket);

    const hostJoinAck = await emitWithAck<{ ok: boolean; role: string }>(
      hostSocket,
      'session:join',
      { token: hostToken, sessionId }
    );
    expect(hostJoinAck.ok).toBe(true);
    expect(hostJoinAck.role).toBe('host');

    const displayJoinAck = await emitWithAck<{ ok: boolean; role: string }>(
      displaySocket,
      'session:join',
      { token: displayToken, sessionId }
    );
    expect(displayJoinAck.ok).toBe(true);
    expect(displayJoinAck.role).toBe('display');

    const hostReadyOnDisplay = waitForEvent<{ status: string }>(displaySocket, 'signal:host-ready');
    const displayReadyOnHost = waitForEvent<{ status: string }>(hostSocket, 'signal:display-ready');

    await emitWithAck(hostSocket, 'signal:host-ready', {
      type: 'ready',
      protocolVersion: SESSION_PROTOCOL_VERSION,
      sessionId,
      senderDeviceId: hostDeviceId,
      targetRole: 'display',
      status: 'host-ready',
    });
    await emitWithAck(displaySocket, 'signal:display-ready', {
      type: 'ready',
      protocolVersion: SESSION_PROTOCOL_VERSION,
      sessionId,
      senderDeviceId: displayDeviceId,
      targetRole: 'host',
      status: 'display-ready',
    });

    expect((await hostReadyOnDisplay).status).toBe('host-ready');
    expect((await displayReadyOnHost).status).toBe('display-ready');

    const hostPc = new RTCPeerConnection({ iceServers: [] });
    const displayPc = new RTCPeerConnection({ iceServers: [] });
    peers.push(hostPc, displayPc);

    let hostRemoteSet = false;
    let displayRemoteSet = false;
    const hostPendingIce: RTCIceCandidate[] = [];
    const displayPendingIce: RTCIceCandidate[] = [];

    const hostChannel = hostPc.createDataChannel('session-test');
    const receivedMessage = new Promise<string>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('DataChannel message timeout')), 5000);
      displayPc.ondatachannel = ({ channel }) => {
        channel.onmessage = ({ data }) => {
          clearTimeout(timer);
          resolve(String(data));
        };
      };
    });

    hostPc.onicecandidate = ({ candidate }) => {
      if (!candidate) return;
      hostSocket.emit('signal:ice', {
        type: 'ice',
        protocolVersion: SESSION_PROTOCOL_VERSION,
        sessionId,
        senderDeviceId: hostDeviceId,
        targetDeviceId: displayDeviceId,
        candidate: candidate.candidate,
        sdpMid: candidate.sdpMid ?? null,
        sdpMLineIndex: candidate.sdpMLineIndex ?? null,
      });
    };

    displayPc.onicecandidate = ({ candidate }) => {
      if (!candidate) return;
      displaySocket.emit('signal:ice', {
        type: 'ice',
        protocolVersion: SESSION_PROTOCOL_VERSION,
        sessionId,
        senderDeviceId: displayDeviceId,
        targetDeviceId: hostDeviceId,
        candidate: candidate.candidate,
        sdpMid: candidate.sdpMid ?? null,
        sdpMLineIndex: candidate.sdpMLineIndex ?? null,
      });
    };

    displaySocket.on(
      'signal:ice',
      async (msg: { candidate: string; sdpMid?: string | null; sdpMLineIndex?: number | null }) => {
        const cand = new RTCIceCandidate({
          candidate: msg.candidate,
          sdpMid: msg.sdpMid ?? undefined,
          sdpMLineIndex: msg.sdpMLineIndex ?? undefined,
        });
        if (!displayRemoteSet) {
          displayPendingIce.push(cand);
          return;
        }
        await displayPc.addIceCandidate(cand);
      }
    );

    hostSocket.on(
      'signal:ice',
      async (msg: { candidate: string; sdpMid?: string | null; sdpMLineIndex?: number | null }) => {
        const cand = new RTCIceCandidate({
          candidate: msg.candidate,
          sdpMid: msg.sdpMid ?? undefined,
          sdpMLineIndex: msg.sdpMLineIndex ?? undefined,
        });
        if (!hostRemoteSet) {
          hostPendingIce.push(cand);
          return;
        }
        await hostPc.addIceCandidate(cand);
      }
    );

    displaySocket.on('signal:offer', async (msg: { sdp: string }) => {
      await displayPc.setRemoteDescription(new RTCSessionDescription(msg.sdp, 'offer'));
      displayRemoteSet = true;
      for (const cand of displayPendingIce.splice(0)) {
        await displayPc.addIceCandidate(cand);
      }
      const answer = await displayPc.createAnswer();
      await displayPc.setLocalDescription(answer);
      displaySocket.emit('signal:answer', {
        type: 'answer',
        protocolVersion: SESSION_PROTOCOL_VERSION,
        sessionId,
        senderDeviceId: displayDeviceId,
        targetDeviceId: hostDeviceId,
        sdp: answer.sdp,
      });
    });

    const answerHandled = new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Answer timeout')), 5000);
      hostSocket.once('signal:answer', async (msg: { sdp: string }) => {
        try {
          await hostPc.setRemoteDescription(new RTCSessionDescription(msg.sdp, 'answer'));
          hostRemoteSet = true;
          for (const cand of hostPendingIce.splice(0)) {
            await hostPc.addIceCandidate(cand);
          }
          clearTimeout(timer);
          resolve();
        } catch (err) {
          clearTimeout(timer);
          reject(err);
        }
      });
    });

    const channelOpened = new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Host DataChannel open timeout')), 5000);
      if (hostChannel.readyState === 'open') {
        clearTimeout(timer);
        resolve();
        return;
      }
      hostChannel.onopen = () => {
        clearTimeout(timer);
        resolve();
      };
    });

    const hostConnected = waitForPeerConnected(hostPc);
    const displayConnected = waitForPeerConnected(displayPc);

    const offer = await hostPc.createOffer();
    await hostPc.setLocalDescription(offer);
    await emitWithAck(hostSocket, 'signal:offer', {
      type: 'offer',
      protocolVersion: SESSION_PROTOCOL_VERSION,
      sessionId,
      senderDeviceId: hostDeviceId,
      targetDeviceId: displayDeviceId,
      sdp: offer.sdp,
    });

    await Promise.all([answerHandled, hostConnected, displayConnected, channelOpened]);
    expect(hostPc.connectionState).toBe('connected');
    expect(displayPc.connectionState).toBe('connected');

    hostChannel.send('hello-display');
    await expect(receivedMessage).resolves.toBe('hello-display');
  });

  it('joins controller via pairing code, relays controller:test-event, and enforces role permissions', async () => {
    const { baseUrl } = await startTestServer();

    const createdRes = await httpJson<{
      ok: true;
      sessionId: string;
      hostDeviceId: string;
      hostToken: string;
      pairingCode: string;
    }>(baseUrl, '/api/sessions', {
      method: 'POST',
      body: {
        gameId: 'mega-arena',
        hostType: 'laptop',
        supportedTransports: ['webrtc', 'websocket'],
      },
    });
    const { sessionId, hostToken, pairingCode } = createdRes.body;

    const pairedRes = await httpJson<{
      ok: true;
      sessionId: string;
      deviceId: string;
      joinToken: string;
      role: string;
    }>(baseUrl, '/api/sessions/pairing/exchange', {
      method: 'POST',
      body: { pairingCode, role: 'controller', deviceLabel: 'Player Phone' },
    });
    expect(pairedRes.status).toBe(200);
    expect(pairedRes.body.role).toBe('controller');
    const controllerDeviceId = pairedRes.body.deviceId;
    const controllerToken = pairedRes.body.joinToken;

    const displayMint = await httpJson<{
      ok: true;
      deviceId: string;
      joinToken: string;
    }>(baseUrl, `/api/sessions/${sessionId}/tokens`, {
      method: 'POST',
      token: hostToken,
      body: { role: 'display' },
    });

    const hostSocket = await connectSignalSocket(baseUrl);
    const controllerSocket = await connectSignalSocket(baseUrl);
    const displaySocket = await connectSignalSocket(baseUrl);
    sockets.push(hostSocket, controllerSocket, displaySocket);

    await emitWithAck(hostSocket, 'session:join', { token: hostToken, sessionId });
    await emitWithAck(controllerSocket, 'session:join', { token: controllerToken, sessionId });
    await emitWithAck(displaySocket, 'session:join', {
      token: displayMint.body.joinToken,
      sessionId,
    });

    const hostReceived = waitForEvent<{ action: string; seq: number; senderDeviceId: string }>(
      hostSocket,
      'controller:test-event'
    );
    const ctrlAck = await emitWithAck<{ ok: boolean }>(controllerSocket, 'controller:test-event', {
      type: 'controller-test',
      protocolVersion: SESSION_PROTOCOL_VERSION,
      sessionId,
      senderDeviceId: controllerDeviceId,
      targetRole: 'host',
      action: 'jump',
      seq: 1,
      timestamp: Date.now(),
    });
    expect(ctrlAck.ok).toBe(true);
    expect(await hostReceived).toMatchObject({
      action: 'jump',
      seq: 1,
      senderDeviceId: controllerDeviceId,
    });

    // Display socket sending controller:test-event fails with ROLE_FORBIDDEN
    const displayError = waitForEvent<{ code: string }>(displaySocket, 'signal:error');
    const displayAck = await emitWithAck<{ ok: boolean; code: string }>(
      displaySocket,
      'controller:test-event',
      {
        type: 'controller-test',
        protocolVersion: SESSION_PROTOCOL_VERSION,
        sessionId,
        senderDeviceId: displayMint.body.deviceId,
        action: 'hack',
        seq: 2,
        timestamp: Date.now(),
      }
    );
    expect(displayAck.ok).toBe(false);
    expect(displayAck.code).toBe('ROLE_FORBIDDEN');
    expect((await displayError).code).toBe('ROLE_FORBIDDEN');

    // Controller token attempting host-only action fails with ROLE_FORBIDDEN
    const forbiddenMetrics = await httpJson<{ ok: false; code: string }>(
      baseUrl,
      `/api/sessions/${sessionId}/metrics`,
      { token: controllerToken }
    );
    expect(forbiddenMetrics.status).toBe(403);
    expect(forbiddenMetrics.body.code).toBe('ROLE_FORBIDDEN');
  });

  it('blocks cross-session signaling and increments metrics.crossSessionBlocked', async () => {
    const { server, baseUrl } = await startTestServer();

    const sessionA = (
      await httpJson<{
        ok: true;
        sessionId: string;
        hostDeviceId: string;
        hostToken: string;
      }>(baseUrl, '/api/sessions', {
        method: 'POST',
        body: { gameId: 'mega-arena', hostType: 'laptop', supportedTransports: ['webrtc'] },
      })
    ).body;

    const sessionB = (
      await httpJson<{ ok: true; sessionId: string }>(baseUrl, '/api/sessions', {
        method: 'POST',
        body: { gameId: 'sumo', hostType: 'laptop', supportedTransports: ['webrtc'] },
      })
    ).body;

    const socketA = await connectSignalSocket(baseUrl);
    sockets.push(socketA);
    await emitWithAck(socketA, 'session:join', {
      token: sessionA.hostToken,
      sessionId: sessionA.sessionId,
    });

    const beforeBlocked = server.sessionMetrics.snapshot().crossSessionBlocked;
    const errEvent = waitForEvent<{ code: string }>(socketA, 'signal:error');
    const offerAck = await emitWithAck<{ ok: boolean; code: string }>(socketA, 'signal:offer', {
      type: 'offer',
      protocolVersion: SESSION_PROTOCOL_VERSION,
      sessionId: sessionB.sessionId,
      senderDeviceId: sessionA.hostDeviceId,
      sdp: 'v=0\r\no=- 1 1 IN IP4 127.0.0.1\r\ns=-\r\n',
    });

    expect(offerAck.ok).toBe(false);
    expect(offerAck.code).toBe('CROSS_SESSION_FORBIDDEN');
    expect((await errEvent).code).toBe('CROSS_SESSION_FORBIDDEN');
    expect(server.sessionMetrics.snapshot().crossSessionBlocked).toBe(beforeBlocked + 1);
  });

  it('rejects expired and revoked tokens on HTTP and socket join', async () => {
    const { baseUrl } = await startTestServer();

    const session = (
      await httpJson<{ ok: true; sessionId: string; hostToken: string }>(
        baseUrl,
        '/api/sessions',
        {
          method: 'POST',
          body: { gameId: 'mega-arena', hostType: 'laptop', supportedTransports: ['webrtc'] },
        }
      )
    ).body;

    const mintedA = (
      await httpJson<{ ok: true; deviceId: string; joinToken: string }>(
        baseUrl,
        `/api/sessions/${session.sessionId}/tokens`,
        {
          method: 'POST',
          token: session.hostToken,
          body: { role: 'controller', ttlSeconds: 30 },
        }
      )
    ).body;

    const mintedB = (
      await httpJson<{ ok: true; deviceId: string; joinToken: string }>(
        baseUrl,
        `/api/sessions/${session.sessionId}/tokens`,
        {
          method: 'POST',
          token: session.hostToken,
          body: { role: 'display', ttlSeconds: 30 },
        }
      )
    ).body;

    // Revoke mintedA
    const revokeRes = await httpJson<{ ok: true }>(
      baseUrl,
      `/api/sessions/${session.sessionId}/revoke`,
      {
        method: 'POST',
        token: session.hostToken,
        body: { deviceId: mintedA.deviceId },
      }
    );
    expect(revokeRes.status).toBe(200);

    const revokedHttp = await httpJson<{ ok: false; code: string }>(
      baseUrl,
      `/api/sessions/${session.sessionId}`,
      { token: mintedA.joinToken }
    );
    expect(revokedHttp.status).toBe(401);
    expect(revokedHttp.body.code).toBe('TOKEN_REVOKED');

    await expect(
      connectSignalSocket(baseUrl, { token: mintedA.joinToken, sessionId: session.sessionId })
    ).rejects.toThrow('TOKEN_REVOKED');

    // Expire mintedB by advancing Date.now() past its 30s TTL (still well below idle/session TTL)
    const futureMs = Date.now() + 35_000;
    const nowSpy = vi.spyOn(Date, 'now').mockReturnValue(futureMs);
    try {
      const expiredHttp = await httpJson<{ ok: false; code: string }>(
        baseUrl,
        `/api/sessions/${session.sessionId}`,
        { token: mintedB.joinToken }
      );
      expect(expiredHttp.status).toBe(401);
      expect(expiredHttp.body.code).toBe('TOKEN_EXPIRED');

      await expect(
        connectSignalSocket(baseUrl, { token: mintedB.joinToken, sessionId: session.sessionId })
      ).rejects.toThrow('TOKEN_EXPIRED');
    } finally {
      nowSpy.mockRestore();
    }
  });

  it('reconnects with the same joinToken without duplicate active device records and increments metrics.reconnects', async () => {
    const { server, baseUrl } = await startTestServer();

    const session = (
      await httpJson<{ ok: true; sessionId: string; hostToken: string }>(
        baseUrl,
        '/api/sessions',
        {
          method: 'POST',
          body: { gameId: 'mega-arena', hostType: 'laptop', supportedTransports: ['webrtc'] },
        }
      )
    ).body;

    const controller = (
      await httpJson<{ ok: true; deviceId: string; joinToken: string }>(
        baseUrl,
        `/api/sessions/${session.sessionId}/tokens`,
        {
          method: 'POST',
          token: session.hostToken,
          body: { role: 'controller', deviceLabel: 'Phone A' },
        }
      )
    ).body;

    const sock1 = await connectSignalSocket(baseUrl);
    sockets.push(sock1);
    const join1 = await emitWithAck<{ ok: boolean; reconnected: boolean }>(sock1, 'session:join', {
      token: controller.joinToken,
      sessionId: session.sessionId,
    });
    expect(join1.ok).toBe(true);
    expect(join1.reconnected).toBe(false);

    sock1.disconnect();
    await new Promise((resolve) => setTimeout(resolve, 100));

    const sock2 = await connectSignalSocket(baseUrl);
    sockets.push(sock2);
    const join2 = await emitWithAck<{ ok: boolean; reconnected: boolean }>(sock2, 'session:join', {
      token: controller.joinToken,
      sessionId: session.sessionId,
    });
    expect(join2.ok).toBe(true);
    expect(join2.reconnected).toBe(true);

    const metaRes = await httpJson<{ ok: true; session: SessionMetadata }>(
      baseUrl,
      `/api/sessions/${session.sessionId}`,
      { token: session.hostToken }
    );
    expect(metaRes.status).toBe(200);
    const matchingDevices = metaRes.body.session.devices.filter(
      (d) => d.deviceId === controller.deviceId
    );
    expect(matchingDevices).toHaveLength(1);
    expect(matchingDevices[0]?.connected).toBe(true);
    expect(matchingDevices[0]?.socketId).toBe(sock2.id);
    expect(server.sessionMetrics.snapshot().reconnects).toBeGreaterThanOrEqual(1);
  });

  it('closes session via POST /api/sessions/:id/close, notifies and disconnects active peers, and rejects subsequent joins with 410', async () => {
    const { baseUrl } = await startTestServer();

    const session = (
      await httpJson<{ ok: true; sessionId: string; hostToken: string; pairingCode: string }>(
        baseUrl,
        '/api/sessions',
        {
          method: 'POST',
          body: { gameId: 'mega-arena', hostType: 'laptop', supportedTransports: ['webrtc'] },
        }
      )
    ).body;

    const display = (
      await httpJson<{ ok: true; deviceId: string; joinToken: string }>(
        baseUrl,
        `/api/sessions/${session.sessionId}/tokens`,
        {
          method: 'POST',
          token: session.hostToken,
          body: { role: 'display' },
        }
      )
    ).body;

    const hostSocket = await connectSignalSocket(baseUrl);
    const displaySocket = await connectSignalSocket(baseUrl);
    sockets.push(hostSocket, displaySocket);

    await emitWithAck(hostSocket, 'session:join', {
      token: session.hostToken,
      sessionId: session.sessionId,
    });
    await emitWithAck(displaySocket, 'session:join', {
      token: display.joinToken,
      sessionId: session.sessionId,
    });

    const closedNotif = waitForEvent<{ sessionId: string; closedAt: number }>(
      displaySocket,
      'signal:session-closed'
    );
    const displayDisconnected = waitForEvent<string>(displaySocket, 'disconnect');

    const closeRes = await httpJson<{ ok: true; sessionId: string; closedAt: number }>(
      baseUrl,
      `/api/sessions/${session.sessionId}/close`,
      { method: 'POST', token: session.hostToken }
    );
    expect(closeRes.status).toBe(200);
    expect((await closedNotif).sessionId).toBe(session.sessionId);
    await displayDisconnected;
    expect(displaySocket.connected).toBe(false);

    const postCloseGet = await httpJson<{ ok: false; code: string }>(
      baseUrl,
      `/api/sessions/${session.sessionId}`,
      { token: session.hostToken }
    );
    expect(postCloseGet.status).toBe(410);
    expect(postCloseGet.body.code).toBe('SESSION_CLOSED');

    const postCloseJoin = await httpJson<{ ok: false; code: string }>(
      baseUrl,
      `/api/sessions/${session.sessionId}/join`,
      {
        method: 'POST',
        token: display.joinToken,
        body: {},
      }
    );
    expect(postCloseJoin.status).toBe(410);
    expect(postCloseJoin.body.code).toBe('SESSION_CLOSED');

    const postClosePair = await httpJson<{ ok: false; code: string }>(
      baseUrl,
      '/api/sessions/pairing/exchange',
      {
        method: 'POST',
        body: { pairingCode: session.pairingCode, role: 'controller' },
      }
    );
    expect(postClosePair.status).toBe(400);
    expect(postClosePair.body.code).toBe('PAIRING_INVALID');
  });

  it('issues time-limited TURN credentials when secret is configured and returns 503 TURN_SECRET_MISSING without secret', async () => {
    const { baseUrl } = await startTestServer();

    const session = (
      await httpJson<{ ok: true; sessionId: string; hostDeviceId: string; hostToken: string }>(
        baseUrl,
        '/api/sessions',
        {
          method: 'POST',
          body: { gameId: 'mega-arena', hostType: 'cloud', supportedTransports: ['turn-relay'] },
        }
      )
    ).body;

    setTempEnv('PULSE_TURN_URLS', 'turn:turn.example.com:3478?transport=udp');
    setTempEnv('PULSE_TURN_SHARED_SECRET', 'integration-turn-secret');
    setTempEnv('PULSE_TURN_TTL_SECONDS', '180');

    const turnOk = await httpJson<{
      ok: true;
      iceServers: Array<{ urls: string; username?: string; credential?: string }>;
      ttlSeconds: number;
      expiresAt: number;
      turnConfigured: boolean;
      devMode: boolean;
    }>(baseUrl, `/api/sessions/${session.sessionId}/turn-credentials`, {
      method: 'POST',
      token: session.hostToken,
    });
    expect(turnOk.status).toBe(200);
    expect(turnOk.body.turnConfigured).toBe(true);
    expect(turnOk.body.devMode).toBe(false);
    expect(turnOk.body.ttlSeconds).toBe(180);

    const turnServer = turnOk.body.iceServers.find((s) => s.urls.startsWith('turn:'));
    expect(turnServer).toBeDefined();
    expect(turnServer?.username).toBe(
      `${turnOk.body.expiresAt}:${session.sessionId}:${session.hostDeviceId}`
    );
    const expectedHmac = crypto
      .createHmac('sha1', 'integration-turn-secret')
      .update(turnServer!.username!)
      .digest('base64');
    expect(turnServer?.credential).toBe(expectedHmac);

    // Without secret -> 503 TURN_SECRET_MISSING
    setTempEnv('PULSE_TURN_SHARED_SECRET', undefined);
    const turnMissing = await httpJson<{ ok: false; code: string }>(
      baseUrl,
      `/api/sessions/${session.sessionId}/turn-credentials`,
      { method: 'POST', token: session.hostToken }
    );
    expect(turnMissing.status).toBe(503);
    expect(turnMissing.body.code).toBe('TURN_SECRET_MISSING');
  });

  it('scrubs hostToken, joinToken, and TURN credential from all logged output', async () => {
    const capturedLines: string[] = [];
    vi.spyOn(console, 'log').mockImplementation((...args: unknown[]) => {
      capturedLines.push(args.map(String).join(' '));
    });
    vi.spyOn(console, 'warn').mockImplementation((...args: unknown[]) => {
      capturedLines.push(args.map(String).join(' '));
    });
    vi.spyOn(console, 'error').mockImplementation((...args: unknown[]) => {
      capturedLines.push(args.map(String).join(' '));
    });

    const { server, baseUrl } = await startTestServer({ silentLogs: false });

    const created = (
      await httpJson<{ ok: true; sessionId: string; hostToken: string }>(
        baseUrl,
        '/api/sessions',
        {
          method: 'POST',
          body: { gameId: 'mega-arena', hostType: 'laptop', supportedTransports: ['webrtc'] },
        }
      )
    ).body;

    const minted = (
      await httpJson<{ ok: true; joinToken: string }>(
        baseUrl,
        `/api/sessions/${created.sessionId}/tokens`,
        {
          method: 'POST',
          token: created.hostToken,
          body: { role: 'display' },
        }
      )
    ).body;

    setTempEnv('PULSE_TURN_URLS', 'turn:turn.example.com:3478');
    setTempEnv('PULSE_TURN_SHARED_SECRET', 'log-scrub-secret');
    const turnRes = (
      await httpJson<{
        ok: true;
        iceServers: Array<{ urls: string; username?: string; credential?: string }>;
      }>(baseUrl, `/api/sessions/${created.sessionId}/turn-credentials`, {
        method: 'POST',
        token: created.hostToken,
      })
    ).body;
    const turnCredential = turnRes.iceServers.find((s) => s.credential)?.credential;
    expect(turnCredential).toBeTruthy();

    // Exercise SessionMetrics structured logging even when sensitive keys are passed in meta
    server.sessionMetrics.log('info', 'session audit snapshot', {
      sessionId: created.sessionId,
      hostToken: created.hostToken,
      joinToken: minted.joinToken,
      credential: turnCredential,
      sdp: 'v=0\r\nc=IN IP4 10.20.30.40\r\na=candidate:1 1 UDP 123 10.20.30.40 50000 typ host',
    });

    const allLogs = [
      ...capturedLines,
      ...server.logger.getRecentLogs().map((entry) => JSON.stringify(entry)),
    ].join('\n');

    expect(allLogs.length).toBeGreaterThan(0);
    expect(allLogs).not.toContain(created.hostToken);
    expect(allLogs).not.toContain(minted.joinToken);
    expect(allLogs).not.toContain(turnCredential!);
    expect(allLogs).not.toContain('10.20.30.40');
  });

  it('serves the controller HTML page on /controller and /controller/:sessionId', async () => {
    const server = await createGameServer({
      port: 0,
      host: '127.0.0.1',
      enableHttps: false,
      serveStatic: true,
      silentLogs: true,
      enableExternalGames: false,
    });
    servers.push(server);
    const baseUrl = `http://127.0.0.1:${server.port}`;

    const rootRes = await fetch(`${baseUrl}/controller`);
    expect(rootRes.status).toBe(200);
    expect(rootRes.headers.get('content-type')).toContain('text/html');

    const sessionRes = await fetch(`${baseUrl}/controller/sess-demo-123?code=K7M9P2`);
    expect(sessionRes.status).toBe(200);
    expect(sessionRes.headers.get('content-type')).toContain('text/html');
    const html = await sessionRes.text();
    expect(html).toContain('Pulse Arena');
  });
});
