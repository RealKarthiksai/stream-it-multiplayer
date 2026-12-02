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

/** High-rate gameplay traffic; the WebRTC data channel shares this budget via 'player:pad_state'. */
const INPUT_EVENTS: ReadonlySet<ClientEvent> = new Set<ClientEvent>([
  'player:input',
  'player:pad_state',
  'player:action',
  'player:ping_report',
  'rtc:ice',
]);
/** Events that allocate rooms or seats; a tight cap stops room and seat flooding. */
const SESSION_EVENTS: ReadonlySet<ClientEvent> = new Set<ClientEvent>([
  'host:create_room',
  'host:reclaim_room',
  'player:join',
]);
const LIMITER_KEY = 'socket';

export interface SocketRateLimits {
  /** False (and a recorded protocol drop) when the socket is over budget for this event. */
  allow(event: ClientEvent, now?: number): boolean;
}

/** One set of limiters per socket, so a noisy phone only throttles itself. */
export function createSocketRateLimits(socket: object): SocketRateLimits {
  const input = new RateLimiter(120, 1_000);
  const session = new RateLimiter(5, 10_000);
  const other = new RateLimiter(20, 1_000);
  return {
    allow(event, now = Date.now()) {
      const limiter = INPUT_EVENTS.has(event) ? input : SESSION_EVENTS.has(event) ? session : other;
      if (limiter.check(LIMITER_KEY, now).allowed) return true;
      recordDrop(socket);
      return false;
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
