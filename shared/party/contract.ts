import { z } from 'zod';
import { RoomCodeSchema } from '../schemas/index.js';

/**
 * Wire contract for party games. Times (`serverNow`, `deadlineAt`) are milliseconds on the
 * room's own game clock, which stops while paused. Clients use the difference only.
 */
export const PARTY_ROOM_SIZE = 16;

export const PartyGameIdSchema = z.string().regex(/^[a-z][a-z0-9-]{0,31}$/);
export type PartyGameId = z.infer<typeof PartyGameIdSchema>;

export const GameManifestSchema = z
  .object({
    id: PartyGameIdSchema,
    title: z.string().min(1),
    hook: z.string().min(1),
    kind: z.enum(['social', 'drawing', 'action', 'strategy']),
    minPlayers: z.number().int().min(1).max(PARTY_ROOM_SIZE),
    maxPlayers: z.number().int().min(1).max(PARTY_ROOM_SIZE),
    minHumans: z.number().int().min(1).max(PARTY_ROOM_SIZE),
    bots: z.boolean(),
    estMin: z.number().positive(),
    tickHz: z.union([z.literal(0), z.literal(30), z.literal(60)]),
    maxMsgBytes: z.number().int().min(64).max(65_536),
  })
  .strict();
export type GameManifest = z.infer<typeof GameManifestSchema>;

export const StageSchema = z.enum(['lobby', 'howto', 'playing', 'results', 'standings']);
export type Stage = z.infer<typeof StageSchema>;

export const PartyRoleSchema = z.enum(['player', 'spectator']);
export type PartyRole = z.infer<typeof PartyRoleSchema>;

export const PartyOptionsSchema = z.object({ adultContent: z.boolean().default(false) }).strict();
export type PartyOptions = z.infer<typeof PartyOptionsSchema>;

export const SeatSchema = z
  .object({
    playerId: z.string(),
    slotIndex: z.number().int(),
    name: z.string(),
    colorHex: z.string(),
    connected: z.boolean(),
    isBot: z.boolean(),
    role: PartyRoleSchema,
    ready: z.boolean(),
  })
  .strict();
export type Seat = z.infer<typeof SeatSchema>;

export const StandingSchema = z
  .object({
    playerId: z.string(),
    place: z.number().int().min(1),
    total: z.number(),
    /** Points and raw in-game score from the latest game; null for players who sat it out. */
    lastPoints: z.number().nullable(),
    lastScore: z.number().nullable(),
  })
  .strict();
export type Standing = z.infer<typeof StandingSchema>;

const frameFields = {
  runId: z.string(),
  gameId: PartyGameIdSchema.nullable(),
  stage: StageSchema,
  serverNow: z.number(),
  deadlineAt: z.number().nullable(),
  paused: z.boolean(),
  seats: z.array(SeatSchema),
  /** Game-specific; parse with that game's own schema. Null outside playing and results. */
  view: z.unknown(),
};

export const HostFrameSchema = z
  .object({
    ...frameFields,
    standings: z.array(StandingSchema),
    playlist: z.object({ index: z.number().int(), total: z.number().int() }).strict(),
    notice: z.string().nullable(),
  })
  .strict();
export type HostFrame = z.infer<typeof HostFrameSchema>;

export const PhoneFrameSchema = z
  .object({
    ...frameFields,
    you: z
      .object({
        playerId: z.string(),
        slotIndex: z.number().int(),
        name: z.string(),
        colorHex: z.string(),
        ready: z.boolean(),
        standing: StandingSchema.nullable(),
      })
      .strict(),
    role: PartyRoleSchema,
  })
  .strict();
export type PhoneFrame = z.infer<typeof PhoneFrameSchema>;

const hostAuth = { roomCode: RoomCodeSchema, hostToken: z.string().trim().min(1).max(128) };
const runFields = { roomCode: RoomCodeSchema, runId: z.string().min(1).max(64) };
const seq = z.number().int().min(0);

export const HostPartyActionSchema = z.object(hostAuth).strict();
export const HostStartPartySchema = z
  .object({
    ...hostAuth,
    playlist: z.array(PartyGameIdSchema).min(1).max(8),
    options: PartyOptionsSchema.optional(),
  })
  .strict();
export const HostKickPlayerSchema = z
  .object({ ...hostAuth, playerId: z.string().min(1).max(64) })
  .strict();
export const PartyReadySchema = z.object(runFields).strict();
export const PartyMsgSchema = z.object({ ...runFields, seq, msg: z.unknown() }).strict();
export const PartyInputSchema = z
  .object({
    ...runFields,
    seq,
    x: z.number().min(-1).max(1),
    y: z.number().min(-1).max(1),
    /** Button bitmask. */
    b: z.number().int().min(0).max(0xffff),
  })
  .strict();
export type PartyInput = Pick<z.infer<typeof PartyInputSchema>, 'x' | 'y' | 'b'>;

export type PartyAck = { ok: true } | { ok: false; error: string };
type Ack = (res: PartyAck) => void;

export interface PartyServerToClientEvents {
  'party:host': (frame: HostFrame) => void;
  'party:me': (frame: PhoneFrame) => void;
}

export interface PartyClientToServerEvents {
  'host:start_party': (payload: z.input<typeof HostStartPartySchema>, ack?: Ack) => void;
  'host:party_next': (payload: z.input<typeof HostPartyActionSchema>, ack?: Ack) => void;
  'host:party_rematch': (payload: z.input<typeof HostPartyActionSchema>, ack?: Ack) => void;
  'host:party_end': (payload: z.input<typeof HostPartyActionSchema>, ack?: Ack) => void;
  'host:kick_player': (payload: z.input<typeof HostKickPlayerSchema>, ack?: Ack) => void;
  'party:ready': (payload: z.input<typeof PartyReadySchema>, ack?: Ack) => void;
  'party:msg': (payload: z.input<typeof PartyMsgSchema>, ack?: Ack) => void;
  'party:input': (payload: z.input<typeof PartyInputSchema>) => void;
}
