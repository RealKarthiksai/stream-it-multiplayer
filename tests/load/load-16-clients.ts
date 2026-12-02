import assert from 'node:assert/strict';
import { monitorEventLoopDelay } from 'node:perf_hooks';
import { io as createClient, type Socket } from 'socket.io-client';
import type { ClientToServerEvents, ServerToClientEvents } from '../../shared/events/index.js';
import { MAX_PLAYERS, type GameSnapshot, type RoomPublicState } from '../../shared/types/index.js';
import { createGameServer } from '../../server/app.js';
import { discoverLanInterfaces, pickPrimaryLanIp } from '../../server/networking/networkDiscovery.js';

type TypedClient = Socket<ServerToClientEvents, ClientToServerEvents>;

function connectSocket(url: string): Promise<TypedClient> {
  return new Promise((resolve, reject) => {
    const sock: TypedClient = createClient(url, {
      transports: ['websocket'],
      forceNew: true,
      reconnection: false,
    });
    sock.once('connect', () => resolve(sock));
    sock.once('connect_error', reject);
  });
}

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1);
  return sorted[idx]!;
}

async function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function main() {
  const detectedIp = pickPrimaryLanIp(discoverLanInterfaces());
  const server = await createGameServer({
    port: 0,
    host: '0.0.0.0',
    primaryIp: detectedIp ?? '192.168.1.10',
    serveStatic: false,
    silentLogs: true,
  });

  const targetHost = detectedIp ?? '127.0.0.1';
  const baseUrl = `http://${targetHost}:${server.port}`;
  const allSockets: TypedClient[] = [];

  console.log('=== PULSE ARENA — Automated 16-Client Simulated Load Test ===');
  console.log(`Server bound: ${server.host}:${server.port} | Test target: ${baseUrl}`);
  console.log('NOTE: Clients below are simulated Node Socket.IO clients (not physical phones).');

  try {
    const hostSocket = await connectSocket(baseUrl);
    allSockets.push(hostSocket);

    const created = await new Promise<{ ok: true; room: RoomPublicState; hostToken: string }>(
      (resolve, reject) => {
        hostSocket.emit('host:create_room', {}, (res) => {
          if (res.ok) resolve(res);
          else reject(new Error(res.error));
        });
      }
    );

    const { roomCode } = created.room;
    const { hostToken } = created;
    console.log(`Room created: ${roomCode} | QR Join URL: ${created.room.joinUrl}`);

    // Connect 16 simulated clients simultaneously
    const tJoinStart = performance.now();
    const joinedClients = await Promise.all(
      Array.from({ length: MAX_PLAYERS }, async (_, idx) => {
        const sock = await connectSocket(baseUrl);
        allSockets.push(sock);
        const name = `SimPlayer-${String(idx + 1).padStart(2, '0')}`;
        const ack = await new Promise<any>((resolve) =>
          sock.emit('player:join', { roomCode, name }, resolve)
        );
        assert.equal(ack.ok, true, `Expected ${name} to join`);
        return {
          idx,
          name,
          socket: sock,
          playerId: ack.player.id as string,
          colorHex: ack.player.colorHex as string,
          reconnectToken: ack.reconnectToken as string,
          seq: 0,
        };
      })
    );
    const joinElapsedMs = Math.round(performance.now() - tJoinStart);

    const uniqueIds = new Set(joinedClients.map((c) => c.playerId));
    const uniqueColors = new Set(joinedClients.map((c) => c.colorHex));
    assert.equal(uniqueIds.size, MAX_PLAYERS);
    assert.equal(uniqueColors.size, MAX_PLAYERS);
    console.log(`16/16 simulated clients joined concurrently in ${joinElapsedMs} ms (16 unique IDs & colors).`);

    // 17th client must be rejected
    const p17Socket = await connectSocket(baseUrl);
    allSockets.push(p17Socket);
    const p17Ack = await new Promise<any>((resolve) =>
      p17Socket.emit('player:join', { roomCode, name: 'SimPlayer-17' }, resolve)
    );
    assert.equal(p17Ack.ok, false);
    assert.equal(p17Ack.code, 'ROOM_FULL');
    console.log(`17th client rejected cleanly: ${p17Ack.code} (${p17Ack.error})`);

    // Track host-received snapshots & input-to-snapshot latencies
    let latestSnapshot: GameSnapshot | null = null;
    const seenSentTimestamps = new Set<string>();
    const latenciesMs: number[] = [];
    const serverWaitMs: number[] = [];
    const networkMs: number[] = [];
    const tickIntervalsMs: number[] = [];
    let lastSnapAt = 0;
    let snapshotCount = 0;

    hostSocket.on('game:state', (snap) => {
      const recvTime = Date.now();
      if (lastSnapAt > 0) {
        tickIntervalsMs.push(recvTime - lastSnapAt);
      }
      lastSnapAt = recvTime;
      latestSnapshot = snap;
      snapshotCount += 1;
      for (const p of snap.players) {
        if (p.lastInputSentAt !== undefined && p.lastInputSeq > 0) {
          const key = `${p.id}:${p.lastInputSeq}`;
          if (!seenSentTimestamps.has(key)) {
            seenSentTimestamps.add(key);
            const delta = recvTime - p.lastInputSentAt;
            if (delta >= 0 && delta < 5000) {
              latenciesMs.push(delta);
              serverWaitMs.push(snap.serverTime - p.lastInputSentAt);
              networkMs.push(recvTime - snap.serverTime);
            }
          }
        }
      }
    });

    // Start game
    const startAck = await new Promise<any>((resolve) =>
      hostSocket.emit('host:start_game', { roomCode, hostToken }, resolve)
    );
    assert.equal(startAck.ok, true);
    await sleep(80);
    assert.ok(latestSnapshot !== null, 'Expected initial game:state snapshot');

    const startPositions = new Map(
      (latestSnapshot as GameSnapshot).players.map((p) => [p.id, { x: p.x, y: p.y }])
    );

    // Breakdown probes for the input phase: event-loop stalls in this process (server and
    // clients share it) and how many full room:updated broadcasts one phone receives.
    const loopDelay = monitorEventLoopDelay({ resolution: 10 });
    let roomUpdatesDuringInput = 0;
    const countRoomUpdate = () => {
      roomUpdatesDuringInput += 1;
    };
    const probeSocket = joinedClients[0]!.socket;
    probeSocket.on('room:updated', countRoomUpdate);
    loopDelay.enable();

    // Stream independent directional inputs across all 16 clients for 1.5s (~30 rounds)
    for (let step = 0; step < 30; step++) {
      for (const client of joinedClients) {
        const theta = (client.idx / MAX_PLAYERS) * Math.PI * 2;
        const dx = Number(Math.cos(theta).toFixed(4));
        const dy = Number(Math.sin(theta).toFixed(4));
        client.seq += 1;
        client.socket.emit('player:input', {
          roomCode,
          dx,
          dy,
          seq: client.seq,
          sentAt: Date.now(),
        });
      }
      await sleep(50);
    }
    loopDelay.disable();
    probeSocket.off('room:updated', countRoomUpdate);

    await sleep(100);
    const afterMoveSnap = latestSnapshot as GameSnapshot;
    let movedCount = 0;
    for (const client of joinedClients) {
      const start = startPositions.get(client.playerId)!;
      const now = afterMoveSnap.players.find((p) => p.id === client.playerId)!;
      const dist = Math.hypot(now.x - start.x, now.y - start.y);
      assert.ok(dist > 40, `Expected ${client.name} to move independently, moved ${dist.toFixed(1)}px`);
      assert.ok(
        now.x >= afterMoveSnap.arena.padding + afterMoveSnap.arena.playerRadius &&
          now.x <= afterMoveSnap.arena.width - afterMoveSnap.arena.padding - afterMoveSnap.arena.playerRadius,
        `${client.name} escaped X bounds`
      );
      assert.ok(
        now.y >= afterMoveSnap.arena.padding + afterMoveSnap.arena.playerRadius &&
          now.y <= afterMoveSnap.arena.height - afterMoveSnap.arena.padding - afterMoveSnap.arena.playerRadius,
        `${client.name} escaped Y bounds`
      );
      movedCount += 1;
    }
    console.log(`Independent movement verified for ${movedCount}/16 clients inside arena bounds.`);

    // Release all joysticks -> verify all 16 stop immediately
    for (const client of joinedClients) {
      client.seq += 1;
      client.socket.emit('player:input', {
        roomCode,
        dx: 0,
        dy: 0,
        seq: client.seq,
        sentAt: Date.now(),
      });
    }
    await sleep(120);
    const stoppedSnap = latestSnapshot as GameSnapshot;
    for (const p of stoppedSnap.players) {
      assert.equal(p.vx, 0, `Expected ${p.name} vx=0 after release`);
      assert.equal(p.vy, 0, `Expected ${p.name} vy=0 after release`);
    }
    console.log('Release-to-stop verified: 16/16 characters stopped immediately (vx=0, vy=0).');

    // Disconnect & Reconnect client #1
    const c1 = joinedClients[0]!;
    c1.socket.disconnect();
    await sleep(100);
    const afterDcSnap = latestSnapshot as GameSnapshot;
    const c1Dc = afterDcSnap.players.find((p) => p.id === c1.playerId)!;
    assert.equal(c1Dc.connected, false);

    const c1NewSock = await connectSocket(baseUrl);
    allSockets.push(c1NewSock);
    const c1Rejoin = await new Promise<any>((resolve) =>
      c1NewSock.emit(
        'player:join',
        { roomCode, name: c1.name, reconnectToken: c1.reconnectToken },
        resolve
      )
    );
    assert.equal(c1Rejoin.ok, true);
    assert.equal(c1Rejoin.player.id, c1.playerId);
    assert.equal((latestSnapshot as GameSnapshot).players.length, MAX_PLAYERS);
    console.log(`Disconnect/Reconnect verified for ${c1.name}: identity preserved, total players = ${MAX_PLAYERS}.`);

    // Latency report
    latenciesMs.sort((a, b) => a - b);
    serverWaitMs.sort((a, b) => a - b);
    networkMs.sort((a, b) => a - b);
    tickIntervalsMs.sort((a, b) => a - b);
    const min = latenciesMs[0] ?? 0;
    const p50 = percentile(latenciesMs, 50);
    const p95 = percentile(latenciesMs, 95);
    const p99 = percentile(latenciesMs, 99);
    const max = latenciesMs[latenciesMs.length - 1] ?? 0;

    console.log(
      `Measured input-to-host-snapshot latency across ${latenciesMs.length} acked inputs (${snapshotCount} snapshots):`
    );
    console.log(`  total: min=${min}ms | p50=${p50}ms | p95=${p95}ms | p99=${p99}ms | max=${max}ms`);
    console.log(
      `  breakdown: srvWait p50=${percentile(serverWaitMs, 50)}ms p95=${percentile(serverWaitMs, 95)}ms | netWait p95=${percentile(networkMs, 95)}ms | tickInterval p50=${percentile(tickIntervalsMs, 50)}ms p95=${percentile(tickIntervalsMs, 95)}ms max=${tickIntervalsMs[tickIntervalsMs.length - 1] ?? 0}ms`
    );
    const nsToMs = (ns: number) => (ns / 1e6).toFixed(1);
    console.log(
      `  eventLoop (input phase): p99=${nsToMs(loopDelay.percentile(99))}ms max=${nsToMs(loopDelay.max)}ms | room:updated to one player during input: ${roomUpdatesDuringInput}`
    );
    console.log('  top 10 total latencies (ms):', latenciesMs.slice(-10));
    console.log('  top 10 tick intervals (ms):', tickIntervalsMs.slice(-10));

    assert.ok(p95 < 50, `Expected p95 input-to-snapshot latency < 50ms, got ${p95}ms`);
    console.log('PASS: 16-client load test succeeded and met p95 < 50ms input-to-snapshot target.');
  } finally {
    for (const s of allSockets) {
      if (s.connected) s.disconnect();
    }
    await server.close();
  }
}

main().catch((err) => {
  console.error('LOAD TEST FAILED:', err);
  process.exit(1);
});
