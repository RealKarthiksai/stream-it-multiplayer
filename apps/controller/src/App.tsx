import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type React from 'react';
import type { PlayerActionKind } from '../../../shared/events/index.js';
import { BUTTON_NAMES, encodeFrame, isPressed } from '../../../shared/library/inputFrame.js';
import { JETPACK_POWER_UP_RULES, JETPACK_WEAPONS } from '../../../shared/game/jetpack.js';
import type { ControllerProfile, TauntCode } from '../../../shared/types/index.js';
import { PocketEraLogo } from './components/Doodles.js';
import { MobileSettingsModal } from './components/MobileSettingsModal.js';
import { JoinScreen } from './components/JoinScreen.js';
import { WaitingScreen } from './components/WaitingScreen.js';
import { MoveStick } from './components/MoveStick.js';
import { CombatStick } from './components/CombatStick.js';
import { useGyroMotion } from './hooks/useGyroMotion.js';
import { useMobileSettings } from './hooks/useMobileSettings.js';
import { usePadSender } from './hooks/usePadSender.js';
import { usePhoneGuards } from './hooks/usePhoneGuards.js';
import { recordControllerTelemetry, useControllerSocket } from './hooks/useControllerSocket.js';
import { useRtcInput } from './hooks/useRtcInput.js';
import { useLibraryPad } from './hooks/useLibraryPad.js';
import { PadExtraButtons } from './components/PadExtraButtons.js';
import { triggerTactile, unlockHaptics } from './utils/tactile.js';
import type { PadSendResult, PadState } from './utils/PadFrameSender.js';
import { ControlsSurface } from './controls/ControlsSurface.js';
import { loadControllerProfile } from './controls/profileLoader.js';
import { MotionControllerScreen } from './components/MotionControllerScreen.js';
import { useMotionSender } from './hooks/useMotionSender.js';
import { GamepadInputSource, KeyboardInputSource } from './controls/InputSource.js';
import { connectionStateFromProbes } from '../../relay/src/signaling.js';
import { PhoneHostPanel } from './components/PhoneHostPanel.js';
import {
  createPhoneModeState,
  handleVisibilityChange,
  transitionPhoneMode,
  type PhoneMode,
  type PhoneModeState,
} from './mode/phoneModeMachine.js';

const SUMO_TAUNTS: readonly { code: TauntCode; emoji: string; label: string }[] = [
  { code: 'hype', emoji: '🔥', label: 'HYPE' },
  { code: 'gg', emoji: '🤝', label: 'GG' },
  { code: 'oops', emoji: '💀', label: 'OOPS' },
];

function PhoneModeSwitcher({
  state,
  gameId,
  onSwitch,
}: {
  state: PhoneModeState | null;
  gameId: string;
  onSwitch: (mode: PhoneMode) => void;
}) {
  if (!state) return null;
  const modes: readonly { mode: PhoneMode; testId: string; label: string }[] = [
    { mode: 'normal_game', testId: 'mode-switch-normal', label: 'Normal' },
    { mode: 'controller', testId: 'mode-switch-controller', label: 'Controller' },
    { mode: 'phone_host_controller', testId: 'mode-switch-phone-host', label: 'Phone Host' },
  ];
  return (
    <div className="phone-mode-dock" data-testid="phone-mode-dock">
      <div
        className="phone-mode-switcher"
        data-testid="phone-mode-switcher"
        data-mode={state.mode}
        data-status={state.status}
        data-session-id={state.context.sessionId}
        data-game-id={state.context.gameId}
      >
        {modes.map((entry) => (
          <button
            key={entry.mode}
            type="button"
            className={`phone-mode-btn ${state.mode === entry.mode ? 'active' : ''}`}
            aria-pressed={state.mode === entry.mode}
            onClick={() => onSwitch(entry.mode)}
            data-testid={entry.testId}
          >
            {entry.label}
          </button>
        ))}
      </div>
      {state.mode === 'phone_host_controller' && (
        <PhoneHostPanel
          gameId={gameId}
          onFallback={(fallback) => {
            if (fallback === 'normal_game') onSwitch('normal_game');
          }}
        />
      )}
    </div>
  );
}

function formatClock(ms: number): string {
  const totalSec = Math.max(0, Math.ceil(ms / 1000));
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return `${mins}:${secs.toString().padStart(2, '0')}`;
}

export function App() {
  const {
    socketRef,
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
    resetRoomState,
    performJoin,
    performPairingExchange,
    sendSessionTestEvent,
    leaveSessionPairing,
  } = useControllerSocket();
  const motionSender = useMotionSender(socketRef.current, activeRoomCode, socketConnected);
  const fireHoldTimerRef = useRef<number | null>(null);
  const fireHeldRef = useRef(false);
  const fireCadenceRef = useRef(240);
  const lastSentVectorRef = useRef<{ dx: number; dy: number }>({ dx: 0, dy: 0 });
  const lastEmitAtRef = useRef(0);
  const aimRef = useRef<{ x: number; y: number }>({ x: 1, y: 0 });
  const lastAimEmitAtRef = useRef(0);
  const jetHeldRef = useRef(false);
  const lastHpRef = useRef<number | null>(null);
  const lastScoreRef = useRef<number>(0);
  const [hitFlash, setHitFlash] = useState(false);
  const [killFlash, setKillFlash] = useState<string | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [rematchVoted, setRematchVoted] = useState(false);
  const mobileSettings = useMobileSettings();
  const gameId = roomGameInfo?.gameId ?? null;
  const isJetpack = gameId === 'jetpack-rumble';
  const modeSessionId = sessionPeer?.sessionId ?? targetSessionId ?? activeRoomCode ?? null;
  const modeHostIdentity = sessionPeer
    ? `session:${sessionPeer.sessionId}`
    : activeRoomCode
      ? `room:${activeRoomCode}`
      : null;
  const modeGameId = roomGameInfo?.gameId ?? sessionPeer?.gameId ?? 'mega-arena';
  const [phoneModeState, setPhoneModeState] = useState<PhoneModeState | null>(null);

  useEffect(() => {
    if (!modeSessionId || !modeHostIdentity) return;
    setPhoneModeState((prev) => {
      if (
        prev &&
        prev.context.sessionId === modeSessionId &&
        prev.context.gameId === modeGameId &&
        prev.context.hostIdentity === modeHostIdentity
      ) {
        return prev;
      }
      return createPhoneModeState({
        sessionId: modeSessionId,
        gameId: modeGameId,
        hostIdentity: modeHostIdentity,
      });
    });
  }, [modeSessionId, modeGameId, modeHostIdentity]);

  useEffect(() => {
    const onVisibility = () => {
      setPhoneModeState((prev) => (prev ? handleVisibilityChange(prev, document.hidden) : prev));
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => document.removeEventListener('visibilitychange', onVisibility);
  }, []);

  const switchPhoneMode = useCallback((next: PhoneMode) => {
    setPhoneModeState((prev) => {
      if (!prev) return prev;
      const result = transitionPhoneMode(prev, next);
      return result.ok ? result.state : prev;
    });
  }, []);
  // Match the server cadence so held fire is paced by the sim, not by a fixed timer:
  // minigun 58 ms, SMG 70 ms, assault 135 ms, and the rapid buff scales the rest.
  const fireCadenceMs = useMemo(() => {
    const base = isJetpack && player?.weapon ? JETPACK_WEAPONS[player.weapon].cadenceMs : 240;
    const rapid = (player?.rapidMs ?? 0) > 0;
    return Math.max(40, Math.round(base * (rapid ? JETPACK_POWER_UP_RULES.rapidFireCadenceScale : 1)));
  }, [isJetpack, player?.weapon, player?.rapidMs]);
  fireCadenceRef.current = fireCadenceMs;
  const isSumo = gameId === 'pulse-sumo';
  // Every room update replaces the player object; only a new identity needs a new channel.
  const playerId = player?.id;
  const { dcRef, rtcReady, rtcRttMs, setRtcRttMs, sendRtcPacket } = useRtcInput({
    socketRef,
    socketConnected,
    playerReady: joined,
    playerId,
    activeRoomCode,
    iceServers,
  });
  const connectionState = connectionStateFromProbes({
    checking: !socketConnected,
    directAvailable: rtcReady,
    relayAvailable: false,
  });

  const handlePopStateLeave = useCallback(() => {
    const socket = socketRef.current;
    if (socket && activeRoomCode) {
      socket.emit('player:leave', { roomCode: activeRoomCode });
    }
    // Android Back must clear the phone's own state just like the Leave button,
    // otherwise the UI stays on the pad while the server has already unseated it.
    resetRoomState(activeRoomCode);
    jetHeldRef.current = false;
    setRtcRttMs(null);
  }, [activeRoomCode, resetRoomState, setRtcRttMs]);

  const phoneGuards = usePhoneGuards({
    active: Boolean(player && activeRoomCode),
    strictTouchLock: roomPhase === 'playing',
    onPopStateLeave: handlePopStateLeave,
  });
  // iPhone Safari has no Fullscreen API: tell the player to add the PWA to the home screen.
  const [showIosFullscreenTip, setShowIosFullscreenTip] = useState(false);

  useEffect(() => {
    if (roomPhase === 'playing') setRematchVoted(false);
    else jetHeldRef.current = false;
  }, [roomPhase]);
  useEffect(() => {
    // A dead player or lost socket can miss the FLY pointerup: drop the hold.
    if (!socketConnected || !player?.alive) jetHeldRef.current = false;
  }, [socketConnected, player?.alive]);
  useEffect(() => {
    const handlePageHide = () => recordControllerTelemetry({ type: 'session_ended' });
    window.addEventListener('pagehide', handlePageHide);
    return () => window.removeEventListener('pagehide', handlePageHide);
  }, []);

  // The first touch is the only moment browsers and iOS let us start audio and haptics,
  // so unlock both here. Audio then works as the fallback when vibration is blocked.
  useEffect(() => {
    const unlock = () => unlockHaptics();
    window.addEventListener('pointerdown', unlock, { once: true, passive: true });
    return () => window.removeEventListener('pointerdown', unlock);
  }, []);

  useEffect(() => {
    if (!player) return;
    const lastHp = lastHpRef.current;
    if (lastHp !== null && player.alive && player.hp < lastHp - 0.5) {
      setHitFlash(true);
      triggerTactile('medium');
      window.setTimeout(() => setHitFlash(false), 240);
    }
    if (player.score > lastScoreRef.current) {
      triggerTactile('heavy');
      setKillFlash('KNOCKOUT +1');
      window.setTimeout(() => setKillFlash(null), 1200);
    }
    lastHpRef.current = player.hp;
    lastScoreRef.current = player.score;
  }, [player]);

  const emitInput = useCallback(
    (dx: number, dy: number) => {
      if (!activeRoomCode || roomPhase !== 'playing') return;
      seqRef.current += 1;
      lastSentVectorRef.current = { dx, dy };
      lastEmitAtRef.current = performance.now();

      // Both movement and aim ride the low-latency RTC channel when it is open, even in
      // Jetpack Rumble; Socket.IO stays the reliable fallback when UDP is unavailable.
      const aim = isJetpack ? { aimX: aimRef.current.x, aimY: aimRef.current.y } : {};
      if (
        sendRtcPacket({
          t: 'i',
          roomCode: activeRoomCode,
          dx,
          dy,
          seq: seqRef.current,
          sentAt: Date.now(),
          ...aim,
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
        ...aim,
      });
    },
    [activeRoomCode, isJetpack, roomPhase, sendRtcPacket]
  );

  const aimFlushTimerRef = useRef<number | null>(null);

  const handleAimChange = useCallback(
    (ax: number, ay: number) => {
      aimRef.current = { x: ax, y: ay };
      const now = performance.now();
      const wait = 40 - (now - lastAimEmitAtRef.current);
      if (wait <= 0) {
        if (aimFlushTimerRef.current !== null) {
          window.clearTimeout(aimFlushTimerRef.current);
          aimFlushTimerRef.current = null;
        }
        lastAimEmitAtRef.current = now;
        const { dx, dy } = activeVectorRef.current;
        emitInput(dx, jetHeldRef.current ? -1 : dy);
        return;
      }
      // Throttled aim still needs the final sample: schedule one trailing flush so a
      // quick flick under 40 ms does not get swallowed.
      if (aimFlushTimerRef.current === null) {
        aimFlushTimerRef.current = window.setTimeout(() => {
          aimFlushTimerRef.current = null;
          lastAimEmitAtRef.current = performance.now();
          const { dx, dy } = activeVectorRef.current;
          emitInput(dx, jetHeldRef.current ? -1 : dy);
        }, wait);
      }
    },
    [emitInput]
  );

  useEffect(
    () => () => {
      if (aimFlushTimerRef.current !== null) {
        window.clearTimeout(aimFlushTimerRef.current);
        aimFlushTimerRef.current = null;
      }
    },
    []
  );

  const handleJetDown = useCallback(() => {
    jetHeldRef.current = true;
    const { dx } = activeVectorRef.current;
    emitInput(dx, -1);
  }, [emitInput]);

  const handleJetUp = useCallback(() => {
    jetHeldRef.current = false;
    const { dx, dy } = activeVectorRef.current;
    emitInput(dx, dy);
  }, [emitInput]);

  const emitTaunt = useCallback(
    (code: TauntCode) => {
      const socket = socketRef.current;
      if (!socket || !socket.connected || !activeRoomCode || roomPhase !== 'playing') return;
      socket.emit('player:taunt', { roomCode: activeRoomCode, code });
    },
    [activeRoomCode, roomPhase]
  );

  // Send-on-change input with a tighter stale-guard keepalive while held steady.
  useEffect(() => {
    if (!player || roomPhase !== 'playing') return;
    const handle = setInterval(() => {
      const { dx, dy } = activeVectorRef.current;
      const outDy = jetHeldRef.current ? -1 : dy;
      if ((dx !== 0 || outDy !== 0) && performance.now() - lastEmitAtRef.current >= 180) {
        emitInput(dx, outDy);
      }
    }, 100);
    return () => clearInterval(handle);
  }, [emitInput, player, roomPhase]);

  /**
   * Stores the raw stick vector and sends it with the FLY lift applied. The FLY
   * button never writes into the stick vector, so releasing it cannot leave
   * thrust on.
   */
  const handleVectorChange = useCallback(
    (dx: number, dy: number) => {
      activeVectorRef.current = { dx, dy };
      const outDy = jetHeldRef.current ? -1 : dy;
      const prev = lastSentVectorRef.current;
      const isStop = dx === 0 && outDy === 0;
      const wasStopped = prev.dx === 0 && prev.dy === 0;
      const delta = Math.hypot(dx - prev.dx, outDy - prev.dy);

      if ((isStop && !wasStopped) || (!isStop && (wasStopped || delta >= 0.02))) {
        emitInput(dx, outDy);
      }
    },
    [emitInput]
  );

  const emitAction = useCallback(
    (action: PlayerActionKind) => {
      if (!activeRoomCode || roomPhase !== 'playing') return;
      actionSeqRef.current += 1;

      // Actions are discrete one-shot events; a dropped packet loses a shot or dash, so
      // always send them on the reliable Socket.IO channel instead of lossy UDP.
      const socket = socketRef.current;
      if (!socket || !socket.connected) return;
      socket.emit('player:action', {
        roomCode: activeRoomCode,
        action,
        seq: actionSeqRef.current,
      });
      triggerTactile(action === 'heavy' || action === 'super' ? 'heavy' : 'medium');
    },
    [activeRoomCode, roomPhase]
  );

  const handleShakeAction = useCallback(() => {
    emitAction('dash');
  }, [emitAction]);

  const gyro = useGyroMotion({
    disabled:
      !socketConnected ||
      roomPhase !== 'playing' ||
      !player?.alive,
    // ControlsSurface owns its stick; gyro is never suppressed by a touch stick.
    touchStickActive: false,
    onVectorChange: handleVectorChange,
    onShakeAction: handleShakeAction,
  });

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
      (roomPhase === 'playing' || libraryActive),
    channelOpen: rtcReady,
    send: sendPad,
  });

  const profile: ControllerProfile = libraryActive
    ? 'pro-gamepad'
    : (roomGameInfo?.controllerProfile ?? 'arena-shooter');
  const profileData = loadControllerProfile(profile === 'motion-sword' ? 'arena-shooter' : profile);
  const isMotionSword = profile === 'motion-sword' && roomPhase === 'playing' && joined;
  const libraryPad = useLibraryPad(libraryActive, profileData, emitPadState);

  useEffect(() => {
    if (roomPhase !== 'playing') return;
    const gamepadSource = new GamepadInputSource((frame) => {
      const buttonRecord = Object.fromEntries(
        BUTTON_NAMES.map((name, index) => [name, ((frame.buttons >> index) & 1) === 1])
      );
      emitPadState(frame.lx, frame.ly, buttonRecord, frame.rx, frame.ry);
    });
    gamepadSource.start();
    return () => {
      gamepadSource.stop();
    };
  }, [emitPadState, roomPhase]);

  useEffect(() => {
    if (!errorMsg) return;
    if (roomPhase !== 'playing' && !libraryActive) return;
    const timer = window.setTimeout(() => setErrorMsg(null), 3500);
    return () => window.clearTimeout(timer);
  }, [errorMsg, libraryActive, roomPhase, setErrorMsg]);

  const stopFireHold = useCallback(() => {
    fireHeldRef.current = false;
    if (fireHoldTimerRef.current !== null) {
      window.clearTimeout(fireHoldTimerRef.current);
      fireHoldTimerRef.current = null;
    }
  }, []);

  const beginFireHold = useCallback(() => {
    emitAction('fire');
    fireHeldRef.current = true;
    if (fireHoldTimerRef.current !== null) {
      window.clearTimeout(fireHoldTimerRef.current);
      fireHoldTimerRef.current = null;
    }
    // Each shot reads the current cadence, so a weapon swap or rapid buff applies
    // on the next shot without restarting the hold.
    const tick = () => {
      if (!fireHeldRef.current) return;
      emitAction('fire');
      fireHoldTimerRef.current = window.setTimeout(tick, fireCadenceRef.current);
    };
    fireHoldTimerRef.current = window.setTimeout(tick, fireCadenceRef.current);
  }, [emitAction]);

  useEffect(() => {
    if (roomPhase !== 'playing') {
      stopFireHold();
      return;
    }
    const keyboardSource = new KeyboardInputSource((frame) => {
      handleVectorChange(frame.lx, frame.ly);
    });
    const pressedDirs = new Set<string>();
    const syncKeyboardVector = () => {
      let dx = 0;
      let dy = 0;
      if (pressedDirs.has('ArrowLeft') || pressedDirs.has('KeyA')) dx -= 1;
      if (pressedDirs.has('ArrowRight') || pressedDirs.has('KeyD')) dx += 1;
      if (pressedDirs.has('ArrowUp') || pressedDirs.has('KeyW')) dy -= 1;
      if (pressedDirs.has('ArrowDown') || pressedDirs.has('KeyS')) dy += 1;
      const mag = Math.hypot(dx, dy);
      keyboardSource.emitIntent({
        lx: mag > 1 ? dx / mag : dx,
        ly: mag > 1 ? dy / mag : dy,
        rx: 0,
        ry: 0,
        buttons: 0,
      });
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

      if (e.code === 'Space' || e.code === 'KeyJ') {
        e.preventDefault();
        emitAction('fire');
      } else if (e.code === 'ShiftLeft' || e.code === 'ShiftRight' || e.code === 'KeyK') {
        e.preventDefault();
        emitAction('dash');
      }
    };

    const onKeyUp = (e: KeyboardEvent) => {
      if (pressedDirs.has(e.code)) {
        pressedDirs.delete(e.code);
        syncKeyboardVector();
      }
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      keyboardSource.stop();
      stopFireHold();
    };
  }, [emitAction, handleVectorChange, roomPhase, stopFireHold]);

  const handleJoinSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (pairingMode === 'session') {
      const code = pairingCodeInput.trim().toUpperCase();
      if (!code || code.length !== 6) {
        setErrorMsg('Enter the 6-character pairing code from the host screen.');
        return;
      }
      void performPairingExchange({
        pairingCode: code,
        deviceLabel: nickname.trim() || 'Phone Controller',
      });
      return;
    }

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
    // Must run inside the submit gesture, or the browser rejects the fullscreen request.
    if (phoneGuards.fullscreenSupported) {
      void phoneGuards.enterLockdown('landscape');
    } else if (!phoneGuards.isStandalone) {
      setShowIosFullscreenTip(true);
    }
    performJoin({ roomCode: code, name });
  };

  const handleLeave = () => {
    const socket = socketRef.current;
    if (socket && activeRoomCode) {
      socket.emit('player:leave', { roomCode: activeRoomCode });
    }
    void phoneGuards.exitLockdown();
    resetRoomState(activeRoomCode);
    jetHeldRef.current = false;
    setRtcRttMs(null);
  };

  const handleVoteRematch = useCallback(() => {
    const socket = socketRef.current;
    if (!socket || !activeRoomCode) return;
    setRematchVoted(true);
    recordControllerTelemetry({ type: 'rematch_clicked' });
    socket.emit('player:vote_rematch', { roomCode: activeRoomCode }, (res) => {
      if (!res?.ok) setRematchVoted(false);
    });
  }, [activeRoomCode]);

  if (sessionPeer && (!player || !activeRoomCode)) {
    return (
      <div className="controller-shell" data-screen="session-controller">
        <header className="ctrl-header">
          <div className="ctrl-brand-row">
            <PocketEraLogo size={26} />
            <div className="ctrl-brand">PULSE ARENA</div>
          </div>
          <div className="status-pill" data-testid="session-signal-status">
            <span className={`dot ${signalConnected ? '' : 'offline'}`} />
            <span>{signalConnected ? 'PAIRED' : 'RECONNECTING'}</span>
          </div>
        </header>

        <section className="ctrl-card" data-testid="session-controller-panel">
          <div className="join-hero">
            <span className="join-sticker">
              {sessionPeer.gameId
                ? `${sessionPeer.gameId.toUpperCase()} • ${sessionPeer.role.toUpperCase()}`
                : 'SESSION CONTROLLER'}
            </span>
            <h1 data-testid="session-device-label">{sessionPeer.deviceLabel}</h1>
            <p>
              Connected to session <code>{sessionPeer.sessionId.slice(0, 12)}</code> •{' '}
              {sessionPeer.hostConnected ? 'Host online' : 'Waiting for host'}
            </p>
          </div>

          {errorMsg && (
            <div className="error-box" role="alert" data-testid="session-controller-error">
              {errorMsg}
            </div>
          )}

          <div className="session-peer-meta">
            <div>
              <span>DEVICE ID</span>
              <strong data-testid="session-device-id">{sessionPeer.deviceId}</strong>
            </div>
            <div>
              <span>SIGNALING</span>
              <strong>{signalConnected ? '/session-signal connected' : 'reconnecting…'}</strong>
            </div>
          </div>

          <div className="session-action-grid">
            <button
              type="button"
              className="ctrl-btn ctrl-btn-primary"
              disabled={!signalConnected}
              onClick={() => sendSessionTestEvent('ping')}
              data-testid="session-test-ping-btn"
            >
              PING HOST
            </button>
            <button
              type="button"
              className="ctrl-btn ctrl-btn-primary"
              disabled={!signalConnected}
              onClick={() => sendSessionTestEvent('action')}
              data-testid="session-test-action-btn"
            >
              SEND ACTION
            </button>
          </div>

          {lastTestAck && (
            <div className="session-ack-pill" data-testid="session-test-ack">
              {lastTestAck}
            </div>
          )}

          <PhoneModeSwitcher state={phoneModeState} gameId={modeGameId} onSwitch={switchPhoneMode} />

          <button
            type="button"
            className="ctrl-btn ctrl-btn-danger"
            onClick={leaveSessionPairing}
            data-testid="session-leave-btn"
          >
            LEAVE SESSION
          </button>
        </section>
      </div>
    );
  }

  if (!player || !activeRoomCode) {
    return (
      <JoinScreen
        connectionState={connectionState}
        socketConnected={socketConnected}
        roomGameInfo={roomGameInfo}
        errorMsg={errorMsg}
        pairingMode={pairingMode}
        onPairingModeChange={(mode) => {
          setErrorMsg(null);
          setPairingMode(mode);
        }}
        roomCodeInput={roomCodeInput}
        setRoomCodeInput={setRoomCodeInput}
        pairingCodeInput={pairingCodeInput}
        setPairingCodeInput={setPairingCodeInput}
        targetSessionId={targetSessionId}
        nickname={nickname}
        setNickname={setNickname}
        tlsInfo={tlsInfo}
        joining={joining}
        handleJoinSubmit={handleJoinSubmit}
      />
    );
  }

  if (roomPhase !== 'playing' && !libraryActive) {
    return (
      <WaitingScreen
        activeRoomCode={activeRoomCode}
        socketConnected={socketConnected}
        player={player}
        roomGameInfo={roomGameInfo}
        roomPhase={roomPhase}
        rematchVoted={rematchVoted}
        onVoteRematch={handleVoteRematch}
        tlsInfo={tlsInfo}
        handleLeave={handleLeave}
        fullscreenSupported={phoneGuards.fullscreenSupported}
        isStandalone={phoneGuards.isStandalone}
        isFullscreen={phoneGuards.isFullscreen}
        showFullscreenTip={showIosFullscreenTip || (!phoneGuards.fullscreenSupported && !phoneGuards.isStandalone)}
        onEnterFullscreen={() => {
          void phoneGuards.enterLockdown('landscape');
        }}
      />
    );
  }

  // Screen 3: Jetpack Rumble & Pulse Sumo rebuilt dual-stick HUD
  if (!libraryActive && (isJetpack || isSumo)) {
    const hpPct = Math.max(0, Math.min(100, (player.hp / Math.max(1, player.maxHp)) * 100));
    const hpColor = hpPct > 55 ? '#63e08c' : hpPct > 25 ? '#ffc24a' : '#ff5a4d';
    const grenadeSlots = Array.from(
      { length: Math.max(1, player.maxAmmo) },
      (_, i) => i < player.ammo
    );
    const fuelMax = Math.max(1, player.maxJetFuel ?? 100);
    const fuelPct = Math.max(0, Math.min(100, ((player.jetFuel ?? fuelMax) / fuelMax) * 100));
    const weaponSpec = isJetpack && player.weapon ? JETPACK_WEAPONS[player.weapon] : null;
    const controlsDisabled = !socketConnected || !player.alive;

    return (
      <div
        className={`sx-root ${mobileSettings.settings.leftHanded ? 'sx-left-handed' : ''}`}
        data-screen="controller"
        data-left-handed={mobileSettings.settings.leftHanded ? 'true' : undefined}
      >
        {errorMsg && (
          <div
            className="ctrl-toast"
            role="alert"
            data-testid="controller-error-toast"
            onClick={() => setErrorMsg(null)}
          >
            {errorMsg}
          </div>
        )}
        {killFlash && (
          <div className="sx-killflash" data-testid="kill-flash">
            {killFlash}
          </div>
        )}
        {hitFlash && <div className="sx-hitflash" aria-hidden="true" />}

        <div className="sx-hud">
          <div className="sx-hud-row sx-hud-top">
            <div className="sx-id">
              <span className="sx-pawn" style={{ backgroundColor: player.colorHex }} />
              <span className="sx-name" data-testid="controller-player-name">
                {player.name}
              </span>
              <span className="sx-score">
                {player.score}
                {matchClock ? `/${matchClock.scoreLimit}` : ''}{' '}
                {isSumo ? 'RING-OUTS' : 'KO'}
              </span>
            </div>

            <div className="sx-hud-actions">
              {matchClock && (
                <div
                  className={`sx-clock ${matchClock.timeLeftMs <= 10000 ? 'urgent' : ''}`}
                  data-testid="match-clock"
                >
                  <span className="sx-clock-time">{formatClock(matchClock.timeLeftMs)}</span>
                  <span className="sx-clock-label">
                    {matchClock.suddenDeath ? 'SUDDEN DEATH' : 'LEFT'}
                  </span>
                </div>
              )}
              <button
                type="button"
                className={`sx-exit ${phoneGuards.isFullscreen ? 'on' : ''}`}
                onClick={() => {
                  void phoneGuards.toggleLockdown('landscape');
                }}
                data-testid="phone-lock-toggle"
                title="Lock fullscreen and landscape on mobile"
              >
                {phoneGuards.orientationLocked
                  ? 'LOCKED'
                  : phoneGuards.isFullscreen
                    ? 'FULL'
                    : 'LOCK'}
              </button>
              <button
                type="button"
                className="sx-exit"
                onClick={() => setSettingsOpen(true)}
                data-testid="mobile-settings-btn"
                title="Stick, sensitivity, layout, and vibration settings"
              >
                SETTINGS
              </button>
              {gyro.isSecureContext && (
                <button
                  type="button"
                  className={`sx-exit ${gyro.enabled ? 'gyro-btn-live' : ''}`}
                  disabled={!socketConnected || !player.alive}
                  onClick={() => void gyro.toggleGyro()}
                  data-testid="gyro-quick-toggle"
                >
                  {gyro.enabled ? 'GYRO ON' : 'GYRO'}
                </button>
              )}
              <button
                type="button"
                className="sx-exit"
                onClick={handleLeave}
                data-testid="leave-game-btn"
              >
                LEAVE
              </button>
            </div>
          </div>

          <div className="sx-hud-row sx-hud-bars">
            <div className="sx-bar sx-bar-hp">
              <span className="sx-bar-label">HP</span>
              <div className="sx-bar-track" aria-label={`HP ${player.hp} of ${player.maxHp}`}>
                <span
                  className="sx-bar-fill"
                  style={{ width: `${hpPct}%`, backgroundColor: hpColor }}
                />
              </div>
              <span className="sx-bar-num">{Math.round(player.hp)}</span>
            </div>
            {isJetpack && (
              <div className="sx-bar sx-bar-fuel" aria-label={`Jet fuel ${Math.round(fuelPct)}%`}>
                <span className="sx-bar-label">JET</span>
                <div className="sx-bar-track">
                  <span className="sx-bar-fill sx-bar-fuel-fill" style={{ width: `${fuelPct}%` }} />
                </div>
              </div>
            )}
          </div>

          {isJetpack && (
            <div className="sx-hud-row sx-loadout">
              <span className="sx-weapon-short" data-testid="controller-weapon-readout">
                {weaponSpec?.short ?? 'AR'}
              </span>
              <span className="sx-weapon-name">{weaponSpec?.name ?? 'Assault Rifle'}</span>
              <span className="sx-nades" aria-label={`Grenades ${player.ammo} of ${player.maxAmmo}`}>
                {grenadeSlots.map((full, idx) => (
                  <span key={idx} className={`sx-nade ${full ? 'on' : ''}`} />
                ))}
              </span>
            </div>
          )}
        </div>

        {isJetpack && (
          <div className="sx-emotes" data-testid="jetpack-emotes">
            {SUMO_TAUNTS.map((taunt) => (
              <button
                key={taunt.code}
                type="button"
                className="sx-emote"
                onClick={() => emitTaunt(taunt.code)}
                title={`Taunt: ${taunt.label}`}
                aria-label={`Taunt: ${taunt.label}`}
                data-testid={`jetpack-taunt-${taunt.code}`}
              >
                <span aria-hidden="true">{taunt.emoji}</span>
              </button>
            ))}
          </div>
        )}

        {matchClock?.suddenDeath && (
          <div className="sx-sudden" data-testid="controller-sudden-death">
            SUDDEN DEATH — NEXT KNOCKOUT WINS
          </div>
        )}

        {isJetpack &&
          ((player.shieldHp ?? 0) > 0 ||
            (player.rapidMs ?? 0) > 0 ||
            (player.damageBoostMs ?? 0) > 0) && (
            <div className="sx-buff-row sx-buffs" data-testid="jetpack-buff-row">
              {(player.shieldHp ?? 0) > 0 && (
                <span className="sx-buff sx-buff-shield">
                  SHIELD {Math.round(player.shieldHp ?? 0)}
                </span>
              )}
              {(player.rapidMs ?? 0) > 0 && (
                <span className="sx-buff sx-buff-rapid">
                  RAPID {Math.ceil((player.rapidMs ?? 0) / 1000)}s
                </span>
              )}
              {(player.damageBoostMs ?? 0) > 0 && (
                <span className="sx-buff sx-buff-dmg">
                  DMG {Math.ceil((player.damageBoostMs ?? 0) / 1000)}s
                </span>
              )}
            </div>
          )}

        {isSumo && (
          <div className="sumo-buff-row sx-buff-row" data-testid="sumo-buff-row">
            {(player.comboStreak ?? 0) > 1 && (
              <span className="sumo-buff combo">COMBO ×{player.comboStreak}</span>
            )}
            {(player.shieldCharges ?? 0) > 0 && <span className="sumo-buff shield">SHIELD</span>}
            {(player.megaMs ?? 0) > 0 && <span className="sumo-buff mega">MEGA SHOVE</span>}
            {(player.turboMs ?? 0) > 0 && <span className="sumo-buff turbo">TURBO</span>}
          </div>
        )}

        {isSumo && (
          <div className="taunt-row sx-taunt-row" data-testid="taunt-row">
            {SUMO_TAUNTS.map((taunt) => (
              <button
                key={taunt.code}
                type="button"
                className="taunt-btn"
                onClick={() => emitTaunt(taunt.code)}
                data-testid={`taunt-${taunt.code}`}
              >
                <span className="taunt-emoji">{taunt.emoji}</span>
                <span className="taunt-label">{taunt.label}</span>
              </button>
            ))}
          </div>
        )}

        {errorMsg && (
        <div
          className="ctrl-toast"
          role="alert"
          data-testid="controller-error-toast"
          onClick={() => setErrorMsg(null)}
        >
          {errorMsg}
        </div>
      )}

      {!player.alive && (
          <div className="sx-respawn" data-testid="controller-respawn-banner">
            <span className="sx-respawn-title">
              {player.hp <= 0 ? 'OUT OF LIVES' : 'ELIMINATED'}
            </span>
            <span className="sx-respawn-sub">
              {player.hp <= 0
                ? 'Watching the arena'
                : `Back in ${(player.respawnMs / 1000).toFixed(1)}s`}
            </span>
          </div>
        )}

        <MoveStick
          accentColor={player.colorHex}
          disabled={controlsDisabled}
          onVectorChange={handleVectorChange}
          stickMode={mobileSettings.settings.stickMode}
          deadzone={mobileSettings.settings.deadzone}
          sensitivity={mobileSettings.settings.sensitivity}
          vibration={mobileSettings.settings.vibration}
        />

        {isJetpack && (
          <CombatStick
            accentColor={player.colorHex}
            disabled={controlsDisabled}
            onAimChange={handleAimChange}
            onFireStart={beginFireHold}
            onFireStop={stopFireHold}
            stickMode={mobileSettings.settings.stickMode}
            deadzone={mobileSettings.settings.deadzone}
            sensitivity={mobileSettings.settings.sensitivity}
            vibration={mobileSettings.settings.vibration}
          />
        )}

        <div className="sx-buttons">
          {isJetpack && (
            <>
              <button
                type="button"
                className="sx-btn sx-btn-jet"
                disabled={controlsDisabled}
                onPointerDown={(e) => {
                  e.preventDefault();
                  // Capture the pointer so a thumb sliding off the circle keeps flying.
                  e.currentTarget.setPointerCapture(e.pointerId);
                  handleJetDown();
                }}
                onPointerUp={handleJetUp}
                onPointerCancel={handleJetUp}
                onLostPointerCapture={handleJetUp}
                onContextMenu={(e) => e.preventDefault()}
                data-testid="jetpack-btn"
              >
                <span className="sx-glyph">⤒</span>
                <span className="sx-btn-label">FLY</span>
              </button>

              <button
                type="button"
                className="sx-btn sx-btn-punch"
                disabled={controlsDisabled}
                onPointerDown={(e) => {
                  e.preventDefault();
                  emitAction('melee');
                }}
                onContextMenu={(e) => e.preventDefault()}
                data-testid="melee-btn"
              >
                <span className="sx-glyph">✊</span>
                <span className="sx-btn-label">PUNCH</span>
              </button>

              <button
                type="button"
                className="sx-btn sx-btn-nade"
                disabled={controlsDisabled || player.ammo <= 0}
                onPointerDown={(e) => {
                  e.preventDefault();
                  emitAction('grenade');
                }}
                onContextMenu={(e) => e.preventDefault()}
                data-testid="grenade-btn"
              >
                <span className="sx-glyph">💣</span>
                <span className="sx-btn-label">NADE</span>
              </button>
            </>
          )}

          {isSumo && (
            <>
              <button
                type="button"
                className="sx-btn sx-btn-jet"
                disabled={controlsDisabled}
                onPointerDown={(e) => {
                  e.preventDefault();
                  emitAction('fire');
                }}
                onContextMenu={(e) => e.preventDefault()}
                data-testid="fire-btn"
              >
                <span className="sx-glyph">🖐</span>
                <span className="sx-btn-label">SHOVE</span>
              </button>

              <button
                type="button"
                className="sx-btn sx-btn-nade"
                disabled={controlsDisabled}
                onPointerDown={(e) => {
                  e.preventDefault();
                  emitAction('dash');
                }}
                onContextMenu={(e) => e.preventDefault()}
                data-testid="dash-btn"
              >
                <span className="sx-glyph">⚡</span>
                <span className="sx-btn-label">SLAM</span>
              </button>
            </>
          )}
        </div>

        <PhoneModeSwitcher state={phoneModeState} gameId={modeGameId} onSwitch={switchPhoneMode} />

        <MobileSettingsModal
          open={settingsOpen}
          settings={mobileSettings.settings}
          onUpdate={mobileSettings.updateSettings}
          onReset={mobileSettings.resetSettings}
          onClose={() => setSettingsOpen(false)}
        />
      </div>
    );
  }

  if (isMotionSword) {
    return (
      <MotionControllerScreen
        socket={socketRef.current ?? null}
        roomCode={activeRoomCode}
        playerName={player.name}
        playerColor={player.colorHex}
        onAttack={(seq) => {
          const socket = socketRef.current;
          if (!socket || !socket.connected || !activeRoomCode || roomPhase !== 'playing') return;
          motionSender.sendMotion({
            seq,
            timestamp: Date.now(),
            latencyMs: motionSender.rttMs ?? 0,
            orientation: { x: 0, y: 0, z: 0, w: 1 },
            rawOrientation: { alpha: 0, beta: 0, gamma: 0 },
            angularVelocity: { x: 0, y: 0, z: 0 },
            acceleration: { x: 0, y: 0, z: 0 },
            gesture: 'slash-down' as const,
          });
        }}
        onGuard={(seq) => {
          const socket = socketRef.current;
          if (!socket || !socket.connected || !activeRoomCode || roomPhase !== 'playing') return;
          motionSender.sendMotion({
            seq,
            timestamp: Date.now(),
            latencyMs: motionSender.rttMs ?? 0,
            orientation: { x: 0, y: 0, z: 0, w: 1 },
            rawOrientation: { alpha: 0, beta: 0, gamma: 0 },
            angularVelocity: { x: 0, y: 0, z: 0 },
            acceleration: { x: 0, y: 0, z: 0 },
            gesture: 'guard' as const,
          });
        }}
        onLeave={handleLeave}
      />
    );
  }

  // Screen 3 (fallback): Active phone controller (Mega Arena & external library games)
  return (
    <div className="controller-shell" data-screen="controller" data-profile={profile}>
      <ControlsSurface
        profile={profileData}
        disabled={!socketConnected || (!libraryActive && !player.alive)}
        mirror={mobileSettings.settings.leftHanded}
        sizeSetting={mobileSettings.settings.buttonScale}
        abilityStates={abilityStates}
        hp={player.hp}
        meter={player.maxAmmo > 0 ? Math.round((player.ammo / player.maxAmmo) * 100) : undefined}
        ammo={player.ammo}
        onVectorChange={libraryActive ? libraryPad.onStick : handleVectorChange}
        stickMode={mobileSettings.settings.stickMode}
        deadzone={mobileSettings.settings.deadzone}
        sensitivity={mobileSettings.settings.sensitivity}
        onSlotDown={(slot) => {
          if (libraryActive) libraryPad.onButton(slot, true);
          else if (slot === 'main') beginFireHold();
          else if (slot === 's1') emitAction('dash');
        }}
        onSlotUp={(slot) => {
          if (libraryActive) libraryPad.onButton(slot, false);
          else if (slot === 'main') stopFireHold();
        }}
        onGesture={(gesture) => {
          // releaseAll sends gesture 0 on every pointer/data release; it is not a flick.
          if (libraryActive || gesture === 0) return;
          emitAction('dash');
        }}
        onPause={() => setErrorMsg('Pause is controlled by the host')}
      />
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
          {libraryActive && <PadExtraButtons buttons={profileData.extraButtons ?? []} onBit={libraryPad.onBit} />}
          <button
            type="button"
            className="ctrl-btn ctrl-btn-compact km-mode-toggle"
            onClick={() => setSettingsOpen(true)}
            data-testid="mobile-settings-btn"
            title="Stick, sensitivity, layout, and vibration settings"
          >
            SETTINGS
          </button>
          {gyro.isSecureContext && (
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
            onClick={() => {
              void phoneGuards.toggleLockdown('landscape');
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

      <PhoneModeSwitcher state={phoneModeState} gameId={modeGameId} onSwitch={switchPhoneMode} />

      <MobileSettingsModal
        open={settingsOpen}
        settings={mobileSettings.settings}
        onUpdate={mobileSettings.updateSettings}
        onReset={mobileSettings.resetSettings}
        onClose={() => setSettingsOpen(false)}
      />

      {errorMsg && (
        <div
          className="ctrl-toast"
          role="alert"
          data-testid="controller-error-toast"
          onClick={() => setErrorMsg(null)}
        >
          {errorMsg}
        </div>
      )}

      {!player.alive && (
        <div className="respawn-banner" data-testid="controller-respawn-banner">
          ELIMINATED • RESPAWN IN {(player.respawnMs / 1000).toFixed(1)}S
        </div>
      )}
    </div>
  );
}
