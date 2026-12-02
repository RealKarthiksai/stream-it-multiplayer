import { useCallback, useEffect, useRef, useState } from 'react';
import { io, type Socket } from 'socket.io-client';
import type {
  ClientToServerEvents,
  ConsoleNavDirection,
  ServerToClientEvents,
} from '../../../../shared/events/index.js';
import {
  DEFAULT_GAME_ID,
  type ConsoleCategory,
  type ConsoleScreen,
  type ConsoleState,
  type GameDefinition,
  type GameId,
  type GameSnapshot,
  type NetworkInterfaceInfo,
  type RoomPublicState,
  type TransportProtocol,
} from '../../../../shared/types/index.js';
import { recordTelemetry } from '../utils/telemetry.js';

type HostSocket = Socket<ServerToClientEvents, ClientToServerEvents>;
export type HostView = 'console' | 'landing' | 'games' | 'room';
export type HostPhaseCommand =
  | 'host:start_game'
  | 'host:restart_game'
  | 'host:end_game'
  | 'host:back_to_lobby';

export interface TlsStatus {
  httpsEnabled: boolean;
  httpPort: number;
  httpsPort: number | null;
  caFingerprint256: string | null;
}

const HOST_SESSION_KEY = 'pulse-arena:host-session';

interface StoredHostSession {
  roomCode: string;
  hostToken: string;
}

const PING_STALE_MS = 5_000;

function getTelemetrySessionId(joinUrl: string | null): string | undefined {
  if (!joinUrl) return undefined;
  try {
    return new URL(joinUrl).searchParams.get('telemetrySessionId') ?? undefined;
  } catch {
    return undefined;
  }
}

/** Owns the host socket, the room it hosts, and every host/console command. */
export function useHostSocket() {
  const socketRef = useRef<HostSocket | null>(null);
  const hostTokenRef = useRef<string | null>(null);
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
  const [selectedGameId, setSelectedGameId] = useState<GameId>(DEFAULT_GAME_ID);
  const [room, setRoom] = useState<RoomPublicState | null>(null);
  const [snapshot, setSnapshot] = useState<GameSnapshot | null>(null);
  const [pingByPlayer, setPingByPlayer] = useState<Record<string, number>>({});
  const [interfaces, setInterfaces] = useState<NetworkInterfaceInfo[]>([]);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [showQrModal, setShowQrModal] = useState(false);
  const [rematchCountdown, setRematchCountdown] = useState<number | null>(null);
  const [tlsStatus, setTlsStatus] = useState<TlsStatus | null>(null);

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
      const data = (await res.json()) as TlsStatus;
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
        { gameId: DEFAULT_GAME_ID, consoleMode: true },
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
      // Combat updates omit qrDataUrl to stay small; keep the last QR for this room.
      setRoom((prev) =>
        nextRoom.qrDataUrl === undefined && prev?.roomCode === nextRoom.roomCode
          ? { ...nextRoom, qrDataUrl: prev.qrDataUrl }
          : nextRoom
      );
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

  const sendHostCommand = useCallback(
    (event: HostPhaseCommand) => {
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
    if (rematchCountdown === null) return;
    if (rematchCountdown <= 1) {
      setRematchCountdown(null);
      sendHostCommand('host:restart_game');
      return;
    }
    const timeout = window.setTimeout(() => {
      setRematchCountdown((current) => current === null ? null : current - 1);
    }, 1000);
    return () => window.clearTimeout(timeout);
  }, [rematchCountdown, sendHostCommand]);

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

  return {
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
  };
}
