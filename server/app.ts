import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express, { type Express } from 'express';
import { Server as SocketIOServer } from 'socket.io';
import type { ViteDevServer } from 'vite';
import type { ClientToServerEvents, ServerToClientEvents } from '../shared/events/index.js';
import {
  HostBotActionSchema,
  HostCreateRoomSchema,
  HostRoomActionSchema,
  HostSelectGameSchema,
  HostSelectIpSchema,
  PlayerActionSchema,
  PlayerCrowdVoteSchema,
  PlayerInputSchema,
  PlayerJoinSchema,
  PlayerLeaveSchema,
  PlayerPadStateSchema,
  PlayerSelectLoadoutSchema,
  RoomCodeSchema,
} from '../shared/schemas/index.js';
import { TICK_INTERVAL_MS, getGameDefinition } from '../shared/types/index.js';
import { RoomManager } from './rooms/RoomManager.js';
import { discoverLanInterfaces, pickPrimaryLanIp } from './networking/networkDiscovery.js';
import { ServerLogger } from './networking/logger.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = path.resolve(
  __dirname,
  __dirname.includes(`${path.sep}dist${path.sep}`) ? '../../..' : '..'
);

export interface CreateGameServerOptions {
  port?: number;
  host?: string;
  primaryIp?: string;
  allowPortFallback?: boolean;
  useViteDev?: boolean;
  serveStatic?: boolean;
  silentLogs?: boolean;
  logFilePath?: string | null;
}

async function listenWithFallback(
  httpServer: http.Server,
  requestedPort: number,
  host: string,
  allowFallback: boolean
): Promise<number> {
  const maxAttempts = allowFallback && requestedPort > 0 ? 20 : 1;
  let candidate = requestedPort;

  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    try {
      await new Promise<void>((resolve, reject) => {
        const onError = (err: NodeJS.ErrnoException) => {
          httpServer.off('error', onError);
          reject(err);
        };
        httpServer.once('error', onError);
        httpServer.listen(candidate, host, () => {
          httpServer.off('error', onError);
          resolve();
        });
      });
      return candidate;
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code;
      if (code === 'EADDRINUSE' && attempt + 1 < maxAttempts) {
        candidate += 1;
        continue;
      }
      throw err;
    }
  }
  throw new Error(`Unable to bind port starting from ${requestedPort}`);
}

export interface RunningGameServer {
  app: Express;
  httpServer: http.Server;
  io: SocketIOServer<ClientToServerEvents, ServerToClientEvents>;
  port: number;
  host: string;
  roomManager: RoomManager;
  logger: ServerLogger;
  close: () => Promise<void>;
}

export async function createGameServer(
  options: CreateGameServerOptions = {}
): Promise<RunningGameServer> {
  const requestedPort = options.port ?? Number(process.env.PORT || 3000);
  const host = options.host ?? '0.0.0.0';
  const logger = new ServerLogger({
    silent: options.silentLogs ?? false,
    logFilePath: options.logFilePath ?? null,
  });

  const app = express();
  app.use(express.json());

  const httpServer = http.createServer(app);
  httpServer.on('connection', (tcpSocket) => {
    tcpSocket.setNoDelay(true);
  });

  const io = new SocketIOServer<ClientToServerEvents, ServerToClientEvents>(httpServer, {
    cors: { origin: '*' },
    transports: ['websocket', 'polling'],
    perMessageDeflate: false,
    pingInterval: 5000,
    pingTimeout: 5000,
  });

  await listenWithFallback(
    httpServer,
    requestedPort,
    host,
    Boolean(options.allowPortFallback)
  );

  const address = httpServer.address();
  const actualPort = typeof address === 'object' && address ? address.port : requestedPort;
  if (requestedPort > 0 && actualPort !== requestedPort) {
    logger.log('PORT_FALLBACK', `Port ${requestedPort} was busy; bound ${actualPort} instead`);
  }
  const roomManager = new RoomManager({
    port: actualPort,
    primaryIp: options.primaryIp,
  });

  const activeMovementState = new Map<string, boolean>();
  const lastLogTimeByRoom = new Map<string, number>();

  app.get('/api/health', (_req, res) => {
    const interfaces = discoverLanInterfaces();
    res.json({
      ok: true,
      port: actualPort,
      host,
      uptimeSeconds: Math.round(process.uptime()),
      interfaces,
      primaryIp: options.primaryIp ?? pickPrimaryLanIp(interfaces),
      activeRooms: roomManager.listRooms().length,
    });
  });

  app.get('/api/network-interfaces', (req, res) => {
    const forceRefresh = req.query.refresh === '1';
    const interfaces = discoverLanInterfaces(undefined, { forceRefresh });
    res.json({
      interfaces,
      primaryIp: options.primaryIp ?? pickPrimaryLanIp(interfaces),
    });
  });

  app.get('/api/logs', (_req, res) => {
    res.json({ logs: logger.getRecentLogs() });
  });

  app.get('/api/rooms/:roomCode', (req, res) => {
    const parsedCode = RoomCodeSchema.safeParse(req.params.roomCode);
    if (!parsedCode.success) {
      res.status(400).json({ exists: false, error: 'Invalid room code format' });
      return;
    }
    const room = roomManager.getRoom(parsedCode.data);
    if (!room) {
      res.status(404).json({ exists: false, error: 'Room not found' });
      return;
    }
    const game = getGameDefinition(room.gameId);
    res.json({
      exists: true,
      roomCode: room.roomCode,
      gameId: game.id,
      gameName: game.name,
      modeKind: game.modeKind,
      controllerProfile: game.controllerProfile,
      phase: room.phase,
      connectedCount: room.players.connectedCount(),
      totalPlayers: room.players.listPlayers().length,
      maxPlayers: room.maxPlayers,
    });
  });

  let viteDevServer: ViteDevServer | null = null;
  if (options.useViteDev) {
    const { createServer: createViteServer } = await import('vite');
    viteDevServer = await createViteServer({
      configFile: path.join(PROJECT_ROOT, 'vite.config.ts'),
      server: { middlewareMode: true },
      appType: 'custom',
    });
    app.use(viteDevServer.middlewares);

    app.get(['/', '/host'], async (req, res, next) => {
      try {
        const htmlPath = path.join(PROJECT_ROOT, 'apps', 'host', 'index.html');
        const rawHtml = fs.readFileSync(htmlPath, 'utf-8');
        const transformed = await viteDevServer!.transformIndexHtml(req.originalUrl, rawHtml);
        res.status(200).set({ 'Content-Type': 'text/html' }).end(transformed);
      } catch (err) {
        next(err);
      }
    });

    app.get(['/join', '/join/:roomCode'], async (req, res, next) => {
      try {
        const htmlPath = path.join(PROJECT_ROOT, 'apps', 'controller', 'index.html');
        const rawHtml = fs.readFileSync(htmlPath, 'utf-8');
        const transformed = await viteDevServer!.transformIndexHtml(req.originalUrl, rawHtml);
        res.status(200).set({ 'Content-Type': 'text/html' }).end(transformed);
      } catch (err) {
        next(err);
      }
    });
  } else if (options.serveStatic !== false) {
    const distClientDir = path.join(PROJECT_ROOT, 'dist', 'client');
    const hostHtmlPath = path.join(distClientDir, 'host', 'index.html');
    const controllerHtmlPath = path.join(distClientDir, 'controller', 'index.html');

    if (fs.existsSync(distClientDir)) {
      app.use(express.static(distClientDir, { index: false }));
      app.get(['/', '/host'], (_req, res) => {
        if (fs.existsSync(hostHtmlPath)) {
          res.sendFile(hostHtmlPath);
        } else {
          res.status(404).send('Host build not found. Run npm run build.');
        }
      });
      app.get(['/join', '/join/:roomCode'], (_req, res) => {
        if (fs.existsSync(controllerHtmlPath)) {
          res.sendFile(controllerHtmlPath);
        } else {
          res.status(404).send('Controller build not found. Run npm run build.');
        }
      });
    }
  }

  io.on('connection', (socket) => {
    const emitRoomUpdated = (roomCode: string) => {
      const room = roomManager.getRoom(roomCode);
      if (!room) return;
      io.to(`room:${roomCode}`).emit('room:updated', roomManager.toPublicState(room));
    };

    socket.on('host:create_room', async (rawPayload, callback) => {
      try {
        const parsed = HostCreateRoomSchema.safeParse(rawPayload ?? {});
        if (!parsed.success) {
          callback({ ok: false, error: 'Invalid create room request' });
          return;
        }
        const previousRoom = roomManager.getRoomBySocket(socket.id);
        if (previousRoom && previousRoom.hostSocketId === socket.id) {
          io.to(`room:${previousRoom.roomCode}:players`).emit('room:closed', {
            roomCode: previousRoom.roomCode,
            reason: 'Host created a new room. Scan the new QR code to join.',
          });
        }
        const created = await roomManager.createRoom({
          hostSocketId: socket.id,
          preferredIp: parsed.data.preferredIp,
          gameId: parsed.data.gameId,
        });
        await socket.join(`room:${created.room.roomCode}`);
        await socket.join(`room:${created.room.roomCode}:host`);
        logger.log('ROOM_CREATED', `Created room ${created.room.roomCode}`, {
          roomCode: created.room.roomCode,
          gameId: created.room.gameId,
          maxPlayers: created.room.maxPlayers,
          joinUrl: created.room.joinUrl,
          selectedIp: created.room.selectedHostIp,
        });
        callback({ ok: true, room: created.room, hostToken: created.hostToken });
      } catch (err) {
        logger.log('ERROR', 'Failed to create room', { error: String(err) });
        callback({ ok: false, error: 'Failed to create room' });
      }
    });

    socket.on('host:reclaim_room', async (rawPayload, callback) => {
      const parsed = HostRoomActionSchema.safeParse(rawPayload);
      if (!parsed.success) {
        callback({ ok: false, error: 'Invalid host reclaim payload' });
        return;
      }
      const res = roomManager.reclaimHost({
        roomCode: parsed.data.roomCode,
        hostToken: parsed.data.hostToken,
        newHostSocketId: socket.id,
      });
      if (!res.ok) {
        callback(res);
        return;
      }
      await socket.join(`room:${res.room.roomCode}`);
      await socket.join(`room:${res.room.roomCode}:host`);
      logger.log('HOST_RECLAIMED', `Host reclaimed room ${res.room.roomCode}`);
      callback({ ok: true, room: res.room });
      emitRoomUpdated(res.room.roomCode);
    });

    socket.on('host:select_ip', async (rawPayload, callback) => {
      const parsed = HostSelectIpSchema.safeParse(rawPayload);
      if (!parsed.success) {
        callback({ ok: false, error: 'Invalid IP selection payload' });
        return;
      }
      const res = await roomManager.selectIp({
        roomCode: parsed.data.roomCode,
        hostSocketId: socket.id,
        hostToken: parsed.data.hostToken,
        ip: parsed.data.ip,
      });
      if (!res.ok) {
        callback(res);
        return;
      }
      logger.log('HOST_IP_SELECTED', `Room ${parsed.data.roomCode} switched IP to ${parsed.data.ip}`, {
        joinUrl: res.room.joinUrl,
      });
      callback(res);
      emitRoomUpdated(parsed.data.roomCode);
    });

    socket.on('host:select_game', (rawPayload, callback) => {
      const parsed = HostSelectGameSchema.safeParse(rawPayload);
      if (!parsed.success) {
        callback({ ok: false, error: 'Invalid game selection payload' });
        return;
      }
      const res = roomManager.selectGame({
        roomCode: parsed.data.roomCode,
        hostSocketId: socket.id,
        hostToken: parsed.data.hostToken,
        gameId: parsed.data.gameId,
      });
      if (!res.ok) {
        callback(res);
        return;
      }
      logger.log('HOST_GAME_SELECTED', `Room ${parsed.data.roomCode} switched game to ${res.room.gameName}`, {
        gameId: res.room.gameId,
        maxPlayers: res.room.maxPlayers,
      });
      callback(res);
      emitRoomUpdated(parsed.data.roomCode);
    });

    socket.on('host:add_bot', (rawPayload, callback) => {
      const parsed = HostBotActionSchema.safeParse(rawPayload);
      if (!parsed.success) {
        callback({ ok: false, error: 'Invalid add bot payload' });
        return;
      }
      const res = roomManager.addBot({
        roomCode: parsed.data.roomCode,
        hostSocketId: socket.id,
        hostToken: parsed.data.hostToken,
        count: parsed.data.count,
      });
      if (!res.ok) {
        callback(res);
        return;
      }
      callback(res);
      emitRoomUpdated(parsed.data.roomCode);
    });

    socket.on('host:remove_bot', (rawPayload, callback) => {
      const parsed = HostBotActionSchema.safeParse(rawPayload);
      if (!parsed.success) {
        callback({ ok: false, error: 'Invalid remove bot payload' });
        return;
      }
      const res = roomManager.removeBot({
        roomCode: parsed.data.roomCode,
        hostSocketId: socket.id,
        hostToken: parsed.data.hostToken,
        playerId: parsed.data.playerId,
      });
      if (!res.ok) {
        callback(res);
        return;
      }
      callback(res);
      emitRoomUpdated(parsed.data.roomCode);
    });

    const handlePhaseCommand = (
      eventName: string,
      phase: 'lobby' | 'playing' | 'ended',
      resetPositions: boolean
    ) => {
      socket.on(eventName as 'host:start_game', (rawPayload, callback) => {
        const parsed = HostRoomActionSchema.safeParse(rawPayload);
        if (!parsed.success) {
          callback({ ok: false, error: 'Invalid room control payload' });
          return;
        }
        const res = roomManager.transitionPhase({
          roomCode: parsed.data.roomCode,
          hostSocketId: socket.id,
          hostToken: parsed.data.hostToken,
          phase,
          resetPositions,
        });
        if (!res.ok) {
          callback(res);
          return;
        }
        logger.log('GAME_PHASE', `Room ${res.room.roomCode} -> ${phase}`, {
          event: eventName,
          players: res.room.connectedCount,
        });
        callback({ ok: true, room: res.room });
        emitRoomUpdated(res.room.roomCode);
        io.to(`room:${res.room.roomCode}:players`).emit('player:phase', {
          roomCode: res.room.roomCode,
          phase: res.room.phase,
        });
        io.to(`room:${res.room.roomCode}:host`).emit(
          'game:state',
          roomManager.toGameSnapshot(res.managed)
        );
        emitControllerHud(res.managed);
      });
    };

    handlePhaseCommand('host:start_game', 'playing', true);
    handlePhaseCommand('host:restart_game', 'playing', true);
    handlePhaseCommand('host:end_game', 'ended', false);
    handlePhaseCommand('host:back_to_lobby', 'lobby', true);

    socket.on('player:join', async (rawPayload, callback) => {
      const parsed = PlayerJoinSchema.safeParse(rawPayload);
      if (!parsed.success) {
        callback({
          ok: false,
          code: 'INVALID_INPUT',
          error: parsed.error.issues[0]?.message ?? 'Invalid join payload',
        });
        return;
      }

      const { roomCode, name, reconnectToken } = parsed.data;
      const room = roomManager.getRoom(roomCode);
      if (!room) {
        logger.log('JOIN_REJECTED', `Room ${roomCode} not found for "${name}"`);
        callback({
          ok: false,
          code: 'ROOM_NOT_FOUND',
          error: `Room "${roomCode}" does not exist.`,
        });
        return;
      }

      const joinRes = room.players.joinPlayer({
        socketId: socket.id,
        name,
        reconnectToken,
      });

      if (!joinRes.ok) {
        logger.log('JOIN_REJECTED', `Join rejected in ${roomCode}: ${joinRes.code}`, {
          name,
          code: joinRes.code,
        });
        callback(joinRes);
        return;
      }

      if (joinRes.replacedSocketId) {
        roomManager.unbindSocket(joinRes.replacedSocketId);
        const staleSocket = io.sockets.sockets.get(joinRes.replacedSocketId);
        if (staleSocket) {
          staleSocket.leave(`room:${roomCode}`);
          staleSocket.leave(`room:${roomCode}:players`);
        }
      }

      roomManager.bindPlayerSocket(socket.id, roomCode);
      await socket.join(`room:${roomCode}`);
      await socket.join(`room:${roomCode}:players`);

      logger.log(
        joinRes.isReconnect ? 'PLAYER_RECONNECTED' : 'PLAYER_JOINED',
        `${joinRes.player.name} (${joinRes.player.colorName}) ${
          joinRes.isReconnect ? 'reconnected to' : 'joined'
        } ${roomCode}`,
        {
          roomCode,
          playerId: joinRes.player.id,
          slotIndex: joinRes.player.slotIndex,
          connectedCount: room.players.connectedCount(),
        }
      );

      const game = getGameDefinition(room.gameId);
      callback({
        ok: true,
        roomCode,
        gameId: game.id,
        gameName: game.name,
        modeKind: game.modeKind,
        controllerProfile: game.controllerProfile,
        maxPlayers: room.maxPlayers,
        roomPhase: room.phase,
        player: joinRes.player,
        reconnectToken: joinRes.reconnectToken,
      });

      emitRoomUpdated(roomCode);
      if (room.phase === 'playing') {
        io.to(`room:${roomCode}:host`).emit('game:state', roomManager.toGameSnapshot(room));
      }
    });

    socket.on('player:input', (rawPayload) => {
      const parsed = PlayerInputSchema.safeParse(rawPayload);
      if (!parsed.success) return;

      const { roomCode, dx, dy, seq, sentAt } = parsed.data;
      const room = roomManager.getRoom(roomCode);
      if (!room) return;

      const player = room.players.getPlayerBySocket(socket.id);
      if (!player) return;

      const updated = room.simulation.applyInput(player.id, dx, dy, seq, sentAt);
      if (!updated) return;

      const isMoving = Math.hypot(dx, dy) > 0.05;
      const prevMoving = activeMovementState.get(player.id) ?? false;
      if (isMoving !== prevMoving) {
        activeMovementState.set(player.id, isMoving);
        const now = Date.now();
        const lastLog = lastLogTimeByRoom.get(player.id) ?? 0;
        if (now - lastLog > 200) {
          lastLogTimeByRoom.set(player.id, now);
          logger.log(
            isMoving ? 'PLAYER_INPUT_START' : 'PLAYER_INPUT_STOP',
            `${player.name} ${isMoving ? 'moving' : 'stopped'} in ${roomCode}`,
            {
              playerId: player.id,
              dx: Number(dx.toFixed(2)),
              dy: Number(dy.toFixed(2)),
              seq,
            }
          );
        }
      }
    });

    socket.on('player:pad_state', (rawPayload) => {
      const parsed = PlayerPadStateSchema.safeParse(rawPayload);
      if (!parsed.success) return;
      const { roomCode, ...pad } = parsed.data;
      const room = roomManager.getRoom(roomCode);
      if (!room) return;
      const player = room.players.getPlayerBySocket(socket.id);
      if (!player) return;

      if (room.simulation.applyPadState) {
        room.simulation.applyPadState(player.id, pad);
      } else {
        room.simulation.applyInput(player.id, pad.lx, pad.ly, pad.seq, pad.sentAt);
      }
    });

    socket.on('player:action', (rawPayload) => {
      const parsed = PlayerActionSchema.safeParse(rawPayload);
      if (!parsed.success) return;

      const { roomCode, action, seq } = parsed.data;
      const room = roomManager.getRoom(roomCode);
      if (!room || room.phase !== 'playing') return;

      const player = room.players.getPlayerBySocket(socket.id);
      if (!player) return;

      const triggered = room.simulation.triggerAction(player.id, action, seq);
      if (triggered) {
        emitRoomUpdated(room.roomCode);
      }
    });

    socket.on('player:select_loadout', (rawPayload, callback) => {
      const parsed = PlayerSelectLoadoutSchema.safeParse(rawPayload);
      if (!parsed.success) {
        callback?.({ ok: false, error: 'Invalid loadout selection' });
        return;
      }
      const room = roomManager.getRoom(parsed.data.roomCode);
      if (!room) {
        callback?.({ ok: false, error: 'Room not found' });
        return;
      }
      const player = room.players.getPlayerBySocket(socket.id);
      if (!player) {
        callback?.({ ok: false, error: 'Player not found' });
        return;
      }
      if (room.simulation.setLoadout) {
        room.simulation.setLoadout(player.id, parsed.data.loadoutId);
      } else {
        room.players.setLoadout(player.id, parsed.data.loadoutId);
      }
      emitRoomUpdated(room.roomCode);
      callback?.({ ok: true });
    });

    socket.on('player:crowd_vote', (rawPayload, callback) => {
      const parsed = PlayerCrowdVoteSchema.safeParse(rawPayload);
      if (!parsed.success) {
        callback?.({ ok: false, error: 'Invalid crowd vote' });
        return;
      }
      const room = roomManager.getRoom(parsed.data.roomCode);
      if (!room || room.phase !== 'playing') {
        callback?.({ ok: false, error: 'Match is not live' });
        return;
      }
      const player = room.players.getPlayerBySocket(socket.id);
      if (!player) {
        callback?.({ ok: false, error: 'Player not found' });
        return;
      }
      const ok = room.simulation.castCrowdVote?.(player.id, parsed.data.modifierId) ?? false;
      callback?.(ok ? { ok: true } : { ok: false, error: 'Already voted or active fighter' });
    });

    socket.on('player:leave', (rawPayload, callback) => {
      const parsed = PlayerLeaveSchema.safeParse(rawPayload);
      if (!parsed.success) {
        callback?.({ ok: false, error: 'Invalid leave payload' });
        return;
      }

      const room = roomManager.getRoom(parsed.data.roomCode);
      if (!room) {
        callback?.({ ok: true });
        return;
      }

      const removed = room.players.removePlayer(socket.id);
      roomManager.unbindSocket(socket.id);
      socket.leave(`room:${room.roomCode}`);
      socket.leave(`room:${room.roomCode}:players`);

      if (removed) {
        activeMovementState.delete(removed.id);
        logger.log('PLAYER_LEFT', `${removed.name} left ${room.roomCode}`, {
          roomCode: room.roomCode,
          playerId: removed.id,
        });
        emitRoomUpdated(room.roomCode);
        if (room.phase === 'playing') {
          io.to(`room:${room.roomCode}:host`).emit('game:state', roomManager.toGameSnapshot(room));
        }
      }
      callback?.({ ok: true });
    });

    socket.on('disconnect', (reason) => {
      const room = roomManager.getRoomBySocket(socket.id);
      if (!room) return;

      if (room.hostSocketId === socket.id) {
        room.hostConnected = false;
        roomManager.unbindSocket(socket.id);
        logger.log('HOST_DISCONNECTED', `Host disconnected from ${room.roomCode}`, { reason });
        emitRoomUpdated(room.roomCode);
        return;
      }

      const disconnected = room.players.markDisconnected(socket.id);
      roomManager.unbindSocket(socket.id);
      if (disconnected) {
        activeMovementState.set(disconnected.id, false);
        logger.log('PLAYER_DISCONNECTED', `${disconnected.name} disconnected from ${room.roomCode}`, {
          roomCode: room.roomCode,
          playerId: disconnected.id,
          reason,
        });
        emitRoomUpdated(room.roomCode);
        if (room.phase === 'playing') {
          io.to(`room:${room.roomCode}:host`).emit('game:state', roomManager.toGameSnapshot(room));
        }
      }
    });
  });

  // Dynamic adaptive simulation loop: 60Hz when any room needs 60Hz, otherwise 35Hz
  let closed = false;
  let lastTickTime = performance.now();
  let nextTickAt = lastTickTime + TICK_INTERVAL_MS;
  let tickHandle: ReturnType<typeof setTimeout> | null = null;

  const getDesiredIntervalMs = (): number => {
    for (const room of roomManager.listRooms()) {
      if (room.phase === 'playing' && getGameDefinition(room.gameId).tickRate >= 60) {
        return 1000 / 60;
      }
    }
    return TICK_INTERVAL_MS;
  };

  const scheduleNextTick = () => {
    if (closed) return;
    const now = performance.now();
    const rawWait = nextTickAt - now;
    const delayMs = rawWait > 16 ? Math.floor(rawWait) - 1 : Math.max(1, Math.round(rawWait));
    tickHandle = setTimeout(runSimulationTick, delayMs);
  };

  const runSimulationTick = () => {
    if (closed) return;
    const nowPerf = performance.now();
    const nowWall = Date.now();
    const loopInterval = getDesiredIntervalMs();
    const nextTarget = nextTickAt + loopInterval;
    nextTickAt = nextTarget <= nowPerf ? nowPerf + loopInterval : nextTarget;

    for (const room of roomManager.listRooms()) {
      if (room.phase !== 'playing') continue;
      const roomDef = getGameDefinition(room.gameId);
      const roomInterval = 1000 / roomDef.tickRate;
      const elapsedSinceRoom = nowPerf - room.lastStepAtPerf;
      // Step 35Hz rooms on ~28ms boundaries even if another room runs at 60Hz
      if (elapsedSinceRoom + 2 < roomInterval) continue;
      room.lastStepAtPerf = nowPerf;

      const dtSeconds = Math.min(0.1, Math.max(0.001, elapsedSinceRoom / 1000));
      const stepRes = room.simulation.step(room.phase, dtSeconds, nowWall);

      if (stepRes.matchEnded) {
        room.phase = 'ended';
        const winner = room.simulation.getWinner();
        logger.log('MATCH_ENDED', `Room ${room.roomCode} won by ${winner.winnerName ?? 'Player'}`, {
          roomCode: room.roomCode,
          winnerId: winner.winnerId,
          winnerName: winner.winnerName,
        });
        io.to(`room:${room.roomCode}`).emit('room:updated', roomManager.toPublicState(room));
        io.to(`room:${room.roomCode}:players`).emit('player:phase', {
          roomCode: room.roomCode,
          phase: 'ended',
        });
      } else if (stepRes.combatChanged) {
        io.to(`room:${room.roomCode}`).emit('room:updated', roomManager.toPublicState(room));
      }

      io.to(`room:${room.roomCode}:host`).emit('game:state', roomManager.toGameSnapshot(room));
      if (room.simulation.getTick() % 8 === 0 || stepRes.combatChanged || stepRes.matchEnded) {
        emitControllerHud(room);
      }
    }

    lastTickTime = nowPerf;
    scheduleNextTick();
  };

  function emitControllerHud(room: ReturnType<typeof roomManager.getRoom>): void {
    if (!room) return;
    const snap = roomManager.toGameSnapshot(room);
    if (!snap.kombat && !snap.smash && !snap.raid) return;
    io.to(`room:${room.roomCode}:players`).emit('controller:hud', {
      roomCode: room.roomCode,
      gameId: room.gameId,
      ...(snap.kombat
        ? {
            kombat: {
              activePlayerIds: snap.kombat.fighters.map((f) => f.playerId),
              queuePlayerIds: snap.kombat.queuePlayerIds,
              fighters: snap.kombat.fighters.map((f) => ({
                playerId: f.playerId,
                hp: f.hp,
                maxHp: f.maxHp,
                meter: f.meter,
                roundsWon: f.roundsWon,
              })),
              finishHim: {
                active: snap.kombat.finishHim.active,
                winnerId: snap.kombat.finishHim.winnerId,
                sequence: snap.kombat.finishHim.sequence,
                progress: snap.kombat.finishHim.progress,
                remainingMs: snap.kombat.finishHim.remainingMs,
              },
            },
          }
        : {}),
      ...(snap.smash
        ? {
            smash: {
              fighters: snap.smash.fighters.map((f) => ({
                playerId: f.playerId,
                damagePct: f.damagePct,
                stocks: f.stocks,
              })),
            },
          }
        : {}),
      ...(snap.raid
        ? {
            raid: {
              bossPlayerId: snap.raid.boss.controlledByPlayerId,
              heroes: snap.raid.heroes.map((h) => ({
                playerId: h.playerId,
                hp: h.hp,
                maxHp: h.maxHp,
                downed: h.downed,
                reviveProgress: h.reviveProgress,
                skillCooldownMs: h.skillCooldownMs,
                ultimateCharge: h.ultimateCharge,
              })),
            },
          }
        : {}),
    });
  }

  scheduleNextTick();

  const primaryIp = options.primaryIp ?? pickPrimaryLanIp(discoverLanInterfaces());
  logger.log('SERVER_STARTED', `Listening on http://${host}:${actualPort}`, {
    lanUrl: primaryIp ? `http://${primaryIp}:${actualPort}` : null,
    viteDev: Boolean(options.useViteDev),
  });

  return {
    app,
    httpServer,
    io,
    port: actualPort,
    host,
    roomManager,
    logger,
    close: async () => {
      closed = true;
      if (tickHandle) {
        clearTimeout(tickHandle);
        tickHandle = null;
      }
      for (const room of roomManager.listRooms()) {
        room.simulation.close?.();
      }
      if (viteDevServer) {
        await viteDevServer.close();
      }
      await new Promise<void>((resolve) => {
        io.close(() => resolve());
      });
      if (httpServer.listening) {
        await new Promise<void>((resolve, reject) => {
          httpServer.close((err) => (err ? reject(err) : resolve()));
        });
      }
    },
  };
}
