import { Router } from 'express';
import {
  sanitizeTelemetryEvent,
  type TelemetryEvent,
} from '../../shared/telemetry/events.js';
import { TelemetryStore } from './TelemetryStore.js';

export function createTelemetryRouter(store: TelemetryStore): Router {
  const router = Router();

  router.post('/api/telemetry', async (request, response) => {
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
