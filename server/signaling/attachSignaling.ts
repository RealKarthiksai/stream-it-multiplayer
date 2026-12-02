import type { Socket } from 'socket.io';
import type { z } from 'zod';
import type { ClientToServerEvents, ServerToClientEvents } from '../../shared/events/index.js';
import { createSafeOn } from '../networking/safeHandlers.js';
import type { ServerLogger } from '../networking/logger.js';

export type ProtocolSocket = Socket<ClientToServerEvents, ServerToClientEvents>;

export interface AttachSignalingOptions {
  socket: ProtocolSocket;
  logger: ServerLogger;
  onActivity?: (event: keyof ClientToServerEvents) => void;
  maxPayloadBytes?: number;
  isValidPacketSize?: (payload: unknown) => boolean;
}

export function attachSignaling(options: AttachSignalingOptions) {
  return createSafeOn(
    options.socket,
    options.logger,
    (event) => options.onActivity?.(event),
    {
      maxPayloadBytes: options.maxPayloadBytes,
      maxEventsPerSecond: options.isValidPacketSize ? 240 : undefined,
    }
  );
}
