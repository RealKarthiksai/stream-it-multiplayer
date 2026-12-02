import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { TelemetryEvent } from '../../shared/telemetry/events.js';
import { computeMetrics } from '../../scripts/metrics.js';

describe('telemetry metrics', () => {
  it('computes all six metrics from the sample event log', async () => {
    const contents = await readFile(
      resolve(process.cwd(), 'tests/fixtures/telemetry-sample.jsonl'),
      'utf8'
    );
    const events = contents
      .trim()
      .split(/\r?\n/)
      .map((line) => JSON.parse(line) as TelemetryEvent);

    expect(computeMetrics(events)).toEqual({
      timeToFirstPlayMedianMs: 6000,
      joinSuccessRate: 0.5,
      matchCompletionRate: 0.5,
      rematchesPerSession: 2.5,
      northStarRematchFiveRate: 0.5,
      totalRecordedSessions: 2,
    });
  });

  it('returns zero-valued rates when the log has no denominator events', () => {
    expect(computeMetrics([])).toEqual({
      timeToFirstPlayMedianMs: 0,
      joinSuccessRate: 0,
      matchCompletionRate: 0,
      rematchesPerSession: 0,
      northStarRematchFiveRate: 0,
      totalRecordedSessions: 0,
    });
  });
});
