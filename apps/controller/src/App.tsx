import { useCallback, useEffect, useRef, useState } from 'react';
import type React from 'react';
import { io, type Socket } from 'socket.io-client';
import type {
  ClientToServerEvents,
  ControllerHudPayload,
  PartyActionKind,
  PlayerActionKind,
  RtcIceCandidateInit,
  ServerToClientEvents,
} from '../../../shared/events/index.js';
import type { TelemetryEventInput } from '../../../shared/telemetry/events.js';
import { BUTTON_NAMES, encodeFrame, isPressed } from '../../../shared/library/inputFrame.js';
import { patternFor } from '../../../shared/haptics.js';
import type { CrowdModifierId } from '../../../shared/game/rosters.js';
import type {
  ControllerProfile,
  GameId,
  PlayerPublicState,
  RoomPhase,
} from '../../../shared/types/index.js';
import { BlitzPad } from './components/BlitzPad.js';
import { DualSensePad } from './components/DualSensePad.js';
import { KombatPad } from './components/KombatPad.js';
import { LobbyLoadoutPicker } from './components/LobbyLoadoutPicker.js';
import { MobileSettingsModal } from './components/MobileSettingsModal.js';
import { MolePad } from './components/MolePad.js';
import { RaidPad } from './components/RaidPad.js';
import { SmashPad } from './components/SmashPad.js';
import { TablePad } from './components/TablePad.js';
import { VirtualJoystick } from './components/VirtualJoystick.js';
import { GyroControlBar } from './components/GyroControlBar.js';
import { useGyroMotion, type TlsStatusInfo } from './hooks/useGyroMotion.js';
import { useMobileSettings } from './hooks/useMobileSettings.js';
import { usePadSender } from './hooks/usePadSender.js';
import { usePhoneGuards } from './hooks/usePhoneGuards.js';
import { DoodleCursor } from '../../shared/DoodleCursor.js';
import { BorderBeam } from '../../shared/ui/ViralPrimitives.js';
import { PocketEraLogo } from './components/Doodles.js';
import {
  ensureIosHapticSwitch,
  setTactileAudioEnabled,
  triggerHapticPattern,
  triggerTactile,
} from './utils/tactile.js';
import type { PadSendResult, PadState } from './utils/PadFrameSender.js';
import { RtcInputLink } from './utils/RtcInputLink.js';
import { ControlsSurface } from './controls/ControlsSurface.js';
import { loadControllerProfile } from './controls/profileLoader.js';
import { GamepadInputSource, KeyboardInputSource, TouchInputSource, type PadIntentFrame } from './controls/InputSource.js';
import type { AbilityStatePayload } from './controls/ActionCluster.js';
import { recordTelemetry } from './utils/telemetry.js';
import { ConnectionStatus } from './components/ConnectionStatus.js';
import { connectionStateFromProbes } from '../../relay/src/signaling.js';
import { getGuestIdentity, saveGuestProfile } from './utils/guestIdentity.js';

type ControllerSocket = Socket<ServerToClientEvents, ClientToServerEvents>;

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

function getSessionKey(roomCode: string): string {
  return `pulse-arena:player:${roomCode.toUpperCase()}`;
}

function recordControllerTelemetry(event: TelemetryEventInput): void {
  const sharedSessionId =
    new URLSearchParams(window.location.search).get('telemetrySessionId') ?? undefined;
  recordTelemetry(event, sharedSessionId);
}

export function App() {
  const initialRoomCode = getRoomCodeFromPath();

  const socketRef = useRef<ControllerSocket | null>(null);
  const dcRef = useRef<RTCDataChannel | null>(null);
  const seqRef = useRef(0);
  const actionSeqRef = useRef(0);
  const fireHoldTimerRef = useRef<number | null>(null);
  const activeVectorRef = useRef<{ dx: number; dy: number }>({ dx: 0, dy: 0 });
  const lastSentVectorRef = useRef<{ dx: number; dy: number }>({ dx: 0, dy: 0 });
  const lastEmitAtRef = useRef(0);
  const sessionRef = useRef<SavedControllerSession | null>(null);

  const [roomCodeInput, setRoomCodeInput] = useState(initialRoomCode);
  const [nickname, setNickname] = useState('');
  const [socketConnected, setSocketConnected] = useState(false);
  const [rtcReady, setRtcReady] = useState(false);
  const [rtcRttMs, setRtcRttMs] = useState<number | null>(null);
  const [joining, setJoining] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [player, setPlayer] = useState<PlayerPublicState | null>(null);
  const [activeRoomCode, setActiveRoomCode] = useState<string | null>(null);
  const [roomPhase, setRoomPhase] = useState<RoomPhase>('lobby');
  const [controllerHud, setControllerHud] = useState<ControllerHudPayload | null>(null);
  const [abilityStates, setAbilityStates] = useState<
    Partial<Record<AbilityStatePayload['slot'], AbilityStatePayload>>
  >({});
  const [padStyle, setPadStyle] = useState<'dualsense' | 'classic'>('dualsense');
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [touchStickActive, setTouchStickActive] = useState(false);
  const [rematchVoted, setRematchVoted] = useState(false);
  const [tlsInfo, setTlsInfo] = useState<TlsStatusInfo | null>(null);
  const mobileSettings = useMobileSettings();
  const connectionState = connectionStateFromProbes({
    checking: !socketConnected,
    directAvailable: rtcReady,
    relayAvailable: false,
  });

  const phoneGuards = usePhoneGuards({
    active: Boolean(player && activeRoomCode),
    strictTouchLock: roomPhase === 'playing',
    onPopStateLeave: () => {
      const socket = socketRef.current;
      if (socket && activeRoomCode) socket.emit('player:leave', { roomCode: activeRoomCode });
    },
  });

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
    if (roomPhase === 'playing') setRematchVoted(false);
  }, [roomPhase]);
  useEffect(() => {
    const handlePageHide = () => recordControllerTelemetry({ type: 'session_ended' });
    window.addEventListener('pagehide', handlePageHide);
    return () => window.removeEventListener('pagehide', handlePageHide);
  }, []);
  const [roomGameInfo, setRoomGameInfo] = useState<{
    gameId?: GameId;
    gameName: string;
    controllerProfile?: ControllerProfile;
    maxPlayers: number;
    connectedCount?: number;
  } | null>(null);
  useEffect(() => {
    setAbilityStates({});
  }, [roomGameInfo?.controllerProfile]);

  const saveSession = useCallback((session: SavedControllerSession) => {
    sessionRef.current = session;
    sessionStorage.setItem(getSessionKey(session.roomCode), JSON.stringify(session));
    saveGuestProfile({
      nickname: session.name,
      color: session.player.colorHex,
    });
  }, []);

  const clearSession = useCallback((code: string | null) => {
    sessionRef.current = null;
    if (code) {
      sessionStorage.removeItem(getSessionKey(code));
    }
  }, []);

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

      socket.emit('player:join', payload, (res) => {
        setJoining(false);
        if (!res.ok) {
          recordControllerTelemetry({ type: 'join_failed', reason: 'unknown' });
          if (payload.reconnectToken && res.code === 'ROOM_NOT_FOUND') {
            clearSession(payload.roomCode);
          }
          setErrorMsg(res.error);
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

  // Every room update replaces the player object; only a new identity needs a new channel.
  const playerId = player?.id;

  // Establish unordered, no-retransmit WebRTC DataChannel for low-latency input
  useEffect(() => {
    const socket = socketRef.current;
    if (!socket || !socketConnected || !playerId || !activeRoomCode) {
      setRtcReady(false);
      return;
    }
    if (typeof RTCPeerConnection === 'undefined') {
      return;
    }

    const link = new RtcInputLink({
      createPeer: () => new RTCPeerConnection({ iceServers: [] }),
      sendOffer: (sdp) => {
        socket.emit('rtc:offer', { roomCode: activeRoomCode, sdp, type: 'offer' });
      },
      sendCandidate: (candidate) => {
        socket.emit('rtc:ice', { roomCode: activeRoomCode, candidate });
      },
      onChannel: (channel) => {
        dcRef.current = channel;
        setRtcReady(channel !== null);
        if (!channel) setRtcRttMs(null);
      },
      onMessage: (text) => {
        try {
          const msg = JSON.parse(text) as { t?: string; ts?: number };
          if (msg.t === 'k' && typeof msg.ts === 'number') {
            const rttMs = Math.max(0, Math.round(performance.now() - msg.ts));
            setRtcRttMs(rttMs);
            socket.emit('player:ping_report', {
              roomCode: activeRoomCode,
              rttMs: Math.min(5000, rttMs),
            });
          }
        } catch {
          // Ignore non-JSON datagrams
        }
      },
    });
    const handleAnswer = ({ sdp }: { sdp: string }) => void link.acceptAnswer(sdp);
    const handleRemoteIce = ({ candidate }: { candidate: RtcIceCandidateInit | null }) =>
      void link.acceptCandidate(candidate);
    socket.on('rtc:answer', handleAnswer);
    socket.on('rtc:ice', handleRemoteIce);
    link.start();

    return () => {
      socket.off('rtc:answer', handleAnswer);
      socket.off('rtc:ice', handleRemoteIce);
      link.stop();
    };
  }, [activeRoomCode, playerId, socketConnected]);

  const sendRtcPacket = useCallback((packet: unknown): boolean => {
    const dc = dcRef.current;
    if (!dc || dc.readyState !== 'open') return false;
    try {
      dc.send(JSON.stringify(packet));
      return true;
    } catch {
      return false;
    }
  }, []);

  const emitInput = useCallback(
    (dx: number, dy: number) => {
      if (!activeRoomCode || roomPhase !== 'playing') return;
      seqRef.current += 1;
      lastSentVectorRef.current = { dx, dy };
      lastEmitAtRef.current = performance.now();

      if (
        sendRtcPacket({
          t: 'i',
          roomCode: activeRoomCode,
          dx,
          dy,
          seq: seqRef.current,
          sentAt: Date.now(),
        })
      ) {
        return;
      }

      const socket = socketRef.current;
      if (!socket || !socket.connected) return;
      socket.emit('player:input', {
        roomCode: activeRoomCode,
        dx,
        dy,
        seq: seqRef.current,
        sentAt: Date.now(),
      });
    },
    [activeRoomCode, roomPhase, sendRtcPacket]
  );

  // Send-on-change input with lightweight stale-guard keepalive only when held steady >220ms
  useEffect(() => {
    if (!player || roomPhase !== 'playing') return;
    const handle = setInterval(() => {
      const { dx, dy } = activeVectorRef.current;
      if ((dx !== 0 || dy !== 0) && performance.now() - lastEmitAtRef.current >= 220) {
        emitInput(dx, dy);
      }
    }, 240);
    return () => clearInterval(handle);
  }, [emitInput, player, roomPhase]);

  // Mitigate mobile Wi-Fi power-save sleep & measure live UDP RTT (the host lobby shows it)
  useEffect(() => {
    if (!playerId || !rtcReady) return;
    const ping = () => {
      if (document.visibilityState === 'visible') {
        sendRtcPacket({ t: 'k', ts: performance.now() });
      }
    };
    ping();
    const handle = setInterval(ping, 1500);
    return () => clearInterval(handle);
  }, [playerId, rtcReady, sendRtcPacket]);

  const handleVectorChange = useCallback(
    (dx: number, dy: number) => {
      activeVectorRef.current = { dx, dy };
      const prev = lastSentVectorRef.current;
      const isStop = dx === 0 && dy === 0;
      const wasStopped = prev.dx === 0 && prev.dy === 0;
      const delta = Math.hypot(dx - prev.dx, dy - prev.dy);

      if ((isStop && !wasStopped) || (!isStop && (wasStopped || delta >= 0.02))) {
        emitInput(dx, dy);
      }
    },
    [emitInput]
  );

  const emitAction = useCallback(
    (action: PlayerActionKind) => {
      if (!activeRoomCode || roomPhase !== 'playing') return;
      actionSeqRef.current += 1;

      const sentViaRtc = sendRtcPacket({
        t: 'a',
        roomCode: activeRoomCode,
        action,
        seq: actionSeqRef.current,
      });

      if (!sentViaRtc) {
        const socket = socketRef.current;
        if (!socket || !socket.connected) return;
        socket.emit('player:action', {
          roomCode: activeRoomCode,
          action,
          seq: actionSeqRef.current,
        });
      }
      triggerTactile(action === 'heavy' || action === 'super' ? 'heavy' : 'medium');
    },
    [activeRoomCode, roomPhase, sendRtcPacket]
  );

  const handleShakeAction = useCallback(() => {
    const activeProfile = roomGameInfo?.controllerProfile ?? 'arena-shooter';
    if (
      activeProfile === 'kombat-fighter' ||
      activeProfile === 'smash-brawler' ||
      activeProfile === 'boss-raid'
    ) {
      emitAction('special');
    } else if (activeProfile === 'arena-shooter') {
      emitAction('dash');
    }
  }, [emitAction, roomGameInfo?.controllerProfile]);

  const gyro = useGyroMotion({
    disabled:
      !socketConnected ||
      roomPhase !== 'playing' ||
      !player?.alive ||
      roomGameInfo?.controllerProfile === 'blitz-pad' ||
      roomGameInfo?.controllerProfile === 'table-pad' ||
      roomGameInfo?.controllerProfile === 'pro-gamepad',
    touchStickActive,
    onVectorChange: handleVectorChange,
    onShakeAction: handleShakeAction,
  });

  const emitPartyAction = useCallback(
    (kind: PartyActionKind, value?: string, targetId?: string) => {
      const socket = socketRef.current;
      if (!socket || !socket.connected || !activeRoomCode || roomPhase !== 'playing') return;
      actionSeqRef.current += 1;
      socket.emit('player:party_action', {
        roomCode: activeRoomCode,
        kind,
        value,
        targetId,
        seq: actionSeqRef.current,
      });
    },
    [activeRoomCode, roomPhase]
  );

  const slotIndex = player?.slotIndex ?? 0;
  const sendPad = useCallback(
    ({ lx, ly, rx = 0, ry = 0, buttons }: PadState): PadSendResult => {
      if (!activeRoomCode) return 'dropped';
      seqRef.current += 1;
      const seq = seqRef.current;

      const dc = dcRef.current;
      if (dc?.readyState === 'open') {
        try {
          const t = performance.now();
          const frame = encodeFrame({ slot: slotIndex, seq, t, lx, ly, rx, ry, buttons });
          dc.send(frame as Uint8Array<ArrayBuffer>);
          return 'lossy';
        } catch {
          // Channel closed under us: use Socket.IO below
        }
      }

      const socket = socketRef.current;
      if (!socket || !socket.connected) return 'dropped';
      socket.emit('player:pad_state', {
        roomCode: activeRoomCode,
        lx,
        ly,
        rx,
        ry,
        buttons: Object.fromEntries(BUTTON_NAMES.map((name) => [name, isPressed(buttons, name)])),
        seq,
        sentAt: Date.now(),
      });
      return 'reliable';
    },
    [activeRoomCode, slotIndex]
  );

  const emitPadState = usePadSender({
    enabled:
      socketConnected &&
      Boolean(activeRoomCode) &&
      roomPhase === 'playing' &&
      roomGameInfo?.controllerProfile === 'pro-gamepad',
    channelOpen: rtcReady,
    send: sendPad,
  });

  useEffect(() => {
    if (roomPhase !== 'playing') return;
    const keyboardSource = new KeyboardInputSource((frame) => {
      handleVectorChange(frame.lx, frame.ly);
    });
    const gamepadSource = new GamepadInputSource((frame) => {
      const buttonRecord = Object.fromEntries(
        BUTTON_NAMES.map((name, index) => [name, ((frame.buttons >> index) & 1) === 1])
      );
      emitPadState(frame.lx, frame.ly, buttonRecord, frame.rx, frame.ry);
    });
    gamepadSource.start();
    return () => {
      keyboardSource.stop();
      gamepadSource.stop();
    };
  }, [emitPadState, handleVectorChange, roomPhase]);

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

  const beginFireHold = useCallback(() => {
    emitAction('fire');
    stopFireHold();
    fireHoldTimerRef.current = window.setInterval(() => {
      emitAction('fire');
    }, 240);
  }, [emitAction, stopFireHold]);

  const startFireHold = useCallback(
    (e: React.PointerEvent<HTMLButtonElement>) => {
      e.preventDefault();
      beginFireHold();
    },
    [beginFireHold]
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
    void phoneGuards.exitLockdown();
    clearSession(activeRoomCode);
    activeVectorRef.current = { dx: 0, dy: 0 };
    setRtcRttMs(null);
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
            <PocketEraLogo size={26} />
            <div className="ctrl-brand">PULSE ARENA</div>
          </div>
          <ConnectionStatus state={connectionState} />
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
            <span>L3 + R3 STICKS</span>
            <span>PS5 △ ○ ✕ □</span>
            <span>HAPTICS ON</span>
          </div>

          {typeof window !== 'undefined' &&
            !window.isSecureContext &&
            tlsInfo?.httpsEnabled &&
            tlsInfo.httpsPort && (
              <div className="tls-hint-strip" data-testid="http-gyro-hint">
                <span>HTTP mode blocks Gyro/Motion</span>
                <div className="tls-hint-actions">
                  <a
                    href={`https://${window.location.hostname}:${tlsInfo.httpsPort}${window.location.pathname}`}
                    className="tls-hint-link"
                  >
                    HTTPS (:{tlsInfo.httpsPort})
                  </a>
                  <a
                    href={`http://${window.location.hostname}:${tlsInfo.httpPort}/trust${roomCodeInput.trim() ? `?room=${encodeURIComponent(roomCodeInput.trim().toUpperCase())}` : ''}`}
                    className="tls-hint-link ghost"
                  >
                    CERT
                  </a>
                </div>
              </div>
            )}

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
            <PocketEraLogo size={26} />
            <div className="ctrl-brand">ROOM {activeRoomCode}</div>
          </div>
          <div className="status-pill" data-testid="controller-conn-status">
            <span className={`dot ${socketConnected ? '' : 'offline'}`} />
            <span>{socketConnected ? 'READY' : 'SYNCING'}</span>
          </div>
        </header>

        <section className="ctrl-card" data-scrollable="true">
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

            {roomPhase === 'ended' && (
              <button
                type="button"
                className="pa-btn pa-btn-tangerine"
                data-testid="controller-rematch-vote"
                disabled={rematchVoted}
                onClick={() => {
                  if (rematchVoted) return;
                  setRematchVoted(true);
                  recordControllerTelemetry({ type: 'rematch_clicked' });
                }}
              >
                {rematchVoted ? 'REMATCH VOTE CAST' : 'VOTE REMATCH'}
              </button>
            )}

            {roomGameInfo?.gameId && (
              <LobbyLoadoutPicker
                gameId={roomGameInfo.gameId}
                selectedLoadoutId={player.loadoutId}
                onSelectLoadout={handleSelectLoadout}
              />
            )}

            {typeof window !== 'undefined' &&
              !window.isSecureContext &&
              tlsInfo?.httpsEnabled &&
              tlsInfo.httpsPort && (
                <div className="tls-hint-strip" data-testid="waiting-https-hint">
                  <span>Gyro needs HTTPS</span>
                  <div className="tls-hint-actions">
                    <a
                      href={`https://${window.location.hostname}:${tlsInfo.httpsPort}/join/${activeRoomCode}`}
                      className="tls-hint-link"
                    >
                      HTTPS (:{tlsInfo.httpsPort})
                    </a>
                    <a
                      href={`http://${window.location.hostname}:${tlsInfo.httpPort}/trust?room=${encodeURIComponent(activeRoomCode)}`}
                      className="tls-hint-link ghost"
                    >
                      CA CERT
                    </a>
                  </div>
                </div>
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
    <div
      className="controller-shell"
      data-screen="controller"
      data-profile={profile}
      data-pad-style={padStyle}
    >
      {padStyle !== 'dualsense' && <DoodleCursor />}
      {profile !== 'blitz-pad' && profile !== 'table-pad' && profile !== 'mole-pad' && (
        <ControlsSurface
          profile={loadControllerProfile(profile)}
          disabled={!socketConnected || !player.alive}
          mirror={player.loadoutId?.toLowerCase().includes('left') ?? false}
          sizeSetting={1}
          abilityStates={abilityStates}
          hp={player.hp}
          meter={player.maxAmmo > 0 ? Math.round((player.ammo / player.maxAmmo) * 100) : undefined}
          ammo={profile === 'arena-shooter' ? player.ammo : undefined}
          onVectorChange={handleVectorChange}
          onSlotDown={(slot) => {
            if (slot === 'main') emitAction(profile === 'arena-shooter' ? 'fire' : 'attack');
            else if (slot === 's1') emitAction(profile === 'smash-brawler' ? 'jump' : 'dash');
            else if (slot === 's2') emitAction(profile === 'kombat-fighter' || profile === 'smash-brawler' ? 'block' : 'special');
            else if (slot === 's3') emitAction('special');
            else if (slot === 's4') emitAction('super');
          }}
          onSlotUp={(slot) => {
            if (slot === 's2' && (profile === 'kombat-fighter' || profile === 'smash-brawler')) {
              emitAction('block_release');
            }
          }}
          onGesture={(gesture) => {
            if (gesture === 9) emitAction('heavy');
            if (gesture >= 1 && gesture <= 8) {
              const directionActions: readonly PlayerActionKind[] = [
                'fatality_up',
                'fatality_right',
                'fatality_down',
                'fatality_left',
                'fatality_down',
                'fatality_left',
                'fatality_left',
                'fatality_up',
              ];
              emitAction(directionActions[gesture - 1] ?? 'fatality_up');
            }
          }}
          onPause={() => setErrorMsg('Pause is controlled by the host')}
        />
      )}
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
              {activeRoomCode} • {player.score} PTS •{' '}
              {rtcReady ? (rtcRttMs !== null ? `UDP ${rtcRttMs}ms` : 'WEBRTC UDP') : 'WS TCP'}
              {phoneGuards.wakeLockActive ? ' • AWAKE' : ''}
            </div>
          </div>
        </div>

        <div className="player-combat-pills">
          {profile === 'arena-shooter' && padStyle === 'classic' && (
            <div className="hp-hearts-pill" aria-label={`HP ${player.hp} of ${player.maxHp}`}>
              {hpHearts.map((filled, idx) => (
                <span key={idx} className={`hp-pip ${filled ? 'on' : ''}`}>
                  ♥
                </span>
              ))}
            </div>
          )}
          {profile !== 'blitz-pad' && profile !== 'table-pad' && profile !== 'mole-pad' && (
            <>
              <button
                type="button"
                className="ctrl-btn ctrl-btn-compact km-mode-toggle"
                onClick={() => setSettingsOpen(true)}
                data-testid="mobile-settings-btn"
                title="Stick, sensitivity, layout, and vibration settings"
              >
                SETTINGS
              </button>
              {gyro.isSecureContext && profile !== 'pro-gamepad' && padStyle === 'dualsense' && (
                <button
                  type="button"
                  className={`ctrl-btn ctrl-btn-compact ${gyro.enabled ? 'gyro-btn-live' : 'km-mode-toggle'}`}
                  disabled={!socketConnected || !player.alive}
                  onClick={() => void gyro.toggleGyro()}
                  data-testid="gyro-quick-toggle"
                >
                  {gyro.enabled ? 'GYRO ON' : 'GYRO'}
                </button>
              )}
              <button
                type="button"
                className="ctrl-btn ctrl-btn-compact km-mode-toggle"
                onClick={() => setPadStyle((prev) => (prev === 'dualsense' ? 'classic' : 'dualsense'))}
                data-testid="pad-style-toggle"
              >
                {padStyle === 'dualsense' ? 'TOUCH' : 'CLASSIC'}
              </button>
            </>
          )}
          <button
            type="button"
            className="ctrl-btn ctrl-btn-compact km-mode-toggle"
            onClick={() => {
              void phoneGuards.toggleLockdown(
                profile === 'blitz-pad' || profile === 'table-pad' ? 'any' : 'landscape'
              );
            }}
            data-testid="phone-lock-toggle"
            title="Lock fullscreen & landscape orientation on mobile"
          >
            {phoneGuards.orientationLocked
              ? 'LOCKED'
              : phoneGuards.isFullscreen
                ? 'FULL'
                : 'LOCK'}
          </button>
          {padStyle === 'classic' && (
            <button
              type="button"
              className="ctrl-btn ctrl-btn-compact km-mode-toggle"
              onClick={() => {
                const next = !mobileSettings.settings.clickSound;
                mobileSettings.updateSettings({ clickSound: next });
                setTactileAudioEnabled(next);
              }}
              data-testid="tactile-audio-toggle"
            >
              {mobileSettings.settings.clickSound ? 'CLICK ON' : 'CLICK OFF'}
            </button>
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

      <MobileSettingsModal
        open={settingsOpen}
        settings={mobileSettings.settings}
        onUpdate={mobileSettings.updateSettings}
        onReset={mobileSettings.resetSettings}
        onClose={() => setSettingsOpen(false)}
      />

      {padStyle === 'classic' &&
        profile !== 'blitz-pad' &&
        profile !== 'table-pad' &&
        profile !== 'pro-gamepad' && (
          <GyroControlBar
            gyro={gyro}
            tlsInfo={tlsInfo}
            roomCode={activeRoomCode}
            disabled={!socketConnected || !player.alive}
          />
        )}

      {(profile === 'blitz-pad' ? (
        <BlitzPad
          disabled={!socketConnected}
          hud={controllerHud?.blitz}
          onPartyAction={emitPartyAction}
        />
      ) : profile === 'table-pad' ? (
        <TablePad
          playerId={player.id}
          disabled={!socketConnected}
          hud={controllerHud?.table}
          onPartyAction={emitPartyAction}
        />
      ) : profile === 'mole-pad' ? (
        <MolePad
          accentColor={player.colorHex}
          disabled={!socketConnected}
          hud={controllerHud?.mole}
          onVectorChange={handleVectorChange}
          onPartyAction={emitPartyAction}
        />
      ) : padStyle === 'dualsense' ? (
        <div className="ds-stage-wrap">
          {!player.alive && profile === 'arena-shooter' && (
            <div className="respawn-banner ds-respawn-float" data-testid="controller-respawn-banner">
              ELIMINATED • RESPAWN IN {(player.respawnMs / 1000).toFixed(1)}S
            </div>
          )}
          <DualSensePad
            profile={profile}
            playerId={player.id}
            accentColor={player.colorHex}
            loadoutId={player.loadoutId}
            disabled={!socketConnected || (profile === 'arena-shooter' && !player.alive)}
            hp={profile === 'arena-shooter' ? player.hp : undefined}
            maxHp={profile === 'arena-shooter' ? player.maxHp : undefined}
            ammo={profile === 'arena-shooter' ? player.ammo : undefined}
            maxAmmo={profile === 'arena-shooter' ? player.maxAmmo : undefined}
            hud={controllerHud}
            settings={mobileSettings.settings}
            transportLabel={roomGameInfo?.gameName?.toUpperCase() ?? (rtcReady ? 'UDP' : 'TCP')}
            onVectorChange={handleVectorChange}
            onAction={emitAction}
            onCrowdVote={handleCrowdVote}
            onStartFireHold={beginFireHold}
            onStopFireHold={stopFireHold}
            onPadStateChange={emitPadState}
          />
        </div>
      ) : profile === 'kombat-fighter' ? (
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
            onActiveChange={setTouchStickActive}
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
      ))}
    </div>
  );
}
