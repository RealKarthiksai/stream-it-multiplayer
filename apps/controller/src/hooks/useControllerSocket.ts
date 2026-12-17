import { useCallback, useEffect, useRef, useState } from 'react';
import { io, type Socket } from 'socket.io-client';
import type { ClientToServerEvents, ServerToClientEvents } from '../../../../shared/events/index.js';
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

interface SavedControllerSession {
  guestId: string;
  roomCode: string;
  name: string;
  reconnectToken: string;
  player: PlayerPublicState;
}

function getRoomCodeFromPath(): string {
  const match = window.location.pathname.match(/\/join\/([a-zA-Z0-9]+)/i);
  return match?.[1]?.toUpperCase() ?? '';
}

const LAST_SESSION_KEY = 'pulse-arena:player:last';

function getSessionKey(roomCode: string): string {
  return `pulse-arena:player:${roomCode.toUpperCase()}`;
}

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

  const socketRef = useRef<ControllerSocket | null>(null);
  const seqRef = useRef(0);
  const actionSeqRef = useRef(0);
  const activeVectorRef = useRef<{ dx: number; dy: number }>({ dx: 0, dy: 0 });
  const sessionRef = useRef<SavedControllerSession | null>(null);

  const [roomCodeInput, setRoomCodeInput] = useState(initialRoomCode);
  const [nickname, setNickname] = useState('');
  const [socketConnected, setSocketConnected] = useState(false);
  /** True once the join ack bound this socket to a seat (WebRTC may only offer after that). */
  const [joined, setJoined] = useState(false);
  const [joining, setJoining] = useState(false);
  const [iceServers, setIceServers] = useState<RTCIceServer[]>([]);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [player, setPlayer] = useState<PlayerPublicState | null>(null);
  const [activeRoomCode, setActiveRoomCode] = useState<string | null>(null);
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
    seqRef,
    actionSeqRef,
    activeVectorRef,
    roomCodeInput,
    setRoomCodeInput,
    nickname,
    setNickname,
    socketConnected,
    joined,
    joining,
    iceServers,
    errorMsg,
    setErrorMsg,
    player,
    setPlayer,
    activeRoomCode,
    setActiveRoomCode,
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
  };
}
