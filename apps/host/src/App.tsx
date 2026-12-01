import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { io, type Socket } from 'socket.io-client';
import type {
  ClientToServerEvents,
  ServerToClientEvents,
} from '../../../shared/events/index.js';
import {
  MAX_PLAYERS,
  type GameSnapshot,
  type NetworkInterfaceInfo,
  type RoomPublicState,
} from '../../../shared/types/index.js';
import { ArenaCanvas } from './components/ArenaCanvas.js';
import { DoodleCursor } from '../../shared/DoodleCursor.js';
import {
  DoodleBolt,
  DoodleBurst,
  DoodleCurvedArrow,
  DoodleSparkleCluster,
  DoodleSquiggle,
} from './components/Doodles.js';

type HostSocket = Socket<ServerToClientEvents, ClientToServerEvents>;

const HOST_SESSION_KEY = 'pulse-arena:host-session';

interface StoredHostSession {
  roomCode: string;
  hostToken: string;
}

export function App() {
  const socketRef = useRef<HostSocket | null>(null);
  const hostTokenRef = useRef<string | null>(null);

  const [socketConnected, setSocketConnected] = useState(false);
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
      // Ignore transient fetch errors; server banner handles disconnect state
    }
  }, []);

  const createNewRoom = useCallback((preferredIp?: string) => {
    const socket = socketRef.current;
    if (!socket) return;
    setErrorMsg(null);
    socket.emit('host:create_room', { preferredIp }, (res) => {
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
    });
  }, []);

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
                setRoom(res.room);
              } else {
                createNewRoom();
              }
            }
          );
          return;
        } catch {
          sessionStorage.removeItem(HOST_SESSION_KEY);
        }
      }

      createNewRoom();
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
  }, [createNewRoom, fetchNetworkInterfaces]);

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

  const slots = useMemo(() => {
    const bySlot = new Map(
      (room?.players ?? []).map((p) => [p.slotIndex, p])
    );
    return Array.from({ length: MAX_PLAYERS }, (_, i) => bySlot.get(i) ?? null);
  }, [room?.players]);

  const totalJoined = room?.players.length ?? 0;
  const connectedCount = room?.connectedCount ?? 0;
  const phase = room?.phase ?? 'lobby';

  return (
    <div className="host-shell" data-phase={phase}>
      <DoodleCursor />
      <header className="top-bar">
        <div className="brand-group">
          <div className="brand-emblem">PA</div>
          <div>
            <h1 className="brand-title">PULSE ARENA</h1>
            <div className="brand-sub">Local Wi-Fi Party Arcade</div>
          </div>
          <DoodleBolt color="#FFE14D" size={22} />
        </div>

        <div className="hud-pills">
          <div className="pill" data-testid="server-status">
            <span className={`status-dot ${socketConnected ? '' : 'offline'}`} />
            <span>{socketConnected ? 'SERVER LIVE' : 'RECONNECTING...'}</span>
          </div>
          {room && (
            <>
              <div className="pill pill-mono" data-testid="room-code-pill">
                ROOM {room.roomCode}
              </div>
              <div className="pill" data-testid="player-count-pill">
                {connectedCount} / {MAX_PLAYERS} ONLINE
              </div>
            </>
          )}
        </div>

        <div className="top-actions">
          <button
            type="button"
            className="btn"
            onClick={() => createNewRoom(room?.selectedHostIp ?? undefined)}
            data-testid="create-room-btn"
          >
            Create Room
          </button>

          {phase === 'lobby' ? (
            <>
              <button
                type="button"
                className="btn"
                disabled
                data-testid="back-to-lobby-btn"
              >
                Back to Lobby
              </button>
              <button
                type="button"
                className="btn btn-gold"
                disabled={!room || totalJoined === 0}
                onClick={() => sendHostCommand('host:start_game')}
                data-testid="start-game-btn"
              >
                Start Game
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                className="btn"
                onClick={() => setShowQrModal((prev) => !prev)}
                data-testid="toggle-qr-btn"
              >
                Join QR
              </button>
              <button
                type="button"
                className="btn"
                onClick={() => sendHostCommand('host:restart_game')}
                data-testid="restart-game-btn"
              >
                Restart
              </button>
              {phase === 'playing' && (
                <button
                  type="button"
                  className="btn btn-danger"
                  onClick={() => sendHostCommand('host:end_game')}
                  data-testid="end-game-btn"
                >
                  End Game
                </button>
              )}
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => sendHostCommand('host:back_to_lobby')}
                data-testid="back-to-lobby-btn"
              >
                Back to Lobby
              </button>
            </>
          )}
        </div>
      </header>

      {errorMsg && (
        <div style={{ padding: '8px 24px 0', zIndex: 10 }}>
          <div className="warning-banner" role="alert">
            {errorMsg}
          </div>
        </div>
      )}

      {phase === 'lobby' ? (
        <main className="lobby-stage">
          <section className="panel qr-panel" aria-label="Room QR Code and Network Setup">
            <div>
              <div className="room-code-box">
                <div>
                  <div className="room-code-label">Room Code</div>
                  <div className="room-code-value" data-testid="room-code-display">
                    {room?.roomCode ?? '------'}
                  </div>
                </div>
                <button
                  type="button"
                  className="btn"
                  disabled={!room?.joinUrl}
                  onClick={() => void handleCopyUrl()}
                >
                  {copiedUrl ? 'Copied' : 'Copy Link'}
                </button>
              </div>
            </div>

            {room?.qrDataUrl && room.joinUrl ? (
              <div className="qr-placard">
                <div className="doodle-qr-sticker">
                  <span>SCAN ME!</span>
                </div>
                <DoodleCurvedArrow className="doodle-qr-arrow" />
                <img
                  src={room.qrDataUrl}
                  alt={`QR code to join room ${room.roomCode}`}
                  data-testid="qr-code-image"
                />
                <div
                  style={{
                    fontWeight: 800,
                    fontSize: 12,
                    letterSpacing: '0.06em',
                    textAlign: 'center',
                    textTransform: 'uppercase',
                  }}
                >
                  SCAN WITH PHONE CAMERA — NO APP NEEDED
                </div>
                <div className="join-url-pill" data-testid="join-url-text">
                  {room.joinUrl}
                </div>
                <DoodleBurst color="#FFE14D" size={26} className="doodle-burst-corner" />
              </div>
            ) : (
              <div className="warning-banner" data-testid="no-lan-warning">
                <strong>No reachable Wi-Fi/LAN IPv4 address detected.</strong>
                <br />
                Connect this laptop to a local Wi-Fi router or hotspot, then select the interface
                below or enter your LAN IP manually. QR codes will never use{' '}
                <code>localhost</code> or <code>127.0.0.1</code>.
              </div>
            )}

            <div className="network-box">
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <label htmlFor="iface-select">Host LAN Network Adapter</label>
                <button
                  type="button"
                  className="btn"
                  style={{ padding: '4px 10px', fontSize: 11 }}
                  onClick={() => void fetchNetworkInterfaces(true)}
                >
                  Refresh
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
                  className="btn"
                  style={{ padding: '6px 12px', fontSize: 12 }}
                  onClick={() => {
                    if (customIp.trim()) handleSelectIp(customIp.trim());
                  }}
                >
                  Use IP
                </button>
              </div>
            </div>

            <details className="troubleshoot-card">
              <summary>Phone cannot connect? LAN troubleshooting</summary>
              <ul>
                <li>Confirm phone &amp; laptop are on the exact same Wi-Fi (disable mobile data / VPN).</li>
                <li>Switch the Host LAN Adapter above if a virtual or Bluetooth IP was chosen.</li>
                <li>Allow Node.js / TCP port {window.location.port || '3000'} in Windows Firewall (Private profile).</li>
                <li>Disable AP / Client Isolation on guest routers if phones time out.</li>
              </ul>
            </details>
          </section>

          <section className="panel roster-panel" aria-label="Connected Players Roster">
            <div className="roster-header">
              <div>
                <h2 className="roster-title">PLAYER ROSTER ({totalJoined} / {MAX_PLAYERS})</h2>
                <DoodleSquiggle width={180} color="#2F5DFF" />
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                <DoodleSparkleCluster />
                <span className="pill">
                  {connectedCount} Connected • {MAX_PLAYERS - totalJoined} Open Slots
                </span>
              </div>
            </div>

            <div className="slot-grid" data-testid="player-roster-grid">
              {slots.map((player, index) =>
                player ? (
                  <div
                    key={player.id}
                    className={`player-slot filled ${player.connected ? '' : 'disconnected'}`}
                    style={{ borderColor: player.colorHex }}
                    data-testid={`roster-player-${player.slotIndex}`}
                  >
                    <div className="slot-top">
                      <span className="slot-num">P{String(index + 1).padStart(2, '0')}</span>
                      <span
                        className="color-orb"
                        style={{
                          backgroundColor: player.colorHex,
                        }}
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
                      <span className="slot-open-tag">OPEN</span>
                    </div>
                    <div className="slot-open-hint">Scan QR to join</div>
                  </div>
                )
              )}
            </div>

            <div className="lobby-footer">
              <div className="lobby-hint">
                {totalJoined === 0
                  ? 'Scan the QR code on at least one smartphone to unlock Start Game.'
                  : `${connectedCount} player${connectedCount === 1 ? '' : 's'} ready. Press Start Game to enter the shared arena.`}
              </div>
              <button
                type="button"
                className="btn btn-gold"
                disabled={!room || totalJoined === 0}
                onClick={() => sendHostCommand('host:start_game')}
              >
                Launch Arena ({connectedCount})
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
                  className={`mini-chip ${player.connected ? '' : 'offline'}`}
                >
                  <span
                    className="mini-dot"
                    style={{
                      backgroundColor: player.colorHex,
                    }}
                  />
                  <span>{player.name}</span>
                  {!player.connected && (
                    <span className="mini-offline-tag">OFFLINE</span>
                  )}
                </div>
              ))}
            </div>
            <div className="pill pill-mono" style={{ fontSize: 12 }}>
              TICK {snapshot?.tick ?? room?.tick ?? 0} • 35HZ AUTHORITATIVE
            </div>
          </div>

          <div className="arena-canvas-frame">
            <ArenaCanvas snapshot={snapshot} />

            {phase === 'ended' && (
              <div className="ended-overlay">
                <div className="ended-card">
                  <h2>ARENA SESSION ENDED</h2>
                  <p style={{ margin: 0, fontWeight: 700 }}>
                    All {totalJoined} player identities are still preserved in room {room?.roomCode}.
                  </p>
                  <div style={{ display: 'flex', gap: 12, justifyContent: 'center' }}>
                    <button
                      type="button"
                      className="btn btn-gold"
                      onClick={() => sendHostCommand('host:restart_game')}
                    >
                      Play Again
                    </button>
                    <button
                      type="button"
                      className="btn btn-primary"
                      onClick={() => sendHostCommand('host:back_to_lobby')}
                    >
                      Back to Lobby
                    </button>
                  </div>
                </div>
              </div>
            )}
          </div>
        </main>
      )}

      {showQrModal && room?.qrDataUrl && (
        <div className="qr-modal-backdrop" onClick={() => setShowQrModal(false)}>
          <div className="qr-modal-card" onClick={(e) => e.stopPropagation()}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <strong style={{ fontFamily: 'var(--font-display)', letterSpacing: '0.06em' }}>
                JOIN ROOM {room.roomCode}
              </strong>
              <button type="button" className="btn" onClick={() => setShowQrModal(false)}>
                Close
              </button>
            </div>
            <div className="qr-placard">
              <img src={room.qrDataUrl} alt={`QR code for room ${room.roomCode}`} />
              <div className="join-url-pill">{room.joinUrl}</div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
