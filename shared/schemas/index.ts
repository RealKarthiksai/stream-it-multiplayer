import { z } from 'zod';
import { ROOM_CODE_LENGTH } from '../types/index.js';

function sanitizeControlChars(value: string): string {
  return value.replace(/[\u0000-\u001F\u007F]/g, '').trim();
}

export const GameIdSchema = z.enum([
  'duel-1v1',
  'quad-clash',
  'octo-scramble',
  'mega-arena',
]);

export const RoomCodeSchema = z
  .string()
  .transform((val) => sanitizeControlChars(val).toUpperCase())
  .refine((val) => new RegExp(`^[A-Z0-9]{${ROOM_CODE_LENGTH}}$`).test(val), {
    message: `Room code must be ${ROOM_CODE_LENGTH} letters or numbers`,
  });

export const NicknameSchema = z
  .string()
  .transform((val) => sanitizeControlChars(val))
  .refine((val) => val.length >= 1, { message: 'Nickname is required' })
  .refine((val) => val.length <= 16, { message: 'Nickname must be 16 characters or fewer' });

export const HostCreateRoomSchema = z.object({
  preferredIp: z.string().trim().optional(),
  gameId: GameIdSchema.optional(),
});

export const HostRoomActionSchema = z.object({
  roomCode: RoomCodeSchema,
  hostToken: z.string().trim().min(1),
});

export const HostSelectIpSchema = z.object({
  roomCode: RoomCodeSchema,
  hostToken: z.string().trim().min(1),
  ip: z.string().trim().min(1),
});

export const HostSelectGameSchema = z.object({
  roomCode: RoomCodeSchema,
  hostToken: z.string().trim().min(1),
  gameId: GameIdSchema,
});

export const PlayerJoinSchema = z.object({
  roomCode: RoomCodeSchema,
  name: NicknameSchema,
  reconnectToken: z.string().trim().min(1).optional(),
});

export const PlayerInputSchema = z.object({
  roomCode: RoomCodeSchema,
  dx: z.number().finite(),
  dy: z.number().finite(),
  seq: z.number().int().min(0),
  sentAt: z.number().finite().optional(),
});

export const PlayerActionSchema = z.object({
  roomCode: RoomCodeSchema,
  action: z.enum(['fire', 'dash']),
  seq: z.number().int().min(0),
});

export const PlayerLeaveSchema = z.object({
  roomCode: RoomCodeSchema,
});
