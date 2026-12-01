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
  HardwareVents,
  PlayBitDpadLogo,
  SketchSparkles,
  SketchSquiggle,
  SpeakerMatrix,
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
  const actionSeqRef = useRef(0);
  const fireHoldTimerRef = useRef<number | null>(null);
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
  const [roomGameInfo, setRoomGameInfo] = useState<{
    gameName: string;
    maxPlayers: number;
    connectedCount?: number;
  } | null>(null);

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
        setRoomGameInfo((prev) => ({
          gameName: res.gameName,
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
      setRoomGameInfo({
        gameName: room.gameName,
        maxPlayers: room.maxPlayers,
        connectedCount: room.connectedCount,
      });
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

  const emitAction = useCallback(
    (action: 'fire' | 'dash') => {
      const socket = socketRef.current;
      if (!socket || !socket.connected || !activeRoomCode || roomPhase !== 'playing') return;
      actionSeqRef.current += 1;
      socket.emit('player:action', {
        roomCode: activeRoomCode,
        action,
        seq: actionSeqRef.current,
      });
      if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
        navigator.vibrate(action === 'fire' ? 10 : 18);
      }
    },
    [activeRoomCode, roomPhase]
  );

  const stopFireHold = useCallback(() => {
    if (fireHoldTimerRef.current !== null) {
      window.clearInterval(fireHoldTimerRef.current);
      fireHoldTimerRef.current = null;
    }
  }, []);

  const startFireHold = useCallback(
    (e: React.PointerEvent<HTMLButtonElement>) => {
      e.preventDefault();
      emitAction('fire');
      stopFireHold();
      fireHoldTimerRef.current = window.setInterval(() => {
        emitAction('fire');
      }, 240);
    },
    [emitAction, stopFireHold]
  );

  useEffect(() => {
    if (roomPhase !== 'playing') {
      stopFireHold();
      return;
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.repeat) return;
      if (e.code === 'Space' || e.code === 'KeyJ') {
        e.preventDefault();
        emitAction('fire');
      } else if (e.code === 'ShiftLeft' || e.code === 'ShiftRight' || e.code === 'KeyK') {
        e.preventDefault();
        emitAction('dash');
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      stopFireHold();
    };
  }, [emitAction, roomPhase, stopFireHold]);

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
          <div className="ctrl-brand-row">
            <PlayBitDpadLogo size={22} />
            <div className="ctrl-brand">PULSEBIT</div>
          </div>
          <div className="status-pill" data-testid="controller-conn-status">
            <span className={`dot ${socketConnected ? '' : 'offline'}`} />
            <span>{socketConnected ? 'READY' : 'SYNCING'}</span>
          </div>
        </header>

        <form className="ctrl-card" onSubmit={handleJoinSubmit}>
          <div className="ctrl-hardware-strip">
            <HardwareVents />
            <span className="pb-year-tag">/ 2026 • HANDHELD</span>
            <SpeakerMatrix rows={3} cols={5} />
          </div>

          <div className="join-hero">
            <span className="join-sticker">
              {roomGameInfo
                ? `${roomGameInfo.gameName.toUpperCase()} • ${roomGameInfo.maxPlayers}P MAX`
                : 'NO APP NEEDED'}
            </span>
            <h1>JOIN ARENA</h1>
            <SketchSquiggle width={140} color="#FF6400" />
            <p>Enter the room code to pair your phone as a pocket controller.</p>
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
            {joining ? 'PAIRING...' : 'JOIN GAME'}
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
          <div className="ctrl-brand-row">
            <PlayBitDpadLogo size={22} />
            <div className="ctrl-brand">ROOM {activeRoomCode}</div>
          </div>
          <div className="status-pill" data-testid="controller-conn-status">
            <span className={`dot ${socketConnected ? '' : 'offline'}`} />
            <span>{socketConnected ? 'PAIRED' : 'RECONNECTING'}</span>
          </div>
        </header>

        <section className="ctrl-card">
          <div className="ctrl-lcd-showcase">
            <div className="identity-showcase">
              <SketchSparkles />
              <div
                className="player-avatar-badge"
                style={{ backgroundColor: player.colorHex }}
                data-testid="assigned-color-badge"
              >
                {player.name.slice(0, 2).toUpperCase()}
              </div>

              <h2 className="waiting-title" data-testid="controller-player-name">
                {player.name}
              </h2>

              <div className="status-pill" style={{ background: 'rgba(255,255,255,0.1)' }}>
                <span
                  className="dot"
                  style={{ backgroundColor: player.colorHex }}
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
                  ? 'Match ended! Waiting for host to restart or return to lobby...'
                  : 'Controller synced! Waiting for the host to launch the arena...'}
              </p>
            </div>
          </div>

          <div className="ctrl-hardware-strip">
            <HardwareVents />
            <SpeakerMatrix rows={3} cols={6} />
          </div>

          <button
            type="button"
            className="ctrl-btn ctrl-btn-white"
            onClick={handleLeave}
            data-testid="leave-game-btn"
          >
            LEAVE ROOM
          </button>
        </section>
      </div>
    );
  }

  // Screen 3: Active Virtual Joystick Controller
  const hpHearts = Array.from({ length: Math.max(1, player.maxHp) }, (_, i) => i < player.hp);
  const ammoSlots = Array.from({ length: Math.max(1, player.maxAmmo) }, (_, i) => i < player.ammo);

  return (
    <div className="controller-shell" data-screen="controller">
      <DoodleCursor />
      <div className="player-hud-bar">
        <div className="player-id-cluster">
          <span
            className="player-dot"
            style={{ backgroundColor: player.colorHex }}
          />
          <div style={{ minWidth: 0 }}>
            <div className="player-name-label" data-testid="controller-player-name">
              {player.name}
            </div>
            <div className="player-room-sub">
              ROOM {activeRoomCode} • {player.score} PTS
            </div>
          </div>
        </div>

        <div className="player-combat-pills">
          <div className="hp-hearts-pill" aria-label={`HP ${player.hp} of ${player.maxHp}`}>
            {hpHearts.map((filled, idx) => (
              <span key={idx} className={`hp-pip ${filled ? 'on' : ''}`}>
                ♥
              </span>
            ))}
          </div>
          <button
            type="button"
            className="ctrl-btn ctrl-btn-white ctrl-btn-compact"
            onClick={handleLeave}
            data-testid="leave-game-btn"
          >
            LEAVE
          </button>
        </div>
      </div>

      {!player.alive && (
        <div className="respawn-banner" data-testid="controller-respawn-banner">
          ELIMINATED • RESPAWNING IN {(player.respawnMs / 1000).toFixed(1)}S
        </div>
      )}

      <VirtualJoystick
        accentColor={player.colorHex}
        disabled={!socketConnected || !player.alive}
        onVectorChange={handleVectorChange}
      />

      <div className="action-console-deck">
        <div className="ammo-telemetry-box">
          <span className="ammo-label">BLASTER CHARGE</span>
          <div className="ammo-led-row" aria-label={`Ammo ${player.ammo} of ${player.maxAmmo}`}>
            {ammoSlots.map((charged, idx) => (
              <span key={idx} className={`ammo-led ${charged ? 'charged' : ''}`} />
            ))}
          </div>
          <span className="ammo-hint">HOLD A TO AUTO-FIRE</span>
        </div>

        <div className="ab-button-cluster">
          <button
            type="button"
            className="ab-btn ab-btn-b"
            disabled={!socketConnected || !player.alive}
            onPointerDown={(e) => {
              e.preventDefault();
              emitAction('dash');
            }}
            onContextMenu={(e) => e.preventDefault()}
            data-testid="dash-btn"
          >
            <span className="ab-letter">B</span>
            <span className="ab-sub">DASH</span>
          </button>

          <button
            type="button"
            className="ab-btn ab-btn-a"
            disabled={!socketConnected || !player.alive}
            onPointerDown={startFireHold}
            onPointerUp={stopFireHold}
            onPointerCancel={stopFireHold}
            onPointerLeave={stopFireHold}
            onContextMenu={(e) => e.preventDefault()}
            data-testid="fire-btn"
          >
            <span className="ab-letter">A</span>
            <span className="ab-sub">FIRE</span>
          </button>
        </div>
      </div>
    </div>
  );
}
