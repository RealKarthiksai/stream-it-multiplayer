import { describe, expect, it } from 'vitest';
import { PlayerRegistry } from '../../server/players/PlayerRegistry.js';
import { MAX_PLAYERS } from '../../shared/types/index.js';

describe('PlayerRegistry', () => {
  it('assigns unique IDs, distinct colors, and sequential free slots up to 16 players', () => {
    const registry = new PlayerRegistry();
    const seenIds = new Set<string>();
    const seenColors = new Set<string>();

    for (let i = 1; i <= MAX_PLAYERS; i++) {
      const res = registry.joinPlayer({
        socketId: `sock_${i}`,
        name: `Player ${i}`,
      });
      expect(res.ok).toBe(true);
      if (res.ok) {
        seenIds.add(res.player.id);
        seenColors.add(res.player.colorHex);
        expect(res.player.connected).toBe(true);
      }
    }

    expect(seenIds.size).toBe(MAX_PLAYERS);
    expect(seenColors.size).toBe(MAX_PLAYERS);

    // 17th player must be rejected
    const overflow = registry.joinPlayer({
      socketId: 'sock_17',
      name: 'Player 17',
    });
    expect(overflow.ok).toBe(false);
    if (!overflow.ok) {
      expect(overflow.code).toBe('ROOM_FULL');
    }
  });

  it('restores existing player identity via reconnectToken without creating a duplicate', () => {
    const registry = new PlayerRegistry();
    const first = registry.joinPlayer({ socketId: 'sock_a', name: 'Nova' });
    expect(first.ok).toBe(true);
    if (!first.ok) throw new Error('Expected first join to succeed');

    registry.setPosition(first.player.id, 410, 290);
    const disconnected = registry.markDisconnected('sock_a');
    expect(disconnected?.connected).toBe(false);

    const reconnected = registry.joinPlayer({
      socketId: 'sock_b',
      name: 'Nova',
      reconnectToken: first.reconnectToken,
    });
    expect(reconnected.ok).toBe(true);
    if (reconnected.ok) {
      expect(reconnected.isReconnect).toBe(true);
      expect(reconnected.player.id).toBe(first.player.id);
      expect(reconnected.player.colorHex).toBe(first.player.colorHex);
      expect(reconnected.player.x).toBe(410);
      expect(reconnected.player.y).toBe(290);
      expect(reconnected.player.connected).toBe(true);
    }
    expect(registry.listPlayers()).toHaveLength(1);
  });

  it('prevents duplicate player identities on the same socket or duplicate active names', () => {
    const registry = new PlayerRegistry();
    const p1 = registry.joinPlayer({ socketId: 'sock_1', name: 'Pixel' });
    expect(p1.ok).toBe(true);

    // Same socket trying to join again does not create a second player
    const sameSocket = registry.joinPlayer({ socketId: 'sock_1', name: 'Other' });
    expect(sameSocket.ok).toBe(true);
    expect(registry.listPlayers()).toHaveLength(1);

    // Different socket trying same active name is rejected
    const dupName = registry.joinPlayer({ socketId: 'sock_2', name: 'pixel' });
    expect(dupName.ok).toBe(false);
    if (!dupName.ok) {
      expect(dupName.code).toBe('DUPLICATE_NAME');
    }
  });

  it('zeroes player velocity immediately when disconnected', () => {
    const registry = new PlayerRegistry();
    const p1 = registry.joinPlayer({ socketId: 'sock_1', name: 'Bolt' });
    if (!p1.ok) throw new Error('join failed');

    registry.updateInput(p1.player.id, 1, 0, 1, Date.now());
    const disconnected = registry.markDisconnected('sock_1');
    expect(disconnected?.connected).toBe(false);
    expect(disconnected?.vx).toBe(0);
    expect(disconnected?.vy).toBe(0);
    expect(registry.getInput(p1.player.id)).toEqual({ dx: 0, dy: 0 });
  });
});
