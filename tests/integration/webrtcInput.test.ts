import { afterEach, describe, expect, it } from 'vitest';
import { io as createClient, type Socket } from 'socket.io-client';
import { RTCIceCandidate, RTCPeerConnection, RTCSessionDescription } from 'werift';
import type { ClientToServerEvents, ServerToClientEvents } from '../../shared/events/index.js';
import type { GameSnapshot } from '../../shared/types/index.js';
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

  it('negotiates DataChannel (ordered: false, maxRetransmits: 0) and moves player via UDP packets', async () => {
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
        hostSocket.emit('host:create_room', { gameId: 'duel-1v1' }, (res) => {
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
});
