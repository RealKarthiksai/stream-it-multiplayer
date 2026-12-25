import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import QRCode from 'qrcode';
import { CaptureError } from '../display/captureAdapter.js';
import {
  LaptopHostAdapter,
  type LaptopHostSnapshot,
  type LaptopHostState,
  type SessionParticipant,
} from '../display/LaptopHostAdapter.js';
import {
  QUALITY_PROFILES,
  type QualityProfileId,
  type RtcDiagnosticsSnapshot,
} from '../display/qualityProfiles.js';

export type TvAdapterStatus =
  | 'idle'
  | 'capturing'
  | 'waiting-display'
  | 'connecting'
  | 'connected'
  | 'reconnecting'
  | 'error';

export interface TvDisplayPanelProps {
  gameId: string;
  getCanvas: () => HTMLCanvasElement | null;
  roomCode?: string | null;
  onClose?: () => void;
}

interface CastFrameworkWindow {
  cast?: {
    framework?: {
      CastContext?: {
        getInstance(): {
          setOptions(options: { receiverApplicationId: string; autoJoinPolicy?: string }): void;
          requestSession(): Promise<void>;
        };
      };
      AutoJoinPolicy?: { ORIGIN_SCOPED?: string };
    };
  };
}

let sharedAdapter: LaptopHostAdapter | null = null;
let sharedHasConnected = false;

function getSharedAdapter(): LaptopHostAdapter {
  if (!sharedAdapter) {
    sharedAdapter = new LaptopHostAdapter();
  }
  return sharedAdapter;
}

function mapAdapterStatus(state: LaptopHostState, hasConnectedBefore: boolean): TvAdapterStatus {
  switch (state) {
    case 'idle':
    case 'stopped':
      return 'idle';
    case 'starting':
      return 'capturing';
    case 'waiting-for-display':
      return 'waiting-display';
    case 'connecting':
      return hasConnectedBefore ? 'reconnecting' : 'connecting';
    case 'streaming':
      return 'connected';
    case 'error':
      return 'error';
  }
}

function formatKbps(bps: number): string {
  if (!Number.isFinite(bps) || bps <= 0) return '0 kbps';
  return `${Math.round(bps / 1000)} kbps`;
}

function buildDisplayUrl(sessionId: string, token: string): string {
  const origin = typeof window !== 'undefined' ? window.location.origin : '';
  return `${origin}/display/${encodeURIComponent(sessionId)}#token=${encodeURIComponent(token)}`;
}

function buildHdmiUrl(roomCode?: string | null): string {
  const base = '/display/hdmi';
  if (!roomCode) return base;
  return `${base}?room=${encodeURIComponent(roomCode)}`;
}

export function TvDisplayPanel({
  gameId,
  getCanvas,
  roomCode,
  onClose,
}: TvDisplayPanelProps) {
  const adapter = getSharedAdapter();
  const [snapshot, setSnapshot] = useState<LaptopHostSnapshot>(() => adapter.getState());
  const [diagnostics, setDiagnostics] = useState<RtcDiagnosticsSnapshot | null>(() =>
    adapter.getDiagnostics()
  );
  const [hasConnectedBefore, setHasConnectedBefore] = useState<boolean>(sharedHasConnected);
  const [qualityProfile, setQualityProfile] = useState<QualityProfileId>(
    () => adapter.getState().qualityProfile
  );
  const [localError, setLocalError] = useState<{ code: string; message: string } | null>(null);
  const [copiedUrl, setCopiedUrl] = useState(false);
  const [copiedPairingUrl, setCopiedPairingUrl] = useState(false);
  const [pairingQrDataUrl, setPairingQrDataUrl] = useState<string | null>(null);
  const [participants, setParticipants] = useState<SessionParticipant[]>([]);
  const [participantsError, setParticipantsError] = useState<string | null>(null);
  const [revokingDeviceId, setRevokingDeviceId] = useState<string | null>(null);
  const [hdmiBlockedUrl, setHdmiBlockedUrl] = useState<string | null>(null);
  const [castNotice, setCastNotice] = useState<string | null>(null);

  const copyTimerRef = useRef<number | null>(null);
  const pairingCopyTimerRef = useRef<number | null>(null);

  useEffect(() => {
    const unsubscribe = adapter.subscribe((next) => {
      setSnapshot(next);
      setDiagnostics(adapter.getDiagnostics());
      if (next.state === 'streaming') {
        sharedHasConnected = true;
        setHasConnectedBefore(true);
      } else if (next.state === 'idle' || next.state === 'stopped') {
        sharedHasConnected = false;
        setHasConnectedBefore(false);
      }
    });
    return () => {
      unsubscribe();
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
      if (pairingCopyTimerRef.current !== null) {
        window.clearTimeout(pairingCopyTimerRef.current);
      }
    };
  }, [adapter]);

  const isAdapterActive =
    snapshot.state === 'starting' ||
    snapshot.state === 'waiting-for-display' ||
    snapshot.state === 'connecting' ||
    snapshot.state === 'streaming';

  const displayStatus: TvAdapterStatus = localError
    ? 'error'
    : mapAdapterStatus(snapshot.state, hasConnectedBefore);

  const displayToken = adapter.getDisplayToken();
  const shareUrl = useMemo(() => {
    if (!snapshot.sessionId || !displayToken) return null;
    return buildDisplayUrl(snapshot.sessionId, displayToken);
  }, [snapshot.sessionId, displayToken]);

  const controllerPairingUrl = useMemo(() => {
    if (!isAdapterActive || !snapshot.sessionId || !snapshot.pairingCode) return null;
    const origin = typeof window !== 'undefined' ? window.location.origin : '';
    return `${origin}/controller/${encodeURIComponent(snapshot.sessionId)}?code=${encodeURIComponent(snapshot.pairingCode)}`;
  }, [isAdapterActive, snapshot.pairingCode, snapshot.sessionId]);

  useEffect(() => {
    if (!controllerPairingUrl) {
      setPairingQrDataUrl(null);
      return;
    }
    let cancelled = false;
    void QRCode.toDataURL(controllerPairingUrl, {
      width: 220,
      margin: 2,
      errorCorrectionLevel: 'M',
      color: { dark: '#090D18', light: '#FFFFFF' },
    })
      .then((dataUrl) => {
        if (!cancelled) setPairingQrDataUrl(dataUrl);
      })
      .catch(() => {
        if (!cancelled) setPairingQrDataUrl(null);
      });
    return () => {
      cancelled = true;
    };
  }, [controllerPairingUrl]);

  const refreshParticipants = useCallback(async () => {
    if (!isAdapterActive || !snapshot.sessionId) {
      setParticipants([]);
      setParticipantsError(null);
      return;
    }
    try {
      const devices = await adapter.fetchParticipants();
      setParticipants(devices);
      setParticipantsError(null);
    } catch (err) {
      setParticipantsError(err instanceof Error ? err.message : 'Unable to load participants');
    }
  }, [adapter, isAdapterActive, snapshot.sessionId]);

  useEffect(() => {
    if (!isAdapterActive || !snapshot.sessionId) {
      setParticipants([]);
      setParticipantsError(null);
      return;
    }
    void refreshParticipants();
    const unsubscribePeers = adapter.subscribePeerEvents(() => {
      void refreshParticipants();
    });
    const poll = window.setInterval(() => {
      void refreshParticipants();
    }, 3000);
    return () => {
      unsubscribePeers();
      window.clearInterval(poll);
    };
  }, [adapter, isAdapterActive, refreshParticipants, snapshot.sessionId]);

  const effectiveErrorCode = localError?.code ?? snapshot.errorCode;
  const effectiveErrorMessage = localError?.message ?? snapshot.error;

  const showFallbackButton =
    effectiveErrorCode === 'NO_CANVAS' ||
    effectiveErrorCode === 'CAPTURE_TAINTED' ||
    effectiveErrorCode === 'CAPTURE_UNSUPPORTED' ||
    effectiveErrorCode === 'PERMISSION_DENIED' ||
    displayStatus === 'error';

  const castAppId = import.meta.env.VITE_CAST_APP_ID?.trim() || '';
  const castFramework =
    typeof window !== 'undefined'
      ? (window as unknown as CastFrameworkWindow).cast?.framework
      : undefined;
  const isCastAvailable = Boolean(castFramework && castAppId);

  const handleSelectProfile = useCallback(
    (nextProfile: QualityProfileId) => {
      setQualityProfile(nextProfile);
      if (isAdapterActive) {
        adapter.setQualityProfile(nextProfile);
      }
    },
    [adapter, isAdapterActive]
  );

  const startWebRtc = useCallback(
    async (useDisplayFallback: boolean) => {
      setLocalError(null);
      setCopiedUrl(false);

      if (!useDisplayFallback) {
        const canvas = getCanvas();
        if (!canvas) {
          setLocalError({
            code: 'NO_CANVAS',
            message:
              'No active game canvas was found. Start a match in the arena first, or use Screen/Window Capture (Fallback) below.',
          });
          return;
        }
        try {
          await adapter.start({
            canvas,
            gameId,
            qualityProfile,
          });
        } catch (err) {
          const code =
            err instanceof CaptureError
              ? err.code
              : err instanceof Error && 'code' in err && typeof err.code === 'string'
                ? err.code
                : 'START_FAILED';
          const message =
            code === 'CAPTURE_TAINTED'
              ? 'The game canvas is tainted by cross-origin content and cannot be captured directly. Use Screen/Window Capture (Fallback) instead.'
              : code === 'CAPTURE_UNSUPPORTED'
                ? 'Direct canvas capture is not supported in this browser. Try Screen/Window Capture (Fallback) or HDMI mode.'
                : err instanceof Error
                  ? err.message
                  : 'Failed to start WebRTC TV stream.';
          setLocalError({ code, message });
        }
        return;
      }

      try {
        await adapter.start({
          useDisplayFallback: true,
          gameId,
          qualityProfile,
        });
      } catch (err) {
        const code =
          err instanceof CaptureError
            ? err.code
            : err instanceof Error && 'code' in err && typeof err.code === 'string'
              ? err.code
              : 'START_FAILED';
        const message =
          code === 'PERMISSION_DENIED'
            ? 'Screen/window capture permission was denied or cancelled. Your game is still running normally — click Use Screen/Window Capture (Fallback) to try again, or switch to HDMI mode.'
            : err instanceof Error
              ? err.message
              : 'Failed to start screen/window capture.';
        setLocalError({ code, message });
      }
    },
    [adapter, gameId, getCanvas, qualityProfile]
  );

  const handleStopCasting = useCallback(async () => {
    setLocalError(null);
    setCopiedUrl(false);
    sharedHasConnected = false;
    setHasConnectedBefore(false);
    await adapter.stop();
  }, [adapter]);

  const handleCopyShareUrl = useCallback(async () => {
    if (!shareUrl) return;
    try {
      await navigator.clipboard.writeText(shareUrl);
      setCopiedUrl(true);
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
      copyTimerRef.current = window.setTimeout(() => setCopiedUrl(false), 1800);
    } catch {
      setLocalError({
        code: 'CLIPBOARD_FAILED',
        message: 'Could not copy automatically. Select and copy the display URL manually.',
      });
    }
  }, [shareUrl]);

  const handleOpenShareUrl = useCallback(() => {
    if (!shareUrl) return;
    window.open(shareUrl, '_blank', 'noopener,noreferrer');
  }, [shareUrl]);

  const handleCopyPairingUrl = useCallback(async () => {
    if (!controllerPairingUrl) return;
    try {
      await navigator.clipboard.writeText(controllerPairingUrl);
      setCopiedPairingUrl(true);
      if (pairingCopyTimerRef.current !== null) window.clearTimeout(pairingCopyTimerRef.current);
      pairingCopyTimerRef.current = window.setTimeout(() => setCopiedPairingUrl(false), 1800);
    } catch {
      setParticipantsError('Could not copy pairing link automatically.');
    }
  }, [controllerPairingUrl]);

  const handleRevokeDevice = useCallback(
    async (deviceId: string) => {
      setRevokingDeviceId(deviceId);
      setParticipantsError(null);
      try {
        await adapter.revokeDevice(deviceId);
        await refreshParticipants();
      } catch (err) {
        setParticipantsError(err instanceof Error ? err.message : 'Failed to revoke device');
      } finally {
        setRevokingDeviceId(null);
      }
    },
    [adapter, refreshParticipants]
  );

  const handleLaunchHdmi = useCallback(() => {
    setHdmiBlockedUrl(null);
    const url = buildHdmiUrl(roomCode);
    const win = window.open(url, 'pulse-arena-hdmi-display', 'noopener,noreferrer');
    if (!win) {
      setHdmiBlockedUrl(url);
    }
  }, [roomCode]);

  const handleStartCast = useCallback(async () => {
    setCastNotice(null);
    if (!castFramework?.CastContext || !castAppId) return;
    try {
      const ctx = castFramework.CastContext.getInstance();
      ctx.setOptions({
        receiverApplicationId: castAppId,
        autoJoinPolicy: castFramework.AutoJoinPolicy?.ORIGIN_SCOPED,
      });
      await ctx.requestSession();
      setCastNotice('Cast session requested. Ensure your HTTPS Custom Web Receiver is reachable.');
    } catch (err) {
      setCastNotice(
        err instanceof Error ? err.message : 'Google Cast session request was cancelled or failed.'
      );
    }
  }, [castAppId, castFramework]);

  return (
    <div
      className="tv-modal-backdrop"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label="TV Display Controls"
      data-testid="tv-display-panel"
    >
      <div className="tv-modal-card" onClick={(e) => e.stopPropagation()}>
        <header className="tv-modal-head">
          <div>
            <div className="tv-modal-kicker">
              EXTERNAL OUTPUT // {roomCode ? `ROOM ${roomCode}` : gameId.toUpperCase()}
            </div>
            <h2 className="tv-modal-title">TV DISPLAY</h2>
          </div>
          {onClose && (
            <button
              type="button"
              className="pa-btn pa-btn-glass pa-btn-xs"
              onClick={onClose}
              data-testid="tv-close-btn"
            >
              CLOSE
            </button>
          )}
        </header>

        {/* SECTION 1: WebRTC TV Mode */}
        <section className="tv-section" aria-label="WebRTC TV Mode">
          <div className="tv-section-head">
            <div>
              <h3>WEBRTC TV MODE</h3>
              <p className="tv-section-sub">
                Stream the live arena directly to a TV browser over WebRTC.
              </p>
            </div>
            <span
              className={`tv-status-pill status-${displayStatus}`}
              data-testid="tv-adapter-status"
            >
              {displayStatus}
            </span>
          </div>

          <div className="tv-profile-block">
            <div className="tv-label-row">
              <span className="tv-field-label">QUALITY PROFILE</span>
              <span className="tv-profile-hint">
                initial test profiles; benchmark on target hardware
              </span>
            </div>
            <div className="tv-profile-grid" role="radiogroup" aria-label="Streaming quality profile">
              {(['low', 'balanced', 'high'] as const).map((id) => {
                const profile = QUALITY_PROFILES[id];
                const selected = qualityProfile === id;
                return (
                  <button
                    key={id}
                    type="button"
                    role="radio"
                    aria-checked={selected}
                    className={`tv-profile-btn ${selected ? 'selected' : ''}`}
                    onClick={() => handleSelectProfile(id)}
                    data-testid={`tv-profile-${id}`}
                  >
                    <strong>{id.toUpperCase()}</strong>
                    <span>{profile.label}</span>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="tv-action-row">
            <button
              type="button"
              className="pa-btn pa-btn-ceramic"
              disabled={isAdapterActive}
              onClick={() => void startWebRtc(false)}
              data-testid="tv-send-webrtc-btn"
            >
              Send to TV (WebRTC)
            </button>

            {showFallbackButton && (
              <button
                type="button"
                className="pa-btn pa-btn-aqua"
                disabled={isAdapterActive}
                onClick={() => void startWebRtc(true)}
                data-testid="tv-fallback-capture-btn"
              >
                Use Screen/Window Capture (Fallback)
              </button>
            )}

            {isAdapterActive && (
              <button
                type="button"
                className="pa-btn pa-btn-tangerine"
                onClick={() => void handleStopCasting()}
                data-testid="tv-stop-casting-btn"
              >
                Stop Casting
              </button>
            )}
          </div>

          {effectiveErrorMessage && (
            <div
              className="tv-alert tv-alert-error"
              role="alert"
              data-testid="tv-webrtc-error"
            >
              <strong>{effectiveErrorCode ?? 'CAPTURE_ERROR'}:</strong> {effectiveErrorMessage}
            </div>
          )}

          {shareUrl && (
            <div className="tv-share-box" data-testid="tv-share-box">
              <div className="tv-field-label">TV RECEIVER URL (/display/:sessionId#token=...)</div>
              <div className="tv-share-row">
                <input
                  type="text"
                  readOnly
                  value={shareUrl}
                  aria-label="Shareable TV display URL"
                  className="pa-input tv-share-input"
                  data-testid="tv-share-url"
                  onFocus={(e) => e.currentTarget.select()}
                />
                <button
                  type="button"
                  className="pa-btn pa-btn-glass pa-btn-xs"
                  onClick={() => void handleCopyShareUrl()}
                  data-testid="tv-copy-url-btn"
                >
                  {copiedUrl ? 'COPIED ✓' : 'Copy'}
                </button>
                <button
                  type="button"
                  className="pa-btn pa-btn-aqua pa-btn-xs"
                  onClick={handleOpenShareUrl}
                  data-testid="tv-open-url-btn"
                >
                  Open
                </button>
              </div>
            </div>
          )}

          {(diagnostics || isAdapterActive) && (
            <div className="tv-diagnostics" data-testid="tv-diagnostics">
              <div className="tv-label-row">
                <span className="tv-field-label">LIVE WEBRTC DIAGNOSTICS</span>
                <span className="tv-diag-conn">
                  {diagnostics ? `${diagnostics.connectionState} / ICE ${diagnostics.iceConnectionState}` : 'Waiting for stats…'}
                </span>
              </div>
              <dl className="tv-diag-grid">
                <div>
                  <dt>rttMs</dt>
                  <dd>{diagnostics ? `${diagnostics.rttMs.toFixed(1)} ms` : '—'}</dd>
                </div>
                <div>
                  <dt>availableOutgoingBitrateBps</dt>
                  <dd>{diagnostics ? formatKbps(diagnostics.availableOutgoingBitrateBps) : '—'}</dd>
                </div>
                <div>
                  <dt>targetBitrateBps</dt>
                  <dd>{diagnostics ? formatKbps(diagnostics.targetBitrateBps) : '—'}</dd>
                </div>
                <div>
                  <dt>framesSent</dt>
                  <dd>{diagnostics ? diagnostics.framesSent : '—'}</dd>
                </div>
                <div>
                  <dt>framesDropped</dt>
                  <dd>{diagnostics ? diagnostics.framesDropped : '—'}</dd>
                </div>
                <div>
                  <dt>packetsLost</dt>
                  <dd>{diagnostics ? diagnostics.packetsLost : '—'}</dd>
                </div>
                <div>
                  <dt>jitterMs</dt>
                  <dd>{diagnostics ? `${diagnostics.jitterMs.toFixed(1)} ms` : '—'}</dd>
                </div>
                <div>
                  <dt>selectedCandidateType</dt>
                  <dd>{diagnostics ? diagnostics.selectedCandidateType : '—'}</dd>
                </div>
                <div>
                  <dt>codec</dt>
                  <dd>{diagnostics?.codec || '—'}</dd>
                </div>
              </dl>
              <p className="tv-diag-note">
                Note: <code>getStats()</code> RTT measures WebRTC network round-trip time only, not
                full input-to-display latency.
              </p>
            </div>
          )}
        </section>

        {/* SECTION 2: Phone Controller Pairing (QR & Manual Code) */}
        {isAdapterActive && snapshot.sessionId && (
          <section
            className="tv-section"
            aria-label="Phone Controller Pairing"
            data-testid="tv-controller-pairing-section"
          >
            <div className="tv-section-head">
              <div>
                <h3>PHONE CONTROLLER PAIRING (QR &amp; MANUAL CODE)</h3>
                <p className="tv-section-sub">
                  Scan the QR code or enter the temporary 6-character pairing code on your phone.
                </p>
              </div>
              {snapshot.pairingCode && (
                <span className="tv-status-pill status-connected" data-testid="tv-pairing-badge">
                  CODE READY
                </span>
              )}
            </div>

            {snapshot.pairingCode && (
              <div className="tv-pairing-grid">
                <div className="tv-pairing-qr-box">
                  {pairingQrDataUrl ? (
                    <img
                      src={pairingQrDataUrl}
                      alt={`Phone controller pairing QR for session ${snapshot.sessionId}`}
                      className="tv-pairing-qr"
                      data-testid="tv-pairing-qr"
                    />
                  ) : (
                    <div className="tv-pairing-qr-placeholder">Generating QR…</div>
                  )}
                </div>

                <div className="tv-pairing-details">
                  <div className="tv-field-label">MANUAL PAIRING CODE</div>
                  <div className="tv-pairing-code" data-testid="tv-pairing-code">
                    {snapshot.pairingCode}
                  </div>
                  <p className="tv-pairing-note">
                    Open <code>/controller</code> on a phone and enter this expiring code. Never
                    shares host bearer credentials.
                  </p>
                  {controllerPairingUrl && (
                    <div className="tv-share-row">
                      <input
                        type="text"
                        readOnly
                        value={controllerPairingUrl}
                        aria-label="Phone controller pairing URL"
                        className="pa-input tv-share-input"
                        data-testid="tv-pairing-url"
                        onFocus={(e) => e.currentTarget.select()}
                      />
                      <button
                        type="button"
                        className="pa-btn pa-btn-glass pa-btn-xs"
                        onClick={() => void handleCopyPairingUrl()}
                        data-testid="tv-copy-pairing-url-btn"
                      >
                        {copiedPairingUrl ? 'COPIED ✓' : 'Copy'}
                      </button>
                    </div>
                  )}
                </div>
              </div>
            )}

            <div className="tv-participants-box" data-testid="tv-participants-panel">
              <div className="tv-label-row">
                <span className="tv-field-label">
                  CONNECTED PARTICIPANTS ({participants.length})
                </span>
                <button
                  type="button"
                  className="pa-btn pa-btn-glass pa-btn-xs"
                  onClick={() => void refreshParticipants()}
                  data-testid="tv-refresh-participants-btn"
                >
                  Refresh
                </button>
              </div>

              {participantsError && (
                <div className="tv-alert tv-alert-error" role="alert" data-testid="tv-participants-error">
                  {participantsError}
                </div>
              )}

              {participants.length === 0 ? (
                <p className="tv-participants-empty">No devices registered in this session yet.</p>
              ) : (
                <ul className="tv-participants-list" data-testid="tv-participants-list">
                  {participants.map((device) => {
                    const isHost =
                      device.role === 'host' || device.deviceId === snapshot.hostDeviceId;
                    const isRevoking = revokingDeviceId === device.deviceId;
                    return (
                      <li
                        key={device.deviceId}
                        className="tv-participant-row"
                        data-testid={`tv-participant-${device.deviceId}`}
                      >
                        <div className="tv-participant-meta">
                          <div className="tv-participant-title">
                            <strong>{device.deviceLabel || device.role.toUpperCase()}</strong>
                            <span className="tv-participant-role">{device.role}</span>
                            <span
                              className={`tv-participant-status ${
                                device.connected ? 'online' : 'offline'
                              }`}
                            >
                              {device.connected ? 'connected' : 'disconnected'}
                            </span>
                          </div>
                          <div className="tv-participant-id">{device.deviceId}</div>
                        </div>
                        {!isHost && (
                          <button
                            type="button"
                            className="pa-btn pa-btn-tangerine pa-btn-xs"
                            disabled={isRevoking}
                            onClick={() => void handleRevokeDevice(device.deviceId)}
                            data-testid={`tv-revoke-device-${device.deviceId}`}
                          >
                            {isRevoking ? 'Revoking…' : 'Revoke'}
                          </button>
                        )}
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          </section>
        )}

        {/* SECTION 3: HDMI / External Display Mode */}
        <section className="tv-section" aria-label="HDMI and External Display Mode">
          <div className="tv-section-head">
            <div>
              <h3>HDMI / EXTERNAL DISPLAY MODE</h3>
              <p className="tv-section-sub">
                Connect HDMI, choose Extend or Duplicate in your OS if needed, then click Launch TV Display.
              </p>
            </div>
          </div>

          <div className="tv-action-row">
            <button
              type="button"
              className="pa-btn pa-btn-glass"
              onClick={handleLaunchHdmi}
              data-testid="tv-launch-hdmi-btn"
            >
              Launch TV Display
            </button>
          </div>

          {hdmiBlockedUrl && (
            <div className="tv-alert tv-alert-warn" role="status">
              Popup blocked by browser. Open{' '}
              <a href={hdmiBlockedUrl} target="_blank" rel="noopener noreferrer">
                {hdmiBlockedUrl}
              </a>{' '}
              manually.
            </div>
          )}

          <p className="tv-hdmi-instructions">
            Drag the launched TV Display window (or this game window in OS Extend mode) onto your
            external display and press <strong>Fullscreen</strong> so phone controllers stay active
            without WebRTC encoding over the network. Note: web JavaScript cannot change OS display
            settings or force monitor placement.
          </p>
        </section>

        {/* SECTION 3: Google Cast */}
        <section className="tv-section" aria-label="Google Cast">
          <div className="tv-section-head">
            <div>
              <h3>GOOGLE CAST</h3>
            </div>
          </div>

          {isCastAvailable ? (
            <div className="tv-action-row">
              <button
                type="button"
                className="pa-btn pa-btn-aqua"
                onClick={() => void handleStartCast()}
                data-testid="tv-google-cast-btn"
              >
                Cast to TV
              </button>
            </div>
          ) : (
            <p className="tv-cast-note" data-testid="tv-cast-fallback-note">
              Cast unavailable: Google Cast requires Chrome or Edge desktop/Android with a
              registered HTTPS Custom Web Receiver (<code>VITE_CAST_APP_ID</code>). On iOS,
              Firefox, or unsupported browsers, use <code>/display/:sessionId</code> or HDMI.
            </p>
          )}

          {castNotice && (
            <div className="tv-alert tv-alert-warn" role="status">
              {castNotice}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
