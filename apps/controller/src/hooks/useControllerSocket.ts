import { useCallback, useEffect, useRef, useState } from 'react';
import { io, type Socket } from 'socket.io-client';
import type { ClientToServerEvents, ServerToClientEvents } from '../../../../shared/events/index.js';
import {
  SESSION_PROTOCOL_VERSION,
  type SessionRole,
} from '../../../../shared/session/protocol.js';
import type { TelemetryEventInput } from '../../../../shared/telemetry/events.js';
import { patternFor } from '../../../../shared/haptics.js';
import type {
  ControllerProfile,
  GameId,
  PlayerPublicState,
  RoomPhase,
} from '../../../../shared/types/index.js';
import type { TlsStatusInfo } from './useGyroMotion.js';
import { ensureIosHapticSwitch, triggerHapticPattern } from '../utils/tactile.js';
import type { AbilityStatePayload } from '../controls/ActionCluster.js';
import { recordTelemetry } from '../utils/telemetry.js';
import { getGuestIdentity, saveGuestProfile } from '../utils/guestIdentity.js';

export type ControllerSocket = Socket<ServerToClientEvents, ClientToServerEvents>;
export type PairingMode = 'room' | 'session';

export interface SessionControllerState {
  sessionId: string;
  deviceId: string;
  role: SessionRole;
  deviceLabel: string;
  gameId: string | null;
  hostDeviceId: string | null;
  hostConnected: boolean;
  expiresAt: number;
}

interface SavedControllerSession {
  guestId: string;
  roomCode: string;
  name: string;
  reconnectToken: string;
  player: PlayerPublicState;
}

interface SavedSessionPairing {
  sessionId: string;
  deviceId: string;
  joinToken: string;
  deviceLabel: string;
  expiresAt: number;
  pairingCode?: string;
}

export function getRoomCodeFromPath(
  pathname = typeof window !== 'undefined' ? window.location.pathname : ''
): string {
  const match = pathname.match(/\/join\/([a-zA-Z0-9]+)/i);
  return match?.[1]?.toUpperCase() ?? '';
}

export function getSessionIdFromPath(
  pathname = typeof window !== 'undefined' ? window.location.pathname : ''
): string {
  const match = pathname.match(/^\/controller\/([^/?#]+)/i);
  if (!match?.[1]) return '';
  try {
    return decodeURIComponent(match[1]);
  } catch {
    return match[1];
  }
}

export function getPairingCodeFromSearch(
  search = typeof window !== 'undefined' ? window.location.search : ''
): string {
  const code = new URLSearchParams(search).get('code');
  return code ? code.trim().toUpperCase() : '';
}

export function isSessionControllerRoute(
  pathname = typeof window !== 'undefined' ? window.location.pathname : '',
  search = typeof window !== 'undefined' ? window.location.search : ''
): boolean {
  return /^\/controller(\/|$)/i.test(pathname) || Boolean(getPairingCodeFromSearch(search));
}

export function formatSessionPairingError(code?: string, fallback?: string): string {
  switch (code) {
    case 'PAIRING_INVALID':
      return 'Invalid pairing code. Check the 6-character code on the host screen and try again.';
    case 'PAIRING_EXPIRED':
      return 'This pairing code has expired. Ask the host for a new pairing code or start a new session.';
    case 'PAIRING_LOCKED':
    case 'RATE_LIMITED':
      return 'Too many failed pairing attempts — pairing is temporarily locked. Wait a moment and try again.';
    case 'TOKEN_REVOKED':
      return 'Controller access was revoked by the host. Re-pair with a fresh pairing code to reconnect.';
    case 'TOKEN_EXPIRED':
      return 'Your pairing credential expired. Enter the pairing code again to reconnect.';
    case 'INVALID_TOKEN':
      return 'Invalid pairing credential. Enter the pairing code again to reconnect.';
    case 'SESSION_CLOSED':
      return 'The host closed this session. Start a new session on the host screen to pair again.';
    case 'SESSION_EXPIRED':
      return 'This session has expired. Ask the host to start a new session.';
    case 'SESSION_NOT_FOUND':
      return 'Session not found. Check the link or pairing code on the host screen.';
    case 'ROLE_FORBIDDEN':
      return 'Controller role was rejected for this action. Re-pair as a controller.';
    case 'TLS_REQUIRED':
      return 'HTTPS is required to pair from another device. Open the HTTPS link from the host.';
    case 'SESSION_REPLACED':
      return 'This controller was replaced by a newer connection.';
    default:
      return fallback || 'Unable to pair controller. Check the pairing code and try again.';
  }
}

const LAST_SESSION_KEY = 'pulse-arena:player:last';
const SESSION_PAIRING_KEY_PREFIX = 'pulse-arena:session-controller:';

function getSessionKey(roomCode: string): string {
  return `pulse-arena:player:${roomCode.toUpperCase()}`;
}

function getSessionPairingStorageKey(sessionId: string): string {
  return `${SESSION_PAIRING_KEY_PREFIX}${sessionId}`;
}

function readSavedSessionPairing(sessionId: string): SavedSessionPairing | null {
  if (typeof window === 'undefined' || !sessionId) return null;
  try {
    const raw = window.sessionStorage.getItem(getSessionPairingStorageKey(sessionId));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as SavedSessionPairing;
    if (!parsed?.sessionId || !parsed?.deviceId || !parsed?.joinToken) return null;
    if (typeof parsed.expiresAt === 'number' && Date.now() >= parsed.expiresAt) {
      window.sessionStorage.removeItem(getSessionPairingStorageKey(sessionId));
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

function saveSessionPairing(record: SavedSessionPairing): void {
  if (typeof window === 'undefined') return;
  try {
    window.sessionStorage.setItem(
      getSessionPairingStorageKey(record.sessionId),
      JSON.stringify(record)
    );
  } catch {
    // Ignore private-mode storage errors.
  }
}

function clearSavedSessionPairing(sessionId: string | null): void {
  if (typeof window === 'undefined' || !sessionId) return;
  try {
    window.sessionStorage.removeItem(getSessionPairingStorageKey(sessionId));
  } catch {
    // Ignore storage errors.
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

const TERMINAL_SIGNAL_ERRORS = new Set([
  'TOKEN_REVOKED',
  'TOKEN_EXPIRED',
  'INVALID_TOKEN',
  'SESSION_EXPIRED',
  'SESSION_CLOSED',
  'SESSION_NOT_FOUND',
  'TLS_REQUIRED',
  'ROLE_FORBIDDEN',
  'SESSION_REPLACED',
]);

function readSavedSession(storage: Storage, key: string): SavedControllerSession | null {
  try {
    const raw = storage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as SavedControllerSession;
    if (!parsed?.roomCode || !parsed?.reconnectToken || !parsed?.name) return null;
    return parsed;
  } catch {
    storage.removeItem(key);
    return null;
  }
}

function getLastSession(): SavedControllerSession | null {
  return typeof window === 'undefined' ? null : readSavedSession(window.localStorage, LAST_SESSION_KEY);
}


export function recordControllerTelemetry(event: TelemetryEventInput): void {
  const sharedSessionId =
    new URLSearchParams(window.location.search).get('telemetrySessionId') ?? undefined;
  recordTelemetry(event, sharedSessionId);
}

export interface RoomGameInfo {
  gameId?: GameId;
  gameName: string;
  controllerProfile?: ControllerProfile;
  maxPlayers: number;
  connectedCount?: number;
}

/** Owns the controller socket, the join/rejoin flow and the room state pushed to this phone. */
export function useControllerSocket() {
  const initialRoomCode = getRoomCodeFromPath();
  const initialSessionId = getSessionIdFromPath();
  const initialPairingCode = getPairingCodeFromSearch();
  const initialPairingMode: PairingMode = isSessionControllerRoute() ? 'session' : 'room';

  const socketRef = useRef<ControllerSocket | null>(null);
  const signalSocketRef = useRef<Socket | null>(null);
  const seqRef = useRef(0);
  const actionSeqRef = useRef(0);
  const testEventSeqRef = useRef(0);
  const activeVectorRef = useRef<{ dx: number; dy: number }>({ dx: 0, dy: 0 });
  const sessionRef = useRef<SavedControllerSession | null>(null);

  const [pairingMode, setPairingMode] = useState<PairingMode>(initialPairingMode);
  const [roomCodeInput, setRoomCodeInput] = useState(initialRoomCode);
  const [pairingCodeInput, setPairingCodeInput] = useState(initialPairingCode);
  const [targetSessionId] = useState(initialSessionId);
  const [nickname, setNickname] = useState('');
  const [socketConnected, setSocketConnected] = useState(false);
  const [signalConnected, setSignalConnected] = useState(false);
  /** True once the join ack bound this socket to a seat (WebRTC may only offer after that). */
  const [joined, setJoined] = useState(false);
  const [joining, setJoining] = useState(false);
  const [iceServers, setIceServers] = useState<RTCIceServer[]>([]);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [player, setPlayer] = useState<PlayerPublicState | null>(null);
  const [activeRoomCode, setActiveRoomCode] = useState<string | null>(null);
  const [sessionPeer, setSessionPeer] = useState<SessionControllerState | null>(null);
  const [lastTestAck, setLastTestAck] = useState<string | null>(null);
  const [roomPhase, setRoomPhase] = useState<RoomPhase>('lobby');
  /** True while the host runs an external library game; the phone becomes its gamepad. */
  const [libraryActive, setLibraryActive] = useState(false);
  const [abilityStates, setAbilityStates] = useState<
    Partial<Record<AbilityStatePayload['slot'], AbilityStatePayload>>
  >({});
  const [tlsInfo, setTlsInfo] = useState<TlsStatusInfo | null>(null);
  const [roomGameInfo, setRoomGameInfo] = useState<RoomGameInfo | null>(null);
  const [matchClock, setMatchClock] = useState<{
    timeLeftMs: number;
    suddenDeath: boolean;
    scoreLimit: number;
  } | null>(null);

  useEffect(() => {
    fetch('/api/webrtc/ice')
      .then((res) => (res.ok ? res.json() : null))
      .then((data: { iceServers?: RTCIceServer[] } | null) => {
        if (Array.isArray(data?.iceServers)) setIceServers(data.iceServers);
      })
      .catch(() => {
        // LAN/direct play still works without a configured STUN/TURN server.
      });
  }, []);

  useEffect(() => {
    ensureIosHapticSwitch();
    fetch('/api/tls/status')
      .then((res) => (res.ok ? res.json() : null))
      .then((data: TlsStatusInfo | null) => {
        if (data) setTlsInfo(data);
      })
      .catch(() => {
        // Ignore offline TLS status lookup errors
      });
  }, []);
  useEffect(() => {
    setAbilityStates({});
  }, [roomGameInfo?.controllerProfile]);

  const saveSession = useCallback((session: SavedControllerSession) => {
    sessionRef.current = session;
    const raw = JSON.stringify(session);
    try {
      sessionStorage.setItem(getSessionKey(session.roomCode), raw);
      // localStorage survives killing the tab or reopening at `/`, so the seat can be
      // reclaimed even when the `/join/CODE` URL is no longer in the address bar.
      localStorage.setItem(LAST_SESSION_KEY, raw);
    } catch {
      // Private mode can reject storage; the in-memory session still works.
    }
    saveGuestProfile({
      nickname: session.name,
      color: session.player.colorHex,
    });
  }, []);

  const clearSession = useCallback((code: string | null) => {
    sessionRef.current = null;
    try {
      if (code) sessionStorage.removeItem(getSessionKey(code));
      const last = getLastSession();
      if (!code || last?.roomCode === code) localStorage.removeItem(LAST_SESSION_KEY);
    } catch {
      // Ignore storage failures while leaving.
    }
  }, []);

  /** Leaves the room on this phone and returns it to the join screen. */
  const resetRoomState = useCallback(
    (code: string | null, reason: string | null = null) => {
      clearSession(code);
      activeVectorRef.current = { dx: 0, dy: 0 };
      setJoined(false);
      setAbilityStates({});
      setLibraryActive(false);
      setMatchClock(null);
      setPlayer(null);
      setActiveRoomCode(null);
      setRoomPhase('lobby');
      setErrorMsg(reason);
    },
    [clearSession]
  );

  const performJoin = useCallback(
    (payload: { roomCode: string; name: string; reconnectToken?: string }) => {
      recordControllerTelemetry({ type: 'join_started' });
      const socket = socketRef.current;
      if (!socket || !socket.connected) {
        recordControllerTelemetry({ type: 'join_failed', reason: 'disconnected' });
        setErrorMsg('Connecting to game server...');
        return;
      }

      setJoining(true);
      setErrorMsg(null);

      socket.emit(
        'player:join',
        {
          ...payload,
          inputSeq: seqRef.current,
          actionSeq: actionSeqRef.current,
        },
        (res) => {
        setJoining(false);
        if (!res.ok) {
          recordControllerTelemetry({ type: 'join_failed', reason: 'unknown' });
          if (payload.reconnectToken && res.code === 'ROOM_NOT_FOUND') {
            clearSession(payload.roomCode);
          }
          setErrorMsg(res.code === 'RATE_LIMITED' ? 'Too many tries, wait a few seconds.' : res.error);
          return;
        }

        recordControllerTelemetry({ type: 'join_succeeded' });
        recordControllerTelemetry({ type: 'controller_ready' });
        const nextSession: SavedControllerSession = {
          guestId: getGuestIdentity().guestId,
          roomCode: res.roomCode,
          name: res.player.name,
          reconnectToken: res.reconnectToken,
          player: res.player,
        };
        saveSession(nextSession);
        // Keep seqRef/actionSeqRef monotonic across reconnects; the server adopted the
        // counters sent with the join above, so resetting here would only reopen the race.
        setJoined(true);
        setActiveRoomCode(res.roomCode);
        setRoomCodeInput(res.roomCode);
        setPlayer(res.player);
        setRoomPhase(res.roomPhase);
        setRoomGameInfo((prev) => ({
          gameId: res.gameId,
          gameName: res.gameName,
          controllerProfile: res.controllerProfile,
          maxPlayers: res.maxPlayers,
          connectedCount: prev?.connectedCount,
        }));
      });
    },
    [clearSession, saveSession]
  );

  const disconnectSignalSocket = useCallback(() => {
    const existing = signalSocketRef.current;
    if (!existing) return;
    existing.removeAllListeners();
    existing.disconnect();
    signalSocketRef.current = null;
    setSignalConnected(false);
  }, []);

  const connectSessionSignal = useCallback(
    (creds: {
      sessionId: string;
      deviceId: string;
      joinToken: string;
      deviceLabel: string;
      expiresAt: number;
    }) => {
      disconnectSignalSocket();
      setJoining(true);
      setErrorMsg(null);
      setLastTestAck(null);

      const signalSocket = io('/session-signal', {
        transports: ['websocket', 'polling'],
        forceNew: true,
        reconnection: true,
        reconnectionDelay: 350,
        reconnectionDelayMax: 1500,
        auth: {
          token: creds.joinToken,
          sessionId: creds.sessionId,
          deviceLabel: creds.deviceLabel,
        },
      });
      signalSocketRef.current = signalSocket;

      signalSocket.on('connect', () => {
        setSignalConnected(true);
      });

      signalSocket.on('session:joined', (payload: unknown) => {
        if (!isRecord(payload)) return;
        const sessionMeta = isRecord(payload.session) ? payload.session : null;
        const sessionId =
          typeof payload.sessionId === 'string' ? payload.sessionId : creds.sessionId;
        const deviceId = typeof payload.deviceId === 'string' ? payload.deviceId : creds.deviceId;
        const role =
          payload.role === 'host' ||
          payload.role === 'display' ||
          payload.role === 'controller' ||
          payload.role === 'observer'
            ? payload.role
            : 'controller';
        setJoining(false);
        setErrorMsg(null);
        setSessionPeer({
          sessionId,
          deviceId,
          role,
          deviceLabel: creds.deviceLabel,
          gameId: sessionMeta && typeof sessionMeta.gameId === 'string' ? sessionMeta.gameId : null,
          hostDeviceId:
            sessionMeta && typeof sessionMeta.hostDeviceId === 'string'
              ? sessionMeta.hostDeviceId
              : null,
          hostConnected: Boolean(sessionMeta?.hostConnected),
          expiresAt: creds.expiresAt,
        });
      });

      signalSocket.on('session:peer-joined', (payload: unknown) => {
        if (!isRecord(payload)) return;
        if (payload.role === 'host') {
          setSessionPeer((prev) => (prev ? { ...prev, hostConnected: true } : prev));
        }
      });

      signalSocket.on('session:peer-left', (payload: unknown) => {
        if (!isRecord(payload)) return;
        const leftId = typeof payload.deviceId === 'string' ? payload.deviceId : null;
        setSessionPeer((prev) => {
          if (!prev || !leftId || prev.hostDeviceId !== leftId) return prev;
          return { ...prev, hostConnected: false };
        });
      });

      signalSocket.on('signal:session-closed', () => {
        clearSavedSessionPairing(creds.sessionId);
        disconnectSignalSocket();
        setJoining(false);
        setSessionPeer(null);
        setErrorMsg(formatSessionPairingError('SESSION_CLOSED'));
      });

      signalSocket.on('signal:error', (payload: unknown) => {
        const code = isRecord(payload) && typeof payload.code === 'string' ? payload.code : undefined;
        const message =
          isRecord(payload) && typeof payload.message === 'string' ? payload.message : undefined;
        if (code && TERMINAL_SIGNAL_ERRORS.has(code)) {
          clearSavedSessionPairing(creds.sessionId);
          disconnectSignalSocket();
          setJoining(false);
          setSessionPeer(null);
          setErrorMsg(formatSessionPairingError(code, message));
          return;
        }
        setErrorMsg(formatSessionPairingError(code, message));
      });

      signalSocket.on('connect_error', (err: Error) => {
        const code = err?.message?.trim() || undefined;
        setJoining(false);
        setSignalConnected(false);
        if (code && TERMINAL_SIGNAL_ERRORS.has(code)) {
          clearSavedSessionPairing(creds.sessionId);
          disconnectSignalSocket();
          setSessionPeer(null);
          setErrorMsg(formatSessionPairingError(code));
          return;
        }
        setErrorMsg(formatSessionPairingError(code, err?.message));
      });

      signalSocket.on('disconnect', () => {
        setSignalConnected(false);
      });
    },
    [disconnectSignalSocket]
  );

  const performPairingExchange = useCallback(
    async (input: { pairingCode: string; deviceLabel?: string }) => {
      const normalizedCode = input.pairingCode.trim().toUpperCase();
      const deviceLabel = input.deviceLabel?.trim() || 'Phone Controller';
      if (!normalizedCode) {
        setErrorMsg('Enter the 6-character pairing code from the host screen.');
        return;
      }

      setJoining(true);
      setErrorMsg(null);
      try {
        const res = await fetch('/api/sessions/pairing/exchange', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            pairingCode: normalizedCode,
            role: 'controller',
            deviceLabel,
          }),
        });
        const data = (await res.json().catch(() => ({}))) as {
          ok?: boolean;
          code?: string;
          error?: string;
          sessionId?: string;
          deviceId?: string;
          joinToken?: string;
          expiresAt?: number;
        };
        if (!res.ok || !data.ok || !data.sessionId || !data.deviceId || !data.joinToken) {
          setJoining(false);
          setErrorMsg(formatSessionPairingError(data.code, data.error));
          return;
        }

        const expiresAt = typeof data.expiresAt === 'number' ? data.expiresAt : Date.now() + 300_000;
        saveSessionPairing({
          sessionId: data.sessionId,
          deviceId: data.deviceId,
          joinToken: data.joinToken,
          deviceLabel,
          expiresAt,
          pairingCode: normalizedCode,
        });
        connectSessionSignal({
          sessionId: data.sessionId,
          deviceId: data.deviceId,
          joinToken: data.joinToken,
          deviceLabel,
          expiresAt,
        });
      } catch {
        setJoining(false);
        setErrorMsg('Unable to reach the host server. Check your Wi-Fi connection and try again.');
      }
    },
    [connectSessionSignal]
  );

  const sendSessionTestEvent = useCallback(
    (action: string) => {
      const signalSocket = signalSocketRef.current;
      if (!signalSocket || !signalSocket.connected || !sessionPeer) {
        setErrorMsg('Controller signaling connection is not active yet.');
        return;
      }
      testEventSeqRef.current += 1;
      const seq = testEventSeqRef.current;
      signalSocket.emit(
        'controller:test-event',
        {
          type: 'controller-test',
          protocolVersion: SESSION_PROTOCOL_VERSION,
          sessionId: sessionPeer.sessionId,
          senderDeviceId: sessionPeer.deviceId,
          targetRole: 'host',
          action,
          seq,
          timestamp: Date.now(),
        },
        (ack: unknown) => {
          if (isRecord(ack) && ack.ok) {
            setLastTestAck(`Sent ${action.toUpperCase()} (#${seq})`);
          } else if (isRecord(ack) && typeof ack.code === 'string') {
            setErrorMsg(
              formatSessionPairingError(
                ack.code,
                typeof ack.error === 'string' ? ack.error : undefined
              )
            );
          }
        }
      );
    },
    [sessionPeer]
  );

  const leaveSessionPairing = useCallback(() => {
    const signalSocket = signalSocketRef.current;
    const currentSessionId = sessionPeer?.sessionId ?? (targetSessionId || null);
    if (signalSocket && signalSocket.connected && currentSessionId) {
      signalSocket.emit('session:leave', { sessionId: currentSessionId, reason: 'user-left' });
    }
    clearSavedSessionPairing(currentSessionId);
    disconnectSignalSocket();
    setSessionPeer(null);
    setLastTestAck(null);
    setJoining(false);
  }, [disconnectSignalSocket, sessionPeer?.sessionId, targetSessionId]);

  useEffect(() => {
    if (!sessionPeer) return;
    const timer = window.setInterval(() => {
      const signalSocket = signalSocketRef.current;
      if (!signalSocket || !signalSocket.connected) return;
      signalSocket.emit('session:heartbeat', {
        sessionId: sessionPeer.sessionId,
        deviceId: sessionPeer.deviceId,
        timestamp: Date.now(),
      });
    }, 20_000);
    return () => window.clearInterval(timer);
  }, [sessionPeer]);

  useEffect(() => {
    if (initialSessionId) {
      const saved = readSavedSessionPairing(initialSessionId);
      if (saved && (!initialPairingCode || saved.pairingCode === initialPairingCode)) {
        setNickname((prev) => prev || saved.deviceLabel);
        connectSessionSignal({
          sessionId: saved.sessionId,
          deviceId: saved.deviceId,
          joinToken: saved.joinToken,
          deviceLabel: saved.deviceLabel,
          expiresAt: saved.expiresAt,
        });
      }
    }
    return () => {
      disconnectSignalSocket();
    };
  }, [connectSessionSignal, disconnectSignalSocket, initialPairingCode, initialSessionId]);

  // Connect Socket.IO and auto-restore session on refresh or Wi-Fi drop
  useEffect(() => {
    const socket: ControllerSocket = io({
      transports: ['websocket', 'polling'],
      reconnection: true,
      reconnectionDelay: 350,
      reconnectionDelayMax: 1500,
    });
    socketRef.current = socket;

    socket.on('connect', () => {
      setSocketConnected(true);
      setErrorMsg(null);

      const inMemory = sessionRef.current;
      if (inMemory) {
        performJoin({
          roomCode: inMemory.roomCode,
          name: inMemory.name,
          reconnectToken: inMemory.reconnectToken,
        });
        return;
      }

      if (isSessionControllerRoute()) {
        return;
      }

      const pathCode = getRoomCodeFromPath();
      const saved = pathCode
        ? readSavedSession(sessionStorage, getSessionKey(pathCode))
        : getLastSession();
      if (saved) {
        setRoomCodeInput(saved.roomCode);
        setNickname(saved.name);
        performJoin({
          roomCode: saved.roomCode,
          name: saved.name,
          reconnectToken: saved.reconnectToken,
        });
      }
    });

    socket.on('disconnect', () => {
      setSocketConnected(false);
      setJoined(false);
      setAbilityStates({});
      activeVectorRef.current = { dx: 0, dy: 0 };
    });

    socket.on('room:updated', (room) => {
      setRoomPhase(room.phase);
      setRoomGameInfo({
        gameId: room.gameId,
        gameName: room.gameName,
        controllerProfile: room.controllerProfile,
        maxPlayers: room.maxPlayers,
        connectedCount: room.connectedCount,
      });
      const current = sessionRef.current;
      if (current && current.roomCode === room.roomCode) {
        const updatedPlayer = room.players.find((p) => p.id === current.player.id);
        if (updatedPlayer) {
          setPlayer(updatedPlayer);
        } else {
          // Kicked or removed: drop the phone back to the join screen instead of
          // leaving a ghost gamepad that still thinks it is seated.
          resetRoomState(room.roomCode, 'You are no longer in this room.');
        }
      }
    });

    socket.on('controller:haptic', ({ cues }) => {
      for (const cue of cues) {
        const pattern = patternFor(cue.id, cue.v);
        if (pattern.length > 0) {
          triggerHapticPattern(pattern);
        }
      }
    });
    socket.on('controller:ability-state', (payload: AbilityStatePayload) => {
      setAbilityStates((current) => ({ ...current, [payload.slot]: payload }));
    });

    socket.on('player:phase', ({ phase }) => {
      setRoomPhase(phase);
      if (phase !== 'playing') {
        setMatchClock(null);
      }
    });

    socket.on('game:clock', (clock) => {
      setMatchClock({
        timeLeftMs: clock.timeLeftMs,
        suddenDeath: clock.suddenDeath,
        scoreLimit: clock.scoreLimit,
      });
    });

    socket.on('library:state', (state) => {
      setLibraryActive(state.phase !== 'idle');
    });

    socket.on('room:closed', ({ roomCode: closedCode, reason }) => {
      resetRoomState(closedCode, reason);
    });

    return () => {
      socket.disconnect();
      socketRef.current = null;
    };
  }, [performJoin, resetRoomState]);

  // Verify room exists when landing on join screen
  useEffect(() => {
    if (!initialRoomCode || player) return;
    fetch(`/api/rooms/${initialRoomCode}`)
      .then(async (res) => {
        const data = (await res.json().catch(() => ({}))) as {
          exists?: boolean;
          gameName?: string;
          maxPlayers?: number;
          connectedCount?: number;
          error?: string;
        };
        if (!res.ok) {
          if (data.error) setErrorMsg(data.error);
          return;
        }
        if (data.exists && data.gameName && data.maxPlayers) {
          setRoomGameInfo({
            gameName: data.gameName,
            maxPlayers: data.maxPlayers,
            connectedCount: data.connectedCount,
          });
        }
      })
      .catch(() => {
        // Offline/unreachable handled by socket connection status
      });
  }, [initialRoomCode, player]);

  return {
    socketRef,
    signalSocketRef,
    seqRef,
    actionSeqRef,
    activeVectorRef,
    pairingMode,
    setPairingMode,
    roomCodeInput,
    setRoomCodeInput,
    pairingCodeInput,
    setPairingCodeInput,
    targetSessionId,
    nickname,
    setNickname,
    socketConnected,
    signalConnected,
    joined,
    joining,
    iceServers,
    errorMsg,
    setErrorMsg,
    player,
    setPlayer,
    activeRoomCode,
    setActiveRoomCode,
    sessionPeer,
    lastTestAck,
    roomPhase,
    setRoomPhase,
    libraryActive,
    abilityStates,
    tlsInfo,
    roomGameInfo,
    matchClock,
    clearSession,
    resetRoomState,
    performJoin,
    performPairingExchange,
    sendSessionTestEvent,
    leaveSessionPairing,
  };
}
