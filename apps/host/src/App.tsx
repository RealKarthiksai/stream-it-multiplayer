import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import confetti from 'canvas-confetti';
import { motion } from 'motion/react';
import {
  GAME_CATALOG,
  MAX_PLAYERS,
  getGameDefinition,
  type GameId,
} from '../../../shared/types/index.js';
import { getModeRules } from '../../../shared/game/layouts.js';
import {
  BorderBeam,
  InlineAccent,
  TiltedCard,
} from '../../shared/ui/ViralPrimitives.js';
import { hostSfx } from './audio/Sfx.js';
// Phaser (1.4 MB) loads only when the arena mounts, not on the landing screen.
const ArenaCanvas = lazy(() =>
  import('./components/ArenaCanvas.js').then((module) => ({ default: module.ArenaCanvas }))
);
// Three.js loads only for Sword Duel.
const SwordDuelCanvas = lazy(() =>
  import('./components/SwordDuelCanvas.js').then((module) => ({ default: module.SwordDuelCanvas }))
);
import { LandingHero } from './components/LandingHero.js';
import { DoodleCursor } from '../../shared/DoodleCursor.js';
import { ModeTacticalMap } from './components/Doodles.js';
import { SessionRecap } from './components/SessionRecap.js';
import { HostHeader } from './components/HostHeader.js';
import { LibraryLauncher } from './components/LibraryLauncher.js';
import { LobbyPanel } from './components/LobbyPanel.js';
import { PlayerRoster } from './components/PlayerRoster.js';
import { useHostSocket } from './hooks/useHostSocket.js';
import { HostMotionTelemetry } from './components/HostMotionTelemetry.js';
import { TvDisplayPanel } from './components/TvDisplayPanel.js';

type CatalogFilter = 'all' | 'big-tier' | 'classic-arena';

const MODE_SPEC_META: Record<
  GameId,
  { genreTag: string; specLabel: string; specValue: string }
> = {
  'duel-1v1': {
    genreTag: 'RICOCHET DUEL',
    specLabel: 'BOUNCES',
    specValue: '2 WALLS',
  },
  'quad-clash': {
    genreTag: 'LASER TAG',
    specLabel: 'COVER',
    specValue: 'PILLARS',
  },
  'octo-scramble': {
    genreTag: 'DISC BRAWL',
    specLabel: 'RICOCHET',
    specValue: '2 BOUNCE',
  },
  'mega-arena': {
    genreTag: 'RING KNOCKOUT',
    specLabel: 'HAZARD',
    specValue: 'SHRINKING',
  },
  'pulse-sumo': {
    genreTag: 'RING SUMO',
    specLabel: 'COMBAT',
    specValue: 'SHOVE ONLY',
  },
  'jetpack-rumble': {
    genreTag: 'SKY DUEL',
    specLabel: 'ARSENAL',
    specValue: '8 WEAPONS',
  },
  'sword-duel': {
    genreTag: 'MOTION DUEL',
    specLabel: 'INPUT',
    specValue: 'GYRO SWORD',
  },
};

function formatClock(ms: number): string {
  const totalSec = Math.max(0, Math.ceil(ms / 1000));
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return `${mins}:${secs.toString().padStart(2, '0')}`;
}

export function App() {
  const {
    socketConnected,
    view,
    setView,
    selectedGameId,
    setSelectedGameId,
    room,
    snapshot,
    pingByPlayer,
    interfaces,
    errorMsg,
    showQrModal,
    setShowQrModal,
    tlsStatus,
    rematchCountdown,
    setRematchCountdown,
    rematchVotes,
    phase,
    consoleState,
    fetchNetworkInterfaces,
    createNewRoom,
    handleChooseGame,
    handleBotCommand,
    sendHostCommand,
    handleSelectIp,
    handleSetProtocol,
    handleConsoleNav,
    handleConsoleSetScreen,
    handleConsoleLaunch,
    handleConsoleQuickMenu,
    handleConsoleReturnHome,
    subscribeSnapshot,
    socketRef,
    hostTokenRef,
    motionByPlayer,
  } = useHostSocket();
  const confettiFiredRef = useRef<string | null>(null);
  const [catalogFilter, setCatalogFilter] = useState<CatalogFilter>('all');
  const [soundMuted, setSoundMuted] = useState(false);
  const [showTvModal, setShowTvModal] = useState(false);

  const getCanvas = useCallback((): HTMLCanvasElement | null => {
    const arenaCanvas = document.querySelector<HTMLCanvasElement>('.arena-canvas-frame canvas');
    if (arenaCanvas) return arenaCanvas;
    const candidate = document.querySelector<HTMLCanvasElement>('canvas');
    if (candidate && !candidate.closest('#arena-stage-parked')) return candidate;
    return null;
  }, []);

  const toggleSound = useCallback(() => {
    setSoundMuted((prev) => {
      const next = !prev;
      hostSfx.setMuted(next);
      return next;
    });
  }, []);

  // Browsers start WebAudio only after a user gesture, so unlock the SFX engine
  // on the host's first click, key press or touch.
  useEffect(() => {
    const unlock = () => hostSfx.unlock();
    window.addEventListener('pointerdown', unlock);
    window.addEventListener('keydown', unlock);
    window.addEventListener('touchstart', unlock);
    return () => {
      window.removeEventListener('pointerdown', unlock);
      window.removeEventListener('keydown', unlock);
      window.removeEventListener('touchstart', unlock);
    };
  }, []);

  useEffect(() => {
    // Keyed on the room and phase only: the 35 Hz snapshot must not re-run this effect.
    if (phase === 'ended' && room && confettiFiredRef.current !== `${room.roomCode}:ended`) {
      confettiFiredRef.current = `${room.roomCode}:ended`;
      try {
        void confetti({
          particleCount: 85,
          spread: 80,
          origin: { y: 0.56 },
          colors: ['#22D3EE', '#FF5C35', '#818CF8', '#10B981', '#FFFFFF'],
        });
      } catch {
        // Ignore confetti failures in headless environments
      }
    } else if (phase !== 'ended') {
      confettiFiredRef.current = null;
    }
  }, [phase, room?.roomCode]);

  // Mirror phone remote navigation with host arrow keys / Enter / Escape
  useEffect(() => {
    if (view !== 'console' || !room) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA') return;

      if (phase === 'playing') {
        if (e.key === 'Escape') {
          e.preventDefault();
          handleConsoleQuickMenu(!consoleState.quickMenuOpen);
        }
        return;
      }

      if (e.key === 'ArrowLeft') {
        e.preventDefault();
        handleConsoleNav('left');
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        handleConsoleNav('right');
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        handleConsoleNav('up');
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        handleConsoleNav('down');
      } else if (e.key === 'Enter') {
        e.preventDefault();
        handleConsoleNav('confirm');
      } else if (e.key === 'Escape') {
        e.preventDefault();
        handleConsoleNav('back');
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [consoleState.quickMenuOpen, handleConsoleNav, handleConsoleQuickMenu, phase, room, view]);

  const maxPlayers = room?.maxPlayers ?? MAX_PLAYERS;

  const filteredGames = useMemo(
    () =>
      catalogFilter === 'all'
        ? GAME_CATALOG
        : GAME_CATALOG.filter((g) => g.category === catalogFilter),
    [catalogFilter]
  );

  const totalJoined = room?.players.length ?? 0;

  return (
    <div
      className="host-shell"
      data-phase={view === 'landing' ? 'landing' : view === 'games' ? 'games' : phase}
    >
      <div className="pa-mesh-dots" aria-hidden="true" />
      <DoodleCursor />

      <HostHeader
        view={view}
        setView={setView}
        phase={phase}
        room={room}
        consoleState={consoleState}
        socketConnected={socketConnected}
        soundMuted={soundMuted}
        toggleSound={toggleSound}
        rematchCountdown={rematchCountdown}
        setRematchCountdown={setRematchCountdown}
        setShowQrModal={setShowQrModal}
        showTvModal={showTvModal}
        setShowTvModal={setShowTvModal}
        createNewRoom={createNewRoom}
        handleConsoleLaunch={handleConsoleLaunch}
        handleConsoleQuickMenu={handleConsoleQuickMenu}
        handleConsoleReturnHome={handleConsoleReturnHome}
      />

      {errorMsg && (
        <div className="pa-error-wrap">
          <div className="warning-banner" role="alert">
            {errorMsg}
          </div>
        </div>
      )}

      {view === 'landing' ? (
        <LandingHero
          onLaunchGames={(preselectGameId) => {
            if (preselectGameId) {
              setSelectedGameId(preselectGameId);
              handleConsoleSetScreen({ focusedGameId: preselectGameId, screen: 'library' });
            }
            setView('console');
          }}
        />
      ) : view === 'games' ? (
        <main className="game-select-stage" data-testid="game-selection-screen">
          <div className="pa-modes-header">
            <div>
              <div className="pa-kicker">GAME LIBRARY // {GAME_CATALOG.length} INTERACTIVE MODES</div>
              <h2 className="pa-modes-title">SELECT YOUR GAME</h2>
            </div>

            <div className="pa-filter-dock" role="tablist" aria-label="Filter game modes">
              {(
                [
                  { id: 'all', label: `ALL ${GAME_CATALOG.length} MODES` },
                  { id: 'big-tier', label: 'PRO MODES' },
                  { id: 'classic-arena', label: 'CLASSIC ARENAS' },
                ] as const
              ).map((tab) => {
                const active = catalogFilter === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    className={`pa-filter-btn ${active ? 'active' : ''}`}
                    onClick={() => setCatalogFilter(tab.id)}
                  >
                    {active && (
                      <motion.span
                        layoutId="paModeFilterPill"
                        className="pa-filter-pill"
                        transition={{ type: 'spring', stiffness: 450, damping: 32 }}
                      />
                    )}
                    <span className="pa-filter-label">{tab.label}</span>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="game-catalog-grid">
            {filteredGames.map((game) => {
              const isSelected = selectedGameId === game.id;
              const isActiveRoomGame = room?.gameId === game.id;
              const rules = getModeRules(game.id);
              const meta = MODE_SPEC_META[game.id];
              return (
                <TiltedCard
                  key={game.id}
                  maxTilt={5}
                  glareColor={`${game.accentColor}26`}
                  className={`pa-mode-card ${isSelected ? 'selected' : ''}`}
                  style={{ '--card-accent': game.accentColor } as React.CSSProperties}
                  data-testid={`game-card-${game.id}`}
                >
                  {isSelected && (
                    <BorderBeam
                      colorFrom={game.accentColor}
                      colorTo="#22D3EE"
                      durationSec={5.5}
                    />
                  )}
                  <div className="pa-mode-top">
                    <span className="pa-genre-tag">{meta.genreTag}</span>
                    <span className="pa-hz-pill">{game.tickRate}HZ</span>
                  </div>

                  <div className="pa-mode-badges">
                    <span className="pa-mode-badge">{game.badge}</span>
                  </div>

                  <div className="pa-map-frame">
                    <ModeTacticalMap
                      gameId={game.id}
                      maxPlayers={game.maxPlayers}
                      accentColor={game.accentColor}
                    />
                    {isActiveRoomGame && <span className="pa-active-stamp">ACTIVE</span>}
                  </div>

                  <div className="pa-mode-body">
                    <h3 className="pa-mode-name">{game.name}</h3>
                    <p className="pa-mode-desc">{game.tagline}</p>
                  </div>

                  <div className="pa-mode-specs">
                    <div>
                      <span className="spec-lbl">PLAYERS</span>
                      <strong>{game.maxPlayers}P</strong>
                    </div>
                    <div>
                      <span className="spec-lbl">RATE</span>
                      <strong>{game.tickRate}HZ</strong>
                    </div>
                    <div>
                      <span className="spec-lbl">{meta.specLabel}</span>
                      <strong>{meta.specValue}</strong>
                    </div>
                    <div>
                      <span className="spec-lbl">ROUNDS</span>
                      <strong>{`${rules.scoreLimit} PTS`}</strong>
                    </div>
                  </div>

                  <button
                    type="button"
                    className={`pa-btn ${
                      isSelected ? 'pa-btn-ceramic' : 'pa-btn-glass'
                    } pa-btn-block`}
                    disabled={!socketConnected}
                    onClick={() => handleChooseGame(game)}
                    data-testid={`select-game-${game.id}`}
                  >
                    {!socketConnected
                      ? 'CONNECTING...'
                      : isActiveRoomGame && room?.phase === 'lobby'
                        ? `OPEN ${game.maxPlayers}P LOBBY →`
                        : `LAUNCH ${game.maxPlayers}P ROOM →`}
                  </button>
                </TiltedCard>
              );
            })}
          </div>
        </main>
      ) : phase === 'lobby' ? (
        <main className="lobby-stage">
          <LobbyPanel
            room={room}
            maxPlayers={maxPlayers}
            socketConnected={socketConnected}
            interfaces={interfaces}
            tlsStatus={tlsStatus}
            fetchNetworkInterfaces={fetchNetworkInterfaces}
            handleSelectIp={handleSelectIp}
            handleSetProtocol={handleSetProtocol}
            libraryLauncher={<LibraryLauncher socketRef={socketRef} hostTokenRef={hostTokenRef} room={room} />}
          />
          <PlayerRoster
            room={room}
            maxPlayers={maxPlayers}
            pingByPlayer={pingByPlayer}
            handleBotCommand={handleBotCommand}
            sendHostCommand={sendHostCommand}
          />
        </main>
      ) : (
        <main className="arena-stage">
          <div className="arena-strip">
            <div className="arena-player-chips" data-testid="arena-player-strip">
              {(snapshot?.players ?? room?.players ?? []).map((player) => (
                <div
                  key={player.id}
                  className={`mini-chip ${player.connected ? '' : 'offline'} ${
                    !player.alive ? 'eliminated' : ''
                  }`}
                >
                  <span
                    className="mini-dot"
                    style={{ backgroundColor: player.colorHex }}
                  />
                  <span>{player.name}</span>
                  <span className="mini-score-pill">{player.score} PTS</span>
                  {!player.connected && (
                    <span className="mini-offline-tag">OFFLINE</span>
                  )}
                </div>
              ))}
            </div>
            <div className="pa-status-chip pa-chip-aqua">
              {snapshot ? `FIRST TO ${snapshot.scoreLimit} • ` : ''}TICK{' '}
              {snapshot?.tick ?? room?.tick ?? 0} • {getGameDefinition(snapshot?.gameId ?? room?.gameId).tickRate}HZ
              {snapshot?.gameId === 'pulse-sumo' && snapshot.timeLeftMs != null
                ? ` • ${formatClock(snapshot.timeLeftMs)} LEFT`
                : ''}
            </div>
            {snapshot?.gameId === 'jetpack-rumble' && snapshot.timeLeftMs != null && (
              <div
                className={`pa-status-chip round-clock ${
                  (snapshot.timeLeftMs ?? 0) <= 10000 ? 'clock-urgent' : ''
                }`}
                data-testid="round-clock-pill"
              >
                {formatClock(snapshot.timeLeftMs)} LEFT
              </div>
            )}
            {snapshot?.suddenDeath && (
              <div className="pa-status-chip sudden-pill" data-testid="sudden-death-pill">
                SUDDEN DEATH
              </div>
            )}
          </div>

          {snapshot?.gameId === 'jetpack-rumble' && (
            <div className="arena-legend" aria-label="Arena legend">
              <span><i className="lg-dot lg-crate" /> GUN CRATE = new weapon</span>
              <span><i className="lg-dot lg-buff" /> DIAMOND = buff drop</span>
              <span><i className="lg-dot lg-jet" /> FLY = jetpack</span>
              <span><i className="lg-dot lg-ko" /> first to {snapshot?.scoreLimit ?? 12} KOs</span>
            </div>
          )}

          <div className="arena-canvas-frame">
            {(snapshot?.gameId ?? room?.gameId) === 'sword-duel' ? (
              <div className="sword-duel-stage" data-testid="sword-duel-stage">
                <div className="sword-duel-viewport">
                  <Suspense fallback={<div className="arena-mount" />}>
                    <SwordDuelCanvas
                      motionByPlayer={motionByPlayer}
                      room={room}
                      snapshot={snapshot}
                    />
                  </Suspense>
                </div>
                <div className="sword-duel-telemetry">
                  <HostMotionTelemetry
                    room={room}
                    snapshot={snapshot}
                    motionByPlayer={motionByPlayer}
                    pingByPlayer={pingByPlayer}
                    phase={phase}
                  />
                </div>
              </div>
            ) : (
              <Suspense fallback={<div className="arena-mount" />}>
                <ArenaCanvas snapshot={snapshot} subscribe={subscribeSnapshot} />
              </Suspense>
            )}

            {phase === 'playing' && consoleState.quickMenuOpen && (
              <div
                className="quick-menu-overlay"
                role="dialog"
                aria-modal="true"
                aria-label="Game paused"
                data-testid="quick-menu-overlay"
              >
                <div className="quick-menu-card">
                  <div className="quick-menu-kicker">
                    QUICK MENU // {room?.gameName?.toUpperCase() ?? 'ARENA'}
                  </div>
                  <h2 className="quick-menu-title">MATCH PAUSED</h2>
                  <p className="quick-menu-sub">
                    Press ESC or choose Resume to jump back into the match.
                  </p>
                  <div className="quick-menu-actions">
                    <button
                      type="button"
                      className="pa-btn pa-btn-ceramic"
                      onClick={() => handleConsoleQuickMenu(false)}
                      data-testid="quick-menu-resume-btn"
                    >
                      RESUME MATCH
                    </button>
                    <button
                      type="button"
                      className="pa-btn pa-btn-glass"
                      onClick={() => handleConsoleReturnHome('library')}
                      data-testid="quick-menu-lobby-btn"
                    >
                      RETURN TO LOBBY
                    </button>
                  </div>
                </div>
              </div>
            )}

            {phase === 'ended' && (
              <div className="ended-overlay">
                <motion.div
                  initial={{ scale: 0.9, opacity: 0, y: 18 }}
                  animate={{ scale: 1, opacity: 1, y: 0 }}
                  transition={{ type: 'spring', stiffness: 320, damping: 24 }}
                  className="ended-card"
                >
                  <BorderBeam colorFrom="#22D3EE" colorTo="#FF5C35" durationSec={5} />
                  <div className="pa-victory-kicker">MATCH COMPLETE</div>
                  <h2 className="pa-victory-title">
                    <InlineAccent>
                      {snapshot?.winnerName
                        ? `${snapshot.winnerName.toUpperCase()} WINS!`
                        : 'GG WELL PLAYED!'}
                    </InlineAccent>
                  </h2>
                  <div className="pa-victory-sub">
                    {snapshot?.winnerName
                      ? `Victory in ${room?.gameName ?? 'Pulse Arena'}`
                      : `All ${totalJoined} players remain connected in room ${room?.roomCode}.`}
                  </div>
                  <div className="ended-scoreboard">
                    {[...(snapshot?.players ?? room?.players ?? [])]
                      .sort((a, b) => b.score - a.score)
                      .slice(0, 6)
                      .map((p, idx) => (
                        <div key={p.id} className="ended-score-row">
                          <span>
                            #{idx + 1} {p.name}
                          </span>
                          <span className="score-pts">{p.score} PTS</span>
                        </div>
                      ))}
                  </div>
                  <SessionRecap
                    roomCode={room?.roomCode ?? ''}
                    roomLink={typeof window !== 'undefined' ? window.location.href : undefined}
                    matches={1}
                    mvpName={snapshot?.winnerName ?? undefined}
                    players={snapshot?.players ?? room?.players ?? []}
                    onPlayAgain={() => setRematchCountdown(5)}
                  />
                  {rematchVotes && (
                    <div className="pa-victory-sub" data-testid="rematch-votes">
                      {rematchVotes.votes}/{rematchVotes.needed} PHONES WANT A REMATCH
                    </div>
                  )}
                  <div className="ended-actions">
                    <button
                      type="button"
                      className="pa-btn pa-btn-ceramic"
                      onClick={() => sendHostCommand('host:back_to_lobby')}
                    >
                      BACK TO LOBBY
                    </button>
                  </div>
                </motion.div>
              </div>
            )}
          </div>
        </main>
      )}

      {showQrModal && room?.qrDataUrl && (
        <div className="qr-modal-backdrop" onClick={() => setShowQrModal(false)}>
          <div className="qr-modal-card" onClick={(e) => e.stopPropagation()}>
            <div className="qr-modal-head">
              <span>JOIN ROOM // {room.roomCode}</span>
              <button
                type="button"
                className="pa-btn pa-btn-glass pa-btn-xs"
                onClick={() => setShowQrModal(false)}
              >
                CLOSE
              </button>
            </div>
            <div className="pa-qr-img-box">
              <img src={room.qrDataUrl} alt={`QR code for room ${room.roomCode}`} />
            </div>
            <div className="pa-join-url">{room.joinUrl}</div>
            {room.trustUrl && room.protocol === 'https' && (
              <div className="pa-tls-meta">
                Need phone CA trust? Open <strong>{room.trustUrl}</strong>
              </div>
            )}
          </div>
        </div>
      )}

      {showTvModal && (
        <TvDisplayPanel
          gameId={room?.gameId ?? selectedGameId}
          getCanvas={getCanvas}
          roomCode={room?.roomCode ?? null}
          onClose={() => setShowTvModal(false)}
        />
      )}
    </div>
  );
}
