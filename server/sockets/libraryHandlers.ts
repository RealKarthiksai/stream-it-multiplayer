import path from 'node:path';
import { HostRoomActionSchema } from '../../shared/schemas/index.js';
import { isLoopbackAddress } from '../http/createHttpServer.js';
import {
  LibraryLaunchSchema,
  LibraryService,
  type HostAuth,
  type LibraryServiceOptions,
} from '../library/LibraryService.js';
import type { ServerLogger } from '../networking/logger.js';
import type { RoomManager } from '../rooms/RoomManager.js';
import type { GameIo } from '../game/simulationLoop.js';
import type { SocketContext } from './context.js';

const LIBRARY_LOCAL_ONLY = { ok: false as const, error: 'Open the host screen on this PC to launch games.' };

/** Test-only overrides: library files, pads and the keyboard dry run. */
export type LibraryTestOptions = Partial<
  Pick<LibraryServiceOptions, 'resourcesDir' | 'localConfigPath' | 'createPads' | 'keyboardDryRun'>
>;

export interface LibraryRuntimeDeps {
  io: GameIo;
  roomManager: RoomManager;
  logger: ServerLogger;
  resourcesDir: string;
  dataDir: string;
  overrides?: LibraryTestOptions;
}

/** The external-games launcher as the socket handlers see it. */
export interface LibraryRuntime {
  service: LibraryService;
  /** Launching runs programs on this computer: only the host screen on this computer may do it. */
  isLocalHost: (auth: HostAuth) => boolean;
}

export function createLibraryRuntime(deps: LibraryRuntimeDeps): LibraryRuntime {
  const { io, roomManager, logger } = deps;
  const isLocalHost = ({ roomCode, hostToken, socketId }: HostAuth) =>
    isLoopbackAddress(io.sockets.sockets.get(socketId)?.handshake.address) &&
    roomManager.authorizeHost(roomCode, hostToken, socketId) !== null;
  const service = new LibraryService({
    resourcesDir: deps.resourcesDir,
    localConfigPath: path.join(deps.dataDir, 'games', 'local.json'),
    ...deps.overrides,
    verifyHost: isLocalHost,
    onState: (state, roomCode) => io.to(`room:${roomCode}`).emit('library:state', state),
    onWarning: (message) => logger.log('LIBRARY_WARNING', message),
  });
  return { service, isLocalHost };
}

export function registerLibraryHandlers(sc: SocketContext, library: LibraryRuntime): void {
  const { server, socket, on } = sc;
  const { roomManager, logger } = server;

  on('host:library_launch', LibraryLaunchSchema, async (payload, ack) => {
    const room = roomManager.getRoom(payload.roomCode);
    if (!room || !roomManager.authorizeHost(payload.roomCode, payload.hostToken, socket.id)) {
      return ack({ ok: false, error: "Only this room's host can do that." });
    }
    const auth = { ...payload, socketId: socket.id };
    if (!library.isLocalHost(auth)) return ack(LIBRARY_LOCAL_ONLY);
    const players = room.players
      .getActiveInternal()
      .filter((p) => !p.isBot)
      .map((p) => ({ playerId: p.id, slot: p.activeSlotIndex ?? p.slotIndex }));
    const res = await library.service.launch(auth, payload.libraryId, players);
    logger.log('LIBRARY_LAUNCH', `Room ${room.roomCode} library ${payload.libraryId}`, res);
    ack(res);
  });

  on('host:library_list', HostRoomActionSchema, (payload, ack) => {
    if (!roomManager.authorizeHost(payload.roomCode, payload.hostToken, socket.id)) {
      return ack({ ok: false, error: "Only this room's host can do that." });
    }
    let games;
    try {
      games = library.service.list();
    } catch (err) {
      return ack({ ok: false, error: err instanceof Error ? err.message : 'games config is invalid' });
    }
    ack({
      ok: true,
      localHost: library.isLocalHost({ ...payload, socketId: socket.id }),
      games: games
        .filter((game) => game.integration_type === 'external-process')
        .map(({ id, name, installed }) => ({ id, name, installed })),
    });
    // A host that reloaded or reclaimed the room needs the running game's state now,
    // not only after the next transition.
    socket.emit('library:state', library.service.getStateForRoom(payload.roomCode));
  });

  on('host:library_stop', HostRoomActionSchema, async (payload, ack) => {
    ack(await library.service.stop({ ...payload, socketId: socket.id }));
  });
}
