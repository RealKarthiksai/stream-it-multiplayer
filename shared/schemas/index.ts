import { z } from 'zod';
import { ROOM_CODE_LENGTH } from '../types/index.js';

function sanitizeControlChars(value: string): string {
  return value.replace(/[\u0000-\u001F\u007F]/g, '').trim();
}

export const GameIdSchema = z.enum([
  'hyper-blitz',
  'vice-table',
  'syndicate-mole',
  'vice-kombat',
  'rooftop-smash',
  'syndicate-raid',
  'pc-gamepad',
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
  protocol: z.enum(['http', 'https']).optional(),
});

export const HostRoomActionSchema = z.object({
  roomCode: RoomCodeSchema,
  hostToken: z.string().trim().min(1),
});

export const HostSetProtocolSchema = z.object({
  roomCode: RoomCodeSchema,
  hostToken: z.string().trim().min(1),
  protocol: z.enum(['http', 'https']),
});

export const HostBotActionSchema = z.object({
  roomCode: RoomCodeSchema,
  hostToken: z.string().trim().min(1),
  count: z.number().int().min(1).max(8).optional(),
  playerId: z.string().trim().min(1).optional(),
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
  action: z.enum([
    'fire',
    'dash',
    'attack',
    'heavy',
    'special',
    'block',
    'block_release',
    'jump',
    'throw',
    'super',
    'fatality_left',
    'fatality_right',
    'fatality_up',
    'fatality_down',
    'fatality_exec',
  ]),
  seq: z.number().int().min(0),
});

export const PlayerPadStateSchema = z.object({
  roomCode: RoomCodeSchema,
  lx: z.number().finite(),
  ly: z.number().finite(),
  rx: z.number().finite().optional(),
  ry: z.number().finite().optional(),
  buttons: z.record(z.string(), z.boolean()),
  seq: z.number().int().min(0),
  sentAt: z.number().finite().optional(),
});

export const PlayerSelectLoadoutSchema = z.object({
  roomCode: RoomCodeSchema,
  loadoutId: z.string().trim().min(1).max(32),
});

export const PlayerCrowdVoteSchema = z.object({
  roomCode: RoomCodeSchema,
  modifierId: z.enum(['double-meter', 'low-gravity', 'meteor-drop', 'hyper-heal']),
});

export const PlayerPartyActionSchema = z.object({
  roomCode: RoomCodeSchema,
  kind: z.enum([
    'blitz_tap',
    'blitz_hold_start',
    'blitz_hold_end',
    'blitz_choice',
    'table_claim',
    'table_challenge',
    'table_pass',
    'mole_task_complete',
    'mole_strike',
    'mole_sabotage',
    'mole_report',
    'mole_vote',
  ]),
  value: z.string().trim().max(40).optional(),
  targetId: z.string().trim().max(64).optional(),
  seq: z.number().int().min(0),
});

export const PlayerLeaveSchema = z.object({
  roomCode: RoomCodeSchema,
});

export const RtcOfferSchema = z.object({
  roomCode: RoomCodeSchema,
  sdp: z.string().min(1).max(32768),
  type: z.literal('offer'),
});

export const RtcIceSchema = z.object({
  roomCode: RoomCodeSchema,
  candidate: z
    .object({
      candidate: z.string(),
      sdpMid: z.string().nullable().optional(),
      sdpMLineIndex: z.number().int().nullable().optional(),
    })
    .nullable(),
});

export const RtcDataPacketSchema = z.discriminatedUnion('t', [
  z.object({
    t: z.literal('i'),
    roomCode: RoomCodeSchema,
    dx: z.number().finite(),
    dy: z.number().finite(),
    seq: z.number().int().min(0),
    sentAt: z.number().finite().optional(),
  }),
  z.object({
    t: z.literal('a'),
    roomCode: RoomCodeSchema,
    action: PlayerActionSchema.shape.action,
    seq: z.number().int().min(0),
  }),
  z.object({
    t: z.literal('p'),
    roomCode: RoomCodeSchema,
    lx: z.number().finite(),
    ly: z.number().finite(),
    rx: z.number().finite().optional(),
    ry: z.number().finite().optional(),
    buttons: z.record(z.string(), z.boolean()),
    seq: z.number().int().min(0),
    sentAt: z.number().finite().optional(),
  }),
  z.object({
    t: z.literal('k'),
    ts: z.number().finite(),
  }),
]);

export type RtcDataPacket = z.infer<typeof RtcDataPacketSchema>;
