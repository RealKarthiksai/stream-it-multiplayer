import { describe, expect, it } from 'vitest';
import {
  hostConnect,
  playerConnect,
  relaySignalingHandler,
} from '../../apps/relay/src/signaling.js';
import { InMemoryRoomRegistry } from '../../apps/relay/src/rooms.js';

describe('relay signaling integration', () => {
  it('connects a host and player through validated room messages', () => {
    const registry = new InMemoryRoomRegistry({ now: () => 100, maxPlayers: 8 });
    const room = registry.createRoom();
    const host = hostConnect(room.roomCode, 'host-token');
    const player = playerConnect(room.roomCode, 'reconnect-token');
    expect(host).toEqual({ ok: true, roomCode: room.roomCode });
    expect(player).toEqual({ ok: true, roomCode: room.roomCode });
  });

  it('uses the registry through the relay message handler', () => {
    const registry = new InMemoryRoomRegistry({ now: () => 100, maxPlayers: 8 });
    const handler = relaySignalingHandler(registry);
    const created = handler({ type: 'create', maxPlayers: 4 });
    expect(created.ok).toBe(true);
    if (!created.ok || !created.room) return;
    expect(handler({ type: 'join', roomCode: created.room.roomCode }).ok).toBe(true);
  });

  it('returns an invalid payload result instead of throwing', () => {
    const registry = new InMemoryRoomRegistry();
    const handler = relaySignalingHandler(registry);
    expect(handler({ type: 'join', roomCode: 'BAD!' })).toEqual({
      ok: false,
      reason: 'invalid_payload',
    });
  });

  it('rejects malformed room codes in direct host and player helpers', () => {
    expect(hostConnect('BAD!', 'host-token').ok).toBe(false);
    expect(playerConnect('BAD!', 'reconnect-token').ok).toBe(false);
  });
});
