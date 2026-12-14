import { afterEach, describe, expect, it } from 'vitest';
import { io as createClient, type Socket } from 'socket.io-client';
import { createGameServer, type RunningGameServer } from '../../server/app.js';

const servers: RunningGameServer[] = [];
const clients: Socket[] = [];

afterEach(async () => {
  for (const client of clients.splice(0)) client.disconnect();
  for (const server of servers.splice(0)) await server.close();
});

async function libraryListenerCount(enableExternalGames: boolean): Promise<number> {
  const server = await createGameServer({
    port: 0,
    host: '127.0.0.1',
    serveStatic: false,
    silentLogs: true,
    enableExternalGames,
  });
  servers.push(server);
  const client = createClient(`http://127.0.0.1:${server.port}`, {
    transports: ['websocket'],
    forceNew: true,
    reconnection: false,
  });
  clients.push(client);
  await new Promise<void>((resolve, reject) => {
    client.once('connect', resolve);
    client.once('connect_error', reject);
  });
  const serverSocket = server.io.sockets.sockets.get(client.id!);
  if (!serverSocket) throw new Error('Server socket missing');
  return (
    serverSocket.listeners('host:library_launch').length +
    serverSocket.listeners('host:library_stop').length +
    serverSocket.listeners('host:library_list').length
  );
}

describe('external games flag', () => {
  it('registers no library handlers when switched off', async () => {
    expect(await libraryListenerCount(false)).toBe(0);
  });

  it('registers the launch, stop and list handlers when switched on', async () => {
    expect(await libraryListenerCount(true)).toBe(3);
  });
});
