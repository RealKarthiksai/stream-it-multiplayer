import { afterEach, describe, expect, it } from 'vitest';
import { io as createClient, type Socket } from 'socket.io-client';
import type {
  ClientToServerEvents,
  ControllerHudPayload,
  ServerToClientEvents,
} from '../../shared/events/index.js';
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

describe('Party & Bluff Modes Socket.IO Privacy & Actions', () => {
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

  it('delivers individualized private Vice Table cards per socket and processes party_action', async () => {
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
    const phone2 = await connectSocket(url);
    sockets.push(host, phone1, phone2);

    const created = await new Promise<any>((resolve) =>
      host.emit('host:create_room', { gameId: 'vice-table' }, resolve)
    );
    expect(created.ok).toBe(true);
    const roomCode = created.room.roomCode as string;
    const hostToken = created.hostToken as string;

    const j1 = await new Promise<any>((resolve) =>
      phone1.emit('player:join', { roomCode, name: 'Ace' }, resolve)
    );
    const j2 = await new Promise<any>((resolve) =>
      phone2.emit('player:join', { roomCode, name: 'Rook' }, resolve)
    );
    expect(j1.controllerProfile).toBe('table-pad');
    expect(j2.controllerProfile).toBe('table-pad');

    let hud1 = null as ControllerHudPayload | null;
    let hud2 = null as ControllerHudPayload | null;
    phone1.on('controller:hud', (h) => {
      hud1 = h;
    });
    phone2.on('controller:hud', (h) => {
      hud2 = h;
    });

    await new Promise<any>((resolve) =>
      host.emit('host:start_game', { roomCode, hostToken }, resolve)
    );
    await new Promise((r) => setTimeout(r, 150));

    expect(hud1?.table?.myCards).toHaveLength(2);
    expect(hud2?.table?.myCards).toHaveLength(2);
    expect(hud1?.table?.opponents[0]?.playerId).toBe(j2.player.id);
    // Opponents expose only cardsLeft count, never card roles!
    expect((hud1?.table?.opponents[0] as any)?.cards).toBeUndefined();

    const claimAck = await new Promise<any>((resolve) =>
      phone1.emit(
        'player:party_action',
        { roomCode, kind: 'table_claim', value: 'tax', seq: 1 },
        resolve
      )
    );
    expect(claimAck.ok).toBe(true);
    await new Promise((r) => setTimeout(r, 80));
    expect(hud2?.table?.phase).toBe('challenge');
    expect(hud2?.table?.pendingClaim?.claimedRole).toBe('BROKER');
  });
});
