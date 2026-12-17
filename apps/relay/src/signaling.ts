import type { IceServerConfig, RelayMessage, RelayTransport } from '../../../shared/relay/protocol.js';
import { parseRelayMessage, RelayRoomCodeSchema } from '../../../shared/relay/protocol.js';
import type { RelayRoomStore } from './rooms.js';
import { tokensEqual } from '../../../server/security/tokens.js';

export interface SignalingProbeInput {
  directAvailable: boolean;
  turnAvailable: boolean;
  websocketAvailable: boolean;
}

export function createTransportLadder(probes: SignalingProbeInput): RelayTransport[] {
  const ladder: RelayTransport[] = [];
  if (probes.directAvailable) ladder.push('direct');
  if (probes.turnAvailable) ladder.push('turn');
  if (probes.websocketAvailable) ladder.push('websocket');
  return ladder;
}

export function buildWebRtcIceServers(options: {
  turnUrl?: string;
  turnUsername?: string;
  turnCredential?: string;
}): IceServerConfig[] {
  if (!options.turnUrl || !options.turnUsername || !options.turnCredential) return [];
  return [{
    urls: options.turnUrl,
    username: options.turnUsername,
    credential: options.turnCredential,
  }];
}

export type ConnectionState =
  | 'checking'
  | 'direct-available'
  | 'relay-available'
  | 'network-blocked';

export function connectionStateFromProbes(input: {
  checking: boolean;
  directAvailable: boolean;
  relayAvailable: boolean;
}): ConnectionState {
  if (input.checking) return 'checking';
  if (input.directAvailable) return 'direct-available';
  if (input.relayAvailable) return 'relay-available';
  return 'network-blocked';
}

export function hostConnect(
  registry: RelayRoomStore,
  roomCode: string,
  token: string
):
  { ok: true; roomCode: string } |
  { ok: false; reason: 'invalid_payload' | 'room_not_found' | 'invalid_token' } {
  const code = RelayRoomCodeSchema.safeParse(roomCode);
  if (!code.success || !token) return { ok: false, reason: 'invalid_payload' };
  const room = registry.getRoom(code.data);
  if (!room) return { ok: false, reason: 'room_not_found' };
  if (room.hostToken === null || !tokensEqual(room.hostToken, token)) return { ok: false, reason: 'invalid_token' };
  return { ok: true, roomCode: code.data };
}

export function playerConnect(
  registry: RelayRoomStore,
  roomCode: string,
  reconnectToken: string
):
  { ok: true; roomCode: string } |
  { ok: false; reason: 'invalid_payload' | 'room_not_found' | 'reconnect_expired' } {
  const code = RelayRoomCodeSchema.safeParse(roomCode);
  if (!code.success || !reconnectToken) return { ok: false, reason: 'invalid_payload' };
  const room = registry.getRoom(code.data);
  if (!room) return { ok: false, reason: 'room_not_found' };
  const reconnect = registry.reconnectPlayer(code.data, reconnectToken);
  if (!reconnect.ok) return reconnect;
  return { ok: true, roomCode: code.data };
}

export function relaySignalingHandler(registry: RelayRoomStore) {
  return (value: unknown): {
    ok: boolean;
    room?: ReturnType<RelayRoomStore['createRoom']>;
    reason?: string;
  } => {
    const parsed = parseRelayMessage(value);
    if (!parsed.success) return { ok: false, reason: 'invalid_payload' };
    const message: RelayMessage = parsed.data;
    if (message.type === 'create') {
      return { ok: true, room: registry.createRoom(message.maxPlayers) };
    }
    if (message.type === 'join') {
      const playerId = `relay-${cryptoRandomId()}`;
      return registry.playerJoin(message.roomCode, playerId);
    }
    if (message.type === 'host') return hostConnect(registry, message.roomCode, message.token);
    if (message.type === 'player') {
      return playerConnect(registry, message.roomCode, message.reconnectToken ?? '');
    }
    return registry.reconnectPlayer(message.roomCode, message.reconnectToken);
  };
}

function cryptoRandomId(): string {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) return crypto.randomUUID();
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
}
