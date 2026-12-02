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
} from '../../shared/schemas/index.js';
import type { SocketContext } from './context.js';

export function registerConsoleHandlers({ server, socket, on }: SocketContext): void {
  const { roomManager } = server;

  on('console:navigate', ConsoleNavigateSchema, ({ roomCode, dir }, ack) => {
    const res = roomManager.navigateConsole(roomCode, socket.id, dir);
    ack(res);
    if (!res.ok) return;
    if (dir === 'confirm' || dir === 'back') {
      server.broadcastPhaseTransition(res.managed);
    } else {
      server.emitRoomUpdated(res.managed);
    }
  });

  on('console:set_screen', ConsoleSetScreenSchema, ({ roomCode, ...rest }, ack) => {
    const res = roomManager.setConsoleScreen(roomCode, socket.id, rest);
    ack(res);
    if (res.ok) server.emitRoomUpdated(res.managed);
  });

  on('console:stage_game', ConsoleStageGameSchema, ({ roomCode, gameId }, ack) => {
    const res = roomManager.stageConsoleGame(roomCode, socket.id, gameId);
    ack(res);
    if (res.ok) server.emitRoomUpdated(res.managed);
  });

  on('console:launch_game', ConsoleLaunchGameSchema, ({ roomCode, gameId, skipSplash }, ack) => {
    const res = roomManager.launchConsoleGame(roomCode, socket.id, { gameId, skipSplash });
    ack(res);
    if (res.ok) server.broadcastPhaseTransition(res.managed);
  });

  on('console:quick_menu', ConsoleQuickMenuSchema, ({ roomCode, open }, ack) => {
    const res = roomManager.setQuickMenu(roomCode, socket.id, open);
    ack(res);
    if (res.ok) {
      server.emitRoomUpdated(res.managed);
      server.emitHostSnapshot(res.managed);
    }
  });

  on('console:return_home', ConsoleReturnHomeSchema, ({ roomCode, targetScreen }, ack) => {
    const res = roomManager.returnConsoleHome(roomCode, socket.id, targetScreen);
    ack(res);
    if (res.ok) server.broadcastPhaseTransition(res.managed);
  });

  on('console:rematch', ConsoleRematchSchema, ({ roomCode }, ack) => {
    const res = roomManager.rematchConsoleGame(roomCode, socket.id);
    ack(res);
    if (res.ok) server.broadcastPhaseTransition(res.managed);
  });

  on('console:set_policy', ConsoleSetPolicySchema, ({ roomCode, remotePolicy }, ack) => {
    const res = roomManager.setConsolePolicy(roomCode, socket.id, remotePolicy);
    ack(res);
    if (res.ok) server.emitRoomUpdated(res.managed);
  });

  on('console:transfer_leader', ConsoleTransferLeaderSchema, ({ roomCode, targetPlayerId }, ack) => {
    const res = roomManager.transferLeader(roomCode, socket.id, targetPlayerId);
    ack(res);
    if (res.ok) server.emitRoomUpdated(res.managed);
  });
}
