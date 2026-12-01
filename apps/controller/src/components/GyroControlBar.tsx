import type { TlsStatusInfo, UseGyroMotionResult } from '../hooks/useGyroMotion.js';

interface GyroControlBarProps {
  gyro: UseGyroMotionResult;
  tlsInfo: TlsStatusInfo | null;
  roomCode: string;
  disabled?: boolean;
}

export function GyroControlBar({
  gyro,
  tlsInfo,
  roomCode,
  disabled = false,
}: GyroControlBarProps) {
  const hostName = typeof window !== 'undefined' ? window.location.hostname : '';
  const httpsTargetUrl =
    tlsInfo?.httpsEnabled && tlsInfo.httpsPort && hostName
      ? `https://${hostName}:${tlsInfo.httpsPort}/join/${roomCode}`
      : null;
  const trustPageUrl =
    hostName && tlsInfo?.httpPort
      ? `http://${hostName}:${tlsInfo.httpPort}/trust?room=${encodeURIComponent(roomCode)}`
      : '/trust';

  if (!gyro.isSecureContext) {
    return (
      <div className="gyro-bar blocked" data-testid="gyro-control-bar">
        <div className="gyro-meta">
          <span className="gyro-pill warn">HTTP • GYRO BLOCKED</span>
          <span className="gyro-sub">
            DeviceMotion requires HTTPS context
          </span>
        </div>
        <div className="gyro-actions">
          {httpsTargetUrl && (
            <a
              href={httpsTargetUrl}
              className="ctrl-btn ctrl-btn-compact gyro-https-link"
              data-testid="switch-to-https-link"
            >
              OPEN HTTPS (:{tlsInfo?.httpsPort})
            </a>
          )}
          <a
            href={trustPageUrl}
            className="ctrl-btn ctrl-btn-compact km-mode-toggle"
            data-testid="trust-cert-link"
          >
            CA CERT
          </a>
        </div>
      </div>
    );
  }

  return (
    <div className={`gyro-bar ${gyro.enabled ? 'active' : ''}`} data-testid="gyro-control-bar">
      <div className="gyro-meta">
        <button
          type="button"
          className={`ctrl-btn ctrl-btn-compact ${gyro.enabled ? 'gyro-btn-live' : 'km-mode-toggle'}`}
          disabled={disabled}
          onClick={() => void gyro.toggleGyro()}
          data-testid="gyro-toggle-btn"
        >
          {gyro.enabled ? 'GYRO LIVE' : 'ENABLE GYRO'}
        </button>

        {gyro.enabled ? (
          <div className="gyro-live-readout" aria-label="Gyro tilt indicator">
            <span className="gyro-scope">
              <span
                className="gyro-scope-dot"
                style={{
                  transform: `translate(${gyro.tiltVector.dx * 8}px, ${gyro.tiltVector.dy * 8}px)`,
                }}
              />
            </span>
            <span className="gyro-sub">
              {gyro.tiltVector.dx.toFixed(1)}, {gyro.tiltVector.dy.toFixed(1)}
            </span>
          </div>
        ) : (
          <span className="gyro-sub" data-testid="gyro-secure-label">
            HTTPS READY • TILT + SHAKE
          </span>
        )}
      </div>

      {gyro.enabled && (
        <div className="gyro-actions">
          <button
            type="button"
            className="ctrl-btn ctrl-btn-compact km-mode-toggle"
            onClick={gyro.calibrateZero}
            data-testid="gyro-zero-btn"
          >
            ZERO
          </button>
          <button
            type="button"
            className={`ctrl-btn ctrl-btn-compact ${gyro.shakeEnabled ? 'gyro-btn-live' : 'km-mode-toggle'}`}
            onClick={gyro.toggleShake}
            data-testid="gyro-shake-toggle"
          >
            {gyro.shakeEnabled ? 'SHAKE ON' : 'SHAKE OFF'}
          </button>
        </div>
      )}

      {gyro.errorText && (
        <div className="gyro-error-note" data-testid="gyro-error">
          {gyro.errorText}
        </div>
      )}
    </div>
  );
}
