export const MAX_PLAYERS = 16;
export const ROOM_CODE_LENGTH = 6;
export const ROOM_CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';

export type GameId = 'duel-1v1' | 'quad-clash' | 'octo-scramble' | 'mega-arena';

export interface GameDefinition {
  id: GameId;
  name: string;
  tagline: string;
  badge: string;
  maxPlayers: number;
  accentColor: string;
  arenaLabel: string;
}

export const GAME_CATALOG: readonly GameDefinition[] = [
  {
    id: 'duel-1v1',
    name: 'Duel 1v1',
    tagline: 'Ricochet maze duel: 1-hit lasers with 2 wall bounces. First to 5 wins.',
    badge: 'RICOCHET • 2 PLAYERS',
    maxPlayers: 2,
    accentColor: '#FF6400',
    arenaLabel: 'DUEL 1V1 // RICOCHET',
  },
  {
    id: 'quad-clash',
    name: 'Quad Clash',
    tagline: 'Tactical laser tag across cover pillars. 3 HP, rapid shots & dash.',
    badge: 'LASER TAG • 4 PLAYERS',
    maxPlayers: 4,
    accentColor: '#FF8A2B',
    arenaLabel: 'QUAD CLASH // LASER TAG',
  },
  {
    id: 'octo-scramble',
    name: 'Octo Scramble',
    tagline: 'Rebounding plasma discs & speed dashes for 8 players. First to 10.',
    badge: 'DISC BRAWL • 8 PLAYERS',
    maxPlayers: 8,
    accentColor: '#1C1C1C',
    arenaLabel: 'OCTO SCRAMBLE // DISC BRAWL',
  },
  {
    id: 'mega-arena',
    name: 'Mega Arena',
    tagline: '16-player knockout blaster with dash knockback & shrinking ring.',
    badge: 'KNOCKOUT • 16 PLAYERS',
    maxPlayers: 16,
    accentColor: '#FF6400',
    arenaLabel: 'MEGA ARENA // KNOCKOUT',
  },
] as const;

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
  name: string;
  colorHex: string;
  colorName: string;
  x: number;
  y: number;
  vx: number;
  vy: number;
  angle: number;
  connected: boolean;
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
  phase: RoomPhase;
  hostConnected: boolean;
  selectedHostIp: string | null;
  joinUrl: string | null;
  qrDataUrl: string | null;
  maxPlayers: number;
  players: PlayerPublicState[];
  connectedCount: number;
  tick: number;
}

export interface GameSnapshot {
  roomCode: string;
  gameId: GameId;
  gameName: string;
  arenaLabel: string;
  phase: RoomPhase;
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

export type JoinErrorCode =
  | 'ROOM_NOT_FOUND'
  | 'ROOM_FULL'
  | 'INVALID_INPUT'
  | 'DUPLICATE_NAME';
