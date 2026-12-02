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
    const joined = registry.playerJoin(room.roomCode, 'relay-player');
    if (!joined.ok) throw new Error('expected join');
    const host = hostConnect(registry, room.roomCode, room.hostToken ?? '');
    const player = playerConnect(registry, room.roomCode, joined.reconnectToken);
    expect(host).toEqual({ ok: true, roomCode: room.roomCode });
    expect(player).toEqual({ ok: true, roomCode: room.roomCode });
  });

  it('rejects forged host and player credentials', () => {
    const registry = new InMemoryRoomRegistry({ now: () => 100, maxPlayers: 8 });
    const room = registry.createRoom();
    expect(hostConnect(registry, room.roomCode, 'definitely-wrong')).toEqual({
      ok: false,
      reason: 'invalid_token',
    });
    expect(playerConnect(registry, room.roomCode, 'definitely-wrong')).toEqual({
      ok: false,
      reason: 'reconnect_expired',
    });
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
    const registry = new InMemoryRoomRegistry();
    expect(hostConnect(registry, 'BAD!', 'host-token').ok).toBe(false);
    expect(playerConnect(registry, 'BAD!', 'reconnect-token').ok).toBe(false);
  });
});
