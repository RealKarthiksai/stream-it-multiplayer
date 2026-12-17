import { afterEach, describe, expect, it } from 'vitest';
import { io as createClient, type Socket } from 'socket.io-client';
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

const settle = (ms = 150) => new Promise((resolve) => setTimeout(resolve, ms));

function waitForSnapshot(
  socket: TypedClientSocket,
  predicate: (snapshot: GameSnapshot) => boolean,
  timeoutMs = 3000
): Promise<GameSnapshot> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      socket.off('game:state', handler);
      reject(new Error(`Timed out waiting for game:state after ${timeoutMs}ms`));
    }, timeoutMs);
    const handler = (snapshot: GameSnapshot) => {
      if (!predicate(snapshot)) return;
      clearTimeout(timer);
      socket.off('game:state', handler);
      resolve(snapshot);
    };
    socket.on('game:state', handler);
  });
}

describe('reconnect resilience', () => {
  const servers: RunningGameServer[] = [];
  const sockets: TypedClientSocket[] = [];

  afterEach(async () => {
    for (const socket of sockets.splice(0)) socket.disconnect();
    for (const server of servers.splice(0)) await server.close();
  });

  async function openServer() {
    const server = await createGameServer({
      port: 0,
      host: '127.0.0.1',
      serveStatic: false,
      silentLogs: true,
    });
    servers.push(server);
    return server;
  }

  async function createRoom(server: RunningGameServer) {
    const host = await connectSocket(`http://127.0.0.1:${server.port}`);
    sockets.push(host);
    const created = await new Promise<{ roomCode: string; hostToken: string }>((resolve, reject) => {
      host.emit('host:create_room', { gameId: 'mega-arena' }, (res) => {
        if (!res.ok) return reject(new Error(res.error));
        resolve({ roomCode: res.room.roomCode, hostToken: res.hostToken });
      });
    });
    return { host, ...created };
  }

  it('adopts the phone counters from the join handshake instead of resetting under it', async () => {
    const server = await openServer();
    const { roomCode } = await createRoom(server);
    const phone = await connectSocket(`http://127.0.0.1:${server.port}`);
    sockets.push(phone);

    const playerId = await new Promise<string>((resolve, reject) => {
      phone.emit(
        'player:join',
        { roomCode, name: 'SEQ_PHONE', inputSeq: 500, actionSeq: 40 },
        (res) => (res.ok ? resolve(res.player.id) : reject(new Error(res.error)))
      );
    });
    const room = server.roomManager.getRoom(roomCode)!;
    const seqOf = () => room.players.getPlayerById(playerId)!.lastInputSeq;

    // A packet still in flight from before the handshake must not raise the floor.
    phone.emit('player:input', { roomCode, dx: 1, dy: 0, seq: 499 });
    await settle();
    expect(seqOf()).toBe(500);

    // The post-ack stream continues from the adopted counter and is accepted.
    phone.emit('player:input', { roomCode, dx: 1, dy: 0, seq: 501 });
    await settle();
    expect(seqOf()).toBe(501);
  });

  it('notifies an evicted host and replays the match snapshot to the reclaiming host', async () => {
    const server = await openServer();
    const { host: oldHost, roomCode, hostToken } = await createRoom(server);
    const phone = await connectSocket(`http://127.0.0.1:${server.port}`);
    sockets.push(phone);
    await new Promise<void>((resolve, reject) => {
      phone.emit('player:join', { roomCode, name: 'P1' }, (res) =>
        res.ok ? resolve() : reject(new Error(res.error))
      );
    });
    await new Promise<void>((resolve, reject) => {
      oldHost.emit('host:start_game', { roomCode, hostToken }, (res) =>
        res.ok ? resolve() : reject(new Error(res.error))
      );
    });
    await waitForSnapshot(oldHost, (snapshot) => snapshot.tick > 1);

    const evicted = new Promise<string>((resolve) => {
      oldHost.once('host:evicted', ({ reason }) => resolve(reason));
    });
    const newHost = await connectSocket(`http://127.0.0.1:${server.port}`);
    sockets.push(newHost);
    const snapshotPromise = waitForSnapshot(newHost, () => true);
    const reclaimed = await new Promise<boolean>((resolve) => {
      newHost.emit('host:reclaim_room', { roomCode, hostToken }, (res) => resolve(res.ok));
    });

    expect(reclaimed).toBe(true);
    expect(await evicted).toContain('reclaimed');
    expect((await snapshotPromise).phase).toBe('playing');
  });

  it('pauses the simulation while no host screen is connected and resumes on reclaim', async () => {
    const server = await openServer();
    const { host, roomCode, hostToken } = await createRoom(server);
    const phone = await connectSocket(`http://127.0.0.1:${server.port}`);
    sockets.push(phone);
    await new Promise<void>((resolve, reject) => {
      phone.emit('player:join', { roomCode, name: 'P1' }, (res) =>
        res.ok ? resolve() : reject(new Error(res.error))
      );
    });
    await new Promise<void>((resolve, reject) => {
      host.emit('host:start_game', { roomCode, hostToken }, (res) =>
        res.ok ? resolve() : reject(new Error(res.error))
      );
    });
    await waitForSnapshot(host, (snapshot) => snapshot.tick > 1);

    host.disconnect();
    sockets.splice(sockets.indexOf(host), 1);
    await settle(300);
    const room = server.roomManager.getRoom(roomCode)!;
    const frozenTick = room.simulation.getTick();
    await settle(350);
    expect(room.simulation.getTick()).toBe(frozenTick);

    const newHost = await connectSocket(`http://127.0.0.1:${server.port}`);
    sockets.push(newHost);
    await new Promise<void>((resolve) => {
      newHost.emit('host:reclaim_room', { roomCode, hostToken }, (res) => {
        expect(res.ok).toBe(true);
        resolve();
      });
    });
    await waitForSnapshot(newHost, (snapshot) => snapshot.tick > frozenTick);
  });
});
