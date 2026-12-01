import type {
  GameId,
  GameSnapshot,
  JoinErrorCode,
  PlayerPublicState,
  RoomPhase,
  RoomPublicState,
} from '../types/index.js';

export type HostRoomResponse =
  | { ok: true; room: RoomPublicState; hostToken: string }
  | { ok: false; error: string };

export type HostActionResponse =
  | { ok: true; room: RoomPublicState }
  | { ok: false; error: string };

export type PlayerJoinResponse =
  | {
      ok: true;
      roomCode: string;
      gameId: GameId;
      gameName: string;
      maxPlayers: number;
      roomPhase: RoomPhase;
      player: PlayerPublicState;
      reconnectToken: string;
    }
  | {
      ok: false;
      code: JoinErrorCode;
      error: string;
    };

export type BasicAckResponse = { ok: true } | { ok: false; error: string };

export interface ServerToClientEvents {
  'room:updated': (room: RoomPublicState) => void;
  'game:state': (snapshot: GameSnapshot) => void;
  'player:phase': (payload: {
    roomCode: string;
    phase: RoomPhase;
    player?: PlayerPublicState;
  }) => void;
  'room:closed': (payload: { roomCode: string; reason: string }) => void;
}

export type PlayerActionKind = 'fire' | 'dash';

export interface ClientToServerEvents {
  'host:create_room': (
    payload: { preferredIp?: string; gameId?: GameId },
    callback: (res: HostRoomResponse) => void
  ) => void;
  'host:reclaim_room': (
    payload: { roomCode: string; hostToken: string },
    callback: (res: HostActionResponse) => void
  ) => void;
  'host:select_ip': (
    payload: { roomCode: string; hostToken: string; ip: string },
    callback: (res: HostActionResponse) => void
  ) => void;
  'host:select_game': (
    payload: { roomCode: string; hostToken: string; gameId: GameId },
    callback: (res: HostActionResponse) => void
  ) => void;
  'host:start_game': (
    payload: { roomCode: string; hostToken: string },
    callback: (res: HostActionResponse) => void
  ) => void;
  'host:restart_game': (
    payload: { roomCode: string; hostToken: string },
    callback: (res: HostActionResponse) => void
  ) => void;
  'host:end_game': (
    payload: { roomCode: string; hostToken: string },
    callback: (res: HostActionResponse) => void
  ) => void;
  'host:back_to_lobby': (
    payload: { roomCode: string; hostToken: string },
    callback: (res: HostActionResponse) => void
  ) => void;
  'player:join': (
    payload: { roomCode: string; name: string; reconnectToken?: string },
    callback: (res: PlayerJoinResponse) => void
  ) => void;
  'player:input': (payload: {
    roomCode: string;
    dx: number;
    dy: number;
    seq: number;
    sentAt?: number;
  }) => void;
  'player:action': (payload: {
    roomCode: string;
    action: PlayerActionKind;
    seq: number;
  }) => void;
  'player:leave': (
    payload: { roomCode: string },
    callback?: (res: BasicAckResponse) => void
  ) => void;
}
