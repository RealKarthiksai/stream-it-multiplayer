import { describe, expect, it } from 'vitest';
import {
  RelayCreateRoomSchema,
  RelayJoinSchema,
  RelayReconnectSchema,
  parseRelayMessage,
  RELAY_ROOM_CODE_ALPHABET,
  RELAY_ROOM_CODE_LENGTH,
} from '../../shared/relay/protocol.js';
import { InMemoryRoomRegistry } from '../../apps/relay/src/rooms.js';
import { connectionStateFromProbes, createTransportLadder } from '../../apps/relay/src/signaling.js';
import { connectionDoctorLabel } from '../../apps/host/src/components/ConnectionDoctor.js';

describe('relay room contracts', () => {
  it('generates six-character codes from the relay alphabet', () => {
    const registry = new InMemoryRoomRegistry({ now: () => 1_000, maxPlayers: 16 });
    const room = registry.createRoom();
    expect(room.roomCode).toHaveLength(RELAY_ROOM_CODE_LENGTH);
    expect(room.roomCode).toMatch(new RegExp(`^[${RELAY_ROOM_CODE_ALPHABET}]+$`));
  });

  it('enforces the room player limit', () => {
    const registry = new InMemoryRoomRegistry({ now: () => 1_000, maxPlayers: 2 });
    const room = registry.createRoom();
    expect(registry.playerJoin(room.roomCode, 'p1').ok).toBe(true);
    expect(registry.playerJoin(room.roomCode, 'p2').ok).toBe(true);
    expect(registry.playerJoin(room.roomCode, 'p3')).toEqual({ ok: false, reason: 'room_full' });
  });

  it('drops malformed and oversized relay payloads', () => {
    expect(parseRelayMessage({ type: 'join', roomCode: 'bad', reconnectToken: 'x' }).success).toBe(false);
    expect(parseRelayMessage({
      type: 'join',
      roomCode: 'ABC234',
      reconnectToken: 'x'.repeat(5_000),
    }).success).toBe(false);
  });

  it('restores a reconnect slot within sixty seconds', () => {
    let now = 10_000;
    const registry = new InMemoryRoomRegistry({ now: () => now, maxPlayers: 2 });
    const room = registry.createRoom();
    const joined = registry.playerJoin(room.roomCode, 'p1');
    expect(joined.ok).toBe(true);
    if (!joined.ok) return;
    expect(registry.disconnectPlayer(room.roomCode, joined.playerId).ok).toBe(true);
    now += 60_000;
    expect(registry.reconnectPlayer(room.roomCode, joined.reconnectToken)).toEqual({
      ok: true,
      playerId: joined.playerId,
    });
  });

  it('rejects an expired reconnect token', () => {
    let now = 10_000;
    const registry = new InMemoryRoomRegistry({ now: () => now, maxPlayers: 2 });
    const room = registry.createRoom();
    const joined = registry.playerJoin(room.roomCode, 'p1');
    if (!joined.ok) throw new Error('join failed');
    registry.disconnectPlayer(room.roomCode, joined.playerId);
    now += 60_001;
    expect(registry.reconnectPlayer(room.roomCode, joined.reconnectToken)).toEqual({
      ok: false,
      reason: 'reconnect_expired',
    });
  });

  it('exports provider-neutral schemas and transport ladder', () => {
    expect(RelayCreateRoomSchema.parse({ type: 'create', maxPlayers: 8 }).type).toBe('create');
    expect(RelayJoinSchema.parse({ type: 'join', roomCode: 'ABC234' }).roomCode).toBe('ABC234');
    expect(RelayReconnectSchema.parse({ type: 'reconnect', roomCode: 'ABC234', reconnectToken: 'tok' }).type).toBe('reconnect');
    expect(createTransportLadder({ directAvailable: true, turnAvailable: false, websocketAvailable: true }))
      .toEqual(['direct', 'websocket']);
    expect(connectionStateFromProbes({ checking: false, directAvailable: false, relayAvailable: false }))
      .toBe('network-blocked');
    expect(connectionDoctorLabel('direct-available')).toBe('Direct phone connection available');
  });
});
