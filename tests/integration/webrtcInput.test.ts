import { afterEach, describe, expect, it } from 'vitest';
import { io as createClient, type Socket } from 'socket.io-client';
import { RTCIceCandidate, RTCPeerConnection, RTCSessionDescription } from 'werift';
import type { ClientToServerEvents, ServerToClientEvents } from '../../shared/events/index.js';
import { encodeFrame } from '../../shared/library/inputFrame.js';
import type { GameId, GameSnapshot } from '../../shared/types/index.js';
import { createGameServer, type RunningGameServer } from '../../server/app.js';

type TypedClientSocket = Socket<ServerToClientEvents, ClientToServerEvents>;

function connectSocket(url: string): Promise<TypedClientSocket> {
  return new Promise((resolve, reject) => {
    const socket: TypedClientSocket = createClient(url, {
      transports: ['websocket'],
      forceNew: true,
      reconnection: false,
    });
    socket.once('connect', () => resolve(socket));
    socket.once('connect_error', reject);
  });
}

function waitForSnapshot(
  socket: TypedClientSocket,
  predicate: (snapshot: GameSnapshot) => boolean,
  timeoutMs = 4000
): Promise<GameSnapshot> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      socket.off('game:state', handler);
      reject(new Error(`Timed out waiting for matching game:state after ${timeoutMs}ms`));
    }, timeoutMs);

    const handler = (snapshot: GameSnapshot) => {
      if (predicate(snapshot)) {
        clearTimeout(timer);
        socket.off('game:state', handler);
        resolve(snapshot);
      }
    };
    socket.on('game:state', handler);
  });
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 150));

describe('WebRTC unordered no-retransmit DataChannel input', () => {
  const servers: RunningGameServer[] = [];
  const sockets: TypedClientSocket[] = [];
  const peers: RTCPeerConnection[] = [];

  afterEach(async () => {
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

  async function openPhone(gameId: GameId) {
    const server = await createGameServer({
      port: 0,
      host: '127.0.0.1',
      serveStatic: false,
      silentLogs: true,
    });
    servers.push(server);

    const url = `http://127.0.0.1:${server.port}`;
    const hostSocket = await connectSocket(url);
    const playerSocket = await connectSocket(url);
    sockets.push(hostSocket, playerSocket);

    const { roomCode, hostToken } = await new Promise<{ roomCode: string; hostToken: string }>(
      (resolve, reject) => {
        hostSocket.emit('host:create_room', { gameId }, (res) => {
          if (!res.ok) return reject(new Error(res.error));
          resolve({ roomCode: res.room.roomCode, hostToken: res.hostToken });
        });
      }
    );

    const playerId = await new Promise<string>((resolve, reject) => {
      playerSocket.emit('player:join', { roomCode, name: 'RTC_HERO' }, (res) => {
        if (!res.ok) return reject(new Error(res.error));
        resolve(res.player.id);
      });
    });

    await new Promise<void>((resolve, reject) => {
      hostSocket.emit('host:start_game', { roomCode, hostToken }, (res) => {
        if (!res.ok) return reject(new Error(res.error));
        resolve();
      });
    });

    const initialSnap = await waitForSnapshot(hostSocket, (s) =>
      s.players.some((p) => p.id === playerId)
    );
    const startX = initialSnap.players.find((p) => p.id === playerId)!.x;

    const pc = new RTCPeerConnection({ iceServers: [] });
    peers.push(pc);

    const dc = pc.createDataChannel('input', {
      ordered: false,
      maxRetransmits: 0,
    });
    expect(dc.ordered).toBe(false);
    expect(dc.maxRetransmits).toBe(0);

    const dcOpened = new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('DataChannel open timeout')), 5000);
      dc.onopen = () => {
        clearTimeout(timer);
        resolve();
      };
    });

    pc.onicecandidate = ({ candidate }) => {
      playerSocket.emit('rtc:ice', {
        roomCode,
        candidate: candidate
          ? {
              candidate: candidate.candidate,
              sdpMid: candidate.sdpMid ?? null,
              sdpMLineIndex: candidate.sdpMLineIndex ?? null,
            }
          : null,
      });
    };

    playerSocket.on('rtc:answer', async ({ sdp }) => {
      await pc.setRemoteDescription(new RTCSessionDescription(sdp, 'answer'));
    });

    playerSocket.on('rtc:ice', async ({ candidate }) => {
      if (candidate) {
        await pc.addIceCandidate(new RTCIceCandidate(candidate));
      }
    });

    const offer = await pc.createOffer();
    await pc.setLocalDescription(offer);
    playerSocket.emit('rtc:offer', { roomCode, sdp: offer.sdp, type: 'offer' });

    await dcOpened;

    return { server, hostSocket, playerSocket, roomCode, playerId, startX, dc };
  }

  it('negotiates DataChannel (ordered: false, maxRetransmits: 0) and moves player via UDP packets', async () => {
    const { hostSocket, roomCode, playerId, startX, dc } = await openPhone('mega-arena');

    // Verify Wi-Fi PSM keepalive echo ({ t: 'k', ts }) returns RTT payload
    const keepalivePromise = new Promise<number>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Keepalive echo timeout')), 3000);
      dc.onmessage = ({ data }) => {
        const parsed = JSON.parse(String(data)) as { t?: string; ts?: number };
        if (parsed.t === 'k' && typeof parsed.ts === 'number') {
          clearTimeout(timer);
          resolve(parsed.ts);
        }
      };
    });
    const pingTs = 12345.67;
    dc.send(JSON.stringify({ t: 'k', ts: pingTs }));
    await expect(keepalivePromise).resolves.toBe(pingTs);

    // Send input packet over unordered, no-retransmit DataChannel
    dc.send(
      JSON.stringify({
        t: 'i',
        roomCode,
        dx: 1,
        dy: 0,
        seq: 1,
        sentAt: Date.now(),
      })
    );

    const movedSnap = await waitForSnapshot(hostSocket, (s) => {
      const p = s.players.find((pl) => pl.id === playerId);
      return Boolean(p && p.x > startX + 8);
    });
    const movedPlayer = movedSnap.players.find((p) => p.id === playerId)!;
    expect(movedPlayer.x).toBeGreaterThan(startX + 8);
  });

  it('applies binary frames to the active player and drops stale frames', async () => {
    const { server, hostSocket, playerSocket, roomCode, playerId, startX, dc } =
      await openPhone('mega-arena');
    const frame = (seq: number, lx: number, buttons = 0) =>
      Buffer.from(encodeFrame({ slot: 0, seq, t: 0, lx, ly: 0, rx: 0, ry: 0, buttons }));
    const playerState = (snap: GameSnapshot) => snap.players.find((player) => player.id === playerId);

    const room = server.roomManager.getRoom(roomCode)!;
    room.lastActivityAt = 0;
    dc.send(frame(65534, 1));
    const moving = await waitForSnapshot(
      hostSocket,
      (snapshot) => (playerState(snapshot)?.x ?? startX) > startX + 8
    );
    expect(room.lastActivityAt).toBeGreaterThan(0);

    // u16 wrap, then an older frame, a truncated frame and JSON sent as binary.
    const movedRight = playerState(moving)!.x;
    dc.send(frame(1, -1));
    const movedLeftSnapshot = await waitForSnapshot(
      hostSocket,
      (snapshot) => (playerState(snapshot)?.x ?? movedRight) < movedRight
    );
    const movedLeft = playerState(movedLeftSnapshot)!.x;
    dc.send(frame(65535, 1));
    dc.send(Buffer.from([0xa0, 1, 2]));
    dc.send(Buffer.from(JSON.stringify({ t: 'p', roomCode, lx: 1, ly: 0, buttons: {}, seq: 1e6 })));
    await settle();
    const afterStaleFrames = await waitForSnapshot(
      hostSocket,
      (snapshot) => playerState(snapshot) !== undefined
    );
    const afterStaleFramesX = playerState(afterStaleFrames)!.x;
    expect(afterStaleFramesX).toBeLessThanOrEqual(movedLeft);

    // Socket.IO fallback runs ahead, then the channel resumes with the shared counter
    playerSocket.emit('player:pad_state', { roomCode, lx: 0.5, ly: 0, buttons: {}, seq: 65538 });
    const socketMove = await waitForSnapshot(
      hostSocket,
      (snapshot) => (playerState(snapshot)?.x ?? afterStaleFramesX) > afterStaleFramesX
    );
    dc.send(frame(3, 0));
    await waitForSnapshot(
      hostSocket,
      (snapshot) => playerState(snapshot)?.vx === 0 && snapshot.tick > socketMove.tick
    );

    const leaveAck = await new Promise<{ ok: boolean }>((resolve) => {
      playerSocket.emit('player:leave', { roomCode }, resolve);
    });
    expect(leaveAck.ok).toBe(true);
    expect(room.players.listActivePlayers().some((player) => player.id === playerId)).toBe(false);
    if (dc.readyState === 'open') dc.send(frame(6, 1));
    await settle();
    expect(room.players.listActivePlayers().some((player) => player.id === playerId)).toBe(false);
  });

  it('releases the pad even when the release arrives while the game is paused', async () => {
    const { hostSocket, playerSocket, roomCode, playerId, dc } = await openPhone('mega-arena');
    const playerState = (snap: GameSnapshot) => snap.players.find((player) => player.id === playerId);
    const frame = (seq: number, lx: number) =>
      Buffer.from(encodeFrame({ slot: 0, seq, t: 0, lx, ly: 0, rx: 0, ry: 0, buttons: 0 }));
    const quickMenu = (open: boolean) =>
      new Promise<boolean>((resolve) => {
        playerSocket.emit('console:quick_menu', { roomCode, open }, (res) => resolve(res.ok));
      });

    dc.send(frame(1, 1));
    await waitForSnapshot(hostSocket, (snapshot) => (playerState(snapshot)?.vx ?? 0) > 0);
    expect(await quickMenu(true)).toBe(true);
    dc.send(frame(2, 0));
    await settle();
    expect(await quickMenu(false)).toBe(true);
    await waitForSnapshot(hostSocket, (snapshot) => playerState(snapshot)?.vx === 0);
  });

  it('relays lobby ping to the host only, once a second, within range', async () => {
    const server = await createGameServer({
      port: 0,
      host: '127.0.0.1',
      serveStatic: false,
      silentLogs: true,
    });
    servers.push(server);
    const url = `http://127.0.0.1:${server.port}`;
    const host = await connectSocket(url);
    const phone = await connectSocket(url);
    sockets.push(host, phone);
    const roomCode = await new Promise<string>((resolve, reject) => {
      host.emit('host:create_room', { gameId: 'mega-arena' }, (res) =>
        res.ok ? resolve(res.room.roomCode) : reject(new Error(res.error))
      );
    });
    const playerId = await new Promise<string>((resolve, reject) => {
      phone.emit('player:join', { roomCode, name: 'PINGER' }, (res) =>
        res.ok ? resolve(res.player.id) : reject(new Error(res.error))
      );
    });

    const seen: { playerId: string; rttMs: number }[] = [];
    const leaked: unknown[] = [];
    host.on('player:ping_report', (report) => seen.push(report));
    phone.on('player:ping_report', (report) => leaked.push(report));
    const room = server.roomManager.getRoom(roomCode)!;
    room.lastActivityAt = 0;
    for (const rttMs of [-1, 5001, 12, 13]) phone.emit('player:ping_report', { roomCode, rttMs });
    await settle();
    expect(seen).toEqual([{ playerId, rttMs: 12 }]);
    expect(leaked).toEqual([]);
    expect(room.lastActivityAt).toBe(0);

    phone.emit('player:pad_state', { roomCode, lx: 0, ly: 0, buttons: {}, seq: 1 });
    await settle();
    expect(room.lastActivityAt).toBeGreaterThan(0);
  });
});
