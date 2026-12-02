import type { Socket } from 'socket.io';
import type { ClientToServerEvents, ServerToClientEvents } from '../../shared/events/index.js';
import { createSafeOn, type SocketRateLimits } from '../networking/safeHandlers.js';
import type { ServerLogger } from '../networking/logger.js';

export type ProtocolSocket = Socket<ClientToServerEvents, ServerToClientEvents>;

export interface AttachSignalingOptions {
  socket: ProtocolSocket;
  logger: ServerLogger;
  onActivity?: (event: keyof ClientToServerEvents) => void;
  maxPayloadBytes?: number;
  rateLimits?: SocketRateLimits;
}

export function attachSignaling(options: AttachSignalingOptions) {
  return createSafeOn(
    options.socket,
    options.logger,
    (event) => options.onActivity?.(event),
    {
      maxPayloadBytes: options.maxPayloadBytes,
      rateLimits: options.rateLimits,
    }
  );
}
