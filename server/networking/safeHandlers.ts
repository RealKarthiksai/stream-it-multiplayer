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

/**
 * The only way handlers are attached. Phones are untrusted: a missing payload, a missing ack or
 * a throwing handler must never reach the process. Payload contents are never logged.
 */
export function createSafeOn(
  socket: GameSocket,
  logger: ServerLogger,
  onActivity: (event: ClientEvent) => void
): SafeOn {
  const raw = socket as unknown as {
    on(event: string, listener: (...args: unknown[]) => void): void;
  };
  return (event, schema, handler) => {
    raw.on(event, (...args) => {
      const last = args[args.length - 1];
      const reply = typeof last === 'function' ? (last as (res: unknown) => void) : null;
      const payload = args[0] === last && reply ? {} : args[0] ?? {};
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
