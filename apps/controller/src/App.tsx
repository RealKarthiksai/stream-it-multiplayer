import { useCallback, useEffect, useRef, useState } from 'react';
import type React from 'react';
import type { PlayerActionKind } from '../../../shared/events/index.js';
import { BUTTON_NAMES, encodeFrame, isPressed } from '../../../shared/library/inputFrame.js';
import type { ControllerProfile } from '../../../shared/types/index.js';
import { MobileSettingsModal } from './components/MobileSettingsModal.js';
import { JoinScreen } from './components/JoinScreen.js';
import { WaitingScreen } from './components/WaitingScreen.js';
import { useGyroMotion } from './hooks/useGyroMotion.js';
import { useMobileSettings } from './hooks/useMobileSettings.js';
import { usePadSender } from './hooks/usePadSender.js';
import { usePhoneGuards } from './hooks/usePhoneGuards.js';
import { recordControllerTelemetry, useControllerSocket } from './hooks/useControllerSocket.js';
import { useRtcInput } from './hooks/useRtcInput.js';
import { useLibraryPad } from './hooks/useLibraryPad.js';
import { triggerTactile } from './utils/tactile.js';
import type { PadSendResult, PadState } from './utils/PadFrameSender.js';
import { ControlsSurface } from './controls/ControlsSurface.js';
import { loadControllerProfile } from './controls/profileLoader.js';
import { GamepadInputSource, KeyboardInputSource } from './controls/InputSource.js';
import { connectionStateFromProbes } from '../../relay/src/signaling.js';

export function App() {
  const {
    socketRef,
    seqRef,
    activeVectorRef,
    roomCodeInput,
    setRoomCodeInput,
    nickname,
    setNickname,
    socketConnected,
    joining,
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
    clearSession,
    performJoin,
  } = useControllerSocket();
  const actionSeqRef = useRef(0);
  const fireHoldTimerRef = useRef<number | null>(null);
  const lastSentVectorRef = useRef<{ dx: number; dy: number }>({ dx: 0, dy: 0 });
  const lastEmitAtRef = useRef(0);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [rematchVoted, setRematchVoted] = useState(false);
  const mobileSettings = useMobileSettings();
  // Every room update replaces the player object; only a new identity needs a new channel.
  const playerId = player?.id;
  const { dcRef, rtcReady, rtcRttMs, setRtcRttMs, sendRtcPacket } = useRtcInput({
    socketRef,
    socketConnected,
    playerId,
    activeRoomCode,
  });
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
    if (roomPhase === 'playing') setRematchVoted(false);
  }, [roomPhase]);
  useEffect(() => {
    const handlePageHide = () => recordControllerTelemetry({ type: 'session_ended' });
    window.addEventListener('pagehide', handlePageHide);
    return () => window.removeEventListener('pagehide', handlePageHide);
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
  const profileData = loadControllerProfile(profile);
  const libraryPad = useLibraryPad(libraryActive, profileData, emitPadState);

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

  useEffect(() => {
    if (roomPhase !== 'playing') {
      stopFireHold();
      return;
    }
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
      stopFireHold();
    };
  }, [emitAction, handleVectorChange, roomPhase, stopFireHold]);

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

  if (!player || !activeRoomCode) {
    return (
      <JoinScreen
        connectionState={connectionState}
        socketConnected={socketConnected}
        roomGameInfo={roomGameInfo}
        errorMsg={errorMsg}
        roomCodeInput={roomCodeInput}
        setRoomCodeInput={setRoomCodeInput}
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
        setRematchVoted={setRematchVoted}
        tlsInfo={tlsInfo}
        handleLeave={handleLeave}
      />
    );
  }

  // Screen 3: Active phone controller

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
        onSlotDown={(slot) => {
          if (libraryActive) libraryPad.onButton(slot, true);
          else if (slot === 'main') beginFireHold();
          else if (slot === 's1') emitAction('dash');
        }}
        onSlotUp={(slot) => {
          if (libraryActive) libraryPad.onButton(slot, false);
          else if (slot === 'main') stopFireHold();
        }}
        onGesture={() => {
          if (!libraryActive) emitAction('dash');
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

      <MobileSettingsModal
        open={settingsOpen}
        settings={mobileSettings.settings}
        onUpdate={mobileSettings.updateSettings}
        onReset={mobileSettings.resetSettings}
        onClose={() => setSettingsOpen(false)}
      />

      {!player.alive && (
        <div className="respawn-banner" data-testid="controller-respawn-banner">
          ELIMINATED • RESPAWN IN {(player.respawnMs / 1000).toFixed(1)}S
        </div>
      )}
    </div>
  );
}
