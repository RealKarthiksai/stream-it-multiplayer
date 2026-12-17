import type {
  ConsoleCategory,
  ConsoleScreen,
  ConsoleState,
  ControllerProfile,
  GameId,
  GameSnapshot,
  JoinErrorCode,
  ModeKind,
  PlayerPublicState,
  RemotePolicy,
  RoomPhase,
  RoomPublicState,
  TauntCode,
  TransportProtocol,
} from '../types/index.js';
import type { HapticCue } from '../haptics.js';
import type { LibraryState } from '../library/state.js';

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
      consoleMode?: boolean;
      console?: ConsoleState;
    }
  | {
      ok: false;
      code: JoinErrorCode;
      error: string;
    };

export type BasicAckResponse = { ok: true } | { ok: false; error: string };

export interface ControllerAbilityStatePayload {
  slot: 'main' | 's1' | 's2' | 's3' | 's4';
  state: 'ready' | 'cooldown' | 'charging' | 'locked' | 'disabled' | 'held';
  cooldownMs?: number;
  remainingMs?: number;
  pct?: number;
  glyph?: string;
  label?: string;
}

export interface RtcIceCandidateInit {
  candidate: string;
  sdpMid?: string | null;
  sdpMLineIndex?: number | null;
}

export interface ServerToClientEvents {
  'room:updated': (room: RoomPublicState) => void;
  'game:state': (snapshot: GameSnapshot) => void;
  'controller:ability-state': (payload: ControllerAbilityStatePayload) => void;
  /** To one player's socket only; never broadcast. */
  'controller:haptic': (payload: { cues: HapticCue[] }) => void;
  'player:phase': (payload: {
    roomCode: string;
    phase: RoomPhase;
    player?: PlayerPublicState;
  }) => void;
  /** Lightweight match clock so phone HUDs can show the round timer. */
  'game:clock': (payload: {
    roomCode: string;
    timeLeftMs: number;
    suddenDeath: boolean;
    scoreLimit: number;
  }) => void;
  'room:closed': (payload: { roomCode: string; reason: string }) => void;
  /** To everyone in the room the library game runs in; phones switch to the pad while it runs. */
  'library:state': (state: LibraryState) => void;
  'player:ping_report': (payload: { playerId: string; rttMs: number }) => void;
  'rtc:answer': (payload: { sdp: string; type: 'answer' }) => void;
  'rtc:ice': (payload: { candidate: RtcIceCandidateInit | null }) => void;
  /** The offer arrived before the socket's player seat was bound (join in flight). */
  'rtc:offer_failed': (payload: { reason: 'not_ready' | 'error' }) => void;
  /** A newer host screen reclaimed the room; this host no longer owns it. */
  'host:evicted': (payload: { roomCode: string; reason: string }) => void;
  /** A phone tapped VOTE REMATCH after a match; the host sees how many want another. */
  'rematch:vote': (payload: {
    roomCode: string;
    playerId: string;
    playerName: string;
    votes: number;
    needed: number;
  }) => void;
  'motion:state': (payload: {
    roomCode: string;
    playerId: string;
    seq: number;
    timestamp: number;
    latencyMs: number;
    orientation: { x: number; y: number; z: number; w: number };
    rawOrientation: { alpha: number; beta: number; gamma: number };
    angularVelocity: { x: number; y: number; z: number };
    acceleration: { x: number; y: number; z: number };
    gesture: 'none' | 'slash-left' | 'slash-right' | 'slash-up' | 'slash-down' | 'thrust' | 'guard';
  }) => void;
}

export type PlayerActionKind =
  | 'fire'
  | 'dash'
  | 'grenade'
  | 'melee'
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

export type ConsoleNavDirection = 'left' | 'right' | 'up' | 'down' | 'confirm' | 'back';

export type PlayerSlotActionKind =
  | 'claim'
  | 'bench'
  | 'ready'
  | 'swap'
  | 'add_bot_slot'
  | 'remove_slot';

export interface ClientToServerEvents {
  'host:create_room': (
    payload: {
      preferredIp?: string;
      gameId?: GameId;
      protocol?: TransportProtocol;
      consoleMode?: boolean;
    },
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
  'host:set_protocol': (
    payload: { roomCode: string; hostToken: string; protocol: TransportProtocol },
    callback: (res: HostActionResponse) => void
  ) => void;
  'host:select_game': (
    payload: { roomCode: string; hostToken: string; gameId: GameId; allowBench?: boolean },
    callback: (res: HostActionResponse) => void
  ) => void;
  'console:navigate': (
    payload: { roomCode: string; dir: ConsoleNavDirection },
    callback?: (res: HostActionResponse) => void
  ) => void;
  'console:set_screen': (
    payload: {
      roomCode: string;
      screen?: ConsoleScreen;
      category?: ConsoleCategory;
      focusedGameId?: GameId;
    },
    callback?: (res: HostActionResponse) => void
  ) => void;
  'console:stage_game': (
    payload: { roomCode: string; gameId: GameId },
    callback?: (res: HostActionResponse) => void
  ) => void;
  'console:launch_game': (
    payload: { roomCode: string; gameId?: GameId; skipSplash?: boolean },
    callback?: (res: HostActionResponse) => void
  ) => void;
  'console:quick_menu': (
    payload: { roomCode: string; open: boolean },
    callback?: (res: HostActionResponse) => void
  ) => void;
  'console:return_home': (
    payload: { roomCode: string; targetScreen?: ConsoleScreen },
    callback?: (res: HostActionResponse) => void
  ) => void;
  'console:rematch': (
    payload: { roomCode: string },
    callback?: (res: HostActionResponse) => void
  ) => void;
  'console:set_policy': (
    payload: { roomCode: string; remotePolicy: RemotePolicy },
    callback?: (res: HostActionResponse) => void
  ) => void;
  'console:transfer_leader': (
    payload: { roomCode: string; targetPlayerId: string },
    callback?: (res: HostActionResponse) => void
  ) => void;
  'player:slot_action': (
    payload: {
      roomCode: string;
      action: PlayerSlotActionKind;
      targetSlotIndex?: number;
      targetPlayerId?: string;
    },
    callback?: (res: HostActionResponse) => void
  ) => void;
  'player:update_mapping': (
    payload: { roomCode: string; gameId: GameId; presetName: string; summary: string },
    callback?: (res: BasicAckResponse) => void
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
  /** Host computer only. Paths and arguments come from the host's games/local.json, never from here. */
  'host:library_launch': (
    payload: { roomCode: string; hostToken: string; libraryId: string },
    callback: (res: BasicAckResponse) => void
  ) => void;
  'host:library_stop': (
    payload: { roomCode: string; hostToken: string },
    callback: (res: BasicAckResponse) => void
  ) => void;
  /** Launchable games and whether this host screen may launch them; never local paths. */
  'host:library_list': (
    payload: { roomCode: string; hostToken: string },
    callback: (
      res:
        | { ok: true; localHost: boolean; games: { id: string; name: string; installed: boolean }[] }
        | { ok: false; error: string }
    ) => void
  ) => void;
  'player:join': (
    payload: {
      roomCode: string;
      name: string;
      reconnectToken?: string;
      /** The phone's current counters, so a reconnect resumes without a seq race. */
      inputSeq?: number;
      actionSeq?: number;
    },
    callback: (res: PlayerJoinResponse) => void
  ) => void;
  'player:input': (payload: {
    roomCode: string;
    dx: number;
    dy: number;
    seq: number;
    sentAt?: number;
    aimX?: number;
    aimY?: number;
  }) => void;
  'player:action': (payload: {
    roomCode: string;
    action: PlayerActionKind;
    seq: number;
  }) => void;
  'player:taunt': (payload: { roomCode: string; code: TauntCode }) => void;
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
  'player:leave': (
    payload: { roomCode: string },
    callback?: (res: BasicAckResponse) => void
  ) => void;
  'player:ping_report': (payload: { roomCode: string; rttMs: number }) => void;
  'player:motion': (payload: {
    roomCode: string;
    seq: number;
    timestamp: number;
    latencyMs: number;
    orientation: { x: number; y: number; z: number; w: number };
    rawOrientation: { alpha: number; beta: number; gamma: number };
    angularVelocity: { x: number; y: number; z: number };
    acceleration: { x: number; y: number; z: number };
    gesture: 'none' | 'slash-left' | 'slash-right' | 'slash-up' | 'slash-down' | 'thrust' | 'guard';
  }) => void;
  'player:vote_rematch': (
    payload: { roomCode: string },
    callback?: (res: { ok: boolean; votes?: number; needed?: number; error?: string }) => void
  ) => void;
  'rtc:offer': (payload: { roomCode: string; sdp: string; type: 'offer' }) => void;
  'rtc:ice': (payload: { roomCode: string; candidate: RtcIceCandidateInit | null }) => void;
}
