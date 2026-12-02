
export const MAX_PLAYERS = 16;
export const ROOM_CODE_LENGTH = 6;
export const ROOM_CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';

export type GameId = 'mega-arena';

export type ModeKind = 'arena';

export type ConsoleScreen = 'library' | 'slots' | 'controls' | 'settings';
export type ConsoleCategory = 'all' | 'party' | 'action' | 'arcade';
export type RemotePolicy = 'leader' | 'open';

export interface ConsoleState {
  enabled: boolean;
  screen: ConsoleScreen;
  category: ConsoleCategory;
  focusedGameId: GameId;
  leaderPlayerId: string | null;
  remotePolicy: RemotePolicy;
  quickMenuOpen: boolean;
  paused: boolean;
  launchingGameId: GameId | null;
  bootStartedAt: number | null;
}

/** `pro-gamepad` drives an external library game: stick plus face buttons, sent as pad state. */
export type ControllerProfile = 'arena-shooter' | 'pro-gamepad';

export interface GameDefinition {
  id: GameId;
  name: string;
  tagline: string;
  badge: string;
  maxPlayers: number;
  accentColor: string;
  arenaLabel: string;
  modeKind: ModeKind;
  controllerProfile: ControllerProfile;
  tickRate: number;
  category: 'big-tier' | 'classic-arena';
  consoleCategory: 'party' | 'action' | 'arcade';
}

export const GAME_CATALOG: readonly GameDefinition[] = [
  {
    id: 'mega-arena',
    name: 'Mega Arena',
    tagline:
      '16-player knockout blaster: dash, ricochet, and a shrinking plasma ring. Last player standing wins the round.',
    badge: 'KNOCKOUT • 16P',
    maxPlayers: 16,
    accentColor: '#FF5C35',
    arenaLabel: 'MEGA ARENA // KNOCKOUT',
    modeKind: 'arena',
    controllerProfile: 'arena-shooter',
    tickRate: 35,
    category: 'classic-arena',
    consoleCategory: 'arcade',
  },
];

export const DEFAULT_GAME_ID: GameId = 'mega-arena';

export function getGameDefinition(gameId?: string | null): GameDefinition {
  return GAME_CATALOG.find((g) => g.id === gameId) ?? GAME_CATALOG[GAME_CATALOG.length - 1]!;
}

export const TICK_RATE = 35;
export const TICK_INTERVAL_MS = 1000 / TICK_RATE;
export const INPUT_STALE_MS = 350;

export const ARENA_WIDTH = 1200;
export const ARENA_HEIGHT = 720;
export const ARENA_PADDING = 36;
export const PLAYER_RADIUS = 22;
export const PLAYER_SPEED = 320;

export interface PlayerPaletteEntry {
  hex: string;
  name: string;
}

export const PLAYER_PALETTE: readonly PlayerPaletteEntry[] = [
  { hex: '#FF3B6B', name: 'Crimson Flare' },
  { hex: '#00C8F8', name: 'Electric Cyan' },
  { hex: '#FFC800', name: 'Solar Gold' },
  { hex: '#2CE06E', name: 'Neon Lime' },
  { hex: '#FF6E1A', name: 'Blaze Orange' },
  { hex: '#9D5CFF', name: 'Hyper Violet' },
  { hex: '#FF5AA8', name: 'Neon Magenta' },
  { hex: '#00DF9A', name: 'Mint Surge' },
  { hex: '#3B7CFF', name: 'Cobalt Pulse' },
  { hex: '#FFE14D', name: 'Lemon Spark' },
  { hex: '#FF4949', name: 'Ruby Laser' },
  { hex: '#1ED68E', name: 'Emerald Glow' },
  { hex: '#FF9A1F', name: 'Amber Rush' },
  { hex: '#B86BFF', name: 'Orchid Wave' },
  { hex: '#28D9C8', name: 'Aqua Mist' },
  { hex: '#FF689D', name: 'Coral Pop' },
] as const;

export type RoomPhase = 'lobby' | 'playing' | 'ended';
export type TransportProtocol = 'http' | 'https';

export interface NetworkInterfaceInfo {
  name: string;
  address: string;
  family: 'IPv4';
  internal: boolean;
  recommended: boolean;
  reason?: string;
}

export interface PlayerPublicState {
  id: string;
  slotIndex: number;
  activeSlotIndex: number | null;
  seated: boolean;
  ready: boolean;
  mappingPreset?: string;
  mappingSummary?: string;
  name: string;
  colorHex: string;
  colorName: string;
  x: number;
  y: number;
  vx: number;
  vy: number;
  angle: number;
  connected: boolean;
  isBot?: boolean;
  loadoutId?: string;
  score: number;
  deaths: number;
  hp: number;
  maxHp: number;
  alive: boolean;
  respawnMs: number;
  ammo: number;
  maxAmmo: number;
  dashCooldownMs: number;
  invulnMs: number;
  lastInputSeq: number;
  lastInputSentAt?: number;
}

export interface ProjectilePublicState {
  id: string;
  ownerId: string;
  colorHex: string;
  x: number;
  y: number;
  vx: number;
  vy: number;
  radius: number;
  bouncesLeft: number;
}

export interface ArenaObstacle {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface RoomPublicState {
  roomCode: string;
  gameId: GameId;
  gameName: string;
  modeKind: ModeKind;
  controllerProfile: ControllerProfile;
  tickRate: number;
  phase: RoomPhase;
  hostConnected: boolean;
  selectedHostIp: string | null;
  protocol: TransportProtocol;
  httpPort: number;
  httpsPort: number | null;
  trustUrl: string | null;
  joinUrl: string | null;
  /** Absent on per-tick combat updates, meaning "unchanged". */
  qrDataUrl?: string | null;
  maxPlayers: number;
  consoleMode: boolean;
  roomCapacity: number;
  console?: ConsoleState;
  players: PlayerPublicState[];
  connectedCount: number;
  tick: number;
}

export interface GameSnapshot {
  roomCode: string;
  gameId: GameId;
  gameName: string;
  modeKind: ModeKind;
  arenaLabel: string;
  phase: RoomPhase;
  paused?: boolean;
  console?: ConsoleState;
  tick: number;
  serverTime: number;
  scoreLimit: number;
  ringInset: number;
  winnerId: string | null;
  winnerName: string | null;
  arena: {
    width: number;
    height: number;
    padding: number;
    playerRadius: number;
    maxPlayers: number;
  };
  obstacles: ArenaObstacle[];
  projectiles: ProjectilePublicState[];
  players: PlayerPublicState[];
}

export type WeaponId = 'standard' | 'rapid' | 'heavy' | 'sniper';

export interface WeaponDef {
  id: WeaponId;
  name: string;
  fireCooldownMult: number;
  projectileSpeedMult: number;
  projectileRadiusMult: number;
  damage: number;
  ammoMult: number;
  bounces: number;
}

export type MapId = 'classic' | 'cross' | 'open';

export interface RoundResult {
  round: number;
  winnerId: string | null;
  winnerName: string | null;
}

export type GamepadBridgePlatform = 'win32' | 'linux' | 'darwin' | 'other';
export type GamepadBridgeBackend = 'vigembus' | 'uinput' | 'monitor-only';

export interface GamepadSlotState {
  slotIndex: number;
  playerId: string;
  name: string;
  colorHex: string;
  connected: boolean;
  lx: number;
  ly: number;
  rx: number;
  ry: number;
  buttons: Record<string, boolean>;
  lastInputAt: number;
}

export interface GamepadBridgeSnapshotState {
  driverStatus: 'ready' | 'monitor-only' | 'error';
  driverMessage: string;
  platform?: GamepadBridgePlatform;
  backend?: GamepadBridgeBackend;
  slots: GamepadSlotState[];
}

export type JoinErrorCode =
  | 'ROOM_NOT_FOUND'
  | 'ROOM_FULL'
  | 'INVALID_INPUT'
  | 'DUPLICATE_NAME';


