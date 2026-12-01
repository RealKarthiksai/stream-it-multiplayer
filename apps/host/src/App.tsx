import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { io, type Socket } from 'socket.io-client';
import type {
  ClientToServerEvents,
  ServerToClientEvents,
} from '../../../shared/events/index.js';
import {
  DEFAULT_GAME_ID,
  GAME_CATALOG,
  MAX_PLAYERS,
  type GameDefinition,
  type GameId,
  type GameSnapshot,
  type NetworkInterfaceInfo,
  type RoomPublicState,
} from '../../../shared/types/index.js';
import { ArenaCanvas } from './components/ArenaCanvas.js';
import { LandingHero } from './components/LandingHero.js';
import { DoodleCursor } from '../../shared/DoodleCursor.js';
import {
  HardwareVents,
  PixelGameThumbnail,
  PlayBitDpadLogo,
  SketchCurvedArrow,
  SketchSparkles,
  SketchSquiggle,
  SpeakerMatrix,
} from './components/Doodles.js';

type HostSocket = Socket<ServerToClientEvents, ClientToServerEvents>;
type HostView = 'landing' | 'games' | 'room';

const HOST_SESSION_KEY = 'pulse-arena:host-session';

interface StoredHostSession {
  roomCode: string;
  hostToken: string;
}

export function App() {
  const socketRef = useRef<HostSocket | null>(null);
  const hostTokenRef = useRef<string | null>(null);

  const [socketConnected, setSocketConnected] = useState(false);
  const [view, setView] = useState<HostView>(() =>
    typeof window !== 'undefined' && window.location.pathname === '/host' ? 'games' : 'landing'
  );
  const [selectedGameId, setSelectedGameId] = useState<GameId>(DEFAULT_GAME_ID);
  const [room, setRoom] = useState<RoomPublicState | null>(null);
  const [snapshot, setSnapshot] = useState<GameSnapshot | null>(null);
  const [interfaces, setInterfaces] = useState<NetworkInterfaceInfo[]>([]);
  const [customIp, setCustomIp] = useState('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [copiedUrl, setCopiedUrl] = useState(false);
  const [showQrModal, setShowQrModal] = useState(false);

  const fetchNetworkInterfaces = useCallback(async (forceRefresh = false) => {
    try {
      const res = await fetch(
        forceRefresh ? '/api/network-interfaces?refresh=1' : '/api/network-interfaces'
      );
      if (!res.ok) return;
      const data = (await res.json()) as {
        interfaces: NetworkInterfaceInfo[];
        primaryIp: string | null;
      };
      setInterfaces(data.interfaces);
    } catch {
      // Ignore transient fetch errors; status pill handles disconnect state
    }
  }, []);

  const createNewRoom = useCallback(
    (preferredIp?: string, gameId?: GameId) => {
      const socket = socketRef.current;
      if (!socket) return;
      const targetGameId = gameId ?? selectedGameId;
      setErrorMsg(null);
      setSelectedGameId(targetGameId);
      socket.emit('host:create_room', { preferredIp, gameId: targetGameId }, (res) => {
        if (!res.ok) {
          setErrorMsg(res.error);
          return;
        }
        hostTokenRef.current = res.hostToken;
        sessionStorage.setItem(
          HOST_SESSION_KEY,
          JSON.stringify({ roomCode: res.room.roomCode, hostToken: res.hostToken })
        );
        setRoom(res.room);
        setSnapshot(null);
        setView('room');
      });
    },
    [selectedGameId]
  );

  const handleChooseGame = useCallback(
    (game: GameDefinition) => {
      const socket = socketRef.current;
      const hostToken = hostTokenRef.current;
      setSelectedGameId(game.id);
      setErrorMsg(null);

      if (
        socket &&
        room &&
        hostToken &&
        room.phase === 'lobby' &&
        room.players.length <= game.maxPlayers
      ) {
        if (room.gameId === game.id) {
          setView('room');
          return;
        }
        socket.emit(
          'host:select_game',
          { roomCode: room.roomCode, hostToken, gameId: game.id },
          (res) => {
            if (!res.ok) {
              createNewRoom(room.selectedHostIp ?? undefined, game.id);
              return;
            }
            setRoom(res.room);
            setView('room');
          }
        );
        return;
      }

      createNewRoom(room?.selectedHostIp ?? undefined, game.id);
    },
    [createNewRoom, room]
  );

  useEffect(() => {
    void fetchNetworkInterfaces();

    const socket: HostSocket = io({
      transports: ['websocket', 'polling'],
      reconnection: true,
      reconnectionDelay: 500,
      reconnectionDelayMax: 2000,
    });
    socketRef.current = socket;

    socket.on('connect', () => {
      setSocketConnected(true);
      setErrorMsg(null);

      const rawSaved = sessionStorage.getItem(HOST_SESSION_KEY);
      if (rawSaved) {
        try {
          const saved = JSON.parse(rawSaved) as StoredHostSession;
          socket.emit(
            'host:reclaim_room',
            { roomCode: saved.roomCode, hostToken: saved.hostToken },
            (res) => {
              if (res.ok) {
                hostTokenRef.current = saved.hostToken;
                setSelectedGameId(res.room.gameId);
                setRoom(res.room);
                setView('room');
              } else {
                sessionStorage.removeItem(HOST_SESSION_KEY);
                setView('games');
              }
            }
          );
          return;
        } catch {
          sessionStorage.removeItem(HOST_SESSION_KEY);
        }
      }
    });

    socket.on('disconnect', () => {
      setSocketConnected(false);
    });

    socket.on('room:updated', (nextRoom) => {
      setRoom(nextRoom);
    });

    socket.on('game:state', (nextSnapshot) => {
      setSnapshot(nextSnapshot);
    });

    return () => {
      socket.disconnect();
      socketRef.current = null;
    };
  }, [fetchNetworkInterfaces]);

  const sendHostCommand = useCallback(
    (
      event:
        | 'host:start_game'
        | 'host:restart_game'
        | 'host:end_game'
        | 'host:back_to_lobby'
    ) => {
      const socket = socketRef.current;
      const hostToken = hostTokenRef.current;
      if (!socket || !room || !hostToken) return;
      setErrorMsg(null);
      socket.emit(event, { roomCode: room.roomCode, hostToken }, (res) => {
        if (!res.ok) {
          setErrorMsg(res.error);
        } else {
          setRoom(res.room);
          if (res.room.phase === 'lobby') {
            setShowQrModal(false);
          }
        }
      });
    },
    [room]
  );

  const handleSelectIp = useCallback(
    (ip: string) => {
      const socket = socketRef.current;
      const hostToken = hostTokenRef.current;
      if (!socket || !room || !hostToken) return;
      setErrorMsg(null);
      socket.emit('host:select_ip', { roomCode: room.roomCode, hostToken, ip }, (res) => {
        if (!res.ok) {
          setErrorMsg(res.error);
        } else {
          setRoom(res.room);
        }
      });
    },
    [room]
  );

  const handleCopyUrl = useCallback(async () => {
    if (!room?.joinUrl) return;
    try {
      await navigator.clipboard.writeText(room.joinUrl);
      setCopiedUrl(true);
      setTimeout(() => setCopiedUrl(false), 1800);
    } catch {
      // Clipboard may be unavailable in insecure context
    }
  }, [room?.joinUrl]);

  const maxPlayers = room?.maxPlayers ?? MAX_PLAYERS;

  const slots = useMemo(() => {
    const bySlot = new Map(
      (room?.players ?? []).map((p) => [p.slotIndex, p])
    );
    return Array.from({ length: maxPlayers }, (_, i) => bySlot.get(i) ?? null);
  }, [maxPlayers, room?.players]);

  const totalJoined = room?.players.length ?? 0;
  const connectedCount = room?.connectedCount ?? 0;
  const phase = room?.phase ?? 'lobby';
  const activeStep =
    view === 'landing'
      ? 'landing'
      : view === 'games'
        ? 'games'
        : phase === 'lobby'
          ? 'lobby'
          : 'arena';

  return (
    <div
      className="host-studio-outer"
      data-phase={view === 'landing' ? 'landing' : view === 'games' ? 'games' : phase}
    >
      <DoodleCursor />
      <div className={`host-shell ${view === 'landing' ? 'host-shell-landing' : ''}`}>
        <div className="pb-grid-overlay" aria-hidden="true" />
        <div className="pb-watermark" aria-hidden="true">
          {view === 'landing'
            ? 'PULSEBIT'
            : view === 'games'
              ? 'RETRO'
              : phase === 'lobby'
                ? 'LOBBY'
                : 'ARENA'}
        </div>

        <header className="top-bar">
          <nav className="pb-nav-track" aria-label="Session Stages">
            <button
              type="button"
              className={`pb-nav-item ${activeStep === 'landing' ? 'active' : ''}`}
              onClick={() => setView('landing')}
              data-testid="nav-home-btn"
            >
              Home
            </button>
            <button
              type="button"
              className={`pb-nav-item ${activeStep === 'games' ? 'active' : ''}`}
              onClick={() => setView('games')}
              data-testid="change-game-btn"
            >
              Games
            </button>
            <button
              type="button"
              className={`pb-nav-item ${activeStep === 'lobby' ? 'active' : ''}`}
              disabled={!room}
              onClick={() => {
                if (room && phase !== 'lobby') {
                  sendHostCommand('host:back_to_lobby');
                }
                setView('room');
              }}
            >
              Lobby
            </button>
            <button
              type="button"
              className={`pb-nav-item ${activeStep === 'arena' ? 'active' : ''}`}
              disabled={!room || totalJoined === 0}
              onClick={() => {
                if (room && phase === 'lobby' && totalJoined > 0) {
                  sendHostCommand('host:start_game');
                }
                setView('room');
              }}
            >
              Arena
            </button>
          </nav>

          <div className="brand-group">
            <PlayBitDpadLogo size={28} />
            <h1 className="brand-title">PULSEBIT</h1>
            <span className="campus-sticker">CAMPUS ARCADE</span>
          </div>

          <div className="top-right-cluster">
            <div className="pill" data-testid="server-status">
              <span className={`status-dot ${socketConnected ? '' : 'offline'}`} />
              <span>{socketConnected ? 'LIVE' : 'SYNC...'}</span>
            </div>

            {view === 'landing' ? (
              <>
                {room && (
                  <button
                    type="button"
                    className="btn-pill-cream"
                    onClick={() => setView('room')}
                    data-testid="resume-room-btn"
                  >
                    ROOM {room.roomCode}
                  </button>
                )}
                <button
                  type="button"
                  className="btn-chamfer btn-chamfer-orange"
                  onClick={() => setView('games')}
                  data-testid="header-play-btn"
                >
                  PLAY NOW
                </button>
              </>
            ) : view === 'games' ? (
              room ? (
                <button
                  type="button"
                  className="btn-pill-cream"
                  onClick={() => setView('room')}
                  data-testid="resume-room-btn"
                >
                  ROOM {room.roomCode}
                </button>
              ) : (
                <span className="pb-year-tag">/ 2026</span>
              )
            ) : (
              <>
                {room && (
                  <div className="pill pill-mono" data-testid="room-code-pill">
                    {room.roomCode}
                  </div>
                )}
                {room && (
                  <div className="pill" data-testid="player-count-pill">
                    {connectedCount}/{maxPlayers}P
                  </div>
                )}
                <button
                  type="button"
                  className="btn-pill-cream"
                  onClick={() => createNewRoom(room?.selectedHostIp ?? undefined, room?.gameId)}
                  data-testid="create-room-btn"
                >
                  NEW ROOM
                </button>

                {phase === 'lobby' ? (
                  <button
                    type="button"
                    className="btn-chamfer btn-chamfer-orange"
                    disabled={!room || totalJoined === 0}
                    onClick={() => sendHostCommand('host:start_game')}
                    data-testid="start-game-btn"
                  >
                    START GAME
                  </button>
                ) : (
                  <>
                    <button
                      type="button"
                      className="btn-pill-cream"
                      onClick={() => setShowQrModal((prev) => !prev)}
                      data-testid="toggle-qr-btn"
                    >
                      JOIN QR
                    </button>
                    <button
                      type="button"
                      className="btn-pill-cream"
                      onClick={() => sendHostCommand('host:restart_game')}
                      data-testid="restart-game-btn"
                    >
                      RESTART
                    </button>
                    {phase === 'playing' && (
                      <button
                        type="button"
                        className="btn-chamfer btn-chamfer-orange"
                        onClick={() => sendHostCommand('host:end_game')}
                        data-testid="end-game-btn"
                      >
                        END GAME
                      </button>
                    )}
                    <button
                      type="button"
                      className="btn-chamfer btn-chamfer-white"
                      onClick={() => sendHostCommand('host:back_to_lobby')}
                      data-testid="back-to-lobby-btn"
                    >
                      LOBBY
                    </button>
                  </>
                )}
              </>
            )}
          </div>
        </header>

        {errorMsg && (
          <div style={{ padding: '4px 28px 0', zIndex: 10 }}>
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
              }
              setView('games');
            }}
          />
        ) : view === 'games' ? (
          <main className="game-select-stage" data-testid="game-selection-screen">
            <div className="game-select-hero">
              <div className="game-hero-left">
                <div className="hero-tag-row">
                  <span className="pb-year-tag">/ 2026 • WI-FI PARTY EDITION</span>
                  <span className="campus-sticker campus-sticker-mint">NO APP NEEDED</span>
                </div>
                <h2 className="game-hero-title">
                  A POCKET-SIZED
                  <span className="indent-1">PARTY CONSOLE</span>
                  <span className="indent-2">FOR YOUR SQUAD</span>
                </h2>
                <SketchSquiggle width={190} color="#FF6400" />
              </div>
              <div className="game-hero-right">
                <SketchSparkles />
                <p className="game-hero-sub">
                  Pick a cartridge below before opening the waiting room. Lobby slots, QR capacity, and arena spawn pads adapt automatically.
                </p>
                <div className="game-hero-display-word">PLAY</div>
              </div>
            </div>

            <div className="game-catalog-grid">
              {GAME_CATALOG.map((game) => {
                const isSelected = selectedGameId === game.id;
                const isActiveRoomGame = room?.gameId === game.id;
                return (
                  <article
                    key={game.id}
                    className={`game-card ${isSelected ? 'selected' : ''}`}
                    data-testid={`game-card-${game.id}`}
                  >
                    <div className="game-card-top-row">
                      <span className="pb-year-tag">{game.badge}</span>
                      {isActiveRoomGame && <span className="game-active-tag">LOADED</span>}
                    </div>

                    <PixelGameThumbnail maxPlayers={game.maxPlayers} accentColor={game.accentColor} />

                    <div className="game-card-head">
                      <h3 className="game-card-title">{game.name}</h3>
                      <p className="game-card-tagline">{game.tagline}</p>
                    </div>

                    <div className="game-card-hardware-footer">
                      <HardwareVents />
                      <SpeakerMatrix rows={3} cols={5} />
                    </div>

                    <button
                      type="button"
                      className={`btn-chamfer ${
                        isSelected ? 'btn-chamfer-orange' : 'btn-chamfer-white'
                      } game-card-cta`}
                      disabled={!socketConnected}
                      onClick={() => handleChooseGame(game)}
                      data-testid={`select-game-${game.id}`}
                    >
                      {!socketConnected
                        ? 'SYNCING...'
                        : isActiveRoomGame && room?.phase === 'lobby'
                          ? `OPEN ${game.maxPlayers}P LOBBY`
                          : `PLAY ${game.maxPlayers}P`}
                    </button>
                  </article>
                );
              })}
            </div>
          </main>
        ) : phase === 'lobby' ? (
          <main className="lobby-stage">
            <section className="panel console-panel" aria-label="Room QR Code and Network Setup">
              <div className="console-panel-head">
                <div>
                  <span className="pb-year-tag">/ {room?.gameName?.toUpperCase() ?? 'ARENA'} • {maxPlayers}P</span>
                  <div className="room-code-display" data-testid="room-code-display">
                    {room?.roomCode ?? '------'}
                  </div>
                </div>
                <button
                  type="button"
                  className="btn-chamfer btn-chamfer-white"
                  disabled={!room?.joinUrl}
                  onClick={() => void handleCopyUrl()}
                >
                  {copiedUrl ? 'COPIED' : 'COPY LINK'}
                </button>
              </div>

              {room?.qrDataUrl && room.joinUrl ? (
                <div className="qr-lcd-bezel">
                  <span className="campus-sticker qr-float-sticker">SCAN ME!</span>
                  <SketchCurvedArrow className="qr-float-arrow" />
                  <div className="qr-lcd-bar">
                    <span>SCAN TO CONNECT</span>
                    <span className="qr-lcd-dot" />
                  </div>
                  <div className="qr-img-well">
                    <img
                      src={room.qrDataUrl}
                      alt={`QR code to join room ${room.roomCode}`}
                      data-testid="qr-code-image"
                    />
                  </div>
                  <div className="join-url-pill" data-testid="join-url-text">
                    {room.joinUrl}
                  </div>
                </div>
              ) : (
                <div className="warning-banner" data-testid="no-lan-warning">
                  <strong>No reachable Wi-Fi/LAN IPv4 address detected.</strong>
                  <br />
                  Connect this laptop to a local Wi-Fi router or hotspot, then select the interface
                  below or enter your LAN IP manually.
                </div>
              )}

              <div className="console-detail-strip">
                <HardwareVents />
                <span className="console-detail-label">NO APP REQUIRED</span>
                <SpeakerMatrix rows={4} cols={5} />
              </div>

              <div className="network-box">
                <div className="network-box-head">
                  <label htmlFor="iface-select">LAN ADAPTER</label>
                  <button
                    type="button"
                    className="btn-pill-cream btn-mini"
                    onClick={() => void fetchNetworkInterfaces(true)}
                  >
                    REFRESH
                  </button>
                </div>

                <select
                  id="iface-select"
                  className="network-select"
                  value={room?.selectedHostIp ?? ''}
                  onChange={(e) => {
                    if (e.target.value) handleSelectIp(e.target.value);
                  }}
                >
                  {interfaces.length === 0 && <option value="">No LAN interface found</option>}
                  {interfaces.map((iface) => (
                    <option key={`${iface.name}-${iface.address}`} value={iface.address}>
                      {iface.name} — {iface.address}
                      {iface.recommended ? ' (Recommended)' : iface.reason ? ` (${iface.reason})` : ''}
                    </option>
                  ))}
                </select>

                <div style={{ display: 'flex', gap: 8 }}>
                  <input
                    id="manual-lan-ip"
                    name="manualLanIp"
                    type="text"
                    className="network-input"
                    placeholder="Manual LAN IP (e.g. 192.168.1.10)"
                    value={customIp}
                    onChange={(e) => setCustomIp(e.target.value)}
                  />
                  <button
                    type="button"
                    className="btn-pill-cream btn-mini"
                    onClick={() => {
                      if (customIp.trim()) handleSelectIp(customIp.trim());
                    }}
                  >
                    USE IP
                  </button>
                </div>
              </div>

              <details className="troubleshoot-card">
                <summary>Phone cannot connect? LAN guide</summary>
                <ul>
                  <li>Confirm phone &amp; laptop share the same Wi-Fi (disable mobile data / VPN).</li>
                  <li>Switch the LAN Adapter above if a virtual/Bluetooth IP was selected.</li>
                  <li>Allow Node.js / TCP port {window.location.port || '3000'} in Windows Firewall.</li>
                  <li>Disable AP / Client Isolation on guest routers.</li>
                </ul>
              </details>
            </section>

            <section className="panel roster-panel" aria-label="Connected Players Roster">
              <div className="roster-header">
                <div>
                  <span className="pb-year-tag">/ WAITING LOBBY</span>
                  <h2 className="roster-title">
                    {room?.gameName?.toUpperCase() ?? 'ARENA'} ({totalJoined} / {maxPlayers})
                  </h2>
                  <SketchSquiggle width={170} color="#FF6400" />
                </div>
                <div className="roster-meta-pills">
                  <SketchSparkles />
                  <span className="pill">
                    {connectedCount} READY • {Math.max(0, maxPlayers - totalJoined)} OPEN
                  </span>
                </div>
              </div>

              <div
                className="slot-grid"
                data-max-players={maxPlayers}
                data-testid="player-roster-grid"
              >
                {slots.map((player, index) =>
                  player ? (
                    <div
                      key={player.id}
                      className={`player-slot filled ${player.connected ? '' : 'disconnected'}`}
                      data-testid={`roster-player-${player.slotIndex}`}
                    >
                      <div className="slot-top">
                        <span className="slot-num">P{String(index + 1).padStart(2, '0')}</span>
                        <span
                          className="color-orb"
                          style={{ backgroundColor: player.colorHex }}
                        />
                      </div>
                      <div className="slot-name" title={player.name}>
                        {player.name}
                      </div>
                      <div className="slot-meta">
                        <span>{player.colorName}</span>
                        <span className={`conn-badge ${player.connected ? 'online' : 'offline'}`}>
                          {player.connected ? 'ONLINE' : 'OFFLINE'}
                        </span>
                      </div>
                    </div>
                  ) : (
                    <div key={`empty-${index}`} className="player-slot">
                      <div className="slot-top">
                        <span className="slot-num">P{String(index + 1).padStart(2, '0')}</span>
                        <span className="slot-open-tag">OPEN BAY</span>
                      </div>
                      <div className="slot-open-hint">Scan QR to sync controller</div>
                    </div>
                  )
                )}
              </div>

              <div className="lobby-footer">
                <div className="lobby-hint">
                  {totalJoined === 0
                    ? `Scan the QR screen on a phone to join (${maxPlayers} slots max).`
                    : `${connectedCount} player${connectedCount === 1 ? '' : 's'} synced. Ready to launch ${room?.gameName ?? 'Arena'}.`}
                </div>
                <button
                  type="button"
                  className="btn-chamfer btn-chamfer-orange"
                  disabled={!room || totalJoined === 0}
                  onClick={() => sendHostCommand('host:start_game')}
                >
                  LAUNCH ARENA ({connectedCount})
                </button>
              </div>
            </section>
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
                    <span className="mini-score-pill">{player.score}</span>
                    {!player.connected && (
                      <span className="mini-offline-tag">OFFLINE</span>
                    )}
                  </div>
                ))}
              </div>
              <div className="pill pill-mono">
                {snapshot ? `FIRST TO ${snapshot.scoreLimit} • ` : ''}TICK{' '}
                {snapshot?.tick ?? room?.tick ?? 0} • 35HZ
              </div>
            </div>

            <div className="arena-console-housing">
              <div className="arena-canvas-frame">
                <ArenaCanvas snapshot={snapshot} />

                {phase === 'ended' && (
                  <div className="ended-overlay">
                    <div className="ended-card">
                      <span className="pb-year-tag">/ SESSION COMPLETE</span>
                      <h2>
                        {snapshot?.winnerName
                          ? `${snapshot.winnerName.toUpperCase()} WINS!`
                          : 'ARENA ENDED'}
                      </h2>
                      <p>
                        {snapshot?.winnerName
                          ? `Reached ${snapshot.scoreLimit} eliminations in ${room?.gameName ?? 'Arena'}!`
                          : `All ${totalJoined} player identities remain paired in room ${room?.roomCode}.`}
                      </p>
                      <div className="ended-scoreboard">
                        {[...(snapshot?.players ?? room?.players ?? [])]
                          .sort((a, b) => b.score - a.score)
                          .slice(0, 6)
                          .map((p, idx) => (
                            <div key={p.id} className="ended-score-row">
                              <span>
                                #{idx + 1} {p.name}
                              </span>
                              <span>{p.score} PTS</span>
                            </div>
                          ))}
                      </div>
                      <div className="ended-actions">
                        <button
                          type="button"
                          className="btn-chamfer btn-chamfer-orange"
                          onClick={() => sendHostCommand('host:restart_game')}
                        >
                          PLAY AGAIN
                        </button>
                        <button
                          type="button"
                          className="btn-chamfer btn-chamfer-white"
                          onClick={() => sendHostCommand('host:back_to_lobby')}
                        >
                          BACK TO LOBBY
                        </button>
                      </div>
                    </div>
                  </div>
                )}
              </div>
              <div className="arena-console-chin">
                <HardwareVents />
                <span className="arena-chin-wordmark">
                  PULSEBIT • {room?.gameName?.toUpperCase() ?? 'ARENA'} ({maxPlayers}P)
                </span>
                <SpeakerMatrix rows={2} cols={6} />
              </div>
            </div>
          </main>
        )}

        {showQrModal && room?.qrDataUrl && (
          <div className="qr-modal-backdrop" onClick={() => setShowQrModal(false)}>
            <div className="qr-modal-card" onClick={(e) => e.stopPropagation()}>
              <div className="qr-modal-head">
                <span>ROOM {room.roomCode} • {room.gameName.toUpperCase()}</span>
                <button
                  type="button"
                  className="btn-pill-cream btn-mini"
                  onClick={() => setShowQrModal(false)}
                >
                  CLOSE
                </button>
              </div>
              <div className="qr-lcd-bezel">
                <div className="qr-img-well">
                  <img src={room.qrDataUrl} alt={`QR code for room ${room.roomCode}`} />
                </div>
                <div className="join-url-pill">{room.joinUrl}</div>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
