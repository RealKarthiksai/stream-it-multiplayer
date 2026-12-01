import type { Server } from 'socket.io';
import type { ClientToServerEvents, ServerToClientEvents } from '../../shared/events/index.js';
import {
  HostKickPlayerSchema,
  HostPartyActionSchema,
  HostStartPartySchema,
  PARTY_ROOM_SIZE,
  PartyInputSchema,
  PartyMsgSchema,
  PartyReadySchema,
  type PartyAck,
} from '../../shared/party/contract.js';
import { DEFAULT_GAME_ID } from '../../shared/types/index.js';
import type { ServerLogger } from '../networking/logger.js';
import type { GameSocket, SafeOn } from '../networking/safeHandlers.js';
import type { ManagedRoom, RoomManager } from '../rooms/RoomManager.js';
import { PartyRuntime } from './PartyRuntime.js';
import type { PartyRegistry } from './registry.js';

export interface PartyHandlerDeps {
  io: Server<ClientToServerEvents, ServerToClientEvents>;
  socket: GameSocket;
  on: SafeOn;
  roomManager: RoomManager;
  logger: ServerLogger;
  games: PartyRegistry;
  timeScale: number;
  kickPlayer(room: ManagedRoom, playerId: string): boolean;
  emitRoomUpdated(room: ManagedRoom): void;
}

const NOT_HOST: PartyAck = { ok: false, error: 'Only the room host can do that.' };
const NO_PARTY: PartyAck = { ok: false, error: 'No party is running.' };

function createRuntime(room: ManagedRoom, deps: PartyHandlerDeps): PartyRuntime {
  const { io, logger, games, timeScale } = deps;
  return new PartyRuntime({
    games,
    timeScale,
    validateViews: process.env.NODE_ENV !== 'production',
    roster: () =>
      Array.from(room.players.getAllInternal())
        .sort((a, b) => a.slotIndex - b.slotIndex)
        .map(({ id, name, slotIndex, isBot, connected, colorHex, socketId }) => ({
          id,
          name,
          slotIndex,
          isBot,
          connected,
          colorHex,
          socketId,
        })),
    sendHost: (frame, volatile) => {
      if (!room.hostSocketId) return;
      const target = io.to(room.hostSocketId);
      (volatile ? target.volatile : target).emit('party:host', frame);
    },
    sendPhone: (socketId, frame) => {
      io.to(socketId).emit('party:me', frame);
    },
    log: (category, message, meta) =>
      logger.log(category, `${message} in ${room.roomCode}`, meta),
  });
}

export function registerPartyHandlers(deps: PartyHandlerDeps): void {
  const { socket, on, roomManager } = deps;

  on('host:start_party', HostStartPartySchema, (payload, ack) => {
    const room = roomManager.authorizeHost(payload.roomCode, payload.hostToken, socket.id);
    if (!room) return ack(NOT_HOST);
    if (room.phase !== 'lobby') {
      return ack({ ok: false, error: 'Return to the lobby before starting a party.' });
    }
    if (room.maxPlayers < PARTY_ROOM_SIZE) {
      const widened = roomManager.selectGame({
        roomCode: room.roomCode,
        hostSocketId: socket.id,
        hostToken: payload.hostToken,
        gameId: DEFAULT_GAME_ID,
      });
      if (!widened.ok) return ack(widened);
      deps.emitRoomUpdated(room);
    }
    room.party ??= createRuntime(room, deps);
    ack(room.party.start(payload.playlist, payload.options ?? { adultContent: false }));
  });

  const hostCommand = (
    event: 'host:party_next' | 'host:party_rematch' | 'host:party_end',
    run: (party: PartyRuntime) => PartyAck
  ) => {
    on(event, HostPartyActionSchema, (payload, ack) => {
      const room = roomManager.authorizeHost(payload.roomCode, payload.hostToken, socket.id);
      if (!room) return ack(NOT_HOST);
      ack(room.party ? run(room.party) : NO_PARTY);
    });
  };
  hostCommand('host:party_next', (party) => party.next());
  hostCommand('host:party_rematch', (party) => party.rematch());
  hostCommand('host:party_end', (party) => party.end());

  on('host:kick_player', HostKickPlayerSchema, (payload, ack) => {
    const room = roomManager.authorizeHost(payload.roomCode, payload.hostToken, socket.id);
    if (!room) return ack(NOT_HOST);
    ack(
      deps.kickPlayer(room, payload.playerId)
        ? { ok: true }
        : { ok: false, error: 'That player already left.' }
    );
  });

  /** The player behind this socket, only within the room it names. */
  const findPlayer = (roomCode: string): { party: PartyRuntime; playerId: string } | null => {
    const room = roomManager.getRoom(roomCode);
    const player = room?.players.getPlayerBySocket(socket.id);
    return room?.party && player ? { party: room.party, playerId: player.id } : null;
  };

  on('party:ready', PartyReadySchema, ({ roomCode, runId }, ack) => {
    const found = findPlayer(roomCode);
    ack(found ? found.party.ready(found.playerId, runId) : NO_PARTY);
  });

  on('party:msg', PartyMsgSchema, ({ roomCode, runId, seq, msg }, ack) => {
    const found = findPlayer(roomCode);
    ack(found ? found.party.message(found.playerId, runId, seq, msg) : NO_PARTY);
  });

  on('party:input', PartyInputSchema, ({ roomCode, runId, seq, x, y, b }) => {
    const found = findPlayer(roomCode);
    found?.party.input(found.playerId, runId, seq, { x, y, b });
  });
}
