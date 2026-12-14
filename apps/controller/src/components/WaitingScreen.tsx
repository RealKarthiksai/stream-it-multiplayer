import type { PlayerPublicState, RoomPhase } from '../../../../shared/types/index.js';
import { BorderBeam } from '../../../shared/ui/ViralPrimitives.js';
import type { TlsStatusInfo } from '../hooks/useGyroMotion.js';
import { recordControllerTelemetry, type RoomGameInfo } from '../hooks/useControllerSocket.js';
import { PocketEraLogo } from './Doodles.js';

interface WaitingScreenProps {
  activeRoomCode: string;
  socketConnected: boolean;
  player: PlayerPublicState;
  roomGameInfo: RoomGameInfo | null;
  roomPhase: RoomPhase;
  rematchVoted: boolean;
  setRematchVoted: (value: boolean) => void;
  tlsInfo: TlsStatusInfo | null;
  handleLeave: () => void;
}

/** Lobby and match-ended screen: the player's identity, rematch vote and HTTPS hint. */
export function WaitingScreen({
  activeRoomCode,
  socketConnected,
  player,
  roomGameInfo,
  roomPhase,
  rematchVoted,
  setRematchVoted,
  tlsInfo,
  handleLeave,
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
                setRematchVoted(true);
                recordControllerTelemetry({ type: 'rematch_clicked' });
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
