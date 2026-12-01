import { describe, expect, it } from 'vitest';
import {
  NicknameSchema,
  PlayerInputSchema,
  PlayerJoinSchema,
  RoomCodeSchema,
} from '../../shared/schemas/index.js';

describe('shared Zod schemas', () => {
  it('normalizes valid 6-char room codes to uppercase', () => {
    const parsed = RoomCodeSchema.parse(' ab3d9k ');
    expect(parsed).toBe('AB3D9K');
  });

  it('rejects room codes that are not 6 alphanumeric characters', () => {
    expect(() => RoomCodeSchema.parse('ABC')).toThrow();
    expect(() => RoomCodeSchema.parse('ABC1234')).toThrow();
    expect(() => RoomCodeSchema.parse('AB$123')).toThrow();
  });

  it('trims and sanitizes valid nicknames and rejects blank or oversized names', () => {
    expect(NicknameSchema.parse('  Nova  ')).toBe('Nova');
    expect(() => NicknameSchema.parse('   ')).toThrow();
    expect(() => NicknameSchema.parse('A'.repeat(17))).toThrow();
  });

  it('validates player join payload with optional reconnect token', () => {
    const res = PlayerJoinSchema.parse({
      roomCode: 'k7m9p2',
      name: 'Ace',
      reconnectToken: 'tok_123',
    });
    expect(res).toEqual({
      roomCode: 'K7M9P2',
      name: 'Ace',
      reconnectToken: 'tok_123',
    });
  });

  it('rejects non-finite movement inputs or negative sequence numbers', () => {
    expect(() =>
      PlayerInputSchema.parse({ roomCode: 'K7M9P2', dx: Number.NaN, dy: 0, seq: 1 })
    ).toThrow();
    expect(() =>
      PlayerInputSchema.parse({ roomCode: 'K7M9P2', dx: 0.5, dy: -0.5, seq: -1 })
    ).toThrow();

    const ok = PlayerInputSchema.parse({
      roomCode: 'k7m9p2',
      dx: 12,
      dy: -5,
      seq: 42,
      sentAt: 1700000000000,
    });
    expect(ok.roomCode).toBe('K7M9P2');
    expect(ok.seq).toBe(42);
  });
});
