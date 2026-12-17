import { describe, expect, it } from 'vitest';
import {
  appendKey,
  backspaceKey,
  NICKNAME_MAX,
  ROOM_CODE_MAX,
} from '../../apps/controller/src/components/JoinKeypad.js';

describe('join keypad input rules', () => {
  it('stops the room code at 6 characters', () => {
    let code = '';
    for (const char of 'ABCDEFG') code = appendKey(code, char, ROOM_CODE_MAX);
    expect(code).toBe('ABCDEF');
    expect(code).toHaveLength(ROOM_CODE_MAX);
  });

  it('stops the player name at 16 characters', () => {
    const name = appendKey('A'.repeat(NICKNAME_MAX), 'X', NICKNAME_MAX);
    expect(name).toHaveLength(NICKNAME_MAX);
    expect(name.endsWith('A')).toBe(true);
  });

  it('removes the last character and ignores an empty value', () => {
    expect(backspaceKey('ABC')).toBe('AB');
    expect(backspaceKey('A')).toBe('');
    expect(backspaceKey('')).toBe('');
  });
});
