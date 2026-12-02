import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { io, type Socket } from 'socket.io-client';
import confetti from 'canvas-confetti';
import { motion } from 'motion/react';
import type {
  ClientToServerEvents,
  ConsoleNavDirection,
  PlayerSlotActionKind,
  ServerToClientEvents,
} from '../../../shared/events/index.js';
import {
  DEFAULT_GAME_ID,
  GAME_CATALOG,
  MAX_PLAYERS,
  getGameDefinition,
  type ConsoleCategory,
  type ConsoleScreen,
  type ConsoleState,
  type GameDefinition,
  type GameId,
  type GameSnapshot,
  type NetworkInterfaceInfo,
  type RemotePolicy,
  type RoomPublicState,
  type TransportProtocol,
} from '../../../shared/types/index.js';
import { getModeRules } from '../../../shared/game/layouts.js';
import {
  BorderBeam,
  InlineAccent,
  TiltedCard,
} from '../../shared/ui/ViralPrimitives.js';
import { hostSoundEngine } from './audio/SoundEngine.js';
import { ArenaCanvas } from './components/ArenaCanvas.js';
import { ConsoleLauncher } from './components/ConsoleLauncher.js';
import { ConsoleOverlay } from './components/ConsoleOverlay.js';
import { LandingHero } from './components/LandingHero.js';
import { DoodleCursor } from '../../shared/DoodleCursor.js';
import { ModeTacticalMap, PocketEraLogo } from './components/Doodles.js';
import { recordTelemetry } from './utils/telemetry.js';

type HostSocket = Socket<ServerToClientEvents, ClientToServerEvents>;
type HostView = 'console' | 'landing' | 'games' | 'room';
type CatalogFilter = 'all' | 'big-tier' | 'classic-arena';

const HOST_SESSION_KEY = 'pulse-arena:host-session';

interface StoredHostSession {
  roomCode: string;
  hostToken: string;
}

const MODE_SPEC_META: Record<
  GameId,
  { genreTag: string; specLabel: string; specValue: string }
> = {
  'vice-kombat': {
    genreTag: '2.5D FIGHTER',
    specLabel: 'FORMAT',
    specValue: 'BEST OF 3',
  },
  'rooftop-smash': {
    genreTag: 'PLATFORM BRAWL',
    specLabel: 'STOCKS',
    specValue: '3 LIVES',
  },
  'syndicate-raid': {
    genreTag: 'BOSS RAID',
    specLabel: 'CLASSES',
    specValue: '4 + BOSS',
  },
  'pc-gamepad': {
    genreTag: 'WINDOWS XINPUT',
    specLabel: 'TARGET',
    specValue: 'XBOX / STICK',
  },
  'duel-1v1': {
    genreTag: 'LASER DUEL',
    specLabel: 'BOUNCES',
    specValue: '2x WALL',
  },
  'quad-clash': {
    genreTag: 'TACTICAL TAG',
    specLabel: 'BOUNCES',
    specValue: '1x WALL',
  },
  'octo-scramble': {
    genreTag: 'DISC SCRAMBLE',
    specLabel: 'BOUNCES',
    specValue: '2x WALL',
  },
  'mega-arena': {
    genreTag: 'RING KNOCKOUT',
    specLabel: 'HAZARD',
    specValue: 'SHRINKING',
  },
  'hyper-blitz': {
    genreTag: 'PARTY BLITZ',
    specLabel: 'ROUNDS',
    specValue: 'MICRO-GAMES',
  },
  'vice-table': {
    genreTag: 'BLUFF & CARD',
    specLabel: 'TABLE',
    specValue: 'SOCIAL',
  },
  'syndicate-mole': {
    genreTag: 'SOCIAL DEDUCTION',
    specLabel: 'ROLES',
    specValue: 'HIDDEN MOLE',
  },
};

const PING_STALE_MS = 5_000;

function getTelemetrySessionId(joinUrl: string | null): string | undefined {
  if (!joinUrl) return undefined;
  try {
    return new URL(joinUrl).searchParams.get('telemetrySessionId') ?? undefined;
  } catch {
    return undefined;
  }
}

export function App() {
  const socketRef = useRef<HostSocket | null>(null);
  const hostTokenRef = useRef<string | null>(null);
  const confettiFiredRef = useRef<string | null>(null);
  const lastQrShownRoomRef = useRef<string | null>(null);
  const lastTelemetryPhaseRef = useRef<string | null>(null);
  const matchStartedAtRef = useRef<number | null>(null);
  const telemetrySessionIdRef = useRef<string | undefined>(undefined);

  const [socketConnected, setSocketConnected] = useState(false);
  const [view, setView] = useState<HostView>(() => {
    if (typeof window === 'undefined') return 'console';
    if (window.location.search.includes('showcase')) return 'landing';
    return 'console';
  });
  const [catalogFilter, setCatalogFilter] = useState<CatalogFilter>('all');
  const [selectedGameId, setSelectedGameId] = useState<GameId>('hyper-blitz');
  const [room, setRoom] = useState<RoomPublicState | null>(null);
  const [snapshot, setSnapshot] = useState<GameSnapshot | null>(null);
  const [pingByPlayer, setPingByPlayer] = useState<Record<string, number>>({});
  const [interfaces, setInterfaces] = useState<NetworkInterfaceInfo[]>([]);
  const [customIp, setCustomIp] = useState('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [copiedUrl, setCopiedUrl] = useState(false);
  const [showQrModal, setShowQrModal] = useState(false);
  const [soundMuted, setSoundMuted] = useState(false);
  const [tlsStatus, setTlsStatus] = useState<{
    httpsEnabled: boolean;
    httpPort: number;
    httpsPort: number | null;
    caFingerprint256: string | null;
  } | null>(null);
  const [showTrustQr, setShowTrustQr] = useState(false);
  const [trustQrData, setTrustQrData] = useState<{ trustUrl: string; qrDataUrl: string } | null>(
    null
  );

  const toggleSound = useCallback(() => {
    setSoundMuted((prev) => {
      const next = !prev;
      hostSoundEngine.setMuted(next);
      return next;
    });
  }, []);

  const handleBotCommand = useCallback(
    (kind: 'host:add_bot' | 'host:remove_bot') => {
      const socket = socketRef.current;
      const hostToken = hostTokenRef.current;
      if (!socket || !room || !hostToken) return;
      setErrorMsg(null);
      socket.emit(kind, { roomCode: room.roomCode, hostToken }, (res) => {
        if (!res.ok) setErrorMsg(res.error);
        else setRoom(res.room);
      });
    },
    [room]
  );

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

  const fetchTlsStatus = useCallback(async () => {
    try {
      const res = await fetch('/api/tls/status');
      if (!res.ok) return;
      const data = (await res.json()) as {
        httpsEnabled: boolean;
        httpPort: number;
        httpsPort: number | null;
        caFingerprint256: string | null;
      };
      setTlsStatus(data);
    } catch {
      // Ignore transient fetch errors
    }
  }, []);

  const createNewRoom = useCallback(
    (preferredIp?: string, gameId?: GameId, stayInConsole = true) => {
      const socket = socketRef.current;
      if (!socket) return;
      const targetGameId = gameId ?? selectedGameId;
      setErrorMsg(null);
      setSelectedGameId(targetGameId);
      socket.emit(
        'host:create_room',
        { preferredIp, gameId: targetGameId, consoleMode: true },
        (res) => {
          if (!res.ok) {
            setErrorMsg(res.error);
            return;
          }
          hostTokenRef.current = res.hostToken;
          telemetrySessionIdRef.current = getTelemetrySessionId(res.room.joinUrl);
          recordTelemetry({ type: 'room_created' }, telemetrySessionIdRef.current);
          sessionStorage.setItem(
            HOST_SESSION_KEY,
            JSON.stringify({ roomCode: res.room.roomCode, hostToken: res.hostToken })
          );
          setRoom(res.room);
          setSnapshot(null);
          setView(stayInConsole ? 'console' : 'room');
        }
      );
    },
    [selectedGameId]
  );

  const handleChooseGame = useCallback(
    (game: GameDefinition) => {
      const socket = socketRef.current;
      const hostToken = hostTokenRef.current;
      setSelectedGameId(game.id);
      setErrorMsg(null);

      if (socket && room && hostToken && room.phase === 'lobby') {
        socket.emit(
          'host:select_game',
          { roomCode: room.roomCode, hostToken, gameId: game.id, allowBench: true },
          (res) => {
            if (!res.ok) {
              createNewRoom(room.selectedHostIp ?? undefined, game.id, false);
              return;
            }
            setRoom(res.room);
            setView('console');
          }
        );
        return;
      }

      createNewRoom(room?.selectedHostIp ?? undefined, game.id, true);
    },
    [createNewRoom, room]
  );

  useEffect(() => {
    void fetchNetworkInterfaces();
    void fetchTlsStatus();

    const socket: HostSocket = io({
      transports: ['websocket', 'polling'],
      reconnection: true,
      reconnectionDelay: 500,
      reconnectionDelayMax: 2000,
    });
    socketRef.current = socket;

    const autoProvisionConsoleRoom = () => {
      socket.emit(
        'host:create_room',
        { gameId: 'hyper-blitz', consoleMode: true },
        (res) => {
          if (!res.ok) {
            setErrorMsg(res.error);
            return;
          }
          hostTokenRef.current = res.hostToken;
          sessionStorage.setItem(
            HOST_SESSION_KEY,
            JSON.stringify({ roomCode: res.room.roomCode, hostToken: res.hostToken })
          );
          setSelectedGameId(res.room.gameId);
          setRoom(res.room);
          setSnapshot(null);
        }
      );
    };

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
              } else {
                sessionStorage.removeItem(HOST_SESSION_KEY);
                autoProvisionConsoleRoom();
              }
            }
          );
          return;
        } catch {
          sessionStorage.removeItem(HOST_SESSION_KEY);
        }
      }

      autoProvisionConsoleRoom();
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

    const pingTimers = new Map<string, number>();
    socket.on('player:ping_report', ({ playerId, rttMs }) => {
      setPingByPlayer((prev) => ({ ...prev, [playerId]: rttMs }));
      window.clearTimeout(pingTimers.get(playerId));
      pingTimers.set(
        playerId,
        window.setTimeout(() => {
          pingTimers.delete(playerId);
          setPingByPlayer(({ [playerId]: _stale, ...rest }) => rest);
        }, PING_STALE_MS)
      );
    });

    return () => {
      for (const timer of pingTimers.values()) window.clearTimeout(timer);
      socket.disconnect();
      socketRef.current = null;
    };
  }, [fetchNetworkInterfaces]);

  const phase = room?.phase ?? 'lobby';

  useEffect(() => {
    if (!room?.qrDataUrl || lastQrShownRoomRef.current === room.roomCode) return;
    lastQrShownRoomRef.current = room.roomCode;
    telemetrySessionIdRef.current =
      getTelemetrySessionId(room.joinUrl) ?? telemetrySessionIdRef.current;
    recordTelemetry({ type: 'qr_shown' }, telemetrySessionIdRef.current);
  }, [room?.qrDataUrl, room?.roomCode]);

  useEffect(() => {
    const previousPhase = lastTelemetryPhaseRef.current;
    if (phase === 'playing' && previousPhase !== 'playing') {
      matchStartedAtRef.current = Date.now();
      recordTelemetry({ type: 'match_started' }, telemetrySessionIdRef.current);
    } else if (phase === 'ended' && previousPhase === 'playing') {
      const durationMs = Math.max(0, Date.now() - (matchStartedAtRef.current ?? Date.now()));
      recordTelemetry({
        type: 'match_ended',
        durationMs,
        playerCount: room?.connectedCount ?? room?.players.length ?? 0,
      }, telemetrySessionIdRef.current);
      matchStartedAtRef.current = null;
    } else if (phase === 'lobby') {
      matchStartedAtRef.current = null;
    }
    lastTelemetryPhaseRef.current = phase;
  }, [phase, room]);

  useEffect(() => {
    const handlePageHide = () =>
      recordTelemetry({ type: 'session_ended' }, telemetrySessionIdRef.current);
    window.addEventListener('pagehide', handlePageHide);
    return () => window.removeEventListener('pagehide', handlePageHide);
  }, []);

  useEffect(() => {
    const key = room ? `${room.roomCode}:${phase}:${snapshot?.tick ?? 0}` : null;
    if (phase === 'ended' && key && confettiFiredRef.current !== `${room?.roomCode}:ended`) {
      confettiFiredRef.current = `${room?.roomCode}:ended`;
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
  }, [phase, room, snapshot?.tick]);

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
          if (event === 'host:restart_game') {
            recordTelemetry({ type: 'rematch_clicked' }, telemetrySessionIdRef.current);
            matchStartedAtRef.current = Date.now();
            lastTelemetryPhaseRef.current = 'playing';
            recordTelemetry({ type: 'match_started' }, telemetrySessionIdRef.current);
          }
          if (res.room.phase === 'lobby') {
            setShowQrModal(false);
          }
        }
      });
    },
    [room]
  );

  useEffect(() => {
    if (!showTrustQr || !room?.selectedHostIp || !tlsStatus?.httpsEnabled) return;
    const url = `/api/tls/trust-qr?ip=${encodeURIComponent(room.selectedHostIp)}&room=${encodeURIComponent(room.roomCode)}`;
    fetch(url)
      .then((res) => (res.ok ? res.json() : null))
      .then((data: { ok?: boolean; trustUrl?: string; qrDataUrl?: string } | null) => {
        if (data?.ok && data.trustUrl && data.qrDataUrl) {
          setTrustQrData({ trustUrl: data.trustUrl, qrDataUrl: data.qrDataUrl });
        }
      })
      .catch(() => {
        // Ignore transient QR fetch error
      });
  }, [room?.roomCode, room?.selectedHostIp, showTrustQr, tlsStatus?.httpsEnabled]);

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

  const handleSetProtocol = useCallback(
    (protocol: TransportProtocol) => {
      const socket = socketRef.current;
      const hostToken = hostTokenRef.current;
      if (!socket || !room || !hostToken) return;
      setErrorMsg(null);
      socket.emit(
        'host:set_protocol',
        { roomCode: room.roomCode, hostToken, protocol },
        (res) => {
          if (!res.ok) {
            setErrorMsg(res.error);
          } else {
            setRoom(res.room);
          }
        }
      );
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

  const consoleState: ConsoleState = room?.console ?? {
    enabled: true,
    screen: 'library',
    category: 'all',
    focusedGameId: selectedGameId,
    leaderPlayerId: null,
    remotePolicy: 'leader',
    quickMenuOpen: false,
    paused: false,
    launchingGameId: null,
    bootStartedAt: null,
  };

  const handleConsoleNav = useCallback(
    (dir: ConsoleNavDirection) => {
      const socket = socketRef.current;
      if (!socket || !room) return;
      setErrorMsg(null);
      socket.emit('console:navigate', { roomCode: room.roomCode, dir }, (res) => {
        if (!res.ok) setErrorMsg(res.error);
        else setRoom(res.room);
      });
    },
    [room]
  );

  const handleConsoleSetScreen = useCallback(
    (payload: { screen?: ConsoleScreen; category?: ConsoleCategory; focusedGameId?: GameId }) => {
      const socket = socketRef.current;
      if (!socket || !room) return;
      setErrorMsg(null);
      socket.emit('console:set_screen', { roomCode: room.roomCode, ...payload }, (res) => {
        if (!res.ok) setErrorMsg(res.error);
        else {
          setRoom(res.room);
          if (payload.focusedGameId) setSelectedGameId(payload.focusedGameId);
        }
      });
    },
    [room]
  );

  const handleConsoleStageGame = useCallback(
    (gameId: GameId) => {
      const socket = socketRef.current;
      if (!socket || !room) return;
      setErrorMsg(null);
      socket.emit('console:stage_game', { roomCode: room.roomCode, gameId }, (res) => {
        if (!res.ok) setErrorMsg(res.error);
        else {
          setRoom(res.room);
          socket.emit('console:set_screen', { roomCode: room.roomCode, screen: 'slots' }, (sRes) => {
            if (sRes.ok) setRoom(sRes.room);
          });
        }
      });
    },
    [room]
  );

  const handleConsoleLaunch = useCallback(
    (gameId?: GameId) => {
      const socket = socketRef.current;
      if (!socket || !room) return;
      setErrorMsg(null);
      socket.emit('console:launch_game', { roomCode: room.roomCode, gameId }, (res) => {
        if (!res.ok) setErrorMsg(res.error);
        else setRoom(res.room);
      });
    },
    [room]
  );

  const handleConsoleQuickMenu = useCallback(
    (open: boolean) => {
      const socket = socketRef.current;
      if (!socket || !room) return;
      socket.emit('console:quick_menu', { roomCode: room.roomCode, open }, (res) => {
        if (!res.ok) setErrorMsg(res.error);
        else setRoom(res.room);
      });
    },
    [room]
  );

  const handleConsoleReturnHome = useCallback(
    (targetScreen: ConsoleScreen = 'library') => {
      const socket = socketRef.current;
      if (!socket || !room) return;
      socket.emit('console:return_home', { roomCode: room.roomCode, targetScreen }, (res) => {
        if (!res.ok) setErrorMsg(res.error);
        else {
          setRoom(res.room);
          setView('console');
        }
      });
    },
    [room]
  );

  const handleConsoleSetPolicy = useCallback(
    (remotePolicy: RemotePolicy) => {
      const socket = socketRef.current;
      if (!socket || !room) return;
      socket.emit('console:set_policy', { roomCode: room.roomCode, remotePolicy }, (res) => {
        if (!res.ok) setErrorMsg(res.error);
        else setRoom(res.room);
      });
    },
    [room]
  );

  const handleConsoleTransferLeader = useCallback(
    (targetPlayerId: string) => {
      const socket = socketRef.current;
      if (!socket || !room) return;
      socket.emit(
        'console:transfer_leader',
        { roomCode: room.roomCode, targetPlayerId },
        (res) => {
          if (!res.ok) setErrorMsg(res.error);
          else setRoom(res.room);
        }
      );
    },
    [room]
  );

  const handleConsoleSlotAction = useCallback(
    (action: PlayerSlotActionKind, targetSlotIndex?: number, targetPlayerId?: string) => {
      const socket = socketRef.current;
      if (!socket || !room) return;
      setErrorMsg(null);
      socket.emit(
        'player:slot_action',
        { roomCode: room.roomCode, action, targetSlotIndex, targetPlayerId },
        (res) => {
          if (!res.ok) setErrorMsg(res.error);
          else setRoom(res.room);
        }
      );
    },
    [room]
  );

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

  const slots = useMemo(() => {
    const bySlot = new Map(
      (room?.players ?? []).map((p) => [p.slotIndex, p])
    );
    return Array.from({ length: maxPlayers }, (_, i) => bySlot.get(i) ?? null);
  }, [maxPlayers, room?.players]);

  const filteredGames = useMemo(
    () =>
      catalogFilter === 'all'
        ? GAME_CATALOG
        : GAME_CATALOG.filter((g) => g.category === catalogFilter),
    [catalogFilter]
  );

  const totalJoined = room?.players.length ?? 0;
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
    <div
      className="host-shell"
      data-phase={view === 'landing' ? 'landing' : view === 'games' ? 'games' : phase}
    >
      <div className="pa-mesh-dots" aria-hidden="true" />
      <DoodleCursor />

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
                onClick={() => createNewRoom(room?.selectedHostIp ?? undefined, room?.gameId, true)}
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
                    onClick={() => sendHostCommand('host:restart_game')}
                    data-testid="restart-game-btn"
                  >
                    REMATCH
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
                  { id: 'all', label: 'ALL 8 MODES' },
                  { id: 'big-tier', label: '60HZ PRO MODES' },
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
                      <span className="spec-lbl">
                        {game.modeKind === 'arena' ? 'TARGET' : 'TYPE'}
                      </span>
                      <strong>
                        {game.modeKind === 'arena'
                          ? `${rules.scoreLimit} PTS`
                          : game.modeKind.toUpperCase()}
                      </strong>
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
          {/* LEFT: CERAMIC QR PASS & NETWORK BRIDGE */}
          <section className="pa-glass-panel qr-panel" aria-label="Room QR Code and Network Setup">
            <div className="pa-room-head">
              <div>
                <div className="pa-room-sub">
                  {room?.gameName?.toUpperCase() ?? 'ARENA'} // {maxPlayers} PLAYER CAPACITY
                </div>
                <div className="pa-room-code" data-testid="room-code-display">
                  {room?.roomCode ?? '------'}
                </div>
              </div>
              <button
                type="button"
                className="pa-btn pa-btn-glass"
                disabled={!room?.joinUrl}
                onClick={() => void handleCopyUrl()}
              >
                {copiedUrl ? 'COPIED ✓' : 'COPY URL'}
              </button>
            </div>

            {room?.qrDataUrl && room.joinUrl ? (
              <div className="pa-qr-ticket">
                <BorderBeam colorFrom="#22D3EE" colorTo="#FF5C35" durationSec={6} />
                <div className="pa-ticket-top">
                  <span className="pa-ticket-title">PHONE CONTROLLER PASS</span>
                  <span className="pa-ticket-tag">SCAN CAMERA</span>
                </div>
                <div className="pa-qr-img-box">
                  <img
                    src={room.qrDataUrl}
                    alt={`QR code to join room ${room.roomCode}`}
                    data-testid="qr-code-image"
                  />
                </div>
                <div className="pa-join-url" data-testid="join-url-text">
                  {room.joinUrl}
                </div>
              </div>
            ) : (
              <div className="warning-banner" data-testid="no-lan-warning">
                <strong>No reachable Wi-Fi/LAN IPv4 address detected.</strong>
                <br />
                Connect to Wi-Fi or hotspot and pick your adapter below.
              </div>
            )}

            <div className="pa-network-box">
              <div className="pa-net-head">
                <label htmlFor="iface-select">HOST WI-FI ADAPTER</label>
                <button
                  type="button"
                  className="pa-btn pa-btn-glass pa-btn-xs"
                  onClick={() => void fetchNetworkInterfaces(true)}
                >
                  REFRESH
                </button>
              </div>

              <select
                id="iface-select"
                className="pa-select"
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

              <div className="pa-net-manual-row">
                <input
                  id="manual-lan-ip"
                  name="manualLanIp"
                  type="text"
                  className="pa-input"
                  placeholder="Manual IP (e.g. 192.168.1.10)"
                  value={customIp}
                  onChange={(e) => setCustomIp(e.target.value)}
                />
                <button
                  type="button"
                  className="pa-btn pa-btn-glass pa-btn-xs"
                  onClick={() => {
                    if (customIp.trim()) handleSelectIp(customIp.trim());
                  }}
                >
                  USE IP
                </button>
              </div>
            </div>

            {tlsStatus?.httpsEnabled && (
              <div className="pa-tls-box" data-testid="host-tls-panel">
                <div className="pa-tls-row">
                  <span
                    className={`pa-tls-badge ${room?.protocol === 'http' ? 'http' : ''}`}
                    data-testid="host-protocol-badge"
                  >
                    {room?.protocol === 'https'
                      ? `HTTPS • GYRO READY (:${tlsStatus.httpsPort})`
                      : `HTTP • NO CERT PROMPT (:${tlsStatus.httpPort})`}
                  </span>
                  <div className="pa-tls-actions">
                    <button
                      type="button"
                      className="pa-btn pa-btn-glass pa-btn-xs"
                      onClick={() =>
                        handleSetProtocol(room?.protocol === 'https' ? 'http' : 'https')
                      }
                      data-testid="toggle-protocol-btn"
                    >
                      {room?.protocol === 'https' ? 'USE HTTP' : 'USE HTTPS'}
                    </button>
                    <button
                      type="button"
                      className="pa-btn pa-btn-glass pa-btn-xs"
                      onClick={() => setShowTrustQr((prev) => !prev)}
                      data-testid="toggle-trust-qr-btn"
                    >
                      {showTrustQr ? 'HIDE CERT' : 'CERT QR'}
                    </button>
                  </div>
                </div>

                {showTrustQr && (
                  <div className="pa-tls-qr-card" data-testid="host-trust-qr-card">
                    {trustQrData ? (
                      <>
                        <img
                          src={trustQrData.qrDataUrl}
                          alt="Scan to install local Root CA certificate on your phone"
                        />
                        <div className="pa-tls-meta">
                          Scan this first to trust Local CA for Safari/Chrome HTTPS + Gyro:
                          <br />
                          <strong>{trustQrData.trustUrl}</strong>
                        </div>
                      </>
                    ) : (
                      <div className="pa-tls-meta">Generating Local CA trust QR...</div>
                    )}
                    <a
                      href="/api/tls/ca.crt"
                      download="pulse-arena-local-ca.crt"
                      className="pa-btn pa-btn-glass pa-btn-xs"
                    >
                      DOWNLOAD CA.CRT
                    </a>
                  </div>
                )}
              </div>
            )}

            <details className="pa-troubleshoot">
              <summary>Phone connection guide</summary>
              <ul>
                <li>Ensure phone &amp; laptop share the same Wi-Fi (disable VPN / mobile data).</li>
                <li>Pick your Wi-Fi IPv4 adapter above if a virtual adapter appears.</li>
                <li>
                  For <strong>Gyro &amp; Motion</strong> on iOS/Android, keep{' '}
                  <strong>HTTPS</strong> active and scan <strong>CERT QR</strong> once to trust the
                  local CA (or tap Advanced → Proceed on Chrome).
                </li>
                <li>
                  Allow TCP ports {room?.httpPort ?? window.location.port ?? '3000'}
                  {tlsStatus?.httpsPort ? ` & ${tlsStatus.httpsPort}` : ''} in Windows Firewall.
                </li>
              </ul>
            </details>
          </section>

          {/* RIGHT: CONNECTED SQUAD BAYS */}
          <section className="pa-glass-panel roster-panel" aria-label="Connected Players Roster">
            <div className="pa-roster-header">
              <div>
                <div className="pa-kicker">SQUAD WAITING BAY</div>
                <h2 className="pa-roster-title">
                  {room?.gameName?.toUpperCase() ?? 'ARENA'} // {totalJoined} OF {maxPlayers} JOINED
                </h2>
              </div>
              <div className="pa-roster-meta">
                <button
                  type="button"
                  className="pa-btn pa-btn-glass pa-btn-xs"
                  disabled={!room || totalJoined >= maxPlayers}
                  onClick={() => handleBotCommand('host:add_bot')}
                  data-testid="add-bot-btn"
                >
                  + ADD AI BOT
                </button>
                <button
                  type="button"
                  className="pa-btn pa-btn-glass pa-btn-xs"
                  disabled={!room || !room.players.some((p) => p.isBot)}
                  onClick={() => handleBotCommand('host:remove_bot')}
                  data-testid="remove-bot-btn"
                >
                  - BOT
                </button>
                <span className="pa-status-chip pa-chip-aqua">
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
                  <motion.div
                    key={player.id}
                    initial={{ scale: 0.9, opacity: 0 }}
                    animate={{ scale: 1, opacity: 1 }}
                    transition={{ type: 'spring', stiffness: 360, damping: 24 }}
                    className={`player-slot filled ${player.connected ? '' : 'disconnected'}`}
                    style={{ '--slot-color': player.colorHex } as React.CSSProperties}
                    data-testid={`roster-player-${player.slotIndex}`}
                  >
                    <div className="slot-top">
                      <span className="slot-num">
                        {player.isBot ? `BOT ${String(index + 1).padStart(2, '0')}` : `P${String(index + 1).padStart(2, '0')}`}
                      </span>
                      <span
                        className={`conn-badge ${player.connected ? 'online' : 'offline'}`}
                      >
                        {player.connected ? 'READY' : 'OFFLINE'}
                      </span>
                    </div>
                    <div className="slot-name" title={player.name}>
                      {player.name}
                    </div>
                    <div className="slot-meta">
                      <span
                        className="color-orb"
                        style={{ backgroundColor: player.colorHex }}
                      />
                      <span>{player.colorName}</span>
                      {player.connected && pingByPlayer[player.id] !== undefined && (
                        <span data-testid={`roster-ping-${player.slotIndex}`}>
                          {pingByPlayer[player.id]} ms
                        </span>
                      )}
                    </div>
                  </motion.div>
                ) : (
                  <div key={`empty-${index}`} className="player-slot">
                    <div className="slot-top">
                      <span className="slot-num">SLOT {String(index + 1).padStart(2, '0')}</span>
                      <span className="slot-open-tag">OPEN</span>
                    </div>
                    <div className="slot-open-hint">Scan QR on phone to join</div>
                  </div>
                )
              )}
            </div>

            <div className="pa-lobby-footer">
              <div className="pa-lobby-hint">
                {totalJoined === 0
                  ? `Waiting for at least 1 phone or AI bot to launch (${maxPlayers} players max).`
                  : `${connectedCount} player${connectedCount === 1 ? '' : 's'} connected to ${room?.gameName ?? 'Arena'}.`}
              </div>
              <button
                type="button"
                className="pa-btn pa-btn-ceramic pa-btn-lg"
                disabled={!room || totalJoined === 0}
                onClick={() => sendHostCommand('host:start_game')}
              >
                START MATCH ({connectedCount}) →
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
            </div>
          </div>

          <div className="arena-canvas-frame">
            <ArenaCanvas
              snapshot={snapshot}
              modeKind={room?.modeKind ?? getGameDefinition(selectedGameId).modeKind}
            />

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
                  <div className="ended-actions">
                    <button
                      type="button"
                      className="pa-btn pa-btn-tangerine"
                      onClick={() => sendHostCommand('host:restart_game')}
                    >
                      PLAY AGAIN
                    </button>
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
    </div>
  );
}
