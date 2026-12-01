import { afterEach, describe, expect, it } from 'vitest';
import { io as createClient, type Socket } from 'socket.io-client';
import type { ClientToServerEvents, ServerToClientEvents } from '../../shared/events/index.js';
import type { GameSnapshot, RoomPublicState } from '../../shared/types/index.js';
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
  predicate: (snap: GameSnapshot) => boolean,
  timeoutMs = 3000
): Promise<GameSnapshot> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      socket.off('game:state', handler);
      reject(new Error(`Timed out waiting for snapshot after ${timeoutMs}ms`));
    }, timeoutMs);
    const handler = (snap: GameSnapshot) => {
      if (predicate(snap)) {
        clearTimeout(timer);
        socket.off('game:state', handler);
        resolve(snap);
      }
    };
    socket.on('game:state', handler);
  });
}

describe('Console Shell Socket.IO Integration', () => {
  const servers: RunningGameServer[] = [];
  const sockets: TypedClientSocket[] = [];

  afterEach(async () => {
    for (const s of sockets) if (s.connected) s.disconnect();
    sockets.length = 0;
    while (servers.length > 0) await servers.pop()!.close();
  });

  it('supports phone remote browsing, staging with bench overflow, pause/resume, mid-match join to bench, and return home', async () => {
    const server = await createGameServer({
      port: 0,
      host: '0.0.0.0',
      primaryIp: '192.168.50.10',
      serveStatic: false,
      silentLogs: true,
    });
    servers.push(server);
    const baseUrl = `http://127.0.0.1:${server.port}`;

    const host = await connectSocket(baseUrl);
    sockets.push(host);

    const created = await new Promise<{ ok: true; room: RoomPublicState; hostToken: string }>(
      (resolve, reject) => {
        host.emit('host:create_room', { consoleMode: true, gameId: 'hyper-blitz' }, (res) => {
          if (res.ok) resolve(res);
          else reject(new Error(res.error));
        });
      }
    );
    const code = created.room.roomCode;
    expect(created.room.consoleMode).toBe(true);
    expect(created.room.roomCapacity).toBe(16);

    const p1 = await connectSocket(baseUrl);
    const p2 = await connectSocket(baseUrl);
    const p3 = await connectSocket(baseUrl);
    sockets.push(p1, p2, p3);

    const j1 = await new Promise<any>((r) => p1.emit('player:join', { roomCode: code, name: 'P1' }, r));
    const j2 = await new Promise<any>((r) => p2.emit('player:join', { roomCode: code, name: 'P2' }, r));
    const j3 = await new Promise<any>((r) => p3.emit('player:join', { roomCode: code, name: 'P3' }, r));
    expect(j1.ok && j2.ok && j3.ok).toBe(true);
    expect(j1.console?.leaderPlayerId).toBe(j1.player.id);

    // P2 publishes per-game controller mapping badge
    const mapAck = await new Promise<any>((r) =>
      p2.emit(
        'player:update_mapping',
        { roomCode: code, gameId: 'duel-1v1', presetName: 'Tactical Swap', summary: 'A:DASH B:FIRE' },
        r
      )
    );
    expect(mapAck.ok).toBe(true);

    // P1 stages 2P Duel 1v1 with 3 connected players -> P3 moves to Bench cleanly
    const stageRes = await new Promise<any>((r) =>
      p1.emit('console:stage_game', { roomCode: code, gameId: 'duel-1v1' }, r)
    );
    expect(stageRes.ok).toBe(true);
    expect(stageRes.room.players.filter((p: any) => p.seated)).toHaveLength(2);
    expect(stageRes.room.players.find((p: any) => p.name === 'P3')!.seated).toBe(false);
    expect(stageRes.room.players.find((p: any) => p.name === 'P2')!.mappingPreset).toBe('Tactical Swap');

    // Launch game from P1 phone
    const launchRes = await new Promise<any>((r) =>
      p1.emit('console:launch_game', { roomCode: code, gameId: 'duel-1v1', skipSplash: true }, r)
    );
    expect(launchRes.ok).toBe(true);
    expect(launchRes.room.phase).toBe('playing');

    // Simulation snapshot contains only the 2 seated players, excluding benched P3
    const liveSnap = await waitForSnapshot(host, (s) => s.phase === 'playing' && s.tick >= 2);
    expect(liveSnap.players.map((p) => p.name)).not.toContain('P3');
    expect(liveSnap.players).toHaveLength(2);

    // P4 scans QR mid-match -> safely placed on Bench without touching live match
    const p4 = await connectSocket(baseUrl);
    sockets.push(p4);
    const j4 = await new Promise<any>((r) => p4.emit('player:join', { roomCode: code, name: 'LateJoin' }, r));
    expect(j4.ok).toBe(true);
    expect(j4.player.seated).toBe(false);

    // P1 pauses via console:quick_menu -> tick freezes
    const pauseAck = await new Promise<any>((r) =>
      p1.emit('console:quick_menu', { roomCode: code, open: true }, r)
    );
    expect(pauseAck.ok).toBe(true);
    expect(pauseAck.room.console?.paused).toBe(true);

    const pausedSnap = await waitForSnapshot(host, (s) => Boolean(s.paused));
    const frozenTick = pausedSnap.tick;
    await new Promise((r) => setTimeout(r, 120));
    const roomAfterPauseWait = server.roomManager.getRoom(code)!;
    expect(roomAfterPauseWait.simulation.getTick()).toBe(frozenTick);

    // Return back to Console Home Library -> all 4 players remain paired!
    const homeAck = await new Promise<any>((r) =>
      p1.emit('console:return_home', { roomCode: code, targetScreen: 'library' }, r)
    );
    expect(homeAck.ok).toBe(true);
    expect(homeAck.room.phase).toBe('lobby');
    expect(homeAck.room.players).toHaveLength(4);
  });
});
