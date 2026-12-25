import http from 'node:http';
import type https from 'node:https';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express, { type Express } from 'express';
import { Server as SocketIOServer } from 'socket.io';
import type { ClientToServerEvents, ServerToClientEvents } from '../shared/events/index.js';
import type { TransportProtocol } from '../shared/types/index.js';
import { RoomManager } from './rooms/RoomManager.js';
import { discoverLanInterfaces, pickPrimaryLanIp } from './networking/networkDiscovery.js';
import { ServerLogger } from './networking/logger.js';
import type { TlsCertBundle } from './networking/tlsCertManager.js';
import { WebRtcPeerManager } from './net/WebRtcPeerManager.js';
import { createTelemetryRouter } from './telemetry/createTelemetryRouter.js';
import { TelemetryStore } from './telemetry/TelemetryStore.js';
import { listenWithFallback as listenHttpWithFallback } from './http/createHttpServer.js';
import { startHttps } from './http/httpsSetup.js';
import { registerApiRoutes, registerClientRoutes } from './http/routes.js';
import { createSessionControlRouter } from './http/sessionControlRoutes.js';
import { SqliteRoomStore } from './rooms/SqliteRoomStore.js';
import { MemoryRoomStore } from './rooms/MemoryRoomStore.js';
import { SessionManager } from './sessions/SessionManager.js';
import { SessionControlService } from './sessionControl/SessionControlService.js';
import { SessionMetrics } from './sessionControl/SessionMetrics.js';
import { TurnCredentialService } from './sessionControl/TurnCredentialService.js';
import { createOriginGuard, parseAllowedOrigins } from './security/originPolicy.js';
import {
  attachSessionSignaling,
  type SessionSignalingHandle,
} from './signaling/sessionSignaling.js';
import { startSimulationLoop } from './game/simulationLoop.js';
import { createServerContext, createSocketContext } from './sockets/context.js';
import { registerHostHandlers } from './sockets/hostHandlers.js';
import { registerConsoleHandlers } from './sockets/consoleHandlers.js';
import { registerDisconnectHandler, registerPlayerHandlers } from './sockets/playerHandlers.js';
import { registerRtcHandlers } from './sockets/rtcHandlers.js';
import {
  createLibraryRuntime,
  registerLibraryHandlers,
  type LibraryTestOptions,
} from './sockets/libraryHandlers.js';
import { InMemoryRoomRegistry, relaySignalingHandler } from '../apps/relay/src/index.js';
import { buildWebRtcIceServers } from '../apps/relay/src/signaling.js';
import {
  RELAY_MESSAGE_EVENT,
  RELAY_NAMESPACE,
  type IceServerConfig,
} from '../shared/relay/protocol.js';

function configuredIceServers(): IceServerConfig[] {
  const servers: IceServerConfig[] = [];
  const turn = buildWebRtcIceServers({
    turnUrl: process.env.PULSE_TURN_URL?.trim() || undefined,
    turnUsername: process.env.PULSE_TURN_USERNAME?.trim() || undefined,
    turnCredential: process.env.PULSE_TURN_CREDENTIAL?.trim() || undefined,
  });
  servers.push(...turn);
  const stun = process.env.PULSE_STUN_URL?.trim();
  if (stun) servers.push({ urls: stun });
  return servers;
}

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = path.resolve(
  __dirname,
  __dirname.includes(`${path.sep}dist${path.sep}`) ? '../../..' : '..'
);

const MAX_PACKET_BYTES = 131_072;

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
  /** External games launcher (games/manifest.json). Default: on unless PULSE_EXTERNAL_GAMES=0. */
  enableExternalGames?: boolean;
  /** Test-only: library files, pads and keyboard dry run. */
  library?: LibraryTestOptions;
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
  sessionManager: SessionManager;
  sessionMetrics: SessionMetrics;
  sessionControlService: SessionControlService;
  turnCredentialService: TurnCredentialService;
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

  const telemetryStore = new TelemetryStore(path.join(dataDir, 'telemetry', 'events.jsonl'));
  const app = express();
  app.use(express.json());
  app.use(createTelemetryRouter(telemetryStore));

  const httpServer = http.createServer(app);
  httpServer.on('connection', (tcpSocket) => {
    tcpSocket.setNoDelay(true);
  });

  const io = new SocketIOServer<ClientToServerEvents, ServerToClientEvents>(httpServer, {
    allowRequest: createOriginGuard(parseAllowedOrigins(process.env.PULSE_ALLOWED_ORIGINS)),
    transports: ['websocket', 'polling'],
    perMessageDeflate: false,
    pingInterval: 5000,
    pingTimeout: 5000,
    maxHttpBufferSize: MAX_PACKET_BYTES,
  });

  await listenHttpWithFallback(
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

  const httpsSetup = await startHttps({
    app,
    io,
    logger,
    host,
    enabled: Boolean(options.enableHttps),
    primaryIp: options.primaryIp,
    certDir: options.certDir,
    httpsPort: options.httpsPort,
    allowPortFallback: Boolean(options.allowPortFallback),
  });
  const httpsServer = httpsSetup.server;
  const actualHttpsPort = httpsSetup.port;

  // Tests must not write rooms/rooms.sqlite next to the repo: they share one temporary store
  // unless a caller passes its own dataDir.
  const roomStore =
    process.env.VITEST && !options.dataDir
      ? new MemoryRoomStore()
      : new SqliteRoomStore(path.join(dataDir, 'rooms'));
  const sessionManager = new SessionManager();
  const roomManager = new RoomManager({
    port: actualPort,
    httpsPort: actualHttpsPort,
    defaultProtocol: options.defaultProtocol ?? (actualHttpsPort !== null ? 'https' : 'http'),
    primaryIp: options.primaryIp,
    roomStore,
  });

  const restoredRooms = await roomManager.restoreFromStore();
  if (restoredRooms > 0) {
    logger.log('ROOMS_RESTORED', `Restored ${restoredRooms} room(s) from disk`);
    // Sessions live in memory only: re-issue them from the stored reconnect tokens.
    for (const room of roomManager.listRooms()) {
      for (const player of room.players.getAllInternal()) {
        if (player.isBot) continue;
        sessionManager.issueReconnectToken({
          roomCode: room.roomCode,
          playerId: player.id,
          reconnectToken: player.reconnectToken,
        });
      }
    }
  }

  const iceServers = configuredIceServers();
  const sessionMetrics = new SessionMetrics({ silent: options.silentLogs ?? false });
  const turnCredentialService = new TurnCredentialService();
  let sessionSignaling: SessionSignalingHandle | null = null;
  const sessionControlService = new SessionControlService({
    metrics: sessionMetrics,
    onSessionExpired: (expired) => {
      sessionSignaling?.disconnectExpiredSockets(expired.socketIds);
    },
  });
  sessionSignaling = attachSessionSignaling(io as unknown as SocketIOServer, {
    service: sessionControlService,
    metrics: sessionMetrics,
  });

  registerApiRoutes(app, {
    host,
    port: actualPort,
    primaryIp: options.primaryIp,
    defaultProtocol: options.defaultProtocol,
    https: httpsSetup,
    logger,
    roomManager,
    sessionManager,
    iceServers,
  });
  app.use(
    '/api/sessions',
    createSessionControlRouter({
      service: sessionControlService,
      metrics: sessionMetrics,
      turnCredentialService,
      onDeviceRevoked: (socketId) => {
        sessionSignaling?.disconnectSocket(socketId, 'TOKEN_REVOKED', 'Device access revoked');
      },
      onParticipantLeft: (_sessionId, _deviceId, socketId) => {
        if (socketId) {
          sessionSignaling?.disconnectSocket(socketId);
        }
      },
      onSessionClosed: (sessionId, closedAt, socketIds) => {
        sessionSignaling?.closeSessionRoom(sessionId, closedAt, socketIds);
      },
    })
  );
  const viteDevServer = await registerClientRoutes(app, {
    resourcesDir,
    useViteDev: options.useViteDev,
    serveStatic: options.serveStatic,
  });

  const rtcManager = new WebRtcPeerManager({ iceServers });
  const library =
    (options.enableExternalGames ?? process.env.PULSE_EXTERNAL_GAMES !== '0')
      ? createLibraryRuntime({ io, roomManager, logger, resourcesDir, dataDir, overrides: options.library })
      : null;
  const ctx = createServerContext({
    library,
    io,
    roomManager,
    sessionManager,
    logger,
    rtcManager,
    ensureHttpsSanForIps: httpsSetup.ensureSanForIps,
  });

  io.on('connection', (socket) => {
    const sc = createSocketContext(ctx, socket, MAX_PACKET_BYTES);
    registerHostHandlers(sc);
    registerConsoleHandlers(sc);
    const inputHandlers = registerPlayerHandlers(sc);
    registerRtcHandlers(sc, inputHandlers);
    if (library) registerLibraryHandlers(sc, library);
    registerDisconnectHandler(sc);
  });

  // The provider-neutral relay signaling contract lives under its own namespace; phones
  // outside the LAN can use it (with TURN when configured) without touching LAN play.
  const relayRegistry = new InMemoryRoomRegistry();
  const relayHandler = relaySignalingHandler(relayRegistry);
  type RelaySocketLike = {
    on(event: string, handler: (message: unknown, ack?: (res: unknown) => void) => void): void;
    emit(event: string, payload: unknown): void;
  };
  const relayNamespace = io.of(RELAY_NAMESPACE) as unknown as {
    on(event: 'connection', handler: (relaySocket: RelaySocketLike) => void): void;
  };
  relayNamespace.on('connection', (relaySocket) => {
    relaySocket.on(RELAY_MESSAGE_EVENT, (message, ack) => {
      const result = relayHandler(message);
      if (typeof ack === 'function') ack(result);
      else relaySocket.emit('relay:result', result);
    });
  });

  const simulationLoop = startSimulationLoop(ctx);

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
    certBundle: httpsSetup.certBundle,
    host,
    roomManager,
    sessionManager,
    sessionMetrics,
    sessionControlService,
    turnCredentialService,
    logger,
    close: async () => {
      simulationLoop.stop();
      sessionControlService.dispose();
      await library?.service.close();
      rtcManager.closeAll();
      for (const room of roomManager.listRooms()) {
        room.simulation.close?.();
      }
      sessionManager.expire();
      roomManager.persistAll();
      await telemetryStore.close();
      if (roomStore instanceof SqliteRoomStore) roomStore.close();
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
