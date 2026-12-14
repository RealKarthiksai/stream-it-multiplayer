import net from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { io as createClient, type Socket } from 'socket.io-client';
import jsQR from 'jsqr';
import { PNG } from 'pngjs';
import type { ClientToServerEvents, ServerToClientEvents } from '../../shared/events/index.js';
import type { GameSnapshot, RoomPublicState } from '../../shared/types/index.js';
import { createGameServer, type RunningGameServer } from '../../server/app.js';

type TypedClientSocket = Socket<ServerToClientEvents, ClientToServerEvents>;

function canBind(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const probe = net.createServer();
    probe.once('error', () => resolve(false));
    probe.listen(port, '0.0.0.0', () => probe.close(() => resolve(true)));
  });
}

/**
 * A port P with P and P+1 both free, below every OS ephemeral range (Windows 49152+, Linux
 * 32768+). With port 0, P+1 is often taken by a parallel test's outbound socket.
 */
async function findFreePortPair(): Promise<number> {
  for (let attempt = 0; attempt < 50; attempt++) {
    const base = 20_000 + Math.floor(Math.random() * 10_000);
    if ((await canBind(base)) && (await canBind(base + 1))) return base;
  }
  throw new Error('No free port pair found');
}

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

function waitForEvent<T>(
  socket: TypedClientSocket,
  predicate: (snapshot: GameSnapshot) => T | null,
  timeoutMs = 3000
): Promise<T> {
  return new Promise((resolve, reject) => {
    const timeoutErr = new Error(`Timed out waiting for matching game:state after ${timeoutMs}ms`);
    const timer = setTimeout(() => {
      socket.off('game:state', handler);
      reject(timeoutErr);
    }, timeoutMs);

    const handler = (snapshot: GameSnapshot) => {
      const matched = predicate(snapshot);
      if (matched !== null) {
        clearTimeout(timer);
        socket.off('game:state', handler);
        resolve(matched);
      }
    };
    socket.on('game:state', handler);
  });
}

function waitForRoomEvent(
  socket: TypedClientSocket,
  predicate: (room: RoomPublicState) => boolean,
  timeoutMs = 3000
): Promise<RoomPublicState> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      socket.off('room:updated', handler);
      reject(new Error(`Timed out waiting for matching room:updated after ${timeoutMs}ms`));
    }, timeoutMs);

    const handler = (room: RoomPublicState) => {
      if (predicate(room)) {
        clearTimeout(timer);
        socket.off('room:updated', handler);
        resolve(room);
      }
    };
    socket.on('room:updated', handler);
  });
}

describe('Multiplayer Socket.IO server integration', () => {
  const servers: RunningGameServer[] = [];
  const sockets: TypedClientSocket[] = [];

  afterEach(async () => {
    for (const s of sockets) {
      if (s.connected) s.disconnect();
    }
    sockets.length = 0;

    while (servers.length > 0) {
      const srv = servers.pop()!;
      await srv.close();
    }
  });

  it('runs end-to-end room creation, QR LAN URL, independent movement, disconnect/reconnect, and capacity cap', async () => {
    const server = await createGameServer({
      port: 0,
      host: '0.0.0.0',
      primaryIp: '192.168.50.10',
      serveStatic: false,
      silentLogs: true,
    });
    servers.push(server);

    const baseUrl = `http://127.0.0.1:${server.port}`;

    // Verify health & network interface endpoints
    const healthRes = await fetch(`${baseUrl}/api/health`);
    expect(healthRes.status).toBe(200);

    // Connect Host
    const hostSocket = await connectSocket(baseUrl);
    sockets.push(hostSocket);

    const created = await new Promise<{
      ok: true;
      room: RoomPublicState;
      hostToken: string;
    }>((resolve, reject) => {
      hostSocket.emit('host:create_room', {}, (res) => {
        if (res.ok) resolve(res);
        else reject(new Error(res.error));
      });
    });

    const roomCode = created.room.roomCode;
    const hostToken = created.hostToken;
    expect(roomCode).toMatch(/^[A-Z0-9]{6}$/);
    const joinUrl = new URL(created.room.joinUrl!);
    expect(joinUrl.protocol).toBe('http:');
    expect(joinUrl.host).toBe(`192.168.50.10:${server.port}`);
    expect(joinUrl.pathname).toBe(`/join/${roomCode}`);

    // Decode QR code to verify it points to the reachable LAN URL
    const base64 = created.room.qrDataUrl!.replace('data:image/png;base64,', '');
    const png = PNG.sync.read(Buffer.from(base64, 'base64'));
    const decoded = jsQR(new Uint8ClampedArray(png.data), png.width, png.height);
    expect(decoded?.data).toBe(created.room.joinUrl);

    // Connect two players
    const p1Socket = await connectSocket(baseUrl);
    const p2Socket = await connectSocket(baseUrl);
    sockets.push(p1Socket, p2Socket);

    const join1 = await new Promise<any>((resolve) =>
      p1Socket.emit('player:join', { roomCode, name: 'Alice' }, resolve)
    );
    const join2 = await new Promise<any>((resolve) =>
      p2Socket.emit('player:join', { roomCode, name: 'Bob' }, resolve)
    );

    expect(join1.ok).toBe(true);
    expect(join2.ok).toBe(true);
    expect(join1.player.colorHex).not.toBe(join2.player.colorHex);

    // Start game
    const startAck = await new Promise<any>((resolve) =>
      hostSocket.emit('host:start_game', { roomCode, hostToken }, resolve)
    );
    expect(startAck.ok).toBe(true);

    const startSnap = await waitForEvent(hostSocket, (snap) =>
      snap.phase === 'playing' ? snap : null
    );
    const aliceStart = startSnap.players.find((p) => p.name === 'Alice')!;
    const bobStart = startSnap.players.find((p) => p.name === 'Bob')!;

    // Move ONLY Alice right
    p1Socket.emit('player:input', {
      roomCode,
      dx: 1,
      dy: 0,
      seq: 1,
      sentAt: Date.now(),
    });

    const afterAliceMove = await waitForEvent(hostSocket, (snap) => {
      const a = snap.players.find((p) => p.name === 'Alice');
      return a && a.x > aliceStart.x + 15 ? snap : null;
    });

    const aliceMoved = afterAliceMove.players.find((p) => p.name === 'Alice')!;
    const bobUnmoved = afterAliceMove.players.find((p) => p.name === 'Bob')!;
    expect(aliceMoved.x).toBeGreaterThan(aliceStart.x + 15);
    expect(bobUnmoved.x).toBe(bobStart.x);
    expect(bobUnmoved.y).toBe(bobStart.y);

    // Move Bob down while Alice stops
    p1Socket.emit('player:input', { roomCode, dx: 0, dy: 0, seq: 2 });
    p2Socket.emit('player:input', { roomCode, dx: 0, dy: 1, seq: 1 });

    const afterBobMove = await waitForEvent(hostSocket, (snap) => {
      const a = snap.players.find((p) => p.name === 'Alice');
      const b = snap.players.find((p) => p.name === 'Bob');
      return a && b && a.vx === 0 && b.y > bobStart.y + 15 ? snap : null;
    });
    const bobMoved = afterBobMove.players.find((p) => p.name === 'Bob')!;
    expect(bobMoved.y).toBeGreaterThan(bobStart.y + 15);

    // Disconnect Alice -> marked disconnected, no duplicate
    const disconnectedPromise = waitForRoomEvent(
      hostSocket,
      (r) => r.players.find((p) => p.name === 'Alice')?.connected === false
    );
    p1Socket.disconnect();
    const roomAfterDc = await disconnectedPromise;
    expect(roomAfterDc.connectedCount).toBe(1);

    // Reconnect Alice (page refresh simulation) -> restores same ID & color, still 2 total players
    const p1ReconnectSocket = await connectSocket(baseUrl);
    sockets.push(p1ReconnectSocket);
    const rejoin1 = await new Promise<any>((resolve) =>
      p1ReconnectSocket.emit(
        'player:join',
        { roomCode, name: 'Alice', reconnectToken: join1.reconnectToken },
        resolve
      )
    );
    expect(rejoin1.ok).toBe(true);
    expect(rejoin1.player.id).toBe(join1.player.id);
    expect(rejoin1.player.colorHex).toBe(join1.player.colorHex);

    // Fill remaining 14 slots concurrently -> 16 total, 17th rejected
    const extraPromises = [];
    for (let i = 3; i <= 16; i++) {
      extraPromises.push(
        connectSocket(baseUrl).then((s) => {
          sockets.push(s);
          return new Promise<any>((resolve) =>
            s.emit('player:join', { roomCode, name: `P${i}` }, resolve)
          );
        })
      );
    }
    const extraResults = await Promise.all(extraPromises);
    expect(extraResults.every((r) => r.ok)).toBe(true);

    const p17 = await connectSocket(baseUrl);
    sockets.push(p17);
    const res17 = await new Promise<any>((resolve) =>
      p17.emit('player:join', { roomCode, name: 'Player17' }, resolve)
    );
    expect(res17.ok).toBe(false);
    expect(res17.code).toBe('ROOM_FULL');

    // Verify one player cannot control another player even if forging an extra playerId field
    const beforeForgery = await waitForEvent(hostSocket, (snap) => snap);
    const bobBeforeForgery = beforeForgery.players.find((p) => p.name === 'Bob')!;
    const p3Socket = sockets.find((s) => s !== p1ReconnectSocket && s !== p2Socket && s !== hostSocket && s.connected)!;
    // Ensure Alice stops first
    p1ReconnectSocket.emit('player:input', { roomCode, dx: 0, dy: 0, seq: 1 });
    p2Socket.emit('player:input', { roomCode, dx: 0, dy: 0, seq: 99 });
    await new Promise((r) => setTimeout(r, 80));

    const snapStopped = await waitForEvent(hostSocket, (snap) => {
      const b = snap.players.find((p) => p.name === 'Bob');
      return b && b.vx === 0 && b.vy === 0 ? snap : null;
    });
    const bobLockedPos = snapStopped.players.find((p) => p.name === 'Bob')!;
    // Alice tries to inject Bob's playerId into player:input
    (p1ReconnectSocket as any).emit('player:input', {
      roomCode,
      dx: -1,
      dy: 0,
      seq: 2,
      playerId: bobBeforeForgery.id,
    });
    const afterForgery = await waitForEvent(hostSocket, (snap) => {
      const a = snap.players.find((p) => p.name === 'Alice');
      return a && a.lastInputSeq >= 2 ? snap : null;
    });
    const bobAfterForgery = afterForgery.players.find((p) => p.name === 'Bob')!;
    expect(bobAfterForgery.x).toBe(bobLockedPos.x);
    expect(bobAfterForgery.y).toBe(bobLockedPos.y);
    expect(p3Socket.connected).toBe(true);

    // Explicit leave frees a slot so a new player can join
    await new Promise<void>((resolve) =>
      p2Socket.emit('player:leave', { roomCode }, () => resolve())
    );
    const resNew = await new Promise<any>((resolve) =>
      p17.emit('player:join', { roomCode, name: 'LateJoiner' }, resolve)
    );
    expect(resNew.ok).toBe(true);
  });

  it('falls back to the next free port when requested port is already occupied', async () => {
    const first = await createGameServer({
      port: await findFreePortPair(),
      host: '0.0.0.0',
      primaryIp: '192.168.50.10',
      serveStatic: false,
      silentLogs: true,
    });
    servers.push(first);

    const second = await createGameServer({
      port: first.port,
      host: '0.0.0.0',
      primaryIp: '192.168.50.10',
      allowPortFallback: true,
      serveStatic: false,
      silentLogs: true,
    });
    servers.push(second);

    expect(second.port).toBe(first.port + 1);
    const hostSock = await connectSocket(`http://127.0.0.1:${second.port}`);
    sockets.push(hostSock);
    const created = await new Promise<any>((resolve) =>
      hostSock.emit('host:create_room', {}, resolve)
    );
    expect(created.ok).toBe(true);
    const fallbackJoinUrl = new URL(created.room.joinUrl);
    expect(fallbackJoinUrl.protocol).toBe('http:');
    expect(fallbackJoinUrl.host).toBe(`192.168.50.10:${second.port}`);
    expect(fallbackJoinUrl.pathname).toBe(`/join/${created.room.roomCode}`);
  });
});
