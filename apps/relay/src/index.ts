import { InMemoryRoomRegistry, type RelayRoomStore } from './rooms.js';
export { InMemoryRoomRegistry } from './rooms.js';
export {
  hostConnect,
  playerConnect,
  relaySignalingHandler,
  createTransportLadder,
  buildWebRtcIceServers,
  connectionStateFromProbes,
} from './signaling.js';
export type { RelayRoomStore } from './rooms.js';
export type { RelayTransport } from '../../../shared/relay/protocol.js';

export interface RelayServerAdapter {
  rooms: RelayRoomStore;
  close(): Promise<void>;
}

export function createRelayServer(
  store: RelayRoomStore = new InMemoryRoomRegistry()
): RelayServerAdapter {
  return {
    rooms: store,
    close: async () => undefined,
  };
}
