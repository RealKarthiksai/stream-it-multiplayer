import type { PlayerPublicState, RoomPhase } from '../../../../shared/types/index.js';
import { BorderBeam } from '../../../shared/ui/ViralPrimitives.js';
import type { TlsStatusInfo } from '../hooks/useGyroMotion.js';
import type { RoomGameInfo } from '../hooks/useControllerSocket.js';
import { PocketEraLogo } from './Doodles.js';
import { HapticStatusPill } from './HapticStatusPill.js';

interface WaitingScreenProps {
  activeRoomCode: string;
  socketConnected: boolean;
  player: PlayerPublicState;
  roomGameInfo: RoomGameInfo | null;
  roomPhase: RoomPhase;
  rematchVoted: boolean;
  onVoteRematch: () => void;
  tlsInfo: TlsStatusInfo | null;
  handleLeave: () => void;
  fullscreenSupported?: boolean;
  isStandalone?: boolean;
  isFullscreen?: boolean;
  /** True when the browser has no Fullscreen API and the app is not on the home screen. */
  showFullscreenTip?: boolean;
  onEnterFullscreen?: () => void;
}

/** Lobby and match-ended screen: the player's identity, rematch vote and HTTPS hint. */
export function WaitingScreen({
  activeRoomCode,
  socketConnected,
  player,
  roomGameInfo,
  roomPhase,
  rematchVoted,
  onVoteRematch,
  tlsInfo,
  handleLeave,
  fullscreenSupported = false,
  isStandalone = false,
  isFullscreen = false,
  showFullscreenTip = false,
  onEnterFullscreen,
}: WaitingScreenProps) {
  return (
    <div className="controller-shell" data-screen="waiting">
      <header className="ctrl-header">
        <div className="ctrl-brand-row">
          <PocketEraLogo size={26} />
          <div className="ctrl-brand">ROOM {activeRoomCode}</div>
        </div>
        <div className="status-pill" data-testid="controller-conn-status">
          <span className={`dot ${socketConnected ? '' : 'offline'}`} />
          <span>{socketConnected ? 'READY' : 'SYNCING'}</span>
        </div>
      </header>

      <section className="ctrl-card" data-scrollable="true">
        <BorderBeam colorFrom={player.colorHex} colorTo="#22D3EE" durationSec={6} />
        <div className="identity-showcase">
          <div
            className="player-avatar-badge"
            style={{
              backgroundColor: player.colorHex,
              boxShadow: `0 0 42px ${player.colorHex}77`,
            }}
            data-testid="assigned-color-badge"
          >
            {player.name.slice(0, 2).toUpperCase()}
          </div>

          <h2 className="waiting-title" data-testid="controller-player-name">
            {player.name}
          </h2>

          <div className="status-pill">
            <span
              className="dot"
              style={{
                backgroundColor: player.colorHex,
                boxShadow: `0 0 10px ${player.colorHex}`,
              }}
            />
            <span>
              {player.colorName}
              {roomGameInfo
                ? ` • ${roomGameInfo.gameName.toUpperCase()} (${
                    roomGameInfo.connectedCount ?? 1
                  }/${roomGameInfo.maxPlayers})`
                : ''}
            </span>
          </div>

          <HapticStatusPill />

          {fullscreenSupported && !isFullscreen && onEnterFullscreen && (
            <button
              type="button"
              className="ctrl-btn haptic-test-btn"
              onClick={onEnterFullscreen}
              data-testid="enter-fullscreen-btn"
            >
              ENTER FULLSCREEN
            </button>
          )}

          {showFullscreenTip && !isStandalone && (
            <p className="fullscreen-tip" data-testid="ios-fullscreen-tip">
              For borderless fullscreen on iPhone: Share -&gt; Add to Home Screen
            </p>
          )}

          <p className="waiting-sub" data-testid="waiting-message">
            {roomPhase === 'ended'
              ? 'MATCH COMPLETE — WAITING FOR HOST REMATCH OR LOBBY...'
              : 'PAIRED — WAITING FOR HOST TO START MATCH...'}
          </p>

          {roomGameInfo?.gameId === 'jetpack-rumble' && roomPhase === 'lobby' && (
            <div className="ctrl-guide" data-testid="controller-controls-guide">
              <span className="pb-year-tag">/ WHEN THE MATCH STARTS</span>
              <ul>
                <li>
                  <strong>Left thumb</strong> — drag to run, push up and hold to fly.
                </li>
                <li>
                  <strong>Right thumb</strong> — drag to aim; keep it down and the gun keeps firing.
                </li>
                <li>
                  <strong>Walk into a crate</strong> — swap guns, then jump back into the sky.
                </li>
              </ul>
            </div>
          )}

          {roomPhase === 'ended' && (
            <button
              type="button"
              className="pa-btn pa-btn-tangerine"
              data-testid="controller-rematch-vote"
              disabled={rematchVoted}
              onClick={() => {
                if (rematchVoted) return;
                onVoteRematch();
              }}
            >
              {rematchVoted ? 'REMATCH VOTE CAST' : 'VOTE REMATCH'}
            </button>
          )}

          {typeof window !== 'undefined' &&
            !window.isSecureContext &&
            tlsInfo?.httpsEnabled &&
            tlsInfo.httpsPort && (
              <div className="tls-hint-strip" data-testid="waiting-https-hint">
                <span>Gyro needs HTTPS</span>
                <div className="tls-hint-actions">
                  <a
                    href={`https://${window.location.hostname}:${tlsInfo.httpsPort}/join/${activeRoomCode}`}
                    className="tls-hint-link"
                  >
                    HTTPS (:{tlsInfo.httpsPort})
                  </a>
                  <a
                    href={`http://${window.location.hostname}:${tlsInfo.httpPort}/trust?room=${encodeURIComponent(activeRoomCode)}`}
                    className="tls-hint-link ghost"
                  >
                    CA CERT
                  </a>
                </div>
              </div>
            )}
        </div>

        <button
          type="button"
          className="ctrl-btn ctrl-btn-danger"
          onClick={handleLeave}
          data-testid="leave-game-btn"
        >
          LEAVE ROOM
        </button>
      </section>
    </div>
  );
}
