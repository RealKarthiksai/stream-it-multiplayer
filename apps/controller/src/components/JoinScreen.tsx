import { useEffect, useRef, useState } from 'react';
import type React from 'react';
import { BorderBeam } from '../../../shared/ui/ViralPrimitives.js';
import type { TlsStatusInfo } from '../hooks/useGyroMotion.js';
import type { PairingMode, RoomGameInfo } from '../hooks/useControllerSocket.js';
import { ConnectionStatus } from './ConnectionStatus.js';
import { PocketEraLogo } from './Doodles.js';
import {
  JoinKeypad,
  NICKNAME_MAX,
  ROOM_CODE_MAX,
  type JoinField,
} from './JoinKeypad.js';

interface JoinScreenProps {
  connectionState: React.ComponentProps<typeof ConnectionStatus>['state'];
  socketConnected: boolean;
  roomGameInfo: RoomGameInfo | null;
  errorMsg: string | null;
  pairingMode?: PairingMode;
  onPairingModeChange?: (mode: PairingMode) => void;
  roomCodeInput: string;
  setRoomCodeInput: (value: string) => void;
  pairingCodeInput?: string;
  setPairingCodeInput?: (value: string) => void;
  targetSessionId?: string;
  nickname: string;
  setNickname: (value: string) => void;
  tlsInfo: TlsStatusInfo | null;
  joining: boolean;
  handleJoinSubmit: (e: React.FormEvent) => void;
}

function detectTouchDevice(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    const coarse = window.matchMedia?.('(pointer: coarse)').matches ?? false;
    return coarse || 'ontouchstart' in window || navigator.maxTouchPoints > 0;
  } catch {
    return false;
  }
}

export function JoinScreen({
  connectionState,
  socketConnected,
  roomGameInfo,
  errorMsg,
  pairingMode = 'room',
  onPairingModeChange,
  roomCodeInput,
  setRoomCodeInput,
  pairingCodeInput = '',
  setPairingCodeInput,
  targetSessionId = '',
  nickname,
  setNickname,
  tlsInfo,
  joining,
  handleJoinSubmit,
}: JoinScreenProps) {
  const isSessionPairing = pairingMode === 'session';
  const activeCodeValue = isSessionPairing ? pairingCodeInput : roomCodeInput;
  const setActiveCodeValue = isSessionPairing
    ? (setPairingCodeInput ?? setRoomCodeInput)
    : setRoomCodeInput;
  const [activeField, setActiveField] = useState<JoinField | null>(null);
  const [isTouchDevice] = useState(detectTouchDevice);
  const [nativeKeyboard, setNativeKeyboard] = useState(false);
  const roomCodeRef = useRef<HTMLDivElement | null>(null);
  const nicknameRef = useRef<HTMLDivElement | null>(null);

  // A touch phone without the phone keyboard gets our own keypad; everything else keeps
  // the normal field behaviour so desktop typing is untouched.
  const customKeypadVisible =
    isTouchDevice && !nativeKeyboard && activeField !== null;

  // Never let the docked keypad hide the field being edited.
  useEffect(() => {
    if (activeField === null) return;
    const target = activeField === 'roomCode' ? roomCodeRef.current : nicknameRef.current;
    if (!target) return;
    const timer = window.setTimeout(() => {
      try {
        target.scrollIntoView({ block: 'center', behavior: 'smooth' });
      } catch {
        target.scrollIntoView();
      }
      // The docked keypad is sticky, so centre-scrolling can leave the field under it.
      const keypadEl = document.querySelector('[data-testid="join-keypad"]');
      if (!keypadEl) return;
      const fieldRect = target.getBoundingClientRect();
      const keypadRect = keypadEl.getBoundingClientRect();
      const overlap = fieldRect.bottom - (keypadRect.top - 8);
      if (overlap > 0) {
        const scroller = target.closest('.ctrl-card') as HTMLElement | null;
        scroller?.scrollBy({ top: overlap + 12, behavior: 'smooth' });
      }
    }, 60);
    return () => window.clearTimeout(timer);
  }, [activeField, activeCodeValue.length, nickname.length]);

  const focusNickname = () => {
    setActiveField('nickname');
    try {
      document.getElementById('nickname-input')?.focus({ preventScroll: true });
    } catch {
      // Ignore focus errors on older WebViews
    }
  };

  const closeKeypad = () => {
    setActiveField(null);
    (document.activeElement as HTMLElement | null)?.blur?.();
  };

  return (
    <div className="controller-shell" data-screen="join">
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
            {isSessionPairing
              ? targetSessionId
                ? `SESSION ${targetSessionId.slice(0, 12)}`
                : 'SESSION CONTROLLER PAIRING'
              : roomGameInfo
                ? `${roomGameInfo.gameName.toUpperCase()} • ${roomGameInfo.maxPlayers}P ROOM`
                : 'WI-FI PHONE CONTROLLER'}
          </span>
          <h1>{isSessionPairing ? 'PAIR CONTROLLER' : 'JOIN MATCH'}</h1>
          <p>
            {isSessionPairing
              ? 'Enter the 6-character pairing code shown on the host TV screen to pair this phone.'
              : 'Enter the room code shown on the host screen to pair your controller.'}
          </p>
        </div>

        {onPairingModeChange && (
          <div className="join-mode-tabs" role="tablist" aria-label="Controller pairing method">
            <button
              type="button"
              role="tab"
              aria-selected={!isSessionPairing}
              className={`join-mode-tab ${!isSessionPairing ? 'active' : ''}`}
              onClick={() => onPairingModeChange('room')}
              data-testid="mode-room-btn"
            >
              ROOM CODE
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={isSessionPairing}
              className={`join-mode-tab ${isSessionPairing ? 'active' : ''}`}
              onClick={() => onPairingModeChange('session')}
              data-testid="mode-session-btn"
            >
              PAIRING CODE
            </button>
          </div>
        )}

        {errorMsg && (
          <div className="error-box" role="alert" data-testid="join-error">
            {errorMsg}
          </div>
        )}

        <div className="field-group" ref={roomCodeRef}>
          <label htmlFor={isSessionPairing ? 'pairing-code-input' : 'room-code-input'}>
            {isSessionPairing ? 'PAIRING CODE' : 'ROOM CODE'}
          </label>
          <input
            id={isSessionPairing ? 'pairing-code-input' : 'room-code-input'}
            className="ctrl-input mono"
            value={activeCodeValue}
            maxLength={ROOM_CODE_MAX}
            autoComplete="off"
            autoCapitalize="characters"
            autoCorrect="off"
            spellCheck={false}
            enterKeyHint="next"
            inputMode={customKeypadVisible ? 'none' : 'text'}
            placeholder="XXXXXX"
            onFocus={() => setActiveField('roomCode')}
            onClick={() => setActiveField('roomCode')}
            onChange={(e) =>
              setActiveCodeValue(e.target.value.toUpperCase().slice(0, ROOM_CODE_MAX))
            }
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                focusNickname();
              }
            }}
            data-testid={isSessionPairing ? 'pairing-code-input' : 'room-code-input'}
          />
        </div>

        <div className="field-group" ref={nicknameRef}>
          <label htmlFor="nickname-input">
            {isSessionPairing ? 'DEVICE LABEL (OPTIONAL)' : 'PLAYER NAME'}
          </label>
          <input
            id="nickname-input"
            className="ctrl-input"
            value={nickname}
            maxLength={NICKNAME_MAX}
            autoComplete="off"
            autoCapitalize="characters"
            autoCorrect="off"
            spellCheck={false}
            enterKeyHint="done"
            inputMode={customKeypadVisible ? 'none' : 'text'}
            placeholder={isSessionPairing ? 'e.g. ALEX PHONE' : 'e.g. ALEX, NOVA, KAI'}
            onFocus={() => setActiveField('nickname')}
            onClick={() => setActiveField('nickname')}
            onChange={(e) => setNickname(e.target.value.slice(0, NICKNAME_MAX))}
            data-testid="nickname-input"
          />
          {isTouchDevice && activeField === 'nickname' && (
            <button
              type="button"
              className="jk-toggle"
              onClick={() => setNativeKeyboard((prev) => !prev)}
              data-testid="nickname-keyboard-toggle"
            >
              {nativeKeyboard ? 'SHOW KEYPAD' : 'USE PHONE KEYBOARD'}
            </button>
          )}
        </div>

        <div className="join-rig-legend" aria-hidden="true">
          <span>L3 + R3 STICKS</span>
          <span>A / B / X / Y • GYRO • TOUCH</span>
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
          disabled={joining || (!isSessionPairing && !socketConnected)}
          data-testid="join-submit-btn"
        >
          {joining
            ? 'PAIRING...'
            : isSessionPairing
              ? 'PAIR CONTROLLER →'
              : 'CONNECT CONTROLLER →'}
        </button>

        {customKeypadVisible && (
          <JoinKeypad
            activeField={activeField}
            codeLabel={isSessionPairing ? 'PAIRING CODE' : 'ROOM CODE'}
            roomCode={activeCodeValue}
            nickname={nickname}
            onRoomCode={setActiveCodeValue}
            onNickname={setNickname}
            onNext={focusNickname}
            onDone={closeKeypad}
          />
        )}
      </form>
    </div>
  );
}
