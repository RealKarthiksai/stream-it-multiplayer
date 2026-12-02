import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import tls from 'node:tls';
import { afterEach, describe, expect, it } from 'vitest';
import { io as createClient, type Socket } from 'socket.io-client';
import type { ClientToServerEvents, ServerToClientEvents } from '../../shared/events/index.js';
import type { GameSnapshot, RoomPublicState } from '../../shared/types/index.js';
import { createGameServer, type RunningGameServer } from '../../server/app.js';

type TypedClientSocket = Socket<ServerToClientEvents, ClientToServerEvents>;

function connectTlsSocket(url: string, caPem: string): Promise<TypedClientSocket> {
  return new Promise((resolve, reject) => {
    const socket: TypedClientSocket = createClient(url, {
      transports: ['websocket'],
      forceNew: true,
      reconnection: false,
      ca: caPem,
      rejectUnauthorized: true,
    });
    socket.once('connect', () => resolve(socket));
    socket.once('connect_error', reject);
  });
}

describe('HTTPS Self-Signed CA Cert & Secure Context Flow', () => {
  const servers: RunningGameServer[] = [];
  const sockets: TypedClientSocket[] = [];
  const tempDirs: string[] = [];

  afterEach(async () => {
    for (const s of sockets) {
      if (s.connected) s.disconnect();
    }
    sockets.length = 0;

    while (servers.length > 0) {
      await servers.pop()!.close();
    }

    while (tempDirs.length > 0) {
      fs.rmSync(tempDirs.pop()!, { recursive: true, force: true });
    }
  });

  it('serves CA download, /trust setup page, strict CA-verified HTTPS/WSS multiplayer, and live SAN cert updates', async () => {
    const certDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pulse-https-int-'));
    tempDirs.push(certDir);

    const server = await createGameServer({
      port: 0,
      httpsPort: 0,
      enableHttps: true,
      defaultProtocol: 'https',
      certDir,
      host: '0.0.0.0',
      primaryIp: '192.168.50.10',
      serveStatic: false,
      silentLogs: true,
    });
    servers.push(server);

    expect(server.httpsPort).toBeGreaterThan(0);
    expect(server.certBundle).not.toBeNull();
    const caPem = server.certBundle!.caCertPem;

    const httpBase = `http://127.0.0.1:${server.port}`;
    const httpsBase = `https://127.0.0.1:${server.httpsPort}`;

    // Verify /api/tls/status + downloadable .crt CA profile + /trust page over plain HTTP
    const tlsRes = await fetch(`${httpBase}/api/tls/status`);
    expect(tlsRes.status).toBe(200);
    const tlsJson = (await tlsRes.json()) as {
      httpsEnabled: boolean;
      httpsPort: number;
      httpPort: number;
      caFingerprint256: string;
    };
    expect(tlsJson.httpsEnabled).toBe(true);
    expect(tlsJson.httpsPort).toBe(server.httpsPort);
    expect(tlsJson.caFingerprint256).toBe(server.certBundle!.caFingerprint256);

    const caRes = await fetch(`${httpBase}/api/tls/ca.crt`);
    expect(caRes.status).toBe(200);
    expect(caRes.headers.get('content-type')).toContain('application/x-x509-ca-cert');
    const downloadedCa = await caRes.text();
    expect(downloadedCa.trim()).toBe(caPem.trim());

    const trustQrRes = await fetch(`${httpBase}/api/tls/trust-qr?ip=192.168.50.10&room=ABC234`);
    expect(trustQrRes.status).toBe(200);
    const trustQrJson = (await trustQrRes.json()) as { ok: boolean; trustUrl: string; qrDataUrl: string };
    expect(trustQrJson.ok).toBe(true);
    expect(trustQrJson.trustUrl).toBe(`http://192.168.50.10:${server.port}/trust?room=ABC234`);
    expect(trustQrJson.qrDataUrl.startsWith('data:image/png;base64,')).toBe(true);

    const trustPage = await fetch(`${httpBase}/trust?room=ABC234`);
    expect(trustPage.status).toBe(200);
    const trustHtml = await trustPage.text();
    expect(trustHtml).toContain('/api/tls/ca.crt');
    expect(trustHtml).toContain(`https://192.168.50.10:${server.httpsPort}/join/ABC234`);

    // Connect Host and Player strictly over verified WSS (CA-verified TLS with rejectUnauthorized: true)
    const hostSocket = await connectTlsSocket(httpsBase, caPem);
    sockets.push(hostSocket);

    const created = await new Promise<{ ok: true; room: RoomPublicState; hostToken: string }>(
      (resolve, reject) => {
        hostSocket.emit('host:create_room', {}, (res) => {
          if (res.ok) resolve(res);
          else reject(new Error(res.error));
        });
      }
    );

    const roomCode = created.room.roomCode;
    const hostToken = created.hostToken;
    expect(created.room.protocol).toBe('https');
    const joinUrl = new URL(created.room.joinUrl!);
    expect(joinUrl.protocol).toBe('https:');
    expect(joinUrl.host).toBe(`192.168.50.10:${server.httpsPort}`);
    expect(joinUrl.pathname).toBe(`/join/${roomCode}`);
    expect(created.room.trustUrl).toBe(
      `http://192.168.50.10:${server.port}/trust?room=${roomCode}`
    );

    // Toggle HTTP <-> HTTPS protocol dynamically
    const httpSwitch = await new Promise<{ ok: true; room: RoomPublicState }>((resolve, reject) => {
      hostSocket.emit(
        'host:set_protocol',
        { roomCode, hostToken, protocol: 'http' },
        (res) => (res.ok ? resolve(res) : reject(new Error(res.error)))
      );
    });
    const httpJoinUrl = new URL(httpSwitch.room.joinUrl!);
    expect(httpJoinUrl.protocol).toBe('http:');
    expect(httpJoinUrl.host).toBe(`192.168.50.10:${server.port}`);
    expect(httpJoinUrl.pathname).toBe(`/join/${roomCode}`);

    const httpsSwitch = await new Promise<{ ok: true; room: RoomPublicState }>((resolve, reject) => {
      hostSocket.emit(
        'host:set_protocol',
        { roomCode, hostToken, protocol: 'https' },
        (res) => (res.ok ? resolve(res) : reject(new Error(res.error)))
      );
    });
    const httpsJoinUrl = new URL(httpsSwitch.room.joinUrl!);
    expect(httpsJoinUrl.protocol).toBe('https:');
    expect(httpsJoinUrl.host).toBe(`192.168.50.10:${server.httpsPort}`);
    expect(httpsJoinUrl.pathname).toBe(`/join/${roomCode}`);

    // Switching IP updates leaf SAN certificate live via setSecureContext
    await new Promise<void>((resolve, reject) => {
      hostSocket.emit(
        'host:select_ip',
        { roomCode, hostToken, ip: '192.168.77.22' },
        (res) => (res.ok ? resolve() : reject(new Error(res.error)))
      );
    });

    const presentedSan = await new Promise<string>((resolve, reject) => {
      const sock = tls.connect(
        {
          host: '127.0.0.1',
          port: server.httpsPort!,
          ca: caPem,
          rejectUnauthorized: true,
        },
        () => {
          const peer = sock.getPeerCertificate();
          sock.end();
          resolve(peer.subjectaltname ?? '');
        }
      );
      sock.on('error', reject);
    });
    expect(presentedSan).toContain('IP Address:192.168.77.22');

    // Join player + send movement over verified HTTPS/WSS
    const playerSocket = await connectTlsSocket(httpsBase, caPem);
    sockets.push(playerSocket);

    const joined = await new Promise<{ ok: true; playerId: string }>((resolve, reject) => {
      playerSocket.emit('player:join', { roomCode, name: 'GyroAce' }, (res) => {
        if (res.ok) resolve({ ok: true, playerId: res.player.id });
        else reject(new Error(res.error));
      });
    });

    await new Promise<void>((resolve, reject) => {
      hostSocket.emit('host:start_game', { roomCode, hostToken }, (res) =>
        res.ok ? resolve() : reject(new Error(res.error))
      );
    });

    const movedPromise = new Promise<GameSnapshot>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Timed out waiting for WSS movement')), 3000);
      const onState = (snap: GameSnapshot) => {
        const p = snap.players.find((item) => item.id === joined.playerId);
        if (p && Math.hypot(p.vx, p.vy) > 50) {
          clearTimeout(timer);
          hostSocket.off('game:state', onState);
          resolve(snap);
        }
      };
      hostSocket.on('game:state', onState);
    });

    playerSocket.emit('player:input', { roomCode, dx: 0.9, dy: -0.2, seq: 1 });
    const snap = await movedPromise;
    expect(snap.players.some((p) => p.name === 'GyroAce')).toBe(true);
  });
});
