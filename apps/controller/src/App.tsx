import { useCallback, useEffect, useRef, useState } from 'react';
import type React from 'react';
import { io, type Socket } from 'socket.io-client';
import type {
  ClientToServerEvents,
  ControllerHudPayload,
  PlayerActionKind,
  ServerToClientEvents,
} from '../../../shared/events/index.js';
import type { CrowdModifierId } from '../../../shared/game/rosters.js';
import type {
  ControllerProfile,
  GameId,
  PlayerPublicState,
  RoomPhase,
} from '../../../shared/types/index.js';
import { GamepadBridgePad } from './components/GamepadBridgePad.js';
import { KombatPad } from './components/KombatPad.js';
import { LobbyLoadoutPicker } from './components/LobbyLoadoutPicker.js';
import { RaidPad } from './components/RaidPad.js';
import { SmashPad } from './components/SmashPad.js';
import { VirtualJoystick } from './components/VirtualJoystick.js';
import { DoodleCursor } from '../../shared/DoodleCursor.js';
import { BorderBeam } from '../../shared/ui/ViralPrimitives.js';
import { PrismPulseLogo } from './components/Doodles.js';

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
  const [controllerHud, setControllerHud] = useState<ControllerHudPayload | null>(null);
  const [roomGameInfo, setRoomGameInfo] = useState<{
    gameId?: GameId;
    gameName: string;
    controllerProfile?: ControllerProfile;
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
        gameId: room.gameId,
        gameName: room.gameName,
        controllerProfile: room.controllerProfile,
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

    socket.on('controller:hud', (hud) => {
      setControllerHud(hud);
    });

    socket.on('player:phase', ({ phase }) => {
      setRoomPhase(phase);
      if (phase === 'lobby') {
        setControllerHud(null);
      }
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
    (action: PlayerActionKind) => {
      const socket = socketRef.current;
      if (!socket || !socket.connected || !activeRoomCode || roomPhase !== 'playing') return;
      actionSeqRef.current += 1;
      socket.emit('player:action', {
        roomCode: activeRoomCode,
        action,
        seq: actionSeqRef.current,
      });
      if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
        navigator.vibrate(action === 'heavy' || action === 'super' ? 22 : 10);
      }
    },
    [activeRoomCode, roomPhase]
  );

  const emitPadState = useCallback(
    (lx: number, ly: number, buttons: Record<string, boolean>) => {
      const socket = socketRef.current;
      if (!socket || !socket.connected || !activeRoomCode || roomPhase !== 'playing') return;
      seqRef.current += 1;
      socket.emit('player:pad_state', {
        roomCode: activeRoomCode,
        lx,
        ly,
        buttons,
        seq: seqRef.current,
        sentAt: Date.now(),
      });
    },
    [activeRoomCode, roomPhase]
  );

  const handleSelectLoadout = useCallback(
    (loadoutId: string) => {
      const socket = socketRef.current;
      if (!socket || !socket.connected || !activeRoomCode) return;
      socket.emit('player:select_loadout', { roomCode: activeRoomCode, loadoutId });
    },
    [activeRoomCode]
  );

  const handleCrowdVote = useCallback(
    (modifierId: CrowdModifierId) => {
      const socket = socketRef.current;
      if (!socket || !socket.connected || !activeRoomCode) return;
      socket.emit('player:crowd_vote', { roomCode: activeRoomCode, modifierId });
    },
    [activeRoomCode]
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
    const profile = roomGameInfo?.controllerProfile ?? 'arena-shooter';
    const pressedDirs = new Set<string>();
    const syncKeyboardVector = () => {
      let dx = 0;
      let dy = 0;
      if (pressedDirs.has('ArrowLeft') || pressedDirs.has('KeyA')) dx -= 1;
      if (pressedDirs.has('ArrowRight') || pressedDirs.has('KeyD')) dx += 1;
      if (pressedDirs.has('ArrowUp') || pressedDirs.has('KeyW')) dy -= 1;
      if (pressedDirs.has('ArrowDown') || pressedDirs.has('KeyS')) dy += 1;
      const mag = Math.hypot(dx, dy);
      handleVectorChange(mag > 1 ? dx / mag : dx, mag > 1 ? dy / mag : dy);
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.code === 'ArrowLeft' || e.code === 'ArrowRight' || e.code === 'ArrowUp' || e.code === 'ArrowDown' || e.code === 'KeyA' || e.code === 'KeyD' || e.code === 'KeyW' || e.code === 'KeyS') {
        if (!pressedDirs.has(e.code)) {
          pressedDirs.add(e.code);
          syncKeyboardVector();
        }
        return;
      }
      if (e.repeat) return;

      if (profile === 'kombat-fighter') {
        if (e.code === 'KeyJ') { e.preventDefault(); emitAction('attack'); }
        else if (e.code === 'KeyK') { e.preventDefault(); emitAction('heavy'); }
        else if (e.code === 'KeyL') { e.preventDefault(); emitAction('special'); }
        else if (e.code === 'KeyU' || e.code === 'ShiftLeft') { e.preventDefault(); emitAction('block'); }
        else if (e.code === 'KeyI') { e.preventDefault(); emitAction('throw'); }
        else if (e.code === 'KeyO') { e.preventDefault(); emitAction('super'); }
        else if (e.code === 'Space') { e.preventDefault(); emitAction('jump'); }
      } else if (profile === 'smash-brawler') {
        if (e.code === 'Space') { e.preventDefault(); emitAction('jump'); }
        else if (e.code === 'KeyJ') { e.preventDefault(); emitAction('attack'); }
        else if (e.code === 'KeyK') { e.preventDefault(); emitAction('heavy'); }
        else if (e.code === 'KeyL') { e.preventDefault(); emitAction('special'); }
        else if (e.code === 'KeyU') { e.preventDefault(); emitAction('block'); }
        else if (e.code === 'ShiftLeft') { e.preventDefault(); emitAction('dash'); }
      } else if (profile === 'boss-raid') {
        if (e.code === 'Space' || e.code === 'KeyJ') { e.preventDefault(); emitAction('attack'); }
        else if (e.code === 'KeyL') { e.preventDefault(); emitAction('special'); }
        else if (e.code === 'ShiftLeft' || e.code === 'KeyK') { e.preventDefault(); emitAction('dash'); }
        else if (e.code === 'KeyO') { e.preventDefault(); emitAction('super'); }
      } else {
        if (e.code === 'Space' || e.code === 'KeyJ') {
          e.preventDefault();
          emitAction('fire');
        } else if (e.code === 'ShiftLeft' || e.code === 'ShiftRight' || e.code === 'KeyK') {
          e.preventDefault();
          emitAction('dash');
        }
      }
    };

    const onKeyUp = (e: KeyboardEvent) => {
      if (pressedDirs.has(e.code)) {
        pressedDirs.delete(e.code);
        syncKeyboardVector();
      }
      if ((profile === 'kombat-fighter' || profile === 'smash-brawler') && (e.code === 'KeyU' || e.code === 'ShiftLeft')) {
        emitAction('block_release');
      }
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      stopFireHold();
    };
  }, [emitAction, handleVectorChange, roomGameInfo?.controllerProfile, roomPhase, stopFireHold]);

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
            <PrismPulseLogo size={26} />
            <div className="ctrl-brand">PULSE ARENA</div>
          </div>
          <div className="status-pill" data-testid="controller-conn-status">
            <span className={`dot ${socketConnected ? '' : 'offline'}`} />
            <span>{socketConnected ? 'ONLINE' : 'SYNCING'}</span>
          </div>
        </header>

        <form className="ctrl-card" onSubmit={handleJoinSubmit}>
          <BorderBeam colorFrom="#22D3EE" colorTo="#FF5C35" durationSec={6} />
          <div className="join-hero">
            <span className="join-sticker">
              {roomGameInfo
                ? `${roomGameInfo.gameName.toUpperCase()} • ${roomGameInfo.maxPlayers}P ROOM`
                : 'WI-FI PHONE CONTROLLER'}
            </span>
            <h1>JOIN MATCH</h1>
            <p>Enter the room code shown on the host screen to pair your controller.</p>
          </div>

          {errorMsg && (
            <div className="error-box" role="alert" data-testid="join-error">
              {errorMsg}
            </div>
          )}

          <div className="field-group">
            <label htmlFor="room-code-input">ROOM CODE</label>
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
            <label htmlFor="nickname-input">PLAYER NAME</label>
            <input
              id="nickname-input"
              className="ctrl-input"
              value={nickname}
              maxLength={16}
              autoComplete="off"
              placeholder="e.g. ALEX, NOVA, KAI"
              onChange={(e) => setNickname(e.target.value)}
              data-testid="nickname-input"
            />
          </div>

          <div className="join-rig-legend" aria-hidden="true">
            <span>AIM &amp; MOVE</span>
            <span>A • FIRE</span>
            <span>B • DASH</span>
          </div>

          <button
            type="submit"
            className="ctrl-btn ctrl-btn-primary"
            disabled={joining || !socketConnected}
            data-testid="join-submit-btn"
          >
            {joining ? 'PAIRING...' : 'CONNECT CONTROLLER →'}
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
            <PrismPulseLogo size={26} />
            <div className="ctrl-brand">ROOM {activeRoomCode}</div>
          </div>
          <div className="status-pill" data-testid="controller-conn-status">
            <span className={`dot ${socketConnected ? '' : 'offline'}`} />
            <span>{socketConnected ? 'READY' : 'SYNCING'}</span>
          </div>
        </header>

        <section className="ctrl-card">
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

            {roomGameInfo?.gameId && (
              <LobbyLoadoutPicker
                gameId={roomGameInfo.gameId}
                selectedLoadoutId={player.loadoutId}
                onSelectLoadout={handleSelectLoadout}
              />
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

  // Screen 3: Active Multi-Profile Phone Controller
  const profile: ControllerProfile = roomGameInfo?.controllerProfile ?? 'arena-shooter';
  const hpHearts = Array.from({ length: Math.max(1, player.maxHp) }, (_, i) => i < player.hp);
  const ammoSlots = Array.from({ length: Math.max(1, player.maxAmmo) }, (_, i) => i < player.ammo);

  return (
    <div className="controller-shell" data-screen="controller" data-profile={profile}>
      <DoodleCursor />
      <div className="player-hud-bar">
        <div className="player-id-cluster">
          <span
            className="player-dot"
            style={{
              backgroundColor: player.colorHex,
              boxShadow: `0 0 12px ${player.colorHex}`,
            }}
          />
          <div style={{ minWidth: 0 }}>
            <div className="player-name-label" data-testid="controller-player-name">
              {player.name}
            </div>
            <div className="player-room-sub">
              {activeRoomCode} • {player.score} PTS
            </div>
          </div>
        </div>

        <div className="player-combat-pills">
          {profile === 'arena-shooter' && (
            <div className="hp-hearts-pill" aria-label={`HP ${player.hp} of ${player.maxHp}`}>
              {hpHearts.map((filled, idx) => (
                <span key={idx} className={`hp-pip ${filled ? 'on' : ''}`}>
                  ♥
                </span>
              ))}
            </div>
          )}
          <button
            type="button"
            className="ctrl-btn ctrl-btn-danger ctrl-btn-compact"
            onClick={handleLeave}
            data-testid="leave-game-btn"
          >
            LEAVE
          </button>
        </div>
      </div>

      {profile === 'kombat-fighter' ? (
        <KombatPad
          playerId={player.id}
          accentColor={player.colorHex}
          loadoutId={player.loadoutId}
          disabled={!socketConnected}
          hud={controllerHud?.kombat}
          onVectorChange={handleVectorChange}
          onAction={emitAction}
          onCrowdVote={handleCrowdVote}
        />
      ) : profile === 'smash-brawler' ? (
        <SmashPad
          playerId={player.id}
          accentColor={player.colorHex}
          disabled={!socketConnected}
          hud={controllerHud?.smash}
          onVectorChange={handleVectorChange}
          onAction={emitAction}
        />
      ) : profile === 'boss-raid' ? (
        <RaidPad
          playerId={player.id}
          accentColor={player.colorHex}
          loadoutId={player.loadoutId}
          disabled={!socketConnected}
          hud={controllerHud?.raid}
          onVectorChange={handleVectorChange}
          onAction={emitAction}
        />
      ) : profile === 'pro-gamepad' ? (
        <GamepadBridgePad
          accentColor={player.colorHex}
          disabled={!socketConnected}
          onPadStateChange={emitPadState}
        />
      ) : (
        <>
          {!player.alive && (
            <div className="respawn-banner" data-testid="controller-respawn-banner">
              ELIMINATED • RESPAWN IN {(player.respawnMs / 1000).toFixed(1)}S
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
        </>
      )}
    </div>
  );
}
