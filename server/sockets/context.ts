import type { ManagedRoom, RoomManager } from '../rooms/RoomManager.js';
import type { ServerLogger } from '../networking/logger.js';
import {
  createSocketRateLimits,
  type GameSocket,
  type SafeOn,
  type SocketRateLimits,
} from '../networking/safeHandlers.js';
import type { WebRtcPeerManager } from '../net/WebRtcPeerManager.js';
import type { SessionManager } from '../sessions/SessionManager.js';
import { attachSignaling } from '../signaling/attachSignaling.js';
import { emitRoomUpdated, type GameIo } from '../game/simulationLoop.js';
import type { LibraryRuntime } from './libraryHandlers.js';

/** Server-wide state and room broadcast helpers shared by every socket handler. */
export interface ServerContext {
  io: GameIo;
  roomManager: RoomManager;
  sessionManager: SessionManager;
  logger: ServerLogger;
  rtcManager: WebRtcPeerManager;
  /** Null when external games are switched off (PULSE_EXTERNAL_GAMES=0). */
  library: LibraryRuntime | null;
  /** Last movement state per player, so start/stop logs fire only on change. */
  activeMovementState: Map<string, boolean>;
  lastLogTimeByRoom: Map<string, number>;
  ensureHttpsSanForIps: (ips: readonly string[]) => Promise<void>;
  emitRoomUpdated: (room: ManagedRoom) => void;
  emitRoomUpdatedByCode: (roomCode: string) => void;
  emitHostSnapshot: (room: ManagedRoom) => void;
  broadcastPhaseTransition: (room: ManagedRoom) => void;
  detachFromRoom: (socketId: string, roomCode: string) => void;
  onPlayerRemoved: (room: ManagedRoom, playerId: string) => void;
  removePlayerBySocket: (room: ManagedRoom, socketId: string) => void;
  onHostGone: (room: ManagedRoom) => void;
  /** Tells every phone, then empties the socket rooms. Call right before the room is deleted. */
  announceRoomClosed: (room: ManagedRoom, reason: string) => void;
}

export interface ServerContextDeps {
  io: GameIo;
  roomManager: RoomManager;
  sessionManager: SessionManager;
  logger: ServerLogger;
  rtcManager: WebRtcPeerManager;
  library: LibraryRuntime | null;
  ensureHttpsSanForIps: (ips: readonly string[]) => Promise<void>;
}

export function createServerContext(deps: ServerContextDeps): ServerContext {
  const { io, roomManager, logger, library } = deps;
  const activeMovementState = new Map<string, boolean>();
  const lastLogTimeByRoom = new Map<string, number>();

  const emitRoomUpdatedFor = (room: ManagedRoom) => emitRoomUpdated(io, roomManager, room);

  const emitRoomUpdatedByCode = (roomCode: string) => {
    const room = roomManager.getRoom(roomCode);
    if (room) emitRoomUpdatedFor(room);
  };

  const emitHostSnapshot = (room: ManagedRoom) => {
    io.to(`room:${room.roomCode}:host`).emit('game:state', roomManager.toGameSnapshot(room));
  };

  const broadcastPhaseTransition = (managed: ManagedRoom) => {
    emitRoomUpdatedFor(managed);
    io.to(`room:${managed.roomCode}:players`).emit('player:phase', {
      roomCode: managed.roomCode,
      phase: managed.phase,
    });
    emitHostSnapshot(managed);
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
    library?.service.playerGone(room.roomCode, playerId);
    roomManager.refreshLeader(room);
    emitRoomUpdatedFor(room);
    if (room.phase === 'playing') emitHostSnapshot(room);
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
    emitRoomUpdatedFor(room);
  };

  const announceRoomClosed = (room: ManagedRoom, reason: string) => {
    void library?.service.roomClosed(room.roomCode);
    const name = `room:${room.roomCode}`;
    io.to(name)
      .except(`${name}:host`)
      .emit('room:closed', { roomCode: room.roomCode, reason });
    io.in(name).socketsLeave(socketRooms(room.roomCode));
  };

  return {
    ...deps,
    activeMovementState,
    lastLogTimeByRoom,
    emitRoomUpdated: emitRoomUpdatedFor,
    emitRoomUpdatedByCode,
    emitHostSnapshot,
    broadcastPhaseTransition,
    detachFromRoom,
    onPlayerRemoved,
    removePlayerBySocket,
    onHostGone,
    announceRoomClosed,
  };
}

/** One connected socket: its guarded `on`, its rate budget and its room membership. */
export interface SocketContext {
  server: ServerContext;
  socket: GameSocket;
  on: SafeOn;
  rateLimits: SocketRateLimits;
  /** A socket holds one role in one room; taking a new one gives up the old one. */
  leaveCurrentRoom: (next: { roomCode: string; as: 'host' | 'player' } | null) => void;
}

export function createSocketContext(
  server: ServerContext,
  socket: GameSocket,
  maxPayloadBytes: number
): SocketContext {
  const { roomManager } = server;
  const rateLimits = createSocketRateLimits(socket);
  const on = attachSignaling({
    socket,
    logger: server.logger,
    maxPayloadBytes,
    rateLimits,
    onActivity: (event) => {
      // Phones send these unattended; they must not keep an abandoned room open.
      if (event === 'player:ping_report') return;
      const room = roomManager.getRoomBySocket(socket.id);
      if (room) room.lastActivityAt = performance.now();
    },
  });

  const leaveCurrentRoom: SocketContext['leaveCurrentRoom'] = (next) => {
    const room = roomManager.getRoomBySocket(socket.id);
    if (!room) return;
    const role = room.hostSocketId === socket.id ? 'host' : 'player';
    if (next?.roomCode === room.roomCode && next.as === role) return;
    if (role === 'host') {
      server.onHostGone(room);
      server.detachFromRoom(socket.id, room.roomCode);
    } else {
      server.removePlayerBySocket(room, socket.id);
    }
  };

  return { server, socket, on, rateLimits, leaveCurrentRoom };
}
