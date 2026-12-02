import type { IncomingMessage } from 'node:http';

/** Parses `PULSE_ALLOWED_ORIGINS` (comma list) into normalised origins; invalid entries are ignored. */
export function parseAllowedOrigins(raw: string | undefined): Set<string> {
  const origins = new Set<string>();
  for (const entry of (raw ?? '').split(',')) {
    const trimmed = entry.trim();
    if (!trimmed) continue;
    try {
      origins.add(new URL(trimmed).origin);
    } catch {
      // A malformed entry can never match a browser Origin header, so skipping it is safe.
    }
  }
  return origins;
}

/**
 * Socket.IO `allowRequest` guard. Browsers always send Origin on cross-site requests, so a
 * page on another site cannot drive a phone's or host's socket. Requests without Origin come
 * from Node clients and tests, which are not a cross-site risk.
 */
export function createOriginGuard(allowedOrigins: ReadonlySet<string>) {
  return (req: IncomingMessage, callback: (err: string | null | undefined, success: boolean) => void) => {
    const origin = req.headers.origin;
    if (!origin) return callback(null, true);
    let parsed: URL;
    try {
      parsed = new URL(origin);
    } catch {
      return callback('Origin not allowed', false);
    }
    const allowed = parsed.host === req.headers.host || allowedOrigins.has(parsed.origin);
    callback(allowed ? null : 'Origin not allowed', allowed);
  };
}
