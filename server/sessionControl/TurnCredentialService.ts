import crypto from 'node:crypto';
import type { IceServerConfig } from '../../shared/relay/protocol.js';

export type TurnCredentialErrorCode = 'TURN_SECRET_MISSING';

export class TurnCredentialError extends Error {
  readonly code: TurnCredentialErrorCode;

  constructor(code: TurnCredentialErrorCode, message: string) {
    super(message);
    this.name = 'TurnCredentialError';
    this.code = code;
  }
}

export interface IssueCredentialInput {
  sessionId: string;
  deviceId: string;
}

export interface IssuedIceCredentials {
  iceServers: IceServerConfig[];
  ttlSeconds: number;
  expiresAt: number | null;
  devMode: boolean;
  turnConfigured: boolean;
  warning?: string;
}

const DEFAULT_TURN_TTL_SECONDS = 300;

function parseUrlList(raw: string | undefined): string[] {
  if (!raw) return [];
  return raw
    .split(/[,\s]+/)
    .map((url) => url.trim())
    .filter((url) => url.length > 0);
}

/**
 * Issues ICE server credentials for a session. With TURN configured it mints
 * ephemeral coturn REST credentials (time-limited HMAC-SHA1). Without TURN it
 * falls back to STUN-only and reports whether this is a dev-mode setup.
 */
export class TurnCredentialService {
  constructor(private readonly env: NodeJS.ProcessEnv = process.env) {}

  issueCredentials({ sessionId, deviceId }: IssueCredentialInput): IssuedIceCredentials {
    const turnUrls = parseUrlList(this.env.PULSE_TURN_URLS);
    const stunUrls = parseUrlList(this.env.PULSE_STUN_URLS);
    const sharedSecret = this.env.PULSE_TURN_SHARED_SECRET?.trim() ?? '';

    const parsedTtl = Number.parseInt(this.env.PULSE_TURN_TTL_SECONDS ?? '', 10);
    const ttlSeconds =
      Number.isFinite(parsedTtl) && parsedTtl > 0 ? parsedTtl : DEFAULT_TURN_TTL_SECONDS;

    if (turnUrls.length > 0 && sharedSecret.length === 0) {
      throw new TurnCredentialError(
        'TURN_SECRET_MISSING',
        'PULSE_TURN_SHARED_SECRET is required to issue ephemeral coturn REST credentials; static client secrets are disabled.'
      );
    }

    const stunServers: IceServerConfig[] = stunUrls.map((url) => ({ urls: url }));

    if (turnUrls.length > 0) {
      const expiresAt = Math.floor(Date.now() / 1000) + ttlSeconds;
      const username = `${expiresAt}:${sessionId}:${deviceId}`;
      const credential = crypto.createHmac('sha1', sharedSecret).update(username).digest('base64');
      const turnServers: IceServerConfig[] = turnUrls.map((url) => ({
        urls: url,
        username,
        credential,
      }));
      return {
        iceServers: [...stunServers, ...turnServers],
        ttlSeconds,
        expiresAt,
        devMode: false,
        turnConfigured: true,
      };
    }

    const devMode =
      this.env.PULSE_ICE_DEV_MODE === '1' || (this.env.NODE_ENV ?? '') !== 'production';

    if (devMode) {
      return {
        iceServers: stunServers,
        ttlSeconds,
        expiresAt: null,
        devMode: true,
        turnConfigured: false,
        warning:
          'ICE dev mode is active: STUN-only on localhost does not validate internet relay connectivity.',
      };
    }

    return {
      iceServers: stunServers,
      ttlSeconds,
      expiresAt: null,
      devMode: false,
      turnConfigured: false,
    };
  }
}
