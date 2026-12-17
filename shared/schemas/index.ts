import { z } from 'zod';
import { isHapticEventId, type HapticEventId } from '../haptics.js';
import { ROOM_CODE_LENGTH } from '../types/index.js';

function sanitizeControlChars(value: string): string {
  return value.replace(/[\u0000-\u001F\u007F]/g, '').trim();
}

export const GameIdSchema = z.enum([
  'duel-1v1',
  'quad-clash',
  'octo-scramble',
  'mega-arena',
  'pulse-sumo',
  'jetpack-rumble',
  'sword-duel',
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
  consoleMode: z.boolean().optional(),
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
  allowBench: z.boolean().optional(),
});

export const PlayerJoinSchema = z.object({
  roomCode: RoomCodeSchema,
  name: NicknameSchema,
  reconnectToken: z.string().trim().min(1).optional(),
  /** The phone's current input/action counters, so reconnects resume without a seq race. */
  inputSeq: z.number().int().min(0).optional(),
  actionSeq: z.number().int().min(-1).optional(),
});

export const PlayerInputSchema = z.object({
  roomCode: RoomCodeSchema,
  dx: z.number().finite(),
  dy: z.number().finite(),
  seq: z.number().int().min(0),
  sentAt: z.number().finite().optional(),
  /** Jetpack Rumble: locked 360-degree aim from the right thumb pad. */
  aimX: z.number().finite().optional(),
  aimY: z.number().finite().optional(),
});

export const PlayerActionSchema = z.object({
  roomCode: RoomCodeSchema,
  action: z.enum([
    'fire',
    'dash',
    'grenade',
    'melee',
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

export const PlayerLeaveSchema = z.object({
  roomCode: RoomCodeSchema,
});

export const PlayerTauntSchema = z.object({
  roomCode: RoomCodeSchema,
  code: z.enum(['hype', 'gg', 'oops']),
});

export const PlayerPingReportSchema = z.object({
  roomCode: RoomCodeSchema,
  rttMs: z.number().finite().min(0).max(5000),
});

export const PlayerMotionSchema = z.object({
  roomCode: RoomCodeSchema,
  seq: z.number().int().min(0),
  timestamp: z.number().finite(),
  latencyMs: z.number().finite().min(0).max(5000),
  orientation: z.object({
    x: z.number().finite(),
    y: z.number().finite(),
    z: z.number().finite(),
    w: z.number().finite(),
  }),
  rawOrientation: z.object({
    alpha: z.number().finite(),
    beta: z.number().finite(),
    gamma: z.number().finite(),
  }),
  angularVelocity: z.object({
    x: z.number().finite(),
    y: z.number().finite(),
    z: z.number().finite(),
  }),
  acceleration: z.object({
    x: z.number().finite(),
    y: z.number().finite(),
    z: z.number().finite(),
  }),
  gesture: z.enum(['none', 'slash-left', 'slash-right', 'slash-up', 'slash-down', 'thrust', 'guard']),
});

/** Host-only telemetry: one motion packet per player, relayed from controllers. */
export const HostMotionStateSchema = z.object({
  roomCode: RoomCodeSchema,
  playerId: z.string().trim().min(1),
  motion: PlayerMotionSchema,
});

export const PlayerRematchVoteSchema = z.object({
  roomCode: RoomCodeSchema,
});

/** Server -> that player's phone only; the phone validates it before playing anything. */
export const ControllerHapticSchema = z.object({
  cues: z
    .array(
      z.object({
        id: z.string().refine((id): id is HapticEventId => isHapticEventId(id)),
        v: z.number().finite().min(0).max(1).optional(),
      })
    )
    .min(1)
    .max(8),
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
    /** Jetpack Rumble aim rides with the movement packet over the same channel. */
    aimX: z.number().finite().optional(),
    aimY: z.number().finite().optional(),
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

export const ConsoleScreenSchema = z.enum(['library', 'slots', 'controls', 'settings']);
export const ConsoleCategorySchema = z.enum(['all', 'party', 'action', 'arcade']);
export const RemotePolicySchema = z.enum(['leader', 'open']);

export const ConsoleNavigateSchema = z.object({
  roomCode: RoomCodeSchema,
  dir: z.enum(['left', 'right', 'up', 'down', 'confirm', 'back']),
});

export const ConsoleSetScreenSchema = z.object({
  roomCode: RoomCodeSchema,
  screen: ConsoleScreenSchema.optional(),
  category: ConsoleCategorySchema.optional(),
  focusedGameId: GameIdSchema.optional(),
});

export const ConsoleStageGameSchema = z.object({
  roomCode: RoomCodeSchema,
  gameId: GameIdSchema,
});

export const ConsoleLaunchGameSchema = z.object({
  roomCode: RoomCodeSchema,
  gameId: GameIdSchema.optional(),
  skipSplash: z.boolean().optional(),
});

export const ConsoleQuickMenuSchema = z.object({
  roomCode: RoomCodeSchema,
  open: z.boolean(),
});

export const ConsoleReturnHomeSchema = z.object({
  roomCode: RoomCodeSchema,
  targetScreen: ConsoleScreenSchema.optional(),
});

export const ConsoleRematchSchema = z.object({
  roomCode: RoomCodeSchema,
});

export const ConsoleSetPolicySchema = z.object({
  roomCode: RoomCodeSchema,
  remotePolicy: RemotePolicySchema,
});

export const ConsoleTransferLeaderSchema = z.object({
  roomCode: RoomCodeSchema,
  targetPlayerId: z.string().trim().min(1).max(64),
});

export const PlayerSlotActionSchema = z.object({
  roomCode: RoomCodeSchema,
  action: z.enum(['claim', 'bench', 'ready', 'swap', 'add_bot_slot', 'remove_slot']),
  targetSlotIndex: z.number().int().min(0).max(15).optional(),
  targetPlayerId: z.string().trim().min(1).max(64).optional(),
});

export const PlayerUpdateMappingSchema = z.object({
  roomCode: RoomCodeSchema,
  gameId: GameIdSchema,
  presetName: z.string().trim().min(1).max(32),
  summary: z.string().trim().min(1).max(64),
});
