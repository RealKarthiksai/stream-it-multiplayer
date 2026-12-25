import crypto from 'node:crypto';
import {
  ClientTelemetryReportSchema,
  scrubLogValue,
  type ClientTelemetryReport,
} from '../../shared/session/protocol.js';

export type LogLevel = 'debug' | 'info' | 'warn' | 'error';

export interface StructuredLogEntry {
  timestamp: string;
  level: LogLevel;
  correlationId: string;
  message: string;
  meta?: Record<string, unknown>;
}

export interface ConnectionDurationStats {
  min: number;
  avg: number;
  max: number;
  count: number;
}

export interface SessionMetricsSnapshot {
  sessionsCreated: number;
  tokensMinted: number;
  pairingExchanged: number;
  joins: number;
  disconnects: number;
  reconnects: number;
  iceRestarts: number;
  turnIssued: number;
  turnRefused: number;
  crossSessionBlocked: number;
  authFailures: number;
  iceStates: Record<string, number>;
  selectedCandidateTypes: Record<string, number>;
  connectionDurationsMs: ConnectionDurationStats;
}

export interface SessionMetricsOptions {
  silent?: boolean;
  logSink?: (entry: StructuredLogEntry) => void;
}

function bump(record: Record<string, number>, key: string): void {
  record[key] = (record[key] ?? 0) + 1;
}

/**
 * In-memory session-control counters plus a correlation-ID structured logger.
 * Every log payload passes through scrubLogValue so tokens and SDP IP lines
 * never reach the log output.
 */
export class SessionMetrics {
  private readonly silent: boolean;
  private readonly logSink?: (entry: StructuredLogEntry) => void;

  private sessionsCreated = 0;
  private tokensMinted = 0;
  private pairingExchanged = 0;
  private joins = 0;
  private disconnects = 0;
  private reconnects = 0;
  private iceRestarts = 0;
  private turnIssued = 0;
  private turnRefused = 0;
  private crossSessionBlocked = 0;
  private authFailures = 0;
  private readonly iceStates: Record<string, number> = {};
  private readonly selectedCandidateTypes: Record<string, number> = {};

  private durationCount = 0;
  private durationSum = 0;
  private durationMin = 0;
  private durationMax = 0;

  constructor(options: SessionMetricsOptions = {}) {
    this.silent = options.silent ?? false;
    this.logSink = options.logSink;
  }

  newCorrelationId(): string {
    return crypto.randomUUID();
  }

  log(
    level: LogLevel,
    message: string,
    meta?: Record<string, unknown>,
    correlationId: string = this.newCorrelationId()
  ): StructuredLogEntry {
    const scrubbedMeta = meta ? scrubLogValue(meta) : undefined;
    const entry: StructuredLogEntry = {
      timestamp: new Date().toISOString(),
      level,
      correlationId,
      message,
      ...(scrubbedMeta ? { meta: scrubbedMeta } : {}),
    };

    if (this.logSink) {
      this.logSink(entry);
    } else if (!this.silent) {
      const line = JSON.stringify(entry);
      if (level === 'error') console.error(line);
      else if (level === 'warn') console.warn(line);
      else console.log(line);
    }

    return entry;
  }

  recordSessionCreated(count = 1): void {
    this.sessionsCreated += count;
  }

  recordTokenMinted(count = 1): void {
    this.tokensMinted += count;
  }

  recordPairingExchanged(count = 1): void {
    this.pairingExchanged += count;
  }

  recordJoin(count = 1): void {
    this.joins += count;
  }

  recordDisconnect(count = 1): void {
    this.disconnects += count;
  }

  recordReconnect(count = 1): void {
    this.reconnects += count;
  }

  recordIceRestart(count = 1): void {
    this.iceRestarts += count;
  }

  recordTurnIssued(count = 1): void {
    this.turnIssued += count;
  }

  recordTurnRefused(count = 1): void {
    this.turnRefused += count;
  }

  recordCrossSessionBlocked(count = 1): void {
    this.crossSessionBlocked += count;
  }

  recordAuthFailure(count = 1): void {
    this.authFailures += count;
  }

  recordIceState(state: string): void {
    bump(this.iceStates, state);
  }

  recordTelemetry(report: ClientTelemetryReport, correlationId?: string): void {
    const parsed = ClientTelemetryReportSchema.safeParse(report);
    if (!parsed.success) {
      throw new Error('Invalid client telemetry report');
    }
    const data = parsed.data;
    bump(this.iceStates, data.iceState);
    bump(this.selectedCandidateTypes, data.selectedCandidateType);

    const duration = data.connectionDurationMs;
    if (this.durationCount === 0) {
      this.durationMin = duration;
      this.durationMax = duration;
    } else {
      this.durationMin = Math.min(this.durationMin, duration);
      this.durationMax = Math.max(this.durationMax, duration);
    }
    this.durationCount += 1;
    this.durationSum += duration;

    this.log('debug', 'client telemetry', data, correlationId);
  }

  snapshot(): SessionMetricsSnapshot {
    return {
      sessionsCreated: this.sessionsCreated,
      tokensMinted: this.tokensMinted,
      pairingExchanged: this.pairingExchanged,
      joins: this.joins,
      disconnects: this.disconnects,
      reconnects: this.reconnects,
      iceRestarts: this.iceRestarts,
      turnIssued: this.turnIssued,
      turnRefused: this.turnRefused,
      crossSessionBlocked: this.crossSessionBlocked,
      authFailures: this.authFailures,
      iceStates: { ...this.iceStates },
      selectedCandidateTypes: { ...this.selectedCandidateTypes },
      connectionDurationsMs: {
        min: this.durationCount === 0 ? 0 : this.durationMin,
        avg: this.durationCount === 0 ? 0 : this.durationSum / this.durationCount,
        max: this.durationCount === 0 ? 0 : this.durationMax,
        count: this.durationCount,
      },
    };
  }

  reset(): void {
    this.sessionsCreated = 0;
    this.tokensMinted = 0;
    this.pairingExchanged = 0;
    this.joins = 0;
    this.disconnects = 0;
    this.reconnects = 0;
    this.iceRestarts = 0;
    this.turnIssued = 0;
    this.turnRefused = 0;
    this.crossSessionBlocked = 0;
    this.authFailures = 0;
    for (const key of Object.keys(this.iceStates)) delete this.iceStates[key];
    for (const key of Object.keys(this.selectedCandidateTypes)) {
      delete this.selectedCandidateTypes[key];
    }
    this.durationCount = 0;
    this.durationSum = 0;
    this.durationMin = 0;
    this.durationMax = 0;
  }
}
