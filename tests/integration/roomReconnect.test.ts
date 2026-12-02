import { describe, expect, it } from 'vitest';
import { PlayerRegistry } from '../../server/players/PlayerRegistry.js';

describe('room reconnect behavior', () => {
  it('restores the same player by reconnect token after disconnect', () => {
    const players = new PlayerRegistry(4, 'hyper-blitz');
    const joined = players.joinPlayer({ socketId: 'socket-1', name: 'Alice' });
    expect(joined.ok).toBe(true);
    if (!joined.ok) return;

    players.markDisconnected('socket-1');
    const restored = players.joinPlayer({
      socketId: 'socket-2',
      name: 'Ignored',
      reconnectToken: joined.reconnectToken,
    });
    expect(restored.ok).toBe(true);
    if (!restored.ok) return;
    expect(restored.isReconnect).toBe(true);
    expect(restored.player.name).toBe('Alice');
  });
});
