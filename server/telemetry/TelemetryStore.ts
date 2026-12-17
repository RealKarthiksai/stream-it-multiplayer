import { appendFile, mkdir, rename, rm, stat } from 'node:fs/promises';
import path from 'node:path';
import type { TelemetryEvent } from '../../shared/telemetry/events.js';
import { sanitizeTelemetryEvent } from '../../shared/telemetry/events.js';

const FLUSH_INTERVAL_MS = 2_000;
const FLUSH_BATCH_SIZE = 100;
const MAX_QUEUE_LINES = 2_000;
const MAX_FILE_BYTES = 5 * 1024 * 1024;
const MAX_ARCHIVES = 2;

/**
 * Append-only JSONL telemetry with an in-memory queue. Events reach the disk in batches,
 * the file rotates at 5 MB, and only the last few archives are kept.
 */
export class TelemetryStore {
  private readonly queue: string[] = [];
  private readonly flushTimer: ReturnType<typeof setInterval>;
  private flushing: Promise<void> | null = null;
  private dropped = 0;

  constructor(
    private readonly filePath = path.resolve(process.cwd(), 'data', 'telemetry.jsonl')
  ) {
    this.flushTimer = setInterval(() => void this.flush(), FLUSH_INTERVAL_MS);
    this.flushTimer.unref?.();
  }

  /** Queues one event. Never throws for a full queue: the oldest line is dropped instead. */
  async append(event: TelemetryEvent): Promise<void> {
    const safeEvent = sanitizeTelemetryEvent(event);
    if (this.queue.length >= MAX_QUEUE_LINES) {
      this.queue.shift();
      this.dropped += 1;
    }
    this.queue.push(`${JSON.stringify(safeEvent)}\n`);
    if (this.queue.length >= FLUSH_BATCH_SIZE) await this.flush();
  }

  /** Writes the queued lines. Calls that arrive mid-flush join the running write. */
  async flush(): Promise<void> {
    if (this.flushing) return this.flushing;
    if (this.queue.length === 0) return;
    const chunk = this.queue.splice(0, this.queue.length).join('');
    this.flushing = this.write(chunk).finally(() => {
      this.flushing = null;
    });
    return this.flushing;
  }

  droppedEvents(): number {
    return this.dropped;
  }

  async close(): Promise<void> {
    clearInterval(this.flushTimer);
    await this.flush();
  }

  private async write(chunk: string): Promise<void> {
    await mkdir(path.dirname(this.filePath), { recursive: true });
    if (await this.needsRotation(chunk)) await this.rotate();
    await appendFile(this.filePath, chunk, 'utf8');
  }

  private async needsRotation(chunk: string): Promise<boolean> {
    try {
      const info = await stat(this.filePath);
      return info.size + Buffer.byteLength(chunk, 'utf8') > MAX_FILE_BYTES;
    } catch {
      return false;
    }
  }

  private async rotate(): Promise<void> {
    for (let index = MAX_ARCHIVES - 1; index >= 1; index -= 1) {
      const from = `${this.filePath}.${index}`;
      const to = `${this.filePath}.${index + 1}`;
      try {
        await rename(from, to);
      } catch {
        // Archive does not exist yet.
      }
    }
    try {
      await rename(this.filePath, `${this.filePath}.1`);
    } catch {
      // Nothing to rotate.
    }
    try {
      await rm(`${this.filePath}.${MAX_ARCHIVES + 1}`, { force: true });
    } catch {
      // Nothing to trim.
    }
  }
}
