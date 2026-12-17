import {
  HostBotActionSchema,
  HostCreateRoomSchema,
  HostRoomActionSchema,
  HostSelectGameSchema,
  HostSelectIpSchema,
  HostSetProtocolSchema,
} from '../../shared/schemas/index.js';
import { tokensEqual } from '../security/tokens.js';
import type { SocketContext } from './context.js';

export function registerHostHandlers({ server, socket, on, leaveCurrentRoom }: SocketContext): void {
  const { io, roomManager, logger } = server;

  on('host:create_room', HostCreateRoomSchema, async (payload, ack) => {
    const previousRoom = roomManager.getRoomBySocket(socket.id);
    // A full server answers before it closes the host's old room.
    if (!roomManager.hasRoomCapacity() && !(previousRoom && previousRoom.hostSocketId === socket.id)) {
      return ack({ ok: false, error: 'This server is hosting the maximum number of rooms. Try again later.' });
    }
    if (previousRoom && previousRoom.hostSocketId === socket.id) {
      server.announceRoomClosed(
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
    if (target && tokensEqual(target.hostToken, payload.hostToken)) {
      leaveCurrentRoom({ roomCode: target.roomCode, as: 'host' });
    }
    const res = roomManager.reclaimHost({
      roomCode: payload.roomCode,
      hostToken: payload.hostToken,
      newHostSocketId: socket.id,
    });
    if (!res.ok) return ack(res);
    if (res.replacedSocketId) {
      // The old host tab stays open on another device: tell it clearly instead of
      // letting its commands fail with "unauthorized" forever.
      io.to(res.replacedSocketId).emit('host:evicted', {
        roomCode: res.room.roomCode,
        reason: 'Another host screen reclaimed this room.',
      });
      server.detachFromRoom(res.replacedSocketId, res.room.roomCode);
    }
    await socket.join(`room:${res.room.roomCode}`);
    await socket.join(`room:${res.room.roomCode}:host`);
    logger.log('HOST_RECLAIMED', `Host reclaimed room ${res.room.roomCode}`);
    ack({ ok: true, room: res.room });
    server.emitRoomUpdated(res.managed);
    // The new socket is in the host room now: replay the state it missed while away.
    if (res.managed.phase === 'playing') server.emitHostSnapshot(res.managed);
    if (server.library) {
      socket.emit('library:state', server.library.service.getStateForRoom(res.room.roomCode));
    }
  });

  on('host:select_ip', HostSelectIpSchema, async (payload, ack) => {
    // Cert regeneration runs in child processes, off the event loop.
    await server.ensureHttpsSanForIps([payload.ip]);
    const res = await roomManager.selectIp({ ...payload, hostSocketId: socket.id });
    if (!res.ok) return ack(res);
    logger.log('HOST_IP_SELECTED', `Room ${payload.roomCode} switched IP to ${payload.ip}`, {
      joinUrl: res.room.joinUrl,
    });
    ack(res);
    server.emitRoomUpdatedByCode(payload.roomCode);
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
    server.emitRoomUpdatedByCode(payload.roomCode);
  });

  on('host:select_game', HostSelectGameSchema, (payload, ack) => {
    const res = roomManager.selectGame({ ...payload, hostSocketId: socket.id });
    if (!res.ok) return ack(res);
    logger.log(
      'HOST_GAME_SELECTED',
      `Room ${payload.roomCode} switched game to ${res.room.gameName}`,
      { gameId: res.room.gameId, maxPlayers: res.room.maxPlayers }
    );
    ack(res);
    server.emitRoomUpdatedByCode(payload.roomCode);
  });

  on('host:add_bot', HostBotActionSchema, (payload, ack) => {
    const res = roomManager.addBot({ ...payload, hostSocketId: socket.id });
    ack(res);
    if (res.ok) server.emitRoomUpdatedByCode(payload.roomCode);
  });

  on('host:remove_bot', HostBotActionSchema, (payload, ack) => {
    const res = roomManager.removeBot({ ...payload, hostSocketId: socket.id });
    ack(res);
    if (res.ok) server.emitRoomUpdatedByCode(payload.roomCode);
  });

  const handlePhaseCommand = (
    event: 'host:start_game' | 'host:restart_game' | 'host:end_game' | 'host:back_to_lobby',
    phase: 'lobby' | 'playing' | 'ended',
    resetPositions: boolean
  ) => {
    on(event, HostRoomActionSchema, (payload, ack) => {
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
      server.broadcastPhaseTransition(res.managed);
    });
  };

  handlePhaseCommand('host:start_game', 'playing', true);
  handlePhaseCommand('host:restart_game', 'playing', true);
  handlePhaseCommand('host:end_game', 'ended', false);
  handlePhaseCommand('host:back_to_lobby', 'lobby', true);
}
