import { motion } from 'motion/react';
import type { ConsoleScreen, ConsoleState, GameId, RoomPhase, RoomPublicState } from '../../../../shared/types/index.js';
import type { HostView } from '../hooks/useHostSocket.js';
import { PocketEraLogo } from './Doodles.js';

interface HostHeaderProps {
  view: HostView;
  setView: (view: HostView) => void;
  phase: RoomPhase;
  room: RoomPublicState | null;
  consoleState: ConsoleState;
  socketConnected: boolean;
  soundMuted: boolean;
  toggleSound: () => void;
  rematchCountdown: number | null;
  setRematchCountdown: (value: number | null) => void;
  setShowQrModal: (update: (prev: boolean) => boolean) => void;
  showTvModal: boolean;
  setShowTvModal: (update: (prev: boolean) => boolean) => void;
  createNewRoom: (preferredIp?: string, gameId?: GameId, stayInConsole?: boolean) => void;
  handleConsoleLaunch: (gameId?: GameId) => void;
  handleConsoleQuickMenu: (open: boolean) => void;
  handleConsoleReturnHome: (targetScreen?: ConsoleScreen) => void;
}

export function HostHeader({
  view,
  setView,
  phase,
  room,
  consoleState,
  socketConnected,
  soundMuted,
  toggleSound,
  rematchCountdown,
  setRematchCountdown,
  setShowQrModal,
  showTvModal,
  setShowTvModal,
  createNewRoom,
  handleConsoleLaunch,
  handleConsoleQuickMenu,
  handleConsoleReturnHome,
}: HostHeaderProps) {
  const seatedCount = room?.players.filter((p) => p.seated).length ?? 0;
  const connectedCount = room?.connectedCount ?? 0;
  const activeStep =
    view === 'landing'
      ? 'landing'
      : view === 'games'
        ? 'games'
        : phase === 'lobby'
          ? 'console'
          : 'arena';

  return (
    <header className="pa-topbar">
      <div
        className="brand-group"
        onClick={() => {
          if (phase !== 'lobby') handleConsoleReturnHome('library');
          else setView('console');
        }}
        role="button"
        tabIndex={0}
      >
        <PocketEraLogo size={36} />
        <div>
          <h1 className="brand-title">PULSE ARENA</h1>
          <div className="brand-sub">CONSOLE OS // {room?.roomCode ?? 'BOOTING'}</div>
        </div>
      </div>

      <nav className="pa-pill-nav" aria-label="Primary Navigation">
        {[
          {
            id: 'console' as const,
            label: 'CONSOLE HOME',
            testId: 'nav-console-btn',
            disabled: false,
            onClick: () => {
              if (room && phase !== 'lobby') handleConsoleReturnHome('library');
              else setView('console');
            },
          },
          {
            id: 'games' as const,
            label: 'ALL CARDS',
            testId: 'change-game-btn',
            disabled: false,
            onClick: () => setView('games'),
          },
          {
            id: 'arena' as const,
            label: 'ARENA',
            disabled: !room || seatedCount === 0,
            onClick: () => {
              if (room && phase === 'lobby' && seatedCount > 0) handleConsoleLaunch(room.gameId);
              setView('console');
            },
          },
          {
            id: 'landing' as const,
            label: 'STAGE',
            testId: 'nav-home-btn',
            disabled: false,
            onClick: () => setView('landing'),
          },
        ].map((tab) => {
          const isActive = activeStep === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              className={`pa-nav-tab ${isActive ? 'active' : ''}`}
              disabled={tab.disabled}
              onClick={tab.onClick}
              data-testid={tab.testId}
            >
              {isActive && (
                <motion.span
                  layoutId="paNavOrb"
                  className="pa-nav-pill"
                  transition={{ type: 'spring', stiffness: 420, damping: 32 }}
                />
              )}
              <span className="pa-nav-label">{tab.label}</span>
            </button>
          );
        })}
      </nav>

      <div className="top-actions">
        <div className="pa-status-chip" data-testid="server-status">
          <span className={`status-dot ${socketConnected ? '' : 'offline'}`} />
          <span>{socketConnected ? 'WI-FI' : 'SYNC'}</span>
        </div>

        <button
          type="button"
          className="pa-btn pa-btn-glass pa-btn-xs"
          onClick={toggleSound}
          data-testid="sound-toggle-btn"
        >
          {soundMuted ? 'MUTE' : 'SFX'}
        </button>

        <button
          type="button"
          className={`pa-btn ${showTvModal ? 'pa-btn-aqua' : 'pa-btn-glass'} pa-btn-xs`}
          onClick={() => setShowTvModal((prev) => !prev)}
          data-testid="tv-display-btn"
        >
          TV DISPLAY
        </button>

        {view === 'landing' ? (
          <button
            type="button"
            className="pa-btn pa-btn-ceramic"
            onClick={() => setView('console')}
            data-testid="header-play-btn"
          >
            CONSOLE HOME
          </button>
        ) : view === 'games' ? (
          room && (
            <button
              type="button"
              className="pa-btn pa-btn-aqua"
              onClick={() => setView('console')}
              data-testid="resume-room-btn"
            >
              BACK TO LAUNCHER
            </button>
          )
        ) : (
          <>
            {room && (
              <div className="pa-status-chip pa-chip-aqua" data-testid="room-code-pill">
                {room.roomCode}
              </div>
            )}
            {room && (
              <div className="pa-status-chip" data-testid="player-count-pill">
                {connectedCount}/{room.roomCapacity}
              </div>
            )}
            {room?.qrDataUrl && (
              <button
                type="button"
                className="pa-btn pa-btn-glass"
                onClick={() => setShowQrModal((prev) => !prev)}
                data-testid="toggle-qr-btn"
              >
                QR
              </button>
            )}
            <button
              type="button"
              className="pa-btn pa-btn-glass"
              onClick={() => {
                const hasPlayers = seatedCount > 0 || phase !== 'lobby';
                if (
                  hasPlayers &&
                  typeof window !== 'undefined' &&
                  typeof window.confirm === 'function' &&
                  !window.confirm('Start a new room? The current room code and connected phones will be replaced.')
                ) {
                  return;
                }
                createNewRoom(room?.selectedHostIp ?? undefined, room?.gameId, true);
              }}
              data-testid="create-room-btn"
            >
              NEW
            </button>

            {phase === 'lobby' ? (
              <button
                type="button"
                className="pa-btn pa-btn-tangerine"
                disabled={!room || seatedCount === 0}
                onClick={() => handleConsoleLaunch(room?.gameId)}
                data-testid="start-game-btn"
              >
                START
              </button>
            ) : (
              <>
                <button
                  type="button"
                  className="pa-btn pa-btn-glass"
                  onClick={() => setRematchCountdown(5)}
                  data-testid="restart-game-btn"
                >
                  {rematchCountdown === null ? 'REMATCH' : `REMATCH IN ${rematchCountdown}`}
                </button>
                {phase === 'playing' && (
                  <button
                    type="button"
                    className="pa-btn pa-btn-tangerine"
                    onClick={() => handleConsoleQuickMenu(!consoleState.quickMenuOpen)}
                    data-testid="pause-game-btn"
                  >
                    {consoleState.paused ? 'RESUME' : 'PAUSE'}
                  </button>
                )}
                <button
                  type="button"
                  className="pa-btn pa-btn-ceramic"
                  onClick={() => handleConsoleReturnHome('library')}
                  data-testid="back-to-lobby-btn"
                >
                  HOME
                </button>
              </>
            )}
          </>
        )}
      </div>
    </header>
  );
}
