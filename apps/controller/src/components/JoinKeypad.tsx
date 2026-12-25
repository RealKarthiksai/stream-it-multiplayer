import type React from 'react';
import { ROOM_CODE_ALPHABET } from '../../../../shared/types/index.js';

export type JoinField = 'roomCode' | 'nickname';

const QWERTY_ROWS = ['QWERTYUIOP', 'ASDFGHJKL', 'ZXCVBNM'];
const DIGITS = '0123456789';

interface JoinKeypadProps {
  activeField: JoinField;
  codeLabel?: string;
  roomCode: string;
  nickname: string;
  onRoomCode: (value: string) => void;
  onNickname: (value: string) => void;
  /** Jump from the room code to the player name. */
  onNext: () => void;
  /** Close the keypad and drop focus. */
  onDone: () => void;
}

export const ROOM_CODE_MAX = 6;
export const NICKNAME_MAX = 16;

/** Adds one character and never grows past `maxLength`. */
export function appendKey(value: string, char: string, maxLength: number): string {
  if (value.length >= maxLength) return value;
  return value + char;
}

export function backspaceKey(value: string): string {
  return value.slice(0, -1);
}

/**
 * Small docked keypad for the join form. It writes straight into the two inputs, so the
 * phone's own keyboard never covers them, while a physical keyboard still works normally.
 */
export function JoinKeypad({
  activeField,
  codeLabel = 'ROOM CODE',
  roomCode,
  nickname,
  onRoomCode,
  onNickname,
  onNext,
  onDone,
}: JoinKeypadProps) {
  const editingCode = activeField === 'roomCode';

  const append = (char: string) => {
    if (editingCode) {
      onRoomCode(appendKey(roomCode, char, ROOM_CODE_MAX));
      return;
    }
    onNickname(appendKey(nickname, char, NICKNAME_MAX));
  };

  const backspace = () => {
    if (editingCode) {
      onRoomCode(backspaceKey(roomCode));
      return;
    }
    onNickname(backspaceKey(nickname));
  };

  // The action runs on pointerdown: the container cancels the pointer default to keep the
  // input focused, and that also stops a later click from reaching the button.
  const key = (label: string, onPress: () => void, extraClass = '', ariaLabel?: string) => (
    <button
      key={`${label}-${extraClass}`}
      type="button"
      className={`jk-key ${extraClass}`}
      onPointerDown={(event: React.PointerEvent<HTMLButtonElement>) => {
        event.preventDefault();
        onPress();
      }}
      aria-label={ariaLabel ?? label}
      data-testid={`keypad-key-${ariaLabel ?? label}`}
    >
      {label}
    </button>
  );

  return (
    <div
      className="join-keypad"
      data-testid="join-keypad"
      data-field={activeField}
      // Keep the focused input alive so physical typing keeps working.
      onPointerDown={(event: React.PointerEvent<HTMLDivElement>) => event.preventDefault()}
    >
      {editingCode ? (
        <>
          <div className="jk-head">
            <span className="jk-title">{codeLabel}</span>
            <span className="jk-count">
              {roomCode.length}/{ROOM_CODE_MAX}
            </span>
          </div>
          <div className="jk-grid jk-grid-code">
            {ROOM_CODE_ALPHABET.split('').map((char) => key(char, () => append(char)))}
          </div>
          <div className="jk-row">
            {key('⌫', backspace, 'jk-key-fn', 'backspace')}
            {key('NEXT →', onNext, 'jk-key-wide jk-key-primary', 'next')}
          </div>
        </>
      ) : (
        <>
          <div className="jk-head">
            <span className="jk-title">PLAYER NAME</span>
            <span className="jk-count">
              {nickname.length}/{NICKNAME_MAX}
            </span>
          </div>
          {QWERTY_ROWS.map((row, idx) => (
            <div className="jk-row" key={`row-${idx}`}>
              {row.split('').map((char) => key(char, () => append(char)))}
            </div>
          ))}
          <div className="jk-row">
            {DIGITS.split('').map((char) => key(char, () => append(char)))}
          </div>
          <div className="jk-row">
            {key('SPACE', () => append(' '), 'jk-key-wide', 'space')}
            {key('⌫', backspace, 'jk-key-fn', 'backspace')}
            {key('DONE', onDone, 'jk-key-wide jk-key-primary', 'done')}
          </div>
        </>
      )}
    </div>
  );
}
