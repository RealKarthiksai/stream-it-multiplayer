import { readFile, rm } from 'node:fs/promises';
import { resolve } from 'node:path';
import express from 'express';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  isTelemetryEnabled,
  recordTelemetry,
  setTelemetryEnabled,
} from '../../apps/controller/src/utils/telemetry.js';
import type { TelemetryEvent } from '../../shared/telemetry/events.js';
import { TelemetryStore } from '../../server/telemetry/TelemetryStore.js';
import { createTelemetryRouter } from '../../server/telemetry/createTelemetryRouter.js';

class MemoryStorage implements Storage {
  private readonly values = new Map<string, string>();

  get length() {
    return this.values.size;
  }

  clear() {
    this.values.clear();
  }

  getItem(key: string) {
    return this.values.get(key) ?? null;
  }

  key(index: number) {
    return [...this.values.keys()][index] ?? null;
  }

  removeItem(key: string) {
    this.values.delete(key);
  }

  setItem(key: string, value: string) {
    this.values.set(key, value);
  }
}

describe('privacy-first telemetry', () => {
  let localStorage: MemoryStorage;
  let sessionStorage: MemoryStorage;

  beforeEach(() => {
    localStorage = new MemoryStorage();
    sessionStorage = new MemoryStorage();
    vi.stubGlobal('localStorage', localStorage);
    vi.stubGlobal('sessionStorage', sessionStorage);
    setTelemetryEnabled(true);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('does not record events after opt-out and removes previously pending events', () => {
    const fetchMock = vi.fn().mockResolvedValue({});
    vi.stubGlobal('window', {});
    vi.stubGlobal('fetch', fetchMock);
    recordTelemetry({ type: 'join_started' });
    setTelemetryEnabled(false);
    recordTelemetry({ type: 'join_started' });

    expect(isTelemetryEnabled()).toBe(false);
    expect(localStorage.getItem('pulse-arena:telemetry:events')).toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('does not throw when browser storage is unavailable', () => {
    const blockedStorage = {
      getItem() {
        throw new Error('Storage disabled');
      },
      setItem() {
        throw new Error('Storage disabled');
      },
      removeItem() {
        throw new Error('Storage disabled');
      },
    } as unknown as Storage;
    vi.stubGlobal('localStorage', blockedStorage);
    vi.stubGlobal('sessionStorage', blockedStorage);

    expect(() => recordTelemetry({ type: 'join_started' })).not.toThrow();
    expect(() => setTelemetryEnabled(false)).not.toThrow();
  });

  it('records only anonymous UUID identifiers and approved event fields', () => {
    const sharedSessionId = '00000000-0000-4000-8000-000000000003';
    recordTelemetry({ type: 'join_failed', reason: 'room_not_found' }, sharedSessionId);

    const records = JSON.parse(
      localStorage.getItem('pulse-arena:telemetry:events') ?? '[]'
    ) as Record<string, unknown>[];
    const record = records[0]!;
    expect(records).toHaveLength(1);
    expect(String(record.anonymousDeviceId)).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
    );
    expect(String(record.sessionId)).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
    );
    expect(record.sessionId).toBe(sharedSessionId);
    expect(record).toMatchObject({ type: 'join_failed', reason: 'room_not_found' });
    expect(Object.keys(record).sort()).toEqual(
      ['anonymousDeviceId', 'reason', 'sessionId', 'timestamp', 'type'].sort()
    );
  });

  it('requires failure reasons and match-end duration and player count in event types', () => {
    const joinFailure: TelemetryEvent = {
      type: 'join_failed',
      reason: 'room_full',
      anonymousDeviceId: '00000000-0000-4000-8000-000000000001',
      sessionId: '00000000-0000-4000-8000-000000000002',
      timestamp: '2026-12-02T10:00:00.000Z',
    };
    const matchEnd: TelemetryEvent = {
      type: 'match_ended',
      durationMs: 1200,
      playerCount: 2,
      anonymousDeviceId: joinFailure.anonymousDeviceId,
      sessionId: joinFailure.sessionId,
      timestamp: joinFailure.timestamp,
    };

    expect(joinFailure.reason).toBe('room_full');
    expect(matchEnd).toMatchObject({ durationMs: 1200, playerCount: 2 });
  });

  it('appends approved events as separate JSONL records', async () => {
    const filePath = resolve(process.cwd(), '.telemetry-store-test.jsonl');
    const event = {
      type: 'match_ended',
      durationMs: 1200,
      playerCount: 2,
      anonymousDeviceId: '00000000-0000-4000-8000-000000000001',
      sessionId: '00000000-0000-4000-8000-000000000002',
      timestamp: '2026-12-02T10:00:00.000Z',
      nickname: 'must-not-be-persisted',
      ip: '192.0.2.1',
    } as unknown as TelemetryEvent;
    const store = new TelemetryStore(filePath);
    const expected = {
      type: 'match_ended',
      durationMs: 1200,
      playerCount: 2,
      anonymousDeviceId: event.anonymousDeviceId,
      sessionId: event.sessionId,
      timestamp: event.timestamp,
    };

    try {
      await store.append(event);
      await store.append(event);
      // Writes are batched in memory, so the test flushes before reading.
      await store.flush();
      const lines = (await readFile(filePath, 'utf8')).trim().split(/\r?\n/);

      expect(lines).toHaveLength(2);
      expect(lines.map((line) => JSON.parse(line))).toEqual([expected, expected]);
    } finally {
      await store.close();
      await rm(filePath, { force: true });
    }
  });

  it('collects consented events in the local server JSONL store', async () => {
    const dataDir = resolve(process.cwd(), '.telemetry-api-test-data');
    const store = new TelemetryStore(resolve(dataDir, 'telemetry', 'events.jsonl'));
    const app = express();
    app.use(express.json());
    app.use(createTelemetryRouter(store));
    const server = app.listen(0, '127.0.0.1');

    try {
      await new Promise<void>((resolveListening, reject) => {
        server.once('listening', resolveListening);
        server.once('error', reject);
      });
      const address = server.address();
      if (!address || typeof address === 'string') throw new Error('Server did not bind');
      const response = await fetch(`http://127.0.0.1:${address.port}/api/telemetry`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          type: 'join_failed',
          reason: 'room_full',
          anonymousDeviceId: '00000000-0000-4000-8000-000000000001',
          sessionId: '00000000-0000-4000-8000-000000000002',
          timestamp: '2026-12-02T10:00:00.000Z',
          name: 'must-not-be-persisted',
        }),
      });

      expect(response.status).toBe(202);
      // The router accepts the event, then the store writes it on its next batch.
      await store.flush();
      const contents = await readFile(resolve(dataDir, 'telemetry', 'events.jsonl'), 'utf8');
      expect(JSON.parse(contents)).toEqual({
        type: 'join_failed',
        reason: 'room_full',
        anonymousDeviceId: '00000000-0000-4000-8000-000000000001',
        sessionId: '00000000-0000-4000-8000-000000000002',
        timestamp: '2026-12-02T10:00:00.000Z',
      });
    } finally {
      await new Promise<void>((resolveClose, reject) =>
        server.close((error) => (error ? reject(error) : resolveClose()))
      );
      await store.close();
      await rm(dataDir, { recursive: true, force: true });
    }
  });
});
