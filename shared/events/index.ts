import type {
  ControllerProfile,
  GameId,
  GameSnapshot,
  JoinErrorCode,
  ModeKind,
  PlayerPublicState,
  RoomPhase,
  RoomPublicState,
} from '../types/index.js';
import type { CrowdModifierId } from '../game/rosters.js';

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
      modeKind: ModeKind;
      controllerProfile: ControllerProfile;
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

export interface ControllerHudPayload {
  roomCode: string;
  gameId: GameId;
  kombat?: {
    activePlayerIds: string[];
    queuePlayerIds: string[];
    fighters: Array<{ playerId: string; hp: number; maxHp: number; meter: number; roundsWon: number }>;
    finishHim: {
      active: boolean;
      winnerId: string | null;
      sequence: Array<'LEFT' | 'RIGHT' | 'UP' | 'DOWN' | 'FATAL'>;
      progress: number;
      remainingMs: number;
    };
  };
  smash?: {
    fighters: Array<{ playerId: string; damagePct: number; stocks: number }>;
  };
  raid?: {
    bossPlayerId: string | null;
    heroes: Array<{
      playerId: string;
      hp: number;
      maxHp: number;
      downed: boolean;
      reviveProgress: number;
      skillCooldownMs: number;
      ultimateCharge: number;
    }>;
  };
}

export interface ServerToClientEvents {
  'room:updated': (room: RoomPublicState) => void;
  'game:state': (snapshot: GameSnapshot) => void;
  'controller:hud': (hud: ControllerHudPayload) => void;
  'player:phase': (payload: {
    roomCode: string;
    phase: RoomPhase;
    player?: PlayerPublicState;
  }) => void;
  'room:closed': (payload: { roomCode: string; reason: string }) => void;
}

export type PlayerActionKind =
  | 'fire'
  | 'dash'
  | 'attack'
  | 'heavy'
  | 'special'
  | 'block'
  | 'block_release'
  | 'jump'
  | 'throw'
  | 'super'
  | 'fatality_left'
  | 'fatality_right'
  | 'fatality_up'
  | 'fatality_down'
  | 'fatality_exec';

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
  'host:add_bot': (
    payload: { roomCode: string; hostToken: string; count?: number },
    callback: (res: HostActionResponse) => void
  ) => void;
  'host:remove_bot': (
    payload: { roomCode: string; hostToken: string; playerId?: string },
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
  'player:pad_state': (payload: {
    roomCode: string;
    lx: number;
    ly: number;
    rx?: number;
    ry?: number;
    buttons: Record<string, boolean>;
    seq: number;
    sentAt?: number;
  }) => void;
  'player:select_loadout': (
    payload: { roomCode: string; loadoutId: string },
    callback?: (res: BasicAckResponse) => void
  ) => void;
  'player:crowd_vote': (
    payload: { roomCode: string; modifierId: CrowdModifierId },
    callback?: (res: BasicAckResponse) => void
  ) => void;
  'player:leave': (
    payload: { roomCode: string },
    callback?: (res: BasicAckResponse) => void
  ) => void;
}
