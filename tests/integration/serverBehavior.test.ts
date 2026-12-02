import { describe, expect, it } from 'vitest';
import { PlayerJoinSchema, PlayerInputSchema } from '../../shared/schemas/index.js';
import { RoomCodeSchema } from '../../shared/schemas/index.js';

describe('server protocol characterization', () => {
  it('accepts join and movement shapes and normalizes room codes', () => {
    expect(RoomCodeSchema.parse(' abc123 ')).toBe('ABC123');
    expect(PlayerJoinSchema.parse({ roomCode: 'abc123', name: 'Alice' }).name).toBe('Alice');
    expect(
      PlayerInputSchema.parse({ roomCode: 'abc123', dx: 1, dy: -1, seq: 4 }).seq
    ).toBe(4);
  });

  it('rejects invalid payloads', () => {
    expect(PlayerJoinSchema.safeParse({ roomCode: 'bad', name: '' }).success).toBe(false);
    expect(PlayerInputSchema.safeParse({ roomCode: 'ABC123', dx: Infinity, dy: 0, seq: 1 }).success).toBe(false);
  });
});
