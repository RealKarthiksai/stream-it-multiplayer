import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express, { type Express, type RequestHandler } from 'express';
import { Server as SocketIOServer } from 'socket.io';
import type { ViteDevServer } from 'vite';
import type { ClientToServerEvents, ServerToClientEvents } from '../shared/events/index.js';
import {
  ConsoleLaunchGameSchema,
  ConsoleNavigateSchema,
  ConsoleQuickMenuSchema,
  ConsoleRematchSchema,
  ConsoleReturnHomeSchema,
  ConsoleSetPolicySchema,
  ConsoleSetScreenSchema,
  ConsoleStageGameSchema,
  ConsoleTransferLeaderSchema,
  HostBotActionSchema,
  HostCreateRoomSchema,
  HostRoomActionSchema,
  HostSelectGameSchema,
  HostSelectIpSchema,
  HostSetProtocolSchema,
  PlayerActionSchema,
  PlayerCrowdVoteSchema,
  PlayerInputSchema,
  PlayerJoinSchema,
  PlayerLeaveSchema,
  PlayerPadStateSchema,
  PlayerPartyActionSchema,
  PlayerPingReportSchema,
  PlayerSelectLoadoutSchema,
  PlayerSlotActionSchema,
  PlayerUpdateMappingSchema,
  RoomCodeSchema,
  RtcIceSchema,
  RtcOfferSchema,
} from '../shared/schemas/index.js';
import { BUTTON_NAMES, isPressed } from '../shared/library/inputFrame.js';
import { TICK_INTERVAL_MS, getGameDefinition, type TransportProtocol } from '../shared/types/index.js';
import { RoomManager, type ManagedRoom } from './rooms/RoomManager.js';
import {
  buildTrustUrl,
  discoverLanInterfaces,
  generateJoinQrDataUrl,
  pickPrimaryLanIp,
} from './networking/networkDiscovery.js';
import { describeError } from './networking/describeError.js';
import { ServerLogger } from './networking/logger.js';
import { createSafeOn } from './networking/safeHandlers.js';
import {
  LocalTlsCertManager,
  getDefaultCertDir,
  type TlsCertBundle,
} from './networking/tlsCertManager.js';
import { renderTrustSetupHtml } from './networking/trustPageHtml.js';
import { getBridgeCapabilitySummary, normalizeBridgePlatform } from './bridge/WindowsGamepadBridge.js';
import { GamepadBridgeSimulation, type GamepadSink } from './game/GamepadBridgeSimulation.js';
import {
  LibraryLaunchSchema,
  LibraryService,
  type HostAuth,
  type LibraryServiceOptions,
} from './library/LibraryService.js';
import { SeqWidener } from './net/SeqWidener.js';
import { WebRtcPeerManager } from './net/WebRtcPeerManager.js';
import { registerPartyHandlers } from './party/partyHandlers.js';
import { createPartyRegistry } from './party/registry.js';
import type { AnyGameModule } from './party/types.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = path.resolve(
  __dirname,
  __dirname.includes(`${path.sep}dist${path.sep}`) ? '../../..' : '..'
);

const SEAT_SWEEP_MS = 1_000;
const SEAT_GRACE_IDLE_MS = 90_000;
const SEAT_GRACE_IN_PLAY_MS = 180_000;
const ROOM_SWEEP_MS = 60_000;
const MAX_PACKET_BYTES = 131_072;
const PARTY_RUNNING = { ok: false as const, error: 'End the party first.' };

function isLoopback(address: string | undefined): boolean {
  return /^(::1|(::ffff:)?127(\.\d{1,3}){3})$/.test(address ?? '');
}

const loopbackOnly: RequestHandler = (req, res, next) => {
  if (isLoopback(req.socket.remoteAddress)) next();
  else res.status(403).json({ error: 'Only available on the host computer' });
};

export interface CreateGameServerOptions {
  port?: number;
  httpsPort?: number;
  enableHttps?: boolean;
  defaultProtocol?: TransportProtocol;
  certDir?: string;
  resourcesDir?: string;
  dataDir?: string;
  host?: string;
  primaryIp?: string;
  allowPortFallback?: boolean;
  useViteDev?: boolean;
  serveStatic?: boolean;
  silentLogs?: boolean;
  logFilePath?: string | null;
  /** Test-only: extra party games and a faster party clock. */
  extraPartyGames?: readonly AnyGameModule[];
  partyTimeScale?: number;
  /** Test-only: library files, pads and keyboard dry run. */
  library?: Partial<Pick<LibraryServiceOptions, 'resourcesDir' | 'localConfigPath' | 'createPads' | 'keyboardDryRun'>>;
}

const LIBRARY_RUNNING = { ok: false as const, error: 'Stop the library game first.' };
const LIBRARY_LOCAL_ONLY = { ok: false as const, error: 'Open the host screen on this PC to launch games.' };

/** Stands in for a pc-gamepad room's driver while a library game owns the virtual pads. */
const parkedPads = (): GamepadSink => ({
  start: () => undefined,
  sendSlotState: () => undefined,
  close: () => undefined,
  getStatus: () => ({
    driverStatus: 'monitor-only',
    driverMessage: 'The controllers are in use by the library game.',
    platform: normalizeBridgePlatform(process.platform),
    backend: 'monitor-only',
  }),
});

async function listenWithFallback(
  server: http.Server | https.Server,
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
          server.off('error', onError);
          reject(err);
        };
        server.once('error', onError);
        server.listen(candidate, host, () => {
          server.off('error', onError);
          resolve();
        });
      });
      const boundAddress = server.address();
      return typeof boundAddress === 'object' && boundAddress ? boundAddress.port : candidate;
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
  httpsServer: https.Server | null;
  io: SocketIOServer<ClientToServerEvents, ServerToClientEvents>;
  port: number;
  httpsPort: number | null;
  certBundle: TlsCertBundle | null;
  host: string;
  roomManager: RoomManager;
  logger: ServerLogger;
  close: () => Promise<void>;
}

export async function createGameServer(
  options: CreateGameServerOptions = {}
): Promise<RunningGameServer> {
  const resourcesDir = options.resourcesDir
    ? path.resolve(options.resourcesDir)
    : process.env.PULSE_RESOURCES_DIR?.trim()
      ? path.resolve(process.env.PULSE_RESOURCES_DIR.trim())
      : PROJECT_ROOT;
  const dataDir = options.dataDir
    ? path.resolve(options.dataDir)
    : process.env.PULSE_DATA_DIR?.trim()
      ? path.resolve(process.env.PULSE_DATA_DIR.trim())
      : PROJECT_ROOT;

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
    maxHttpBufferSize: MAX_PACKET_BYTES,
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

  let httpsServer: https.Server | null = null;
  let actualHttpsPort: number | null = null;
  let certManager: LocalTlsCertManager | null = null;
  let certBundle: TlsCertBundle | null = null;
  let certError: string | null = null;

  const ensureHttpsSanForIps = (ips: readonly string[]): void => {
    if (!certManager || !httpsServer) return;
    try {
      const next = certManager.ensureCerts(ips);
      certBundle = next.bundle;
      if (next.updated) {
        httpsServer.setSecureContext({
          key: certBundle.serverKeyPem,
          cert: certBundle.chainPem,
        });
        logger.log('TLS_CERT_UPDATED', 'Updated local TLS SAN certificate for LAN IPs', {
          sanIps: certBundle.sanIps,
          fingerprint256: certBundle.caFingerprint256,
        });
      }
    } catch (err) {
      certError = err instanceof Error ? err.message : String(err);
      logger.log('TLS_CERT_WARN', `Failed updating LAN SAN cert: ${certError}`);
    }
  };

  if (options.enableHttps) {
    try {
      const initialInterfaces = discoverLanInterfaces();
      const initialIps = [
        ...initialInterfaces.map((item) => item.address),
        ...(options.primaryIp ? [options.primaryIp] : []),
      ];
      certManager = new LocalTlsCertManager(options.certDir ?? getDefaultCertDir(dataDir));
      const initialCerts = certManager.ensureCerts(initialIps);
      certBundle = initialCerts.bundle;

      httpsServer = https.createServer(
        {
          key: certBundle.serverKeyPem,
          cert: certBundle.chainPem,
        },
        app
      );
      httpsServer.on('connection', (tcpSocket) => {
        const socketWithNoDelay = tcpSocket as typeof tcpSocket & {
          setNoDelay?: (noDelay?: boolean) => unknown;
        };
        if (typeof socketWithNoDelay.setNoDelay === 'function') {
          socketWithNoDelay.setNoDelay(true);
        }
      });

      const requestedHttpsPort = options.httpsPort ?? Number(process.env.HTTPS_PORT || 3443);
      actualHttpsPort = await listenWithFallback(
        httpsServer,
        requestedHttpsPort,
        host,
        Boolean(options.allowPortFallback)
      );
      io.attach(httpsServer);

      if (requestedHttpsPort > 0 && actualHttpsPort !== requestedHttpsPort) {
        logger.log(
          'HTTPS_PORT_FALLBACK',
          `HTTPS port ${requestedHttpsPort} was busy; bound ${actualHttpsPort} instead`
        );
      }
    } catch (err) {
      certError = err instanceof Error ? err.message : String(err);
      logger.log('HTTPS_DISABLED', `Unable to start HTTPS listener: ${certError}`);
      httpsServer = null;
      actualHttpsPort = null;
    }
  }

  const roomManager = new RoomManager({
    port: actualPort,
    httpsPort: actualHttpsPort,
    defaultProtocol: options.defaultProtocol ?? (actualHttpsPort !== null ? 'https' : 'http'),
    primaryIp: options.primaryIp,
  });

  const partyGames = createPartyRegistry(options.extraPartyGames);
  const activeMovementState = new Map<string, boolean>();
  const lastLogTimeByRoom = new Map<string, number>();

  app.get('/api/health', loopbackOnly, (_req, res) => {
    const interfaces = discoverLanInterfaces();
    res.json({
      ok: true,
      port: actualPort,
      httpsPort: actualHttpsPort,
      httpsEnabled: actualHttpsPort !== null,
      host,
      uptimeSeconds: Math.round(process.uptime()),
      interfaces,
      primaryIp: options.primaryIp ?? pickPrimaryLanIp(interfaces),
      activeRooms: roomManager.listRooms().length,
      packaged: process.env.PULSE_PACKAGED === '1',
      bridge: getBridgeCapabilitySummary(),
    });
  });

  app.get('/api/network-interfaces', (req, res) => {
    const forceRefresh = req.query.refresh === '1';
    const interfaces = discoverLanInterfaces(undefined, { forceRefresh });
    if (interfaces.length > 0) {
      ensureHttpsSanForIps(interfaces.map((i) => i.address));
    }
    res.json({
      interfaces,
      primaryIp: options.primaryIp ?? pickPrimaryLanIp(interfaces),
    });
  });

  app.get('/api/tls/status', (_req, res) => {
    const interfaces = discoverLanInterfaces();
    const primaryLanIp = options.primaryIp ?? pickPrimaryLanIp(interfaces);
    res.json({
      httpsEnabled: actualHttpsPort !== null,
      httpPort: actualPort,
      httpsPort: actualHttpsPort,
      defaultProtocol: actualHttpsPort !== null ? (options.defaultProtocol ?? 'https') : 'http',
      primaryIp: primaryLanIp,
      sanIps: certBundle?.sanIps ?? [],
      caFingerprint256: certBundle?.caFingerprint256 ?? null,
      validTo: certBundle?.validTo ?? null,
      caDownloadPath: certBundle ? '/api/tls/ca.crt' : null,
      trustPath: '/trust',
      certError,
    });
  });

  app.get('/api/tls/ca.crt', (_req, res) => {
    if (!certBundle) {
      res.status(404).send('Local TLS CA certificate is not initialized.');
      return;
    }
    res.setHeader('Content-Type', 'application/x-x509-ca-cert');
    res.setHeader('Content-Disposition', 'attachment; filename="pulse-arena-local-ca.crt"');
    res.setHeader('Cache-Control', 'no-store');
    res.send(certBundle.caCertPem);
  });

  app.get('/api/tls/trust-qr', async (req, res) => {
    const interfaces = discoverLanInterfaces();
    const rawIp = typeof req.query.ip === 'string' ? req.query.ip : undefined;
    const rawRoom = typeof req.query.room === 'string' ? req.query.room : undefined;
    const targetIp = rawIp ?? options.primaryIp ?? pickPrimaryLanIp(interfaces);
    if (!targetIp) {
      res.status(400).json({ ok: false, error: 'No LAN IPv4 address available' });
      return;
    }
    try {
      const trustUrl = buildTrustUrl(targetIp, actualPort, rawRoom);
      const qrDataUrl = await generateJoinQrDataUrl(trustUrl);
      res.json({ ok: true, trustUrl, qrDataUrl });
    } catch (err) {
      res.status(400).json({ ok: false, error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.get('/trust', (req, res) => {
    const interfaces = discoverLanInterfaces();
    const hostHdr = (req.headers.host ?? '').split(':')[0]?.trim() || null;
    const fallbackIp = options.primaryIp ?? pickPrimaryLanIp(interfaces);
    const lanIp = hostHdr && /^\d{1,3}(\.\d{1,3}){3}$/.test(hostHdr) && !hostHdr.startsWith('127.') ? hostHdr : fallbackIp;
    const rawRoom = typeof req.query.room === 'string' ? req.query.room : null;
    const parsedRoom = rawRoom ? RoomCodeSchema.safeParse(rawRoom) : null;
    const html = renderTrustSetupHtml({
      lanIp,
      httpPort: actualPort,
      httpsPort: actualHttpsPort,
      roomCode: parsedRoom?.success ? parsedRoom.data : null,
      caFingerprint256: certBundle?.caFingerprint256 ?? null,
      httpsReady: actualHttpsPort !== null,
    });
    res.status(200).set('Content-Type', 'text/html; charset=utf-8').send(html);
  });

  app.get('/api/logs', loopbackOnly, (_req, res) => {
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
      configFile: path.join(resourcesDir, 'vite.config.ts'),
      server: { middlewareMode: true },
      appType: 'custom',
    });
    app.use(viteDevServer.middlewares);

    app.get(['/', '/host'], async (req, res, next) => {
      try {
        const htmlPath = path.join(resourcesDir, 'apps', 'host', 'index.html');
        const rawHtml = fs.readFileSync(htmlPath, 'utf-8');
        const transformed = await viteDevServer!.transformIndexHtml(req.originalUrl, rawHtml);
        res.status(200).set({ 'Content-Type': 'text/html' }).end(transformed);
      } catch (err) {
        next(err);
      }
    });

    app.get(['/join', '/join/:roomCode'], async (req, res, next) => {
      try {
        const htmlPath = path.join(resourcesDir, 'apps', 'controller', 'index.html');
        const rawHtml = fs.readFileSync(htmlPath, 'utf-8');
        const transformed = await viteDevServer!.transformIndexHtml(req.originalUrl, rawHtml);
        res.status(200).set({ 'Content-Type': 'text/html' }).end(transformed);
      } catch (err) {
        next(err);
      }
    });
  } else if (options.serveStatic !== false) {
    const distClientDir = path.join(resourcesDir, 'dist', 'client');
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

  const rtcManager = new WebRtcPeerManager();

  // A pc-gamepad room's own driver process is parked while a library game runs in that room, so a
  // player never drives two virtual pads. It comes back when the game ends.
  const parkedPadRooms = new Set<string>();
  const parkRoomPads = (room: ManagedRoom) => {
    if (!(room.simulation instanceof GamepadBridgeSimulation)) return;
    room.simulation.close();
    room.simulation = new GamepadBridgeSimulation(room.players, room.gameId, parkedPads());
    parkedPadRooms.add(room.roomCode);
  };
  const restoreRoomPads = (roomCode: string) => {
    if (!parkedPadRooms.delete(roomCode)) return;
    const room = roomManager.getRoom(roomCode);
    if (!room || !(room.simulation instanceof GamepadBridgeSimulation)) return;
    room.simulation.close();
    room.simulation = new GamepadBridgeSimulation(room.players, room.gameId);
    // Otherwise the driver starts with the next match.
    if (room.phase === 'playing') room.simulation.resetPlayerPositions();
  };

  /** Launching runs programs on this computer: only the host screen on this computer may do it. */
  const isLibraryHost = ({ roomCode, hostToken, socketId }: HostAuth) =>
    isLoopback(io.sockets.sockets.get(socketId)?.handshake.address) &&
    roomManager.authorizeHost(roomCode, hostToken, socketId) !== null;
  const library = new LibraryService({
    resourcesDir,
    localConfigPath: path.join(dataDir, 'games', 'local.json'),
    ...options.library,
    verifyHost: isLibraryHost,
    onState: (state, roomCode) => {
      if (state.phase === 'idle') restoreRoomPads(roomCode);
      io.to(`room:${roomCode}:host`).emit('library:state', state);
    },
    onWarning: (message) => logger.log('LIBRARY_WARNING', message),
  });
  const libraryRunsIn = (roomCode: string) => library.getState().roomCode === roomCode;

  const emitRoomUpdated = (room: ManagedRoom) => {
    io.to(`room:${room.roomCode}`).emit('room:updated', roomManager.toPublicState(room));
    room.party?.syncRoster();
  };

  const emitRoomUpdatedByCode = (roomCode: string) => {
    const room = roomManager.getRoom(roomCode);
    if (room) emitRoomUpdated(room);
  };

  const emitHostSnapshot = (room: ManagedRoom) => {
    io.to(`room:${room.roomCode}:host`).emit('game:state', roomManager.toGameSnapshot(room));
  };

  const socketRooms = (roomCode: string) => [
    `room:${roomCode}`,
    `room:${roomCode}:host`,
    `room:${roomCode}:players`,
  ];

  const detachFromRoom = (socketId: string, roomCode: string) => {
    io.in(socketId).socketsLeave(socketRooms(roomCode));
    roomManager.unbindSocket(socketId);
  };

  const onPlayerRemoved = (room: ManagedRoom, playerId: string) => {
    activeMovementState.delete(playerId);
    lastLogTimeByRoom.delete(playerId);
    room.simulation.onPlayerGone?.(playerId);
    library.playerGone(room.roomCode, playerId);
    roomManager.refreshLeader(room);
    emitRoomUpdated(room);
    if (room.phase === 'playing') emitHostSnapshot(room);
  };

  const kickPlayer = (room: ManagedRoom, playerId: string): boolean => {
    const kicked = room.players.kick(playerId);
    if (!kicked) return false;
    if (kicked.connected && !kicked.isBot) {
      io.to(kicked.socketId).emit('room:closed', {
        roomCode: room.roomCode,
        reason: 'The host removed you from the room.',
      });
      detachFromRoom(kicked.socketId, room.roomCode);
    }
    logger.log('PLAYER_KICKED', `${kicked.name} was removed from ${room.roomCode}`, {
      roomCode: room.roomCode,
      playerId: kicked.id,
    });
    onPlayerRemoved(room, kicked.id);
    return true;
  };

  const removePlayerBySocket = (room: ManagedRoom, socketId: string) => {
    const removed = room.players.removePlayer(socketId);
    detachFromRoom(socketId, room.roomCode);
    if (!removed) return;
    logger.log('PLAYER_LEFT', `${removed.name} left ${room.roomCode}`, {
      roomCode: room.roomCode,
      playerId: removed.id,
    });
    onPlayerRemoved(room, removed.id);
  };

  const onHostGone = (room: ManagedRoom) => {
    roomManager.markHostGone(room);
    room.party?.setHostConnected(false);
    emitRoomUpdated(room);
  };

  /** Tells every phone, then empties the socket rooms. Call right before the room is deleted. */
  const announceRoomClosed = (room: ManagedRoom, reason: string) => {
    void library.roomClosed(room.roomCode);
    const name = `room:${room.roomCode}`;
    io.to(name)
      .except(`${name}:host`)
      .emit('room:closed', { roomCode: room.roomCode, reason });
    io.in(name).socketsLeave(socketRooms(room.roomCode));
  };

  io.on('connection', (socket) => {
    const on = createSafeOn(socket, logger, (event) => {
      // Phones send these unattended; they must not keep an abandoned room open.
      if (event === 'player:ping_report') return;
      const room = roomManager.getRoomBySocket(socket.id);
      if (room) room.lastActivityAt = performance.now();
    });

    /** A socket holds one role in one room; taking a new one gives up the old one. */
    const leaveCurrentRoom = (next: { roomCode: string; as: 'host' | 'player' } | null) => {
      const room = roomManager.getRoomBySocket(socket.id);
      if (!room) return;
      const role = room.hostSocketId === socket.id ? 'host' : 'player';
      if (next?.roomCode === room.roomCode && next.as === role) return;
      if (role === 'host') {
        onHostGone(room);
        detachFromRoom(socket.id, room.roomCode);
      } else {
        removePlayerBySocket(room, socket.id);
      }
    };

    registerPartyHandlers({
      io,
      socket,
      on,
      roomManager,
      logger,
      games: partyGames,
      timeScale: options.partyTimeScale ?? 1,
      kickPlayer,
      emitRoomUpdated,
    });

    on('host:create_room', HostCreateRoomSchema, async (payload, ack) => {
      const previousRoom = roomManager.getRoomBySocket(socket.id);
      if (previousRoom && previousRoom.hostSocketId === socket.id) {
        announceRoomClosed(
          previousRoom,
          'Host created a new room. Scan the new QR code to join.'
        );
        roomManager.deleteRoom(previousRoom.roomCode);
      } else {
        leaveCurrentRoom(null);
      }
      const created = await roomManager.createRoom({
        hostSocketId: socket.id,
        preferredIp: payload.preferredIp,
        gameId: payload.gameId,
        protocol: payload.protocol,
        consoleMode: payload.consoleMode,
      });
      if (!socket.connected) {
        roomManager.markHostGone(created.managed);
        return;
      }
      await socket.join(`room:${created.room.roomCode}`);
      await socket.join(`room:${created.room.roomCode}:host`);
      logger.log('ROOM_CREATED', `Created room ${created.room.roomCode}`, {
        roomCode: created.room.roomCode,
        gameId: created.room.gameId,
        maxPlayers: created.room.maxPlayers,
        joinUrl: created.room.joinUrl,
        selectedIp: created.room.selectedHostIp,
      });
      ack({ ok: true, room: created.room, hostToken: created.hostToken });
    });

    on('host:reclaim_room', HostRoomActionSchema, async (payload, ack) => {
      const target = roomManager.getRoom(payload.roomCode);
      if (target && target.hostToken === payload.hostToken) {
        leaveCurrentRoom({ roomCode: target.roomCode, as: 'host' });
      }
      const res = roomManager.reclaimHost({
        roomCode: payload.roomCode,
        hostToken: payload.hostToken,
        newHostSocketId: socket.id,
      });
      if (!res.ok) return ack(res);
      if (res.replacedSocketId) detachFromRoom(res.replacedSocketId, res.room.roomCode);
      await socket.join(`room:${res.room.roomCode}`);
      await socket.join(`room:${res.room.roomCode}:host`);
      logger.log('HOST_RECLAIMED', `Host reclaimed room ${res.room.roomCode}`);
      ack({ ok: true, room: res.room });
      emitRoomUpdated(res.managed);
      res.managed.party?.setHostConnected(true);
    });

    on('host:select_ip', HostSelectIpSchema, async (payload, ack) => {
      ensureHttpsSanForIps([payload.ip]);
      const res = await roomManager.selectIp({ ...payload, hostSocketId: socket.id });
      if (!res.ok) return ack(res);
      logger.log('HOST_IP_SELECTED', `Room ${payload.roomCode} switched IP to ${payload.ip}`, {
        joinUrl: res.room.joinUrl,
      });
      ack(res);
      emitRoomUpdatedByCode(payload.roomCode);
    });

    on('host:set_protocol', HostSetProtocolSchema, async (payload, ack) => {
      const res = await roomManager.setProtocol({ ...payload, hostSocketId: socket.id });
      if (!res.ok) return ack(res);
      logger.log(
        'HOST_PROTOCOL_SELECTED',
        `Room ${payload.roomCode} switched QR protocol to ${payload.protocol}`,
        { joinUrl: res.room.joinUrl }
      );
      ack(res);
      emitRoomUpdatedByCode(payload.roomCode);
    });

    on('host:select_game', HostSelectGameSchema, (payload, ack) => {
      if (roomManager.getRoom(payload.roomCode)?.party?.active) return ack(PARTY_RUNNING);
      // A new simulation would bring its own pads back next to the library game's.
      if (libraryRunsIn(payload.roomCode)) return ack(LIBRARY_RUNNING);
      const res = roomManager.selectGame({ ...payload, hostSocketId: socket.id });
      if (!res.ok) return ack(res);
      logger.log(
        'HOST_GAME_SELECTED',
        `Room ${payload.roomCode} switched game to ${res.room.gameName}`,
        { gameId: res.room.gameId, maxPlayers: res.room.maxPlayers }
      );
      ack(res);
      emitRoomUpdatedByCode(payload.roomCode);
    });

    on('host:library_launch', LibraryLaunchSchema, async (payload, ack) => {
      const auth = { ...payload, socketId: socket.id };
      const room = roomManager.getRoom(payload.roomCode);
      if (room?.party?.active) return ack(PARTY_RUNNING);
      // Checked before parking, so a refused request never touches the room's pads.
      if (!room || !roomManager.authorizeHost(payload.roomCode, payload.hostToken, socket.id)) {
        return ack({ ok: false, error: "Only this room's host can do that." });
      }
      if (!isLibraryHost(auth)) return ack(LIBRARY_LOCAL_ONLY);
      if (library.getState().roomCode === null) parkRoomPads(room);
      const players = room.players
        .getActiveInternal()
        .filter((p) => !p.isBot)
        .map((p) => ({ playerId: p.id, slot: p.activeSlotIndex ?? p.slotIndex }));
      const res = await library.launch(auth, payload.libraryId, players);
      if (!res.ok && !libraryRunsIn(room.roomCode)) restoreRoomPads(room.roomCode);
      logger.log('LIBRARY_LAUNCH', `Room ${room.roomCode} library ${payload.libraryId}`, res);
      ack(res);
    });

    on('host:library_stop', HostRoomActionSchema, async (payload, ack) => {
      ack(await library.stop({ ...payload, socketId: socket.id }));
    });

    on('host:add_bot', HostBotActionSchema, (payload, ack) => {
      const res = roomManager.addBot({ ...payload, hostSocketId: socket.id });
      ack(res);
      if (res.ok) emitRoomUpdatedByCode(payload.roomCode);
    });

    on('host:remove_bot', HostBotActionSchema, (payload, ack) => {
      const res = roomManager.removeBot({ ...payload, hostSocketId: socket.id });
      ack(res);
      if (res.ok) emitRoomUpdatedByCode(payload.roomCode);
    });

    const broadcastPhaseTransition = (managed: ManagedRoom) => {
      emitRoomUpdated(managed);
      io.to(`room:${managed.roomCode}:players`).emit('player:phase', {
        roomCode: managed.roomCode,
        phase: managed.phase,
      });
      emitHostSnapshot(managed);
      emitControllerHud(managed);
    };

    const handlePhaseCommand = (
      event: 'host:start_game' | 'host:restart_game' | 'host:end_game' | 'host:back_to_lobby',
      phase: 'lobby' | 'playing' | 'ended',
      resetPositions: boolean
    ) => {
      on(event, HostRoomActionSchema, (payload, ack) => {
        if (roomManager.getRoom(payload.roomCode)?.party?.active) return ack(PARTY_RUNNING);
        const res = roomManager.transitionPhase({
          ...payload,
          hostSocketId: socket.id,
          phase,
          resetPositions,
        });
        if (!res.ok) return ack(res);
        logger.log('GAME_PHASE', `Room ${res.room.roomCode} -> ${phase}`, {
          event,
          players: res.room.connectedCount,
        });
        ack({ ok: true, room: res.room });
        broadcastPhaseTransition(res.managed);
      });
    };

    handlePhaseCommand('host:start_game', 'playing', true);
    handlePhaseCommand('host:restart_game', 'playing', true);
    handlePhaseCommand('host:end_game', 'ended', false);
    handlePhaseCommand('host:back_to_lobby', 'lobby', true);

    on('console:navigate', ConsoleNavigateSchema, ({ roomCode, dir }, ack) => {
      const res = roomManager.navigateConsole(roomCode, socket.id, dir);
      ack(res);
      if (!res.ok) return;
      if (dir === 'confirm' || dir === 'back') {
        broadcastPhaseTransition(res.managed);
      } else {
        emitRoomUpdated(res.managed);
      }
    });

    on('console:set_screen', ConsoleSetScreenSchema, ({ roomCode, ...rest }, ack) => {
      const res = roomManager.setConsoleScreen(roomCode, socket.id, rest);
      ack(res);
      if (res.ok) emitRoomUpdated(res.managed);
    });

    // Each of these can rebuild the room's simulation, and with it a pad driver.
    on('console:stage_game', ConsoleStageGameSchema, ({ roomCode, gameId }, ack) => {
      if (libraryRunsIn(roomCode)) return ack(LIBRARY_RUNNING);
      const res = roomManager.stageConsoleGame(roomCode, socket.id, gameId);
      ack(res);
      if (res.ok) emitRoomUpdated(res.managed);
    });

    on('console:launch_game', ConsoleLaunchGameSchema, ({ roomCode, gameId, skipSplash }, ack) => {
      if (libraryRunsIn(roomCode)) return ack(LIBRARY_RUNNING);
      const res = roomManager.launchConsoleGame(roomCode, socket.id, { gameId, skipSplash });
      ack(res);
      if (res.ok) broadcastPhaseTransition(res.managed);
    });

    on('console:quick_menu', ConsoleQuickMenuSchema, ({ roomCode, open }, ack) => {
      const res = roomManager.setQuickMenu(roomCode, socket.id, open);
      ack(res);
      if (res.ok) {
        emitRoomUpdated(res.managed);
        emitHostSnapshot(res.managed);
      }
    });

    on('console:return_home', ConsoleReturnHomeSchema, ({ roomCode, targetScreen }, ack) => {
      const res = roomManager.returnConsoleHome(roomCode, socket.id, targetScreen);
      ack(res);
      if (res.ok) broadcastPhaseTransition(res.managed);
    });

    on('console:rematch', ConsoleRematchSchema, ({ roomCode }, ack) => {
      if (libraryRunsIn(roomCode)) return ack(LIBRARY_RUNNING);
      const res = roomManager.rematchConsoleGame(roomCode, socket.id);
      ack(res);
      if (res.ok) broadcastPhaseTransition(res.managed);
    });

    on('console:set_policy', ConsoleSetPolicySchema, ({ roomCode, remotePolicy }, ack) => {
      const res = roomManager.setConsolePolicy(roomCode, socket.id, remotePolicy);
      ack(res);
      if (res.ok) emitRoomUpdated(res.managed);
    });

    on('console:transfer_leader', ConsoleTransferLeaderSchema, ({ roomCode, targetPlayerId }, ack) => {
      const res = roomManager.transferLeader(roomCode, socket.id, targetPlayerId);
      ack(res);
      if (res.ok) emitRoomUpdated(res.managed);
    });

    on('player:slot_action', PlayerSlotActionSchema, ({ roomCode, ...rest }, ack) => {
      const res = roomManager.handleSlotAction(roomCode, socket.id, rest);
      ack(res);
      if (res.ok) emitRoomUpdated(res.managed);
    });

    on('player:update_mapping', PlayerUpdateMappingSchema, ({ roomCode, gameId, presetName, summary }, ack) => {
      const room = roomManager.getRoom(roomCode);
      const player = room?.players.getPlayerBySocket(socket.id);
      if (!room || !player) return ack({ ok: false, error: 'Room or player not found' });
      room.players.setMappingBadge(player.id, gameId, presetName, summary);
      ack({ ok: true });
      emitRoomUpdated(room);
    });

    on('player:join', PlayerJoinSchema, async ({ roomCode, name, reconnectToken }, ack) => {
      const room = roomManager.getRoom(roomCode);
      if (!room) {
        logger.log('JOIN_REJECTED', `Room ${roomCode} not found for "${name}"`);
        return ack({
          ok: false,
          code: 'ROOM_NOT_FOUND',
          error: `Room "${roomCode}" does not exist.`,
        });
      }

      const joinRes = room.players.joinPlayer({
        socketId: socket.id,
        name,
        reconnectToken,
        joinToBench: room.consoleMode && room.phase === 'playing',
      });
      if (!joinRes.ok) {
        logger.log('JOIN_REJECTED', `Join rejected in ${roomCode}: ${joinRes.code}`, {
          name,
          code: joinRes.code,
        });
        return ack(joinRes);
      }

      leaveCurrentRoom({ roomCode: room.roomCode, as: 'player' });
      if (joinRes.replacedSocketId) detachFromRoom(joinRes.replacedSocketId, room.roomCode);
      if (joinRes.isReconnect) {
        room.simulation.onPlayerGone?.(joinRes.player.id);
        library.playerGone(room.roomCode, joinRes.player.id);
      }

      roomManager.bindPlayerSocket(socket.id, room.roomCode);
      room.lastActivityAt = performance.now();
      roomManager.refreshLeader(room);
      await socket.join(`room:${room.roomCode}`);
      await socket.join(`room:${room.roomCode}:players`);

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
      const updatedJoinPlayer = room.players.getPlayerById(joinRes.player.id) ?? joinRes.player;
      ack({
        ok: true,
        roomCode,
        gameId: game.id,
        gameName: game.name,
        modeKind: game.modeKind,
        controllerProfile: game.controllerProfile,
        maxPlayers: room.maxPlayers,
        roomPhase: room.phase,
        player: updatedJoinPlayer,
        reconnectToken: joinRes.reconnectToken,
        consoleMode: room.consoleMode,
        console: { ...room.console },
      });

      emitRoomUpdated(room);
      room.party?.resend(joinRes.player.id);
      if (room.phase === 'playing') emitHostSnapshot(room);
    });

    const handlePlayerInput = (payload: {
      roomCode: string;
      dx: number;
      dy: number;
      seq: number;
      sentAt?: number;
    }) => {
      const room = roomManager.getRoom(payload.roomCode);
      const player = room?.players.getPlayerBySocket(socket.id);
      if (!room || !player || room.console.paused || room.console.launchingGameId) return;

      const updated = room.simulation.applyInput(
        player.id,
        payload.dx,
        payload.dy,
        payload.seq,
        payload.sentAt
      );
      if (!updated) return;

      const isMoving = Math.hypot(payload.dx, payload.dy) > 0.05;
      const prevMoving = activeMovementState.get(player.id) ?? false;
      if (isMoving !== prevMoving) {
        activeMovementState.set(player.id, isMoving);
        const now = Date.now();
        const lastLog = lastLogTimeByRoom.get(player.id) ?? 0;
        if (now - lastLog > 200) {
          lastLogTimeByRoom.set(player.id, now);
          logger.log(
            isMoving ? 'PLAYER_INPUT_START' : 'PLAYER_INPUT_STOP',
            `${player.name} ${isMoving ? 'moving' : 'stopped'} in ${payload.roomCode}`,
            { playerId: player.id }
          );
        }
      }
    };

    const handlePlayerPadState = (payload: {
      roomCode: string;
      lx: number;
      ly: number;
      rx?: number;
      ry?: number;
      buttons: Record<string, boolean>;
      seq: number;
      sentAt?: number;
    }) => {
      const room = roomManager.getRoom(payload.roomCode);
      const player = room?.players.getPlayerBySocket(socket.id);
      if (!room || !player) return;
      // Socket.IO, JSON packets and binary frames all end here; a library game takes them all.
      if (libraryRunsIn(room.roomCode)) {
        // Same ordering rule as the simulations; the stored seq is also the binary frames' floor.
        if (payload.seq < player.lastInputSeq) return;
        player.lastInputSeq = payload.seq;
        library.handlePadState(room.roomCode, player.id, payload);
        return;
      }
      // A release sent while paused is never repeated, so dropping it would leave the pad held.
      const released =
        !payload.lx &&
        !payload.ly &&
        !payload.rx &&
        !payload.ry &&
        !Object.values(payload.buttons).some(Boolean);
      if ((room.console.paused || room.console.launchingGameId) && !released) return;

      const { roomCode: _rc, ...pad } = payload;
      if (room.simulation.applyPadState) {
        room.simulation.applyPadState(player.id, pad);
      } else {
        room.simulation.applyInput(player.id, pad.lx, pad.ly, pad.seq, pad.sentAt);
      }
    };

    const handlePlayerAction = (payload: {
      roomCode: string;
      action: Parameters<typeof roomManager.getRoom> extends never
        ? never
        : Parameters<ManagedRoom['simulation']['triggerAction']>[1];
      seq: number;
    }) => {
      const room = roomManager.getRoom(payload.roomCode);
      if (!room || room.phase !== 'playing' || room.console.paused || room.console.launchingGameId) return;
      const player = room.players.getPlayerBySocket(socket.id);
      if (!player || !player.seated) return;
      if (room.simulation.triggerAction(player.id, payload.action, payload.seq)) {
        emitRoomUpdated(room);
      }
    };

    on('player:input', PlayerInputSchema, handlePlayerInput);

    on('player:pad_state', PlayerPadStateSchema, handlePlayerPadState);

    on('player:action', PlayerActionSchema, handlePlayerAction);

    on('rtc:offer', RtcOfferSchema, async ({ roomCode, sdp }) => {
      const room = roomManager.getRoom(roomCode);
      const player = room?.players.getPlayerBySocket(socket.id);
      if (!room || !player) return;

      const frameSeq = new SeqWidener();
      try {
        await rtcManager.handleOffer({
          socketId: socket.id,
          sdp,
          onAnswer: (answer) => {
            if (socket.connected) socket.emit('rtc:answer', answer);
          },
          onIceCandidate: (candidate) => {
            if (socket.connected) socket.emit('rtc:ice', { candidate });
          },
          onPacket: (packet) => {
            room.lastActivityAt = performance.now();
            if (packet.t === 'i') handlePlayerInput(packet);
            else if (packet.t === 'p') handlePlayerPadState(packet);
            else if (packet.t === 'a') handlePlayerAction(packet);
          },
          onFrame: ({ seq: rawSeq, lx, ly, rx, ry, buttons }) => {
            // The frame's slot byte is client-supplied; only the socket decides who is playing.
            const sender = roomManager.getRoom(roomCode)?.players.getPlayerBySocket(socket.id);
            if (!sender) return;
            room.lastActivityAt = performance.now();
            const seq = frameSeq.widen(rawSeq, sender.lastInputSeq);
            if (seq === null) return;
            handlePlayerPadState({
              roomCode,
              lx,
              ly,
              rx,
              ry,
              buttons: Object.fromEntries(
                BUTTON_NAMES.map((name) => [name, isPressed(buttons, name)])
              ),
              seq,
            });
          },
          onChannelState: (open) => {
            logger.log(
              open ? 'WEBRTC_CHANNEL_OPEN' : 'WEBRTC_CHANNEL_CLOSED',
              `WebRTC input channel ${open ? 'opened' : 'closed'} for ${player.name}`,
              { roomCode, playerId: player.id }
            );
          },
        });
      } catch (err) {
        logger.log('WEBRTC_ERROR', 'WebRTC offer handling failed', {
          error: describeError(err),
          socketId: socket.id,
        });
      }
    });

    on('rtc:ice', RtcIceSchema, async ({ roomCode, candidate }) => {
      const room = roomManager.getRoom(roomCode);
      if (!room?.players.getPlayerBySocket(socket.id)) return;
      await rtcManager.handleIce(socket.id, candidate);
    });

    let lastPingReportAt = -Infinity;
    on('player:ping_report', PlayerPingReportSchema, ({ roomCode, rttMs }) => {
      const room = roomManager.getRoom(roomCode);
      const player = room?.players.getPlayerBySocket(socket.id);
      const now = performance.now();
      if (!room || !player || room.phase === 'playing' || now - lastPingReportAt < 1000) return;
      lastPingReportAt = now;
      io.to(`room:${room.roomCode}:host`).emit('player:ping_report', { playerId: player.id, rttMs });
    });

    on('player:select_loadout', PlayerSelectLoadoutSchema, ({ roomCode, loadoutId }, ack) => {
      const room = roomManager.getRoom(roomCode);
      if (!room) return ack({ ok: false, error: 'Room not found' });
      const player = room.players.getPlayerBySocket(socket.id);
      if (!player) return ack({ ok: false, error: 'Player not found' });
      if (room.simulation.setLoadout) {
        room.simulation.setLoadout(player.id, loadoutId);
      } else {
        room.players.setLoadout(player.id, loadoutId);
      }
      emitRoomUpdated(room);
      ack({ ok: true });
    });

    on('player:crowd_vote', PlayerCrowdVoteSchema, ({ roomCode, modifierId }, ack) => {
      const room = roomManager.getRoom(roomCode);
      if (!room || room.phase !== 'playing') {
        return ack({ ok: false, error: 'Match is not live' });
      }
      const player = room.players.getPlayerBySocket(socket.id);
      if (!player) return ack({ ok: false, error: 'Player not found' });
      const ok = room.simulation.castCrowdVote?.(player.id, modifierId) ?? false;
      ack(ok ? { ok: true } : { ok: false, error: 'Already voted or active fighter' });
    });

    on('player:party_action', PlayerPartyActionSchema, ({ roomCode, kind, value, targetId, seq }, ack) => {
      const room = roomManager.getRoom(roomCode);
      if (!room || room.phase !== 'playing' || room.console.paused || room.console.launchingGameId) {
        return ack({ ok: false, error: 'Match is paused or not live' });
      }
      const player = room.players.getPlayerBySocket(socket.id);
      if (!player || !player.seated) return ack({ ok: false, error: 'Player is not in an active seat' });
      const ok = room.simulation.handlePartyAction?.(player.id, { kind, value, targetId, seq }) ?? false;
      if (ok) {
        emitHostSnapshot(room);
        emitControllerHud(room);
      }
      ack(ok ? { ok: true } : { ok: false, error: 'Action unavailable right now' });
    });

    on('player:leave', PlayerLeaveSchema, ({ roomCode }, ack) => {
      rtcManager.closePeer(socket.id);
      const room = roomManager.getRoom(roomCode);
      if (room?.players.getPlayerBySocket(socket.id)) removePlayerBySocket(room, socket.id);
      ack({ ok: true });
    });

    socket.on('disconnect', (reason) => {
      rtcManager.closePeer(socket.id);
      try {
        const room = roomManager.getRoomBySocket(socket.id);
        if (!room) return;

        if (room.hostSocketId === socket.id) {
          logger.log('HOST_DISCONNECTED', `Host disconnected from ${room.roomCode}`, { reason });
          onHostGone(room);
          return;
        }

        const disconnected = room.players.markDisconnected(socket.id);
        roomManager.unbindSocket(socket.id);
        if (!disconnected) return;
        activeMovementState.set(disconnected.id, false);
        room.simulation.onPlayerGone?.(disconnected.id);
        library.playerGone(room.roomCode, disconnected.id);
        roomManager.refreshLeader(room);
        logger.log(
          'PLAYER_DISCONNECTED',
          `${disconnected.name} disconnected from ${room.roomCode}`,
          { roomCode: room.roomCode, playerId: disconnected.id, reason }
        );
        emitRoomUpdated(room);
        if (room.phase === 'playing') emitHostSnapshot(room);
      } catch (err) {
        logger.log('ERROR', 'Disconnect handling failed', { error: describeError(err) });
      }
    });
  });

  let nextSeatSweepAt = performance.now() + SEAT_SWEEP_MS;
  let nextRoomSweepAt = performance.now() + ROOM_SWEEP_MS;

  const sweepSeats = (now: number) => {
    for (const room of roomManager.listRooms()) {
      const inPlay = room.party?.active ? room.party.inPlay : room.phase === 'playing';
      const graceMs = inPlay ? SEAT_GRACE_IN_PLAY_MS : SEAT_GRACE_IDLE_MS;
      for (const player of room.players.unseatDisconnected(graceMs, now)) {
        logger.log('PLAYER_UNSEATED', `${player.name} timed out of ${room.roomCode}`, {
          roomCode: room.roomCode,
          playerId: player.id,
        });
        onPlayerRemoved(room, player.id);
      }
    }
  };

  const sweepRooms = (now: number) => {
    roomManager.sweep(now, (room) => {
      logger.log('ROOM_EXPIRED', `Closed abandoned room ${room.roomCode}`);
      announceRoomClosed(room, 'This room was closed because it was left idle.');
    });
  };

  // Dynamic adaptive simulation loop: 60Hz when any room needs 60Hz, otherwise 35Hz
  let closed = false;
  let lastTickTime = performance.now();
  let nextTickAt = lastTickTime + TICK_INTERVAL_MS;
  let tickHandle: ReturnType<typeof setTimeout> | null = null;

  const getDesiredIntervalMs = (): number => {
    for (const room of roomManager.listRooms()) {
      if (room.party?.needsFastTick) return 1000 / 60;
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

    if (nowPerf >= nextSeatSweepAt) {
      nextSeatSweepAt = nowPerf + SEAT_SWEEP_MS;
      sweepSeats(nowPerf);
    }
    if (nowPerf >= nextRoomSweepAt) {
      nextRoomSweepAt = nowPerf + ROOM_SWEEP_MS;
      sweepRooms(nowPerf);
    }

    for (const room of roomManager.listRooms()) {
      room.party?.advance(nowPerf);
      if (room.phase !== 'playing') continue;
      if (room.console.launchingGameId) {
        if (roomManager.completeBootSplash(room, nowWall)) {
          emitRoomUpdated(room);
          emitHostSnapshot(room);
        } else {
          room.lastStepAtPerf = nowPerf;
          continue;
        }
      }
      if (room.console.paused) {
        room.lastStepAtPerf = nowPerf;
        for (const p of room.players.getActiveInternal()) {
          p.lastInputReceivedAt = nowWall;
        }
        continue;
      }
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
    if (room.simulation.getPrivateControllerHud) {
      for (const p of room.players.getAllInternal()) {
        if (!p.connected || p.isBot) continue;
        const sock = io.sockets.sockets.get(p.socketId);
        if (!sock) continue;
        const payload = room.simulation.getPrivateControllerHud(room.roomCode, p.id);
        if (payload) {
          sock.emit('controller:hud', {
            roomCode: room.roomCode,
            gameId: room.gameId,
            ...payload,
          });
          const slots = ['main', 's1', 's2', 's3', 's4'] as const;
          for (const slot of slots) {
            const raidHero = payload.raid?.heroes.find((hero) => hero.playerId === p.id);
            if (slot === 's3' && raidHero && raidHero.skillCooldownMs > 0) {
              sock.emit('controller:ability-state', {
                slot,
                state: 'cooldown',
                cooldownMs: raidHero.skillCooldownMs,
                remainingMs: raidHero.skillCooldownMs,
                pct: 0,
              });
            } else if (slot === 's4' && raidHero) {
              const pct = Math.max(0, Math.min(1, raidHero.ultimateCharge));
              sock.emit('controller:ability-state', {
                slot,
                state: pct >= 1 ? 'ready' : 'charging',
                pct,
                remainingMs: pct >= 1 ? 0 : undefined,
              });
            } else {
              sock.emit('controller:ability-state', { slot, state: 'ready', pct: 1 });
            }
          }
        }
      }
      return;
    }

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
    httpsLanUrl:
      primaryIp && actualHttpsPort !== null ? `https://${primaryIp}:${actualHttpsPort}` : null,
    httpsPort: actualHttpsPort,
    viteDev: Boolean(options.useViteDev),
  });

  return {
    app,
    httpServer,
    httpsServer,
    io,
    port: actualPort,
    httpsPort: actualHttpsPort,
    certBundle,
    host,
    roomManager,
    logger,
    close: async () => {
      closed = true;
      rtcManager.closeAll();
      await library.close();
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
      if (httpsServer?.listening) {
        await new Promise<void>((resolve, reject) => {
          httpsServer.close((err) => (err ? reject(err) : resolve()));
        });
      }
    },
  };
}
