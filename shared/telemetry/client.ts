import type { TelemetryEvent, TelemetryEventInput } from './events.js';
import { sanitizeTelemetryEvent } from './events.js';

const ENABLED_KEY = 'pulse-arena:telemetry:enabled';
const DEVICE_ID_KEY = 'pulse-arena:telemetry:anonymous-device-id';
const SESSION_ID_KEY = 'pulse-arena:telemetry:session-id';
const EVENTS_KEY = 'pulse-arena:telemetry:events';

let memoryEnabled = true;
let memoryDeviceId: string | null = null;
let memorySessionId: string | null = null;

function getStorage(name: 'localStorage' | 'sessionStorage'): Storage | null {
  try {
    return globalThis[name] ?? null;
  } catch {
    return null;
  }
}

function createUuid(): string {
  const cryptoApi = globalThis.crypto;
  if (cryptoApi?.randomUUID) return cryptoApi.randomUUID();

  const bytes = new Uint8Array(16);
  if (cryptoApi?.getRandomValues) cryptoApi.getRandomValues(bytes);
  else bytes.forEach((_, index) => (bytes[index] = Math.floor(Math.random() * 256)));
  bytes[6] = (bytes[6]! & 0x0f) | 0x40;
  bytes[8] = (bytes[8]! & 0x3f) | 0x80;
  const hex = [...bytes].map((byte) => byte.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

function getOrCreateId(
  storageName: 'localStorage' | 'sessionStorage',
  key: string,
  memoryValue: 'device' | 'session'
): string {
  const storage = getStorage(storageName);
  try {
    const stored = storage?.getItem(key);
    if (stored) return stored;
  } catch {
    // Continue with the in-memory fallback when storage is unavailable.
  }

  const existing = memoryValue === 'device' ? memoryDeviceId : memorySessionId;
  if (existing) return existing;

  const created = createUuid();
  try {
    storage?.setItem(key, created);
  } catch {
    // Storage may be disabled by the browser or privacy settings.
  }
  if (memoryValue === 'device') memoryDeviceId = created;
  else memorySessionId = created;
  return created;
}

export function isTelemetryEnabled(): boolean {
  const storage = getStorage('localStorage');
  try {
    return storage?.getItem(ENABLED_KEY) !== 'false' && memoryEnabled;
  } catch {
    return memoryEnabled;
  }
}

export function setTelemetryEnabled(enabled: boolean): void {
  memoryEnabled = enabled;
  const local = getStorage('localStorage');
  try {
    local?.setItem(ENABLED_KEY, String(enabled));
  } catch {
    // Telemetry remains local-only if browser storage is unavailable.
  }

  if (!enabled) {
    try {
      local?.removeItem(EVENTS_KEY);
      local?.removeItem(DEVICE_ID_KEY);
      getStorage('sessionStorage')?.removeItem(SESSION_ID_KEY);
    } catch {
      // The opt-out still applies for this page session.
    }
    memoryDeviceId = null;
    memorySessionId = null;
  }
}

function createEvent(
  input: TelemetryEventInput,
  identity: Pick<TelemetryEvent, 'anonymousDeviceId' | 'sessionId' | 'timestamp'>
): TelemetryEvent {
  switch (input.type) {
    case 'join_failed':
      return { ...identity, type: input.type, reason: input.reason };
    case 'match_ended':
      return {
        ...identity,
        type: input.type,
        durationMs: input.durationMs,
        playerCount: input.playerCount,
      };
    default:
      return { ...identity, type: input.type };
  }
}

export function recordTelemetry(input: TelemetryEventInput, sharedSessionId?: string): void {
  if (!isTelemetryEnabled()) return;

  const validSessionId =
    typeof sharedSessionId === 'string' &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
      sharedSessionId
    );
  const event = createEvent(input, {
    anonymousDeviceId: getOrCreateId('localStorage', DEVICE_ID_KEY, 'device'),
    sessionId: validSessionId
      ? sharedSessionId
      : getOrCreateId('sessionStorage', SESSION_ID_KEY, 'session'),
    timestamp: new Date().toISOString(),
  });
  const safeEvent = sanitizeTelemetryEvent(event);
  const storage = getStorage('localStorage');
  if (!storage) return;

  try {
    const stored = storage.getItem(EVENTS_KEY);
    const parsed: unknown = stored ? JSON.parse(stored) : [];
    const events = Array.isArray(parsed)
      ? parsed.flatMap((entry) => {
          try {
            return [sanitizeTelemetryEvent(entry)];
          } catch {
            return [];
          }
        })
      : [];
    storage.setItem(EVENTS_KEY, JSON.stringify([...events, safeEvent]));
  } catch {
    // Do not disrupt gameplay when local telemetry storage is unavailable.
  }

  if (typeof window !== 'undefined' && typeof fetch === 'function') {
    void fetch('/api/telemetry', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(safeEvent),
      keepalive: safeEvent.type === 'session_ended',
    }).catch(() => {
      // The local copy remains available if the host server is offline.
    });
  }
}
