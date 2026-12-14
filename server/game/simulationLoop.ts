import type { Server as SocketIOServer } from 'socket.io';
import type { ClientToServerEvents, ServerToClientEvents } from '../../shared/events/index.js';
import { TICK_INTERVAL_MS, getGameDefinition } from '../../shared/types/index.js';
import type { ManagedRoom, RoomManager } from '../rooms/RoomManager.js';
import type { ServerContext } from '../sockets/context.js';

export type GameIo = SocketIOServer<ClientToServerEvents, ServerToClientEvents>;

const SEAT_SWEEP_MS = 1_000;
const SEAT_GRACE_IDLE_MS = 90_000;
const SEAT_GRACE_IN_PLAY_MS = 180_000;
const ROOM_SWEEP_MS = 60_000;

export function emitRoomUpdated(io: GameIo, roomManager: RoomManager, room: ManagedRoom): void {
  room.publicStateDirty = false;
  io.to(`room:${room.roomCode}`).emit('room:updated', roomManager.toPublicState(room));
}

// Combat changes (shots, hits, ammo regen) can fire many times per tick across 16
// players; they go out at most once per tick per room and without the QR payload.
export function emitCombatUpdate(io: GameIo, roomManager: RoomManager, room: ManagedRoom): void {
  room.publicStateDirty = false;
  io.to(`room:${room.roomCode}`).emit(
    'room:updated',
    roomManager.toPublicState(room, { includeQr: false })
  );
}

export interface SimulationLoop {
  stop: () => void;
}

/** Dynamic adaptive simulation loop: 60Hz when any room needs 60Hz, otherwise 35Hz. */
export function startSimulationLoop(ctx: ServerContext): SimulationLoop {
  const { io, roomManager, logger } = ctx;
  let nextSeatSweepAt = performance.now() + SEAT_SWEEP_MS;
  let nextRoomSweepAt = performance.now() + ROOM_SWEEP_MS;

  const sweepSeats = (now: number) => {
    for (const room of roomManager.listRooms()) {
      const inPlay = room.phase === 'playing';
      const graceMs = inPlay ? SEAT_GRACE_IN_PLAY_MS : SEAT_GRACE_IDLE_MS;
      for (const player of room.players.unseatDisconnected(graceMs, now)) {
        logger.log('PLAYER_UNSEATED', `${player.name} timed out of ${room.roomCode}`, {
          roomCode: room.roomCode,
          playerId: player.id,
        });
        ctx.onPlayerRemoved(room, player.id);
      }
    }
  };

  const sweepRooms = (now: number) => {
    roomManager.sweep(now, (room) => {
      logger.log('ROOM_EXPIRED', `Closed abandoned room ${room.roomCode}`);
      ctx.announceRoomClosed(room, 'This room was closed because it was left idle.');
    });
  };

  let closed = false;
  let nextTickAt = performance.now() + TICK_INTERVAL_MS;
  let tickHandle: ReturnType<typeof setTimeout> | null = null;
  let immediateHandle: ReturnType<typeof setImmediate> | null = null;
  /**
   * How late setTimeout fires on this machine, learned as a decaying maximum. Windows timers
   * tick every ~15.6 ms, so a plain timeout can land a whole tick late; the loop wakes this
   * much early and yields through setImmediate until the deadline instead.
   */
  let timerSlackMs = 2;

  const anyRoomPlaying = (): boolean => {
    for (const room of roomManager.listRooms()) if (room.phase === 'playing') return true;
    return false;
  };

  const getDesiredIntervalMs = (): number => {
    for (const room of roomManager.listRooms()) {
      if (room.phase === 'playing' && getGameDefinition(room.gameId).tickRate >= 60) {
        return 1000 / 60;
      }
    }
    return TICK_INTERVAL_MS;
  };

  const scheduleNextTick = () => {
    tickHandle = null;
    immediateHandle = null;
    if (closed) return;
    const wait = nextTickAt - performance.now();
    if (wait <= 0) {
      runSimulationTick();
      return;
    }
    // Idle servers need no precision: one coarse timer, no yielding loop.
    if (!anyRoomPlaying()) {
      tickHandle = setTimeout(runSimulationTick, Math.max(1, Math.round(wait)));
      return;
    }
    if (wait > timerSlackMs + 1) {
      const delayMs = Math.floor(wait - timerSlackMs);
      const armedAt = performance.now();
      tickHandle = setTimeout(() => {
        const lateMs = performance.now() - armedAt - delayMs;
        timerSlackMs = Math.min(20, Math.max(1, lateMs + 1, timerSlackMs * 0.95));
        scheduleNextTick();
      }, delayMs);
      return;
    }
    // Within the slack: yield to I/O (inputs keep flowing) until the deadline.
    immediateHandle = setImmediate(scheduleNextTick);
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
      if (room.phase !== 'playing') continue;
      if (room.console.launchingGameId) {
        if (roomManager.completeBootSplash(room, nowWall)) {
          ctx.emitRoomUpdated(room);
          ctx.emitHostSnapshot(room);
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
      // A room steps on the loop tick nearest its own interval. Half a loop interval of slack
      // matters: after a late tick the loop catches up early, and a tight slack skipped the
      // room's next step, turning one late tick into a ~57 ms gap.
      if (elapsedSinceRoom + loopInterval / 2 < roomInterval) continue;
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
        ctx.emitRoomUpdated(room);
        io.to(`room:${room.roomCode}:players`).emit('player:phase', {
          roomCode: room.roomCode,
          phase: 'ended',
        });
      } else if (stepRes.combatChanged || room.publicStateDirty) {
        emitCombatUpdate(io, roomManager, room);
      }

      io.to(`room:${room.roomCode}:host`).emit('game:state', roomManager.toGameSnapshot(room));

      const clock = room.simulation.getClockState?.();
      if (clock && room.simulation.getTick() % 8 === 0) {
        io.to(`room:${room.roomCode}:players`).emit('game:clock', {
          roomCode: room.roomCode,
          timeLeftMs: clock.timeLeftMs,
          suddenDeath: clock.suddenDeath,
          scoreLimit: clock.scoreLimit,
        });
      }
    }

    scheduleNextTick();
  };

  scheduleNextTick();

  return {
    stop: () => {
      closed = true;
      if (tickHandle) {
        clearTimeout(tickHandle);
        tickHandle = null;
      }
      if (immediateHandle) {
        clearImmediate(immediateHandle);
        immediateHandle = null;
      }
    },
  };
}
