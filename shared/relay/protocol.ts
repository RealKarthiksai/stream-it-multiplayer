import { z } from 'zod';

export const RELAY_ROOM_CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
export const RELAY_ROOM_CODE_LENGTH = 6;

const roomCodePattern = new RegExp(`^[${RELAY_ROOM_CODE_ALPHABET}]{6}$`);

/** Marks the Socket.IO namespace the relay contract is mounted on. */
export const RELAY_NAMESPACE = '/relay';
export const RELAY_MESSAGE_EVENT = 'relay:message';

/**
 * Plain ICE server shape, safe on both sides of the wire: the browser's `RTCIceServer` type
 * only exists in the DOM lib, so the server build must not depend on it.
 */
export interface IceServerConfig {
  urls: string | string[];
  username?: string;
  credential?: string;
}

export const RelayRoomCodeSchema = z
  .string()
  .transform((value) => value.trim().toUpperCase())
  .pipe(z.string().regex(roomCodePattern));

export const RelayCreateRoomSchema = z.object({
  type: z.literal('create'),
  maxPlayers: z.number().int().min(2).max(16).default(16),
});

export const RelayJoinSchema = z.object({
  type: z.literal('join'),
  roomCode: RelayRoomCodeSchema,
  reconnectToken: z.string().min(1).max(512).optional(),
});

export const RelayHostSchema = z.object({
  type: z.literal('host'),
  roomCode: RelayRoomCodeSchema,
  token: z.string().min(1).max(512),
});

export const RelayPlayerSchema = z.object({
  type: z.literal('player'),
  roomCode: RelayRoomCodeSchema,
  reconnectToken: z.string().min(1).max(512).optional(),
});

export const RelayReconnectSchema = z.object({
  type: z.literal('reconnect'),
  roomCode: RelayRoomCodeSchema,
  reconnectToken: z.string().min(1).max(512),
});

export const RelayMessageSchema = z.discriminatedUnion('type', [
  RelayCreateRoomSchema,
  RelayJoinSchema,
  RelayHostSchema,
  RelayPlayerSchema,
  RelayReconnectSchema,
]);

export type RelayCreateRoom = z.infer<typeof RelayCreateRoomSchema>;
export type RelayJoin = z.infer<typeof RelayJoinSchema>;
export type RelayHost = z.infer<typeof RelayHostSchema>;
export type RelayPlayer = z.infer<typeof RelayPlayerSchema>;
export type RelayReconnect = z.infer<typeof RelayReconnectSchema>;
export type RelayMessage = z.infer<typeof RelayMessageSchema>;
export type RelayTransport = 'direct' | 'turn' | 'websocket';

export function parseRelayMessage(value: unknown):
  { success: true; data: RelayMessage } | { success: false } {
  const result = RelayMessageSchema.safeParse(value);
  return result.success ? { success: true, data: result.data } : { success: false };
}
