import {
  PlayerActionSchema,
  PlayerInputSchema,
  PlayerJoinSchema,
  PlayerLeaveSchema,
  PlayerPadStateSchema,
  PlayerPingReportSchema,
  PlayerRematchVoteSchema,
  PlayerSelectLoadoutSchema,
  PlayerSlotActionSchema,
  PlayerTauntSchema,
  PlayerUpdateMappingSchema,
  PlayerMotionSchema,
} from '../../shared/schemas/index.js';
import type { SwordDuelSimulation } from '../game/SwordDuelSimulation.js';
import { getGameDefinition } from '../../shared/types/index.js';
import { describeError } from '../networking/describeError.js';
import type { ManagedRoom } from '../rooms/RoomManager.js';
import type { SocketContext } from './context.js';
import { applyPadToSimulation } from './padInput.js';

export interface PlayerInputPayload {
  roomCode: string;
  dx: number;
  dy: number;
  seq: number;
  sentAt?: number;
  aimX?: number;
  aimY?: number;
}

export interface PlayerPadStatePayload {
  roomCode: string;
  lx: number;
  ly: number;
  rx?: number;
  ry?: number;
  buttons: Record<string, boolean>;
  seq: number;
  sentAt?: number;
}

export interface PlayerActionPayload {
  roomCode: string;
  action: Parameters<ManagedRoom['simulation']['triggerAction']>[1];
  seq: number;
}

/** Gameplay input handlers, shared by Socket.IO and the WebRTC data channel. */
export interface PlayerInputHandlers {
  handlePlayerInput: (payload: PlayerInputPayload) => void;
  handlePlayerPadState: (payload: PlayerPadStatePayload) => void;
  handlePlayerAction: (payload: PlayerActionPayload) => void;
}

export function registerPlayerHandlers(sc: SocketContext): PlayerInputHandlers {
  const { server, socket, on } = sc;
  const { io, roomManager, sessionManager, logger, rtcManager } = server;
  /** Rematch votes are per-match and only meaningful while the room is on the recap screen. */
  const rematchVotes = new Map<string, Set<string>>();

  on('player:slot_action', PlayerSlotActionSchema, ({ roomCode, ...rest }, ack) => {
    const res = roomManager.handleSlotAction(roomCode, socket.id, rest);
    ack(res);
    if (res.ok) server.emitRoomUpdated(res.managed);
  });

  on('player:update_mapping', PlayerUpdateMappingSchema, ({ roomCode, gameId, presetName, summary }, ack) => {
    const room = roomManager.getRoom(roomCode);
    const player = room?.players.getPlayerBySocket(socket.id);
    if (!room || !player) return ack({ ok: false, error: 'Room or player not found' });
    room.players.setMappingBadge(player.id, gameId, presetName, summary);
    ack({ ok: true });
    server.emitRoomUpdated(room);
  });

  on('player:join', PlayerJoinSchema, async ({ roomCode, name, reconnectToken, inputSeq, actionSeq }, ack) => {
    const room = roomManager.getRoom(roomCode);
    if (!room) {
      logger.log('JOIN_REJECTED', `Room ${roomCode} not found for "${name}"`);
      return ack({
        ok: false,
        code: 'ROOM_NOT_FOUND',
        error: `Room "${roomCode}" does not exist.`,
      });
    }

    // A session remembers which room its token belongs to, so a token is never
    // accepted in a different room. Restored rooms re-issue these on boot.
    const session = reconnectToken ? sessionManager.restore(reconnectToken) : null;
    const usableToken = session && session.roomCode !== room.roomCode ? undefined : reconnectToken;

    const joinRes = room.players.joinPlayer({
      socketId: socket.id,
      name,
      reconnectToken: usableToken,
      joinToBench: room.consoleMode && room.phase === 'playing',
      inputSeq,
      actionSeq,
    });
    if (!joinRes.ok) {
      logger.log('JOIN_REJECTED', `Join rejected in ${roomCode}: ${joinRes.code}`, {
        name,
        code: joinRes.code,
      });
      return ack(joinRes);
    }
    sessionManager.issueReconnectToken({
      roomCode,
      reconnectToken: joinRes.reconnectToken,
      playerId: joinRes.player.id,
    });

    sc.leaveCurrentRoom({ roomCode: room.roomCode, as: 'player' });
    if (joinRes.replacedSocketId) {
      // A phone that reconnected on a new socket replaces its old one: close the old
      // WebRTC peer so its data channel cannot keep feeding inputs or leak memory.
      rtcManager.closePeer(joinRes.replacedSocketId);
      server.detachFromRoom(joinRes.replacedSocketId, room.roomCode);
    }
    if (joinRes.isReconnect) {
      room.simulation.onPlayerGone?.(joinRes.player.id);
      server.library?.service.playerGone(room.roomCode, joinRes.player.id);
    }

    roomManager.bindPlayerSocket(socket.id, room.roomCode);
    if (room.phase !== 'ended') rematchVotes.delete(room.roomCode);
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

    server.emitRoomUpdated(room);
    if (room.phase === 'playing') server.emitHostSnapshot(room);
    const joinClock = room.simulation.getClockState?.();
    if (joinClock) {
      socket.emit('game:clock', {
        roomCode: room.roomCode,
        timeLeftMs: joinClock.timeLeftMs,
        suddenDeath: joinClock.suddenDeath,
        scoreLimit: joinClock.scoreLimit,
      });
    }
    // Late joiners and phones that survived a host reload must learn whether this room is
    // currently a library gamepad (idle when another room is running one).
    if (server.library) {
      socket.emit('library:state', server.library.service.getStateForRoom(room.roomCode));
    }
  });

  const handlePlayerInput = (payload: PlayerInputPayload) => {
    const room = roomManager.getRoom(payload.roomCode);
    const player = room?.players.getPlayerBySocket(socket.id);
    if (!room || !player) return;
    // A release is never repeated, so it must land even while paused/booting; otherwise a
    // stick let go during a pause would keep driving the player after unpause.
    const released = !payload.dx && !payload.dy;
    if ((room.console.paused || room.console.launchingGameId) && !released) return;

    const aim =
      payload.aimX !== undefined && payload.aimY !== undefined
        ? { x: payload.aimX, y: payload.aimY }
        : undefined;
    const updated = room.simulation.applyInput(
      player.id,
      payload.dx,
      payload.dy,
      payload.seq,
      payload.sentAt,
      undefined,
      aim
    );
    if (!updated) return;

    const isMoving = Math.hypot(payload.dx, payload.dy) > 0.05;
    const prevMoving = server.activeMovementState.get(player.id) ?? false;
    if (isMoving !== prevMoving) {
      server.activeMovementState.set(player.id, isMoving);
      const now = Date.now();
      const lastLog = server.lastLogTimeByRoom.get(player.id) ?? 0;
      if (now - lastLog > 200) {
        server.lastLogTimeByRoom.set(player.id, now);
        logger.log(
          isMoving ? 'PLAYER_INPUT_START' : 'PLAYER_INPUT_STOP',
          `${player.name} ${isMoving ? 'moving' : 'stopped'} in ${payload.roomCode}`,
          { playerId: player.id }
        );
      }
    }
  };

  const handlePlayerPadState = (payload: PlayerPadStatePayload) => {
    const room = roomManager.getRoom(payload.roomCode);
    const player = room?.players.getPlayerBySocket(socket.id);
    if (!room || !player) return;
    // Socket.IO and binary frames both end here; a running library game takes all of them.
    if (server.library?.service.runsIn(room.roomCode)) {
      // The stored seq is also the binary frames' floor, so reordered packets never go backwards.
      if (payload.seq < player.lastInputSeq) return;
      player.lastInputSeq = payload.seq;
      const { roomCode: _code, ...pad } = payload;
      server.library.service.handlePadState(room.roomCode, player.id, pad);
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
      applyPadToSimulation(room.simulation, player, room.gameId, pad, room.phase === 'playing');
    }
  };

  const handlePlayerAction = (payload: PlayerActionPayload) => {
    const room = roomManager.getRoom(payload.roomCode);
    if (!room || room.phase !== 'playing' || room.console.paused || room.console.launchingGameId) return;
    const player = room.players.getPlayerBySocket(socket.id);
    if (!player || !player.seated) return;
    if (room.simulation.triggerAction(player.id, payload.action, payload.seq)) {
      room.publicStateDirty = true;
    }
  };

  on('player:input', PlayerInputSchema, handlePlayerInput);

  on('player:pad_state', PlayerPadStateSchema, handlePlayerPadState);

  on('player:action', PlayerActionSchema, handlePlayerAction);

  on('player:taunt', PlayerTauntSchema, (payload) => {
    const room = roomManager.getRoom(payload.roomCode);
    if (!room || room.phase !== 'playing') return;
    const player = room.players.getPlayerBySocket(socket.id);
    if (!player || !player.seated) return;
    room.simulation.triggerTaunt?.(player.id, payload.code);
  });

  let lastPingReportAt = -Infinity;
  on('player:vote_rematch', PlayerRematchVoteSchema, ({ roomCode }, ack) => {
    const room = roomManager.getRoom(roomCode);
    const player = room?.players.getPlayerBySocket(socket.id);
    if (!room || !player || !player.seated) {
      ack?.({ ok: false, error: 'Room or player not found' });
      return;
    }
    if (room.phase !== 'ended') {
      ack?.({ ok: false, error: 'The match is still running' });
      return;
    }
    let votes = rematchVotes.get(roomCode);
    if (!votes) {
      votes = new Set<string>();
      rematchVotes.set(roomCode, votes);
    }
    votes.add(player.id);
    const needed = Math.max(
      1,
      room.players.getActiveInternal().filter((candidate) => candidate.connected).length
    );
    io.to(`room:${room.roomCode}:host`).emit('rematch:vote', {
      roomCode: room.roomCode,
      playerId: player.id,
      playerName: player.name,
      votes: votes.size,
      needed,
    });
    ack?.({ ok: true, votes: votes.size, needed });
  });

  on('player:ping_report', PlayerPingReportSchema, ({ roomCode, rttMs }) => {
    const room = roomManager.getRoom(roomCode);
    const player = room?.players.getPlayerBySocket(socket.id);
    const now = performance.now();
    if (!room || !player || room.phase === 'playing' || now - lastPingReportAt < 1000) return;
    lastPingReportAt = now;
    io.to(`room:${room.roomCode}:host`).emit('player:ping_report', { playerId: player.id, rttMs });
  });

  on('player:motion', PlayerMotionSchema, ({ roomCode, ...motion }) => {
    const room = roomManager.getRoom(roomCode);
    const player = room?.players.getPlayerBySocket(socket.id);
    if (!room || !player) return;
    if (room.gameId !== 'sword-duel') return;
    if (room.phase !== 'playing') return;
    const sim = room.simulation as SwordDuelSimulation | undefined;
    if (sim?.handleMotion) {
      sim.handleMotion(player.id, motion);
    }
    io.to(`room:${room.roomCode}:host`).emit('motion:state', {
      roomCode: room.roomCode,
      playerId: player.id,
      ...motion,
    });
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
    server.emitRoomUpdated(room);
    ack({ ok: true });
  });

  on('player:leave', PlayerLeaveSchema, ({ roomCode }, ack) => {
    rtcManager.closePeer(socket.id);
    const room = roomManager.getRoom(roomCode);
    if (room?.players.getPlayerBySocket(socket.id)) server.removePlayerBySocket(room, socket.id);
    ack({ ok: true });
  });

  return { handlePlayerInput, handlePlayerPadState, handlePlayerAction };
}

/** Host or player: frees the seat (or marks the host gone) and closes the WebRTC peer. */
export function registerDisconnectHandler({ server, socket }: SocketContext): void {
  const { roomManager, logger, rtcManager } = server;
  socket.on('disconnect', (reason) => {
    rtcManager.closePeer(socket.id);
    try {
      const room = roomManager.getRoomBySocket(socket.id);
      if (!room) return;

      if (room.hostSocketId === socket.id) {
        logger.log('HOST_DISCONNECTED', `Host disconnected from ${room.roomCode}`, { reason });
        server.onHostGone(room);
        return;
      }

      const disconnected = room.players.markDisconnected(socket.id);
      roomManager.unbindSocket(socket.id);
      if (!disconnected) return;
      server.activeMovementState.set(disconnected.id, false);
      room.simulation.onPlayerGone?.(disconnected.id);
      // Release every held virtual pad button; the pad stays assigned for the reconnect.
      server.library?.service.playerGone(room.roomCode, disconnected.id);
      roomManager.refreshLeader(room);
      logger.log(
        'PLAYER_DISCONNECTED',
        `${disconnected.name} disconnected from ${room.roomCode}`,
        { roomCode: room.roomCode, playerId: disconnected.id, reason }
      );
      server.emitRoomUpdated(room);
      if (room.phase === 'playing') server.emitHostSnapshot(room);
    } catch (err) {
      logger.log('ERROR', 'Disconnect handling failed', { error: describeError(err) });
    }
  });
}
