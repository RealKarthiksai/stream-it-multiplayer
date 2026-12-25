import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  formatSessionPairingError,
  getPairingCodeFromSearch,
  getRoomCodeFromPath,
  getSessionIdFromPath,
  isSessionControllerRoute,
} from '../../apps/controller/src/hooks/useControllerSocket.js';
import { LaptopHostAdapter } from '../../apps/host/src/display/LaptopHostAdapter.js';

describe('controller pairing route & error helpers', () => {
  it('parses /join/:roomCode, /controller/:sessionId, and ?code= query params', () => {
    expect(getRoomCodeFromPath('/join/ab23cd')).toBe('AB23CD');
    expect(getRoomCodeFromPath('/controller/sess-1')).toBe('');

    expect(getSessionIdFromPath('/controller')).toBe('');
    expect(getSessionIdFromPath('/controller/sess_abc-123')).toBe('sess_abc-123');
    expect(getSessionIdFromPath('/controller/sess%20encoded')).toBe('sess encoded');
    expect(getSessionIdFromPath('/join/ABC234')).toBe('');

    expect(getPairingCodeFromSearch('?code=k7m9p2')).toBe('K7M9P2');
    expect(getPairingCodeFromSearch('?foo=1&code=%20ab23cd%20')).toBe('AB23CD');
    expect(getPairingCodeFromSearch('')).toBe('');

    expect(isSessionControllerRoute('/controller', '')).toBe(true);
    expect(isSessionControllerRoute('/controller/sess-1', '?code=K7M9P2')).toBe(true);
    expect(isSessionControllerRoute('/join/ABC234', '?code=K7M9P2')).toBe(true);
    expect(isSessionControllerRoute('/join/ABC234', '')).toBe(false);
    expect(isSessionControllerRoute('/', '')).toBe(false);
  });

  it('maps expired, locked, revoked, and closed pairing codes to actionable messages', () => {
    expect(formatSessionPairingError('PAIRING_EXPIRED')).toMatch(/expired/i);
    expect(formatSessionPairingError('PAIRING_LOCKED')).toMatch(/locked/i);
    expect(formatSessionPairingError('TOKEN_REVOKED')).toMatch(/revoked/i);
    expect(formatSessionPairingError('TOKEN_EXPIRED')).toMatch(/expired/i);
    expect(formatSessionPairingError('SESSION_CLOSED')).toMatch(/closed/i);
    expect(formatSessionPairingError('SESSION_EXPIRED')).toMatch(/expired/i);
    expect(formatSessionPairingError('PAIRING_INVALID')).toMatch(/invalid pairing code/i);
    expect(formatSessionPairingError(undefined, 'Custom failure')).toBe('Custom failure');
  });
});

describe('LaptopHostAdapter session pairing & participant control', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('exposes pairingCode, sessionId, hostToken, fetchParticipants, and revokeDevice', async () => {
    const mockTrack = {
      kind: 'video',
      stop: vi.fn(),
      addEventListener: vi.fn(),
      applyConstraints: vi.fn().mockResolvedValue(undefined),
    };
    const mockCanvas = {
      captureStream: vi.fn(() => ({
        getTracks: () => [mockTrack],
        getVideoTracks: () => [mockTrack],
      })),
    } as unknown as HTMLCanvasElement;

    class FakePeerConnection {
      iceConnectionState: RTCIceConnectionState = 'new';
      connectionState: RTCPeerConnectionState = 'new';
      onicecandidate: ((ev: { candidate: RTCIceCandidate | null }) => void) | null = null;
      ontrack: ((ev: unknown) => void) | null = null;
      onconnectionstatechange: (() => void) | null = null;
      addTrack = vi.fn(() => ({ track: mockTrack }));
      getTransceivers = vi.fn(() => []);
      getSenders = vi.fn(() => []);
      close = vi.fn();
    }
    vi.stubGlobal('RTCPeerConnection', FakePeerConnection);
    vi.stubGlobal('RTCRtpSender', { getCapabilities: undefined });

    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (url.endsWith('/api/sessions') && init?.method === 'POST') {
        return new Response(
          JSON.stringify({
            ok: true,
            sessionId: 'sess-phase3',
            hostDeviceId: 'dev-host-1',
            hostToken: 'host-secret-token',
            pairingCode: 'K7M9P2',
            pairingExpiresAt: 1_900_000_000_000,
          }),
          { status: 201 }
        );
      }
      if (url.endsWith('/api/sessions/sess-phase3/tokens')) {
        return new Response(
          JSON.stringify({
            ok: true,
            deviceId: 'dev-disp-1',
            joinToken: 'disp-join-token',
            expiresAt: 1_900_000_000_000,
          }),
          { status: 201 }
        );
      }
      if (url.endsWith('/api/sessions/sess-phase3/turn-credentials')) {
        return new Response(JSON.stringify({ ok: true, iceServers: [] }), { status: 200 });
      }
      if (url.endsWith('/api/sessions/sess-phase3') && (!init?.method || init.method === 'GET')) {
        return new Response(
          JSON.stringify({
            ok: true,
            session: {
              sessionId: 'sess-phase3',
              pairingExpiresAt: 1_900_000_000_000,
              devices: [
                {
                  deviceId: 'dev-host-1',
                  role: 'host',
                  deviceLabel: 'Laptop Host',
                  connected: true,
                  socketId: 'sock-1',
                  joinedAt: 100,
                  lastSeenAt: 200,
                },
                {
                  deviceId: 'dev-ctrl-1',
                  role: 'controller',
                  deviceLabel: 'Alex Phone',
                  connected: true,
                  socketId: 'sock-2',
                  joinedAt: 150,
                  lastSeenAt: 210,
                },
              ],
            },
          }),
          { status: 200 }
        );
      }
      if (url.endsWith('/api/sessions/sess-phase3/revoke') && init?.method === 'POST') {
        return new Response(JSON.stringify({ ok: true, deviceId: 'dev-ctrl-1' }), { status: 200 });
      }
      if (url.endsWith('/api/sessions/sess-phase3/close') && init?.method === 'POST') {
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      }
      return new Response(JSON.stringify({ ok: false, error: `Unexpected ${url}` }), { status: 404 });
    });
    vi.stubGlobal('fetch', fetchMock);

    const adapter = new LaptopHostAdapter();
    const snapshot = await adapter.start({
      canvas: mockCanvas,
      gameId: 'mega-arena',
      qualityProfile: 'balanced',
      baseUrl: 'http://127.0.0.1:3000',
    });

    expect(snapshot.sessionId).toBe('sess-phase3');
    expect(snapshot.hostDeviceId).toBe('dev-host-1');
    expect(snapshot.pairingCode).toBe('K7M9P2');
    expect(adapter.getSessionId()).toBe('sess-phase3');
    expect(adapter.getHostToken()).toBe('host-secret-token');
    expect(adapter.getPairingCode()).toBe('K7M9P2');

    const participants = await adapter.fetchParticipants();
    expect(participants).toHaveLength(2);
    expect(participants[1]).toMatchObject({
      deviceId: 'dev-ctrl-1',
      role: 'controller',
      deviceLabel: 'Alex Phone',
      connected: true,
    });

    await adapter.revokeDevice('dev-ctrl-1');
    const revokeCall = fetchMock.mock.calls.find(([u]) =>
      String(u).endsWith('/api/sessions/sess-phase3/revoke')
    );
    expect(revokeCall).toBeTruthy();
    expect(revokeCall?.[1]?.headers).toMatchObject({
      Authorization: 'Bearer host-secret-token',
    });
    expect(revokeCall?.[1]?.body).toBe(JSON.stringify({ deviceId: 'dev-ctrl-1' }));

    await adapter.stop();
    expect(adapter.getPairingCode()).toBeNull();
    expect(adapter.getHostToken()).toBeNull();
  });
});
