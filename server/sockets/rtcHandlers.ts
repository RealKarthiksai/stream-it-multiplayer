import { RtcIceSchema, RtcOfferSchema } from '../../shared/schemas/index.js';
import { BUTTON_NAMES, isPressed } from '../../shared/library/inputFrame.js';
import { describeError } from '../networking/describeError.js';
import { SeqWidener } from '../net/SeqWidener.js';
import type { SocketContext } from './context.js';
import type { PlayerInputHandlers } from './playerHandlers.js';

export function registerRtcHandlers(
  { server, socket, on, rateLimits }: SocketContext,
  { handlePlayerInput, handlePlayerPadState, handlePlayerAction }: PlayerInputHandlers
): void {
  const { roomManager, logger, rtcManager } = server;

  on('rtc:offer', RtcOfferSchema, async ({ roomCode, sdp }) => {
    const room = roomManager.getRoom(roomCode);
    const player = room?.players.getPlayerBySocket(socket.id);
    if (!room || !player) {
      // Reconnect: the phone offers as soon as the socket opens, a moment before the
      // join ack binds its seat. Tell it to retry instead of letting it wait 15 s.
      socket.emit('rtc:offer_failed', { reason: 'not_ready' });
      return;
    }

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
          // The data channel bypasses createSafeOn, so each packet draws from its event's budget.
          const event =
            packet.t === 'i' ? 'player:input' : packet.t === 'a' ? 'player:action' : 'player:pad_state';
          if (!rateLimits.allow(event)) return;
          room.lastActivityAt = performance.now();
          if (packet.t === 'i') handlePlayerInput(packet);
          else if (packet.t === 'p') handlePlayerPadState(packet);
          else if (packet.t === 'a') handlePlayerAction(packet);
        },
        onFrame: ({ seq: rawSeq, lx, ly, rx, ry, buttons }) => {
          if (!rateLimits.allow('player:pad_state')) return;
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
}
