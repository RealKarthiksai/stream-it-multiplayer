import type { Socket } from 'socket.io';
import type { z } from 'zod';
import type { ClientToServerEvents, ServerToClientEvents } from '../../shared/events/index.js';
import { RateLimiter } from '../security/RateLimiter.js';
import { describeError } from './describeError.js';
import type { ServerLogger } from './logger.js';

export type GameSocket = Socket<ClientToServerEvents, ServerToClientEvents>;

type ClientEvent = keyof ClientToServerEvents;
type AckResponse<E extends ClientEvent> =
  Parameters<ClientToServerEvents[E]> extends [unknown, ((res: infer R) => void)?] ? R : never;

type Handler<E extends ClientEvent, S extends z.ZodTypeAny> = (
  payload: z.output<S>,
  ack: (res: AckResponse<E>) => void
) => void | Promise<void>;

export type SafeOn = <E extends ClientEvent, S extends z.ZodTypeAny>(
  event: E,
  schema: S,
  handler: Handler<E, S>
) => void;

export interface SafeOnOptions {
  maxPayloadBytes?: number;
  rateLimits?: SocketRateLimits;
}

const dropCounts = new WeakMap<object, number>();

export function getProtocolDropCount(socket: object): number {
  return dropCounts.get(socket) ?? 0;
}

function recordDrop(socket: object): void {
  dropCounts.set(socket, (dropCounts.get(socket) ?? 0) + 1);
}

/**
 * Gameplay traffic gets one budget per event, so gyro input never starves the pad stream. The
 * WebRTC data channel draws from the budget of the event each packet stands for.
 * Budgets are twice the controller's peak rate over a 5 s window: Socket.IO runs over TCP, so a
 * Wi-Fi stall of up to one window arrives as a burst that must still pass. Peak legitimate
 * rates: pad_state 60/s (PadFrameSender pacing), input 60/s (deviceorientation), action about
 * 15/s (taps plus the 240 ms fire hold), ping_report one per 1.5 s, rtc:ice one connect burst.
 */
const GAMEPLAY_WINDOW_MS = 5_000;
const GAMEPLAY_BUDGETS: ReadonlyMap<ClientEvent, number> = new Map<ClientEvent, number>([
  ['player:pad_state', 600],
  ['player:input', 600],
  ['player:action', 150],
  ['player:ping_report', 20],
  ['player:motion', 600],
  ['rtc:ice', 100],
]);
/** Host events that allocate rooms; a tight cap stops room flooding. */
const ROOM_EVENTS: ReadonlySet<ClientEvent> = new Set<ClientEvent>([
  'host:create_room',
  'host:reclaim_room',
]);
/**
 * Joins get their own, looser budget: a phone that mistypes the room code a few times must not
 * be locked out, while seat flooding stays capped.
 */
const JOIN_BUDGET = { limit: 10, windowMs: 10_000 };
const LIMITER_KEY = 'socket';

/**
 * Process-wide budgets: opening more sockets must not buy more capacity, and the costly
 * events (new rooms, renegotiating WebRTC offers) get a hard server cap.
 */
const GLOBAL_LIMITS: ReadonlyMap<ClientEvent | 'room', RateLimiter> = new Map([
  ['room', new RateLimiter(20, 10_000)],
  ['player:join', new RateLimiter(40, 10_000)],
  ['rtc:offer', new RateLimiter(30, 10_000)],
  ['player:pad_state', new RateLimiter(4_000, 5_000)],
  ['player:input', new RateLimiter(4_000, 5_000)],
]);

export interface SocketRateLimits {
  /** False (and a recorded protocol drop) when the socket is over budget for this event. */
  allow(event: ClientEvent, now?: number): boolean;
}

/** One set of limiters per socket, so a noisy phone only throttles itself. */
export function createSocketRateLimits(socket: object): SocketRateLimits {
  const perEvent = new Map<ClientEvent, RateLimiter>();
  for (const [event, budget] of GAMEPLAY_BUDGETS) {
    perEvent.set(event, new RateLimiter(budget, GAMEPLAY_WINDOW_MS));
  }
  perEvent.set('player:join', new RateLimiter(JOIN_BUDGET.limit, JOIN_BUDGET.windowMs));
  // An offer costs a peer connection and a renegotiation, so it gets its own tight budget.
  perEvent.set('rtc:offer', new RateLimiter(10, 5_000));
  const rooms = new RateLimiter(5, 10_000);
  const other = new RateLimiter(20, 1_000);
  return {
    allow(event, now = Date.now()) {
      const limiter = perEvent.get(event) ?? (ROOM_EVENTS.has(event) ? rooms : other);
      if (!limiter.check(LIMITER_KEY, now).allowed) {
        recordDrop(socket);
        return false;
      }
      const global = GLOBAL_LIMITS.get(ROOM_EVENTS.has(event) ? 'room' : event);
      if (global && !global.check('process', now).allowed) {
        recordDrop(socket);
        return false;
      }
      return true;
    },
  };
}

/**
 * The only way handlers are attached. Phones are untrusted: a missing payload, a missing ack or
 * a throwing handler must never reach the process. Payload contents are never logged.
 */
export function createSafeOn(
  socket: GameSocket,
  logger: ServerLogger,
  onActivity: (event: ClientEvent) => void,
  options: SafeOnOptions = {}
): SafeOn {
  const raw = socket as unknown as {
    on(event: string, listener: (...args: unknown[]) => void): void;
  };
  const maxPayloadBytes = options.maxPayloadBytes ?? 131_072;
  const rateLimits = options.rateLimits ?? createSocketRateLimits(socket);
  return (event, schema, handler) => {
    raw.on(event, (...args) => {
      const last = args[args.length - 1];
      const reply = typeof last === 'function' ? (last as (res: unknown) => void) : null;
      const payload = args[0] === last && reply ? {} : args[0] ?? {};
      let payloadBytes = 0;
      try {
        payloadBytes = Buffer.byteLength(JSON.stringify(payload), 'utf8');
      } catch {
        recordDrop(socket);
        reply?.({ ok: false, code: 'INVALID_INPUT', error: 'Invalid request' });
        return;
      }
      if (payloadBytes > maxPayloadBytes) {
        recordDrop(socket);
        reply?.({ ok: false, code: 'INVALID_INPUT', error: 'Request is too large' });
        return;
      }
      if (!rateLimits.allow(event)) {
        reply?.({ ok: false, code: 'RATE_LIMITED', error: 'Too many requests' });
        return;
      }
      let acked = false;
      const ack = (res: unknown) => {
        if (acked) return;
        acked = true;
        reply?.(res);
      };

      void (async () => {
        try {
          onActivity(event);
          const parsed = schema.safeParse(payload);
          if (!parsed.success) {
            recordDrop(socket);
            ack({
              ok: false,
              code: 'INVALID_INPUT',
              error: parsed.error.issues[0]?.message ?? 'Invalid request',
            });
            return;
          }
          await handler(parsed.data, ack);
        } catch (err) {
          logger.log('ERROR', `Handler for ${event} failed`, { error: describeError(err) });
          ack({ ok: false, code: 'INTERNAL', error: 'Something went wrong. Please try again.' });
        }
      })();
    });
  };
}
