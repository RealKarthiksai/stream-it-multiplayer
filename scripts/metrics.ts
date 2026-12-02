import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { TelemetryEvent } from '../shared/telemetry/events.js';

export interface TelemetryMetrics {
  timeToFirstPlayMedianMs: number;
  joinSuccessRate: number;
  matchCompletionRate: number;
  rematchesPerSession: number;
  northStarRematchFiveRate: number;
  totalRecordedSessions: number;
}

function median(values: number[]): number {
  if (values.length === 0) return 0;
  values.sort((left, right) => left - right);
  const middle = Math.floor(values.length / 2);
  return values.length % 2 === 0
    ? (values[middle - 1]! + values[middle]!) / 2
    : values[middle]!;
}

export function computeMetrics(events: readonly TelemetryEvent[]): TelemetryMetrics {
  const eventsBySession = new Map<string, TelemetryEvent[]>();
  for (const event of events) {
    const sessionEvents = eventsBySession.get(event.sessionId) ?? [];
    sessionEvents.push(event);
    eventsBySession.set(event.sessionId, sessionEvents);
  }

  const timeToFirstPlay: number[] = [];
  for (const sessionEvents of eventsBySession.values()) {
    const qrTimes = sessionEvents
      .filter((event) => event.type === 'qr_shown')
      .map((event) => Date.parse(event.timestamp))
      .filter(Number.isFinite)
      .sort((left, right) => left - right);
    const readyTimes = sessionEvents
      .filter((event) => event.type === 'controller_ready')
      .map((event) => Date.parse(event.timestamp))
      .filter(Number.isFinite)
      .sort((left, right) => left - right);
    const qrTime = qrTimes[0];
    const readyTime = qrTime === undefined ? undefined : readyTimes.find((time) => time >= qrTime);
    if (qrTime !== undefined && readyTime !== undefined) timeToFirstPlay.push(readyTime - qrTime);
  }

  const joinAttempts = events.filter((event) => event.type === 'join_started').length;
  const successfulJoins = events.filter((event) => event.type === 'join_succeeded').length;
  const matchStarts = events.filter((event) => event.type === 'match_started').length;
  const completedMatches = events.filter((event) => event.type === 'match_ended').length;
  const rematchClicks = events.filter((event) => event.type === 'rematch_clicked').length;
  const northStarSessions = [...eventsBySession.values()].filter((sessionEvents) => {
    const hasCompletedMatch = sessionEvents.some((event) => event.type === 'match_ended');
    const rematches = sessionEvents.filter((event) => event.type === 'rematch_clicked').length;
    return hasCompletedMatch && rematches >= 5;
  }).length;
  const sessionCount = eventsBySession.size;

  return {
    timeToFirstPlayMedianMs: median(timeToFirstPlay),
    joinSuccessRate: joinAttempts ? successfulJoins / joinAttempts : 0,
    matchCompletionRate: matchStarts ? completedMatches / matchStarts : 0,
    rematchesPerSession: sessionCount ? rematchClicks / sessionCount : 0,
    northStarRematchFiveRate: sessionCount ? northStarSessions / sessionCount : 0,
    totalRecordedSessions: sessionCount,
  };
}

function formatRate(rate: number): string {
  return `${(rate * 100).toFixed(1)}%`;
}

export function formatMetrics(metrics: TelemetryMetrics): string {
  const rows: Array<[string, string]> = [
    ['Metric', 'Value'],
    ['Time to first play median (ms)', String(metrics.timeToFirstPlayMedianMs)],
    ['Join success rate', formatRate(metrics.joinSuccessRate)],
    ['Match completion rate', formatRate(metrics.matchCompletionRate)],
    ['Rematches per session', metrics.rematchesPerSession.toFixed(2)],
    ['North-star rematch-five rate', formatRate(metrics.northStarRematchFiveRate)],
    ['Total recorded sessions', String(metrics.totalRecordedSessions)],
  ];
  return rows.map(([label, value]) => `${label.padEnd(34)} ${value}`).join('\n');
}

async function main(args: string[]): Promise<void> {
  const inputIndex = args.indexOf('--input');
  const inputPath = inputIndex >= 0 ? args[inputIndex + 1] : undefined;
  if (!inputPath || inputPath.startsWith('--')) {
    throw new Error('Usage: tsx scripts/metrics.ts --input <jsonl>');
  }

  const content = await readFile(path.resolve(inputPath), 'utf8');
  const events = content
    .split(/\r?\n/)
    .filter((line) => line.trim().length > 0)
    .map((line, index) => {
      try {
        return JSON.parse(line) as TelemetryEvent;
      } catch {
        throw new Error(`Invalid JSON on line ${index + 1}`);
      }
    });
  console.log(formatMetrics(computeMetrics(events)));
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  });
}
