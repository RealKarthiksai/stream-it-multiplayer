import fs from 'node:fs';
import path from 'node:path';

export interface LogEntry {
  timestamp: string;
  category: string;
  message: string;
  meta?: Record<string, unknown>;
}

export class ServerLogger {
  private readonly silent: boolean;
  private readonly logFilePath: string | null;
  private readonly ringBuffer: LogEntry[] = [];
  private readonly maxEntries = 300;

  constructor(options?: { silent?: boolean; logFilePath?: string | null }) {
    this.silent = options?.silent ?? false;
    this.logFilePath = options?.logFilePath ?? null;
    if (this.logFilePath) {
      fs.mkdirSync(path.dirname(this.logFilePath), { recursive: true });
    }
  }

  log(category: string, message: string, meta?: Record<string, unknown>): void {
    const entry: LogEntry = {
      timestamp: new Date().toISOString(),
      category,
      message,
      ...(meta ? { meta } : {}),
    };
    this.ringBuffer.push(entry);
    if (this.ringBuffer.length > this.maxEntries) {
      this.ringBuffer.shift();
    }

    const metaText = meta ? ` ${JSON.stringify(meta)}` : '';
    const line = `[${entry.timestamp}] [${category}] ${message}${metaText}`;

    if (!this.silent) {
      console.log(line);
    }

    if (this.logFilePath) {
      fs.appendFile(this.logFilePath, `${line}\n`, () => {
        // Non-blocking best-effort file log
      });
    }
  }

  getRecentLogs(): LogEntry[] {
    return [...this.ringBuffer];
  }
}
