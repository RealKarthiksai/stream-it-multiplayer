import { appendFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import type { TelemetryEvent } from '../../shared/telemetry/events.js';
import { sanitizeTelemetryEvent } from '../../shared/telemetry/events.js';

export class TelemetryStore {
  constructor(
    private readonly filePath = path.resolve(process.cwd(), 'data', 'telemetry.jsonl')
  ) {}

  async append(event: TelemetryEvent): Promise<void> {
    const safeEvent = sanitizeTelemetryEvent(event);
    await mkdir(path.dirname(this.filePath), { recursive: true });
    await appendFile(this.filePath, `${JSON.stringify(safeEvent)}\n`, 'utf8');
  }
}
