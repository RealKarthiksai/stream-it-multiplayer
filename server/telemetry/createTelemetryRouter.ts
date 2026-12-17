import { Router } from 'express';
import {
  sanitizeTelemetryEvent,
  type TelemetryEvent,
} from '../../shared/telemetry/events.js';
import { RateLimiter } from '../security/RateLimiter.js';
import { TelemetryStore } from './TelemetryStore.js';

/** One budget per client address: a phone cannot flood the disk with events. */
const PER_IP_LIMIT = 60;
const PER_IP_WINDOW_MS = 10_000;

export function createTelemetryRouter(store: TelemetryStore): Router {
  const router = Router();
  const limiter = new RateLimiter(PER_IP_LIMIT, PER_IP_WINDOW_MS);

  router.post('/api/telemetry', async (request, response) => {
    const key = request.ip ?? request.socket.remoteAddress ?? 'unknown';
    if (!limiter.check(key).allowed) {
      response.status(429).json({ error: 'Too many telemetry events' });
      return;
    }

    let event: TelemetryEvent;
    try {
      event = sanitizeTelemetryEvent(request.body);
    } catch {
      response.status(400).json({ error: 'Invalid telemetry event' });
      return;
    }

    try {
      await store.append(event);
      response.status(202).json({ ok: true });
    } catch {
      response.status(500).json({ error: 'Unable to store telemetry event' });
    }
  });

  return router;
}
