import type { Socket } from 'socket.io';
import type { z } from 'zod';
import type { ClientToServerEvents, ServerToClientEvents } from '../../shared/events/index.js';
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
  maxEventsPerSecond?: number;
}

const dropCounts = new WeakMap<object, number>();

export function getProtocolDropCount(socket: object): number {
  return dropCounts.get(socket) ?? 0;
}

function recordDrop(socket: object): void {
  dropCounts.set(socket, (dropCounts.get(socket) ?? 0) + 1);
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
  let eventWindowStart = Date.now();
  let eventWindowCount = 0;
  const maxEventsPerSecond = options.maxEventsPerSecond ?? 240;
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
      const now = Date.now();
      if (now - eventWindowStart >= 1000) {
        eventWindowStart = now;
        eventWindowCount = 0;
      }
      eventWindowCount++;
      if (eventWindowCount > maxEventsPerSecond) {
        recordDrop(socket);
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
