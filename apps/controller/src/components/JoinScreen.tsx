import type React from 'react';
import { BorderBeam } from '../../../shared/ui/ViralPrimitives.js';
import type { TlsStatusInfo } from '../hooks/useGyroMotion.js';
import type { RoomGameInfo } from '../hooks/useControllerSocket.js';
import { ConnectionStatus } from './ConnectionStatus.js';
import { PocketEraLogo } from './Doodles.js';

interface JoinScreenProps {
  connectionState: React.ComponentProps<typeof ConnectionStatus>['state'];
  socketConnected: boolean;
  roomGameInfo: RoomGameInfo | null;
  errorMsg: string | null;
  roomCodeInput: string;
  setRoomCodeInput: (value: string) => void;
  nickname: string;
  setNickname: (value: string) => void;
  tlsInfo: TlsStatusInfo | null;
  joining: boolean;
  handleJoinSubmit: (e: React.FormEvent) => void;
}

export function JoinScreen({
  connectionState,
  socketConnected,
  roomGameInfo,
  errorMsg,
  roomCodeInput,
  setRoomCodeInput,
  nickname,
  setNickname,
  tlsInfo,
  joining,
  handleJoinSubmit,
}: JoinScreenProps) {
  return (
    <div className="controller-shell" data-screen="join">
      <header className="ctrl-header">
        <div className="ctrl-brand-row">
          <PocketEraLogo size={26} />
          <div className="ctrl-brand">PULSE ARENA</div>
        </div>
        <ConnectionStatus state={connectionState} />
        <div className="status-pill" data-testid="controller-conn-status">
          <span className={`dot ${socketConnected ? '' : 'offline'}`} />
          <span>{socketConnected ? 'ONLINE' : 'SYNCING'}</span>
        </div>
      </header>

      <form className="ctrl-card" onSubmit={handleJoinSubmit}>
        <BorderBeam colorFrom="#22D3EE" colorTo="#FF5C35" durationSec={6} />
        <div className="join-hero">
          <span className="join-sticker">
            {roomGameInfo
              ? `${roomGameInfo.gameName.toUpperCase()} • ${roomGameInfo.maxPlayers}P ROOM`
              : 'WI-FI PHONE CONTROLLER'}
          </span>
          <h1>JOIN MATCH</h1>
          <p>Enter the room code shown on the host screen to pair your controller.</p>
        </div>

        {errorMsg && (
          <div className="error-box" role="alert" data-testid="join-error">
            {errorMsg}
          </div>
        )}

        <div className="field-group">
          <label htmlFor="room-code-input">ROOM CODE</label>
          <input
            id="room-code-input"
            className="ctrl-input mono"
            value={roomCodeInput}
            maxLength={6}
            autoComplete="off"
            autoCapitalize="characters"
            placeholder="XXXXXX"
            onChange={(e) => setRoomCodeInput(e.target.value.toUpperCase())}
            data-testid="room-code-input"
          />
        </div>

        <div className="field-group">
          <label htmlFor="nickname-input">PLAYER NAME</label>
          <input
            id="nickname-input"
            className="ctrl-input"
            value={nickname}
            maxLength={16}
            autoComplete="off"
            placeholder="e.g. ALEX, NOVA, KAI"
            onChange={(e) => setNickname(e.target.value)}
            data-testid="nickname-input"
          />
        </div>

        <div className="join-rig-legend" aria-hidden="true">
          <span>L3 + R3 STICKS</span>
          <span>PS5 △ ○ ✕ □</span>
          <span>HAPTICS ON</span>
        </div>

        {typeof window !== 'undefined' &&
          !window.isSecureContext &&
          tlsInfo?.httpsEnabled &&
          tlsInfo.httpsPort && (
            <div className="tls-hint-strip" data-testid="http-gyro-hint">
              <span>HTTP mode blocks Gyro/Motion</span>
              <div className="tls-hint-actions">
                <a
                  href={`https://${window.location.hostname}:${tlsInfo.httpsPort}${window.location.pathname}`}
                  className="tls-hint-link"
                >
                  HTTPS (:{tlsInfo.httpsPort})
                </a>
                <a
                  href={`http://${window.location.hostname}:${tlsInfo.httpPort}/trust${roomCodeInput.trim() ? `?room=${encodeURIComponent(roomCodeInput.trim().toUpperCase())}` : ''}`}
                  className="tls-hint-link ghost"
                >
                  CERT
                </a>
              </div>
            </div>
          )}

        <button
          type="submit"
          className="ctrl-btn ctrl-btn-primary"
          disabled={joining || !socketConnected}
          data-testid="join-submit-btn"
        >
          {joining ? 'PAIRING...' : 'CONNECT CONTROLLER →'}
        </button>
      </form>
    </div>
  );
}
