import { useCallback, useEffect, useRef, useState } from 'react';
import type React from 'react';
import { io, type Socket } from 'socket.io-client';
import type {
  ClientToServerEvents,
  ServerToClientEvents,
} from '../../../shared/events/index.js';
import type { PlayerPublicState, RoomPhase } from '../../../shared/types/index.js';
import { VirtualJoystick } from './components/VirtualJoystick.js';
import { DoodleCursor } from '../../shared/DoodleCursor.js';
import {
  DoodleBolt,
  DoodleBurst,
  DoodleCrown,
  DoodleSquiggle,
} from './components/Doodles.js';

type ControllerSocket = Socket<ServerToClientEvents, ClientToServerEvents>;

interface SavedControllerSession {
  roomCode: string;
  name: string;
  reconnectToken: string;
  player: PlayerPublicState;
}

function getRoomCodeFromPath(): string {
  const match = window.location.pathname.match(/\/join\/([a-zA-Z0-9]+)/i);
  return match?.[1]?.toUpperCase() ?? '';
}

function getSessionKey(roomCode: string): string {
  return `pulse-arena:player:${roomCode.toUpperCase()}`;
}

export function App() {
  const initialRoomCode = getRoomCodeFromPath();

  const socketRef = useRef<ControllerSocket | null>(null);
  const seqRef = useRef(0);
  const activeVectorRef = useRef<{ dx: number; dy: number }>({ dx: 0, dy: 0 });
  const lastEmitAtRef = useRef(0);
  const sessionRef = useRef<SavedControllerSession | null>(null);

  const [roomCodeInput, setRoomCodeInput] = useState(initialRoomCode);
  const [nickname, setNickname] = useState('');
  const [socketConnected, setSocketConnected] = useState(false);
  const [joining, setJoining] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [player, setPlayer] = useState<PlayerPublicState | null>(null);
  const [activeRoomCode, setActiveRoomCode] = useState<string | null>(null);
  const [roomPhase, setRoomPhase] = useState<RoomPhase>('lobby');

  const saveSession = useCallback((session: SavedControllerSession) => {
    sessionRef.current = session;
    sessionStorage.setItem(getSessionKey(session.roomCode), JSON.stringify(session));
  }, []);

  const clearSession = useCallback((code: string | null) => {
    sessionRef.current = null;
    if (code) {
      sessionStorage.removeItem(getSessionKey(code));
    }
  }, []);

  const performJoin = useCallback(
    (payload: { roomCode: string; name: string; reconnectToken?: string }) => {
      const socket = socketRef.current;
      if (!socket || !socket.connected) {
        setErrorMsg('Connecting to game server...');
        return;
      }

      setJoining(true);
      setErrorMsg(null);

      socket.emit('player:join', payload, (res) => {
        setJoining(false);
        if (!res.ok) {
          if (payload.reconnectToken && res.code === 'ROOM_NOT_FOUND') {
            clearSession(payload.roomCode);
          }
          setErrorMsg(res.error);
          return;
        }

        const nextSession: SavedControllerSession = {
          roomCode: res.roomCode,
          name: res.player.name,
          reconnectToken: res.reconnectToken,
          player: res.player,
        };
        saveSession(nextSession);
        seqRef.current = 0;
        setActiveRoomCode(res.roomCode);
        setRoomCodeInput(res.roomCode);
        setPlayer(res.player);
        setRoomPhase(res.roomPhase);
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
      if (pathCode) {
        const rawSaved = sessionStorage.getItem(getSessionKey(pathCode));
        if (rawSaved) {
          try {
            const parsed = JSON.parse(rawSaved) as SavedControllerSession;
            setNickname(parsed.name);
            performJoin({
              roomCode: parsed.roomCode,
              name: parsed.name,
              reconnectToken: parsed.reconnectToken,
            });
          } catch {
            sessionStorage.removeItem(getSessionKey(pathCode));
          }
        }
      }
    });

    socket.on('disconnect', () => {
      setSocketConnected(false);
      activeVectorRef.current = { dx: 0, dy: 0 };
    });

    socket.on('room:updated', (room) => {
      setRoomPhase(room.phase);
      const current = sessionRef.current;
      if (current) {
        const updatedPlayer = room.players.find((p) => p.id === current.player.id);
        if (updatedPlayer) {
          setPlayer(updatedPlayer);
        }
      }
    });

    socket.on('player:phase', ({ phase }) => {
      setRoomPhase(phase);
    });

    socket.on('room:closed', ({ roomCode: closedCode, reason }) => {
      clearSession(closedCode);
      activeVectorRef.current = { dx: 0, dy: 0 };
      setPlayer(null);
      setActiveRoomCode(null);
      setRoomPhase('lobby');
      setErrorMsg(reason);
    });

    return () => {
      socket.disconnect();
      socketRef.current = null;
    };
  }, [clearSession, performJoin]);

  // Verify room exists when landing on join screen
  useEffect(() => {
    if (!initialRoomCode || player) return;
    fetch(`/api/rooms/${initialRoomCode}`)
      .then(async (res) => {
        if (!res.ok) {
          const data = (await res.json().catch(() => ({}))) as { error?: string };
          if (data.error) setErrorMsg(data.error);
        }
      })
      .catch(() => {
        // Offline/unreachable handled by socket connection status
      });
  }, [initialRoomCode, player]);

  const emitInput = useCallback(
    (dx: number, dy: number) => {
      const socket = socketRef.current;
      if (!socket || !socket.connected || !activeRoomCode || roomPhase !== 'playing') return;
      seqRef.current += 1;
      lastEmitAtRef.current = performance.now();
      socket.emit('player:input', {
        roomCode: activeRoomCode,
        dx,
        dy,
        seq: seqRef.current,
        sentAt: Date.now(),
      });
    },
    [activeRoomCode, roomPhase]
  );

  // Keep steady input heartbeat while joystick is held (50Hz) and stop immediately when released
  useEffect(() => {
    if (!player || roomPhase !== 'playing') return;
    const handle = setInterval(() => {
      const { dx, dy } = activeVectorRef.current;
      if ((dx !== 0 || dy !== 0) && performance.now() - lastEmitAtRef.current >= 20) {
        emitInput(dx, dy);
      }
    }, 20);
    return () => clearInterval(handle);
  }, [emitInput, player, roomPhase]);

  const handleVectorChange = useCallback(
    (dx: number, dy: number) => {
      activeVectorRef.current = { dx, dy };
      const now = performance.now();
      const isStop = dx === 0 && dy === 0;
      if (isStop || now - lastEmitAtRef.current >= 16) {
        emitInput(dx, dy);
      }
    },
    [emitInput]
  );

  const handleJoinSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const code = roomCodeInput.trim().toUpperCase();
    const name = nickname.trim();
    if (!code || code.length !== 6) {
      setErrorMsg('Enter the 6-character room code from the laptop screen.');
      return;
    }
    if (!name) {
      setErrorMsg('Please enter your nickname.');
      return;
    }
    performJoin({ roomCode: code, name });
  };

  const handleLeave = () => {
    const socket = socketRef.current;
    if (socket && activeRoomCode) {
      socket.emit('player:leave', { roomCode: activeRoomCode });
    }
    clearSession(activeRoomCode);
    activeVectorRef.current = { dx: 0, dy: 0 };
    setPlayer(null);
    setActiveRoomCode(null);
    setRoomPhase('lobby');
  };

  // Screen 1: Join Screen
  if (!player || !activeRoomCode) {
    return (
      <div className="controller-shell" data-screen="join">
        <DoodleCursor />
        <header className="ctrl-header">
          <div className="ctrl-brand">PULSE ARENA</div>
          <div className="status-pill" data-testid="controller-conn-status">
            <span className={`dot ${socketConnected ? '' : 'offline'}`} />
            <span>{socketConnected ? 'READY' : 'CONNECTING'}</span>
          </div>
        </header>

        <form className="ctrl-card" onSubmit={handleJoinSubmit}>
          <DoodleBurst color="#FFE14D" size={22} className="doodle-corner-tl" />
          <DoodleBolt color="#34E87A" size={20} className="doodle-corner-br" />
          <div className="join-hero">
            <span className="join-sticker">NO APP NEEDED</span>
            <h1>JOIN ARENA</h1>
            <DoodleSquiggle width={130} color="#2F5DFF" />
            <p>Enter your nickname to turn your phone into a live game controller.</p>
          </div>

          {errorMsg && (
            <div className="error-box" role="alert" data-testid="join-error">
              {errorMsg}
            </div>
          )}

          <div className="field-group">
            <label htmlFor="room-code-input">Room Code</label>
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
            <label htmlFor="nickname-input">Your Nickname</label>
            <input
              id="nickname-input"
              className="ctrl-input"
              value={nickname}
              maxLength={16}
              autoComplete="off"
              placeholder="e.g. Nova, Ace, Bolt"
              onChange={(e) => setNickname(e.target.value)}
              data-testid="nickname-input"
            />
          </div>

          <button
            type="submit"
            className="ctrl-btn ctrl-btn-primary"
            disabled={joining || !socketConnected}
            data-testid="join-submit-btn"
          >
            {joining ? 'Joining...' : 'Join Game'}
          </button>
        </form>
      </div>
    );
  }

  // Screen 2: Waiting Screen (Lobby) or Match Ended
  if (roomPhase !== 'playing') {
    return (
      <div className="controller-shell" data-screen="waiting">
        <DoodleCursor />
        <header className="ctrl-header">
          <div className="ctrl-brand">ROOM {activeRoomCode}</div>
          <div className="status-pill" data-testid="controller-conn-status">
            <span className={`dot ${socketConnected ? '' : 'offline'}`} />
            <span>{socketConnected ? 'CONNECTED' : 'RECONNECTING'}</span>
          </div>
        </header>

        <section className="ctrl-card">
          <div className="identity-showcase">
            <DoodleCrown />
            <div
              className="player-avatar-badge"
              style={{
                backgroundColor: player.colorHex,
              }}
              data-testid="assigned-color-badge"
            >
              {player.name.slice(0, 2).toUpperCase()}
            </div>

            <h2 className="waiting-title" data-testid="controller-player-name">
              {player.name}
            </h2>

            <div className="status-pill" style={{ background: '#FFF' }}>
              <span
                className="dot"
                style={{
                  backgroundColor: player.colorHex,
                }}
              />
              <span>{player.colorName}</span>
            </div>

            <p className="waiting-sub" data-testid="waiting-message">
              {roomPhase === 'ended'
                ? 'Match ended! Waiting for host to restart or return to lobby...'
                : 'You are in! Waiting for the host to start the game on the laptop...'}
            </p>
          </div>

          <button
            type="button"
            className="ctrl-btn ctrl-btn-danger"
            style={{ padding: '13px 16px', fontSize: 14 }}
            onClick={handleLeave}
            data-testid="leave-game-btn"
          >
            Leave Room
          </button>
        </section>
      </div>
    );
  }

  // Screen 3: Active Virtual Joystick Controller
  return (
    <div className="controller-shell" data-screen="controller">
      <DoodleCursor />
      <div className="player-hud-bar">
        <div className="player-id-cluster">
          <span
            className="player-dot"
            style={{
              backgroundColor: player.colorHex,
            }}
          />
          <div style={{ minWidth: 0 }}>
            <div className="player-name-label" data-testid="controller-player-name">
              {player.name}
            </div>
            <div className="player-room-sub">
              ROOM {activeRoomCode} • {socketConnected ? 'LIVE' : 'RECONNECTING'}
            </div>
          </div>
        </div>

        <button
          type="button"
          className="ctrl-btn ctrl-btn-danger"
          onClick={handleLeave}
          data-testid="leave-game-btn"
        >
          Leave
        </button>
      </div>

      <VirtualJoystick
        accentColor={player.colorHex}
        disabled={!socketConnected}
        onVectorChange={handleVectorChange}
      />
    </div>
  );
}
