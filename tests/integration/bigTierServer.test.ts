import { afterEach, describe, expect, it } from 'vitest';
import { io as createClient, type Socket } from 'socket.io-client';
import type {
  ClientToServerEvents,
  ControllerHudPayload,
  ServerToClientEvents,
} from '../../shared/events/index.js';
import type { GameSnapshot } from '../../shared/types/index.js';
import { createGameServer, type RunningGameServer } from '../../server/app.js';

type TypedSocket = Socket<ServerToClientEvents, ClientToServerEvents>;

function connectSocket(url: string): Promise<TypedSocket> {
  return new Promise((resolve, reject) => {
    const sock: TypedSocket = createClient(url, {
      transports: ['websocket'],
      forceNew: true,
      reconnection: false,
    });
    sock.once('connect', () => resolve(sock));
    sock.once('connect_error', reject);
  });
}

describe('Big-Tier Modes Socket.IO Integration', () => {
  const servers: RunningGameServer[] = [];
  const sockets: TypedSocket[] = [];

  afterEach(async () => {
    for (const s of sockets) {
      if (s.connected) s.disconnect();
    }
    sockets.length = 0;
    while (servers.length > 0) {
      await servers.pop()!.close();
    }
  });

  it('runs Vice Kombat 60Hz match with phone loadout selection, bot rival, and controller HUD sync', async () => {
    const srv = await createGameServer({
      port: 0,
      host: '127.0.0.1',
      primaryIp: '192.168.1.50',
      serveStatic: false,
      silentLogs: true,
    });
    servers.push(srv);

    const url = `http://127.0.0.1:${srv.port}`;
    const host = await connectSocket(url);
    const phone1 = await connectSocket(url);
    sockets.push(host, phone1);

    const created = await new Promise<any>((resolve) =>
      host.emit('host:create_room', { gameId: 'vice-kombat' }, resolve)
    );
    expect(created.ok).toBe(true);
    expect(created.room.modeKind).toBe('kombat');
    expect(created.room.tickRate).toBe(60);

    const roomCode = created.room.roomCode as string;
    const hostToken = created.hostToken as string;

    const joined = await new Promise<any>((resolve) =>
      phone1.emit('player:join', { roomCode, name: 'Scorpion' }, resolve)
    );
    expect(joined.ok).toBe(true);
    expect(joined.controllerProfile).toBe('kombat-fighter');

    const loadoutAck = await new Promise<any>((resolve) =>
      phone1.emit('player:select_loadout', { roomCode, loadoutId: 'kai' }, resolve)
    );
    expect(loadoutAck.ok).toBe(true);

    const botAck = await new Promise<any>((resolve) =>
      host.emit('host:add_bot', { roomCode, hostToken, count: 1 }, resolve)
    );
    expect(botAck.ok).toBe(true);
    expect(botAck.room.players).toHaveLength(2);

    const snapshots: GameSnapshot[] = [];
    const huds: ControllerHudPayload[] = [];
    host.on('game:state', (snap) => snapshots.push(snap));
    phone1.on('controller:hud', (hud) => huds.push(hud));

    const startAck = await new Promise<any>((resolve) =>
      host.emit('host:start_game', { roomCode, hostToken }, resolve)
    );
    expect(startAck.ok).toBe(true);

    await new Promise((r) => setTimeout(r, 350));

    expect(snapshots.length).toBeGreaterThanOrEqual(8);
    expect(snapshots[snapshots.length - 1]?.kombat?.fighters).toHaveLength(2);
    expect(huds.length).toBeGreaterThanOrEqual(1);
    expect(huds[huds.length - 1]?.kombat?.fighters[0]?.hp).toBeGreaterThan(0);

    // Switch back to lobby and test PC Gamepad Bridge pad_state flow
    await new Promise<any>((resolve) =>
      host.emit('host:back_to_lobby', { roomCode, hostToken }, resolve)
    );
    await new Promise<any>((resolve) =>
      host.emit('host:remove_bot', { roomCode, hostToken }, resolve)
    );
    const sw = await new Promise<any>((resolve) =>
      host.emit('host:select_game', { roomCode, hostToken, gameId: 'pc-gamepad' }, resolve)
    );
    expect(sw.ok).toBe(true);
    expect(sw.room.controllerProfile).toBe('pro-gamepad');

    await new Promise<any>((resolve) =>
      host.emit('host:start_game', { roomCode, hostToken }, resolve)
    );
    phone1.emit('player:pad_state', {
      roomCode,
      lx: 0.9,
      ly: -0.4,
      buttons: { A: true, RT: true },
      seq: 1,
      sentAt: Date.now(),
    });
    await new Promise((r) => setTimeout(r, 120));

    const lastPadSnap = snapshots[snapshots.length - 1];
    expect(lastPadSnap?.gamepad?.slots[0]?.buttons.A).toBe(true);
    expect(lastPadSnap?.gamepad?.slots[0]?.lx).toBeCloseTo(0.9, 1);
  });
});
