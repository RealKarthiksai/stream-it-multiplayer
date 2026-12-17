
export const MAX_PLAYERS = 16;
export const ROOM_CODE_LENGTH = 6;
export const ROOM_CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';

export type GameId =
  | 'duel-1v1'
  | 'quad-clash'
  | 'octo-scramble'
  | 'mega-arena'
  | 'pulse-sumo'
  | 'jetpack-rumble'
  | 'sword-duel';

/** The simulation family a game runs on: one engine per kind. */
export type ModeKind = 'arena' | 'sumo' | 'jetpack' | 'sword';
export type SwordGesture = 'none' | 'slash-left' | 'slash-right' | 'slash-up' | 'slash-down' | 'thrust' | 'guard';
export interface NormalizedQuaternion { x: number; y: number; z: number; w: number; }
export interface RawOrientation { alpha: number; beta: number; gamma: number; }
export interface Vector3 { x: number; y: number; z: number; }
export interface AngularVelocity { x: number; y: number; z: number; }
export interface Acceleration { x: number; y: number; z: number; }
export interface MotionPacket {
  seq: number;
  timestamp: number;
  latencyMs: number;
  orientation: NormalizedQuaternion;
  rawOrientation: RawOrientation;
  angularVelocity: Vector3;
  acceleration: Vector3;
  gesture: SwordGesture;
}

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
export type ControllerProfile = 'arena-shooter' | 'pro-gamepad' | 'motion-sword';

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
  /** Original key art served from /art/. */
  coverPath?: string;
  howToPlay?: readonly string[];
  category: 'big-tier' | 'classic-arena';
  consoleCategory: 'party' | 'action' | 'arcade';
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
    modeKind: 'arena',
    controllerProfile: 'arena-shooter',
    tickRate: 35,
    coverPath: '/art/duel-1v1.jpg',
    howToPlay: [
      'Push the stick to steer — you aim wherever you move.',
      'A fires a laser that ricochets twice, B dash-dodges through it.',
      'First to 5 hits wins. Bank shots off the centre gate.',
    ],
    category: 'classic-arena',
    consoleCategory: 'arcade',
  },
  {
    id: 'quad-clash',
    name: 'Quad Clash',
    tagline: 'Tactical laser tag across cover pillars. 3 HP, rapid shots & dash.',
    badge: 'LASER TAG • 4 PLAYERS',
    maxPlayers: 4,
    accentColor: '#FF8A2B',
    arenaLabel: 'QUAD CLASH // LASER TAG',
    modeKind: 'arena',
    controllerProfile: 'arena-shooter',
    tickRate: 35,
    coverPath: '/art/quad-clash.jpg',
    howToPlay: [
      'Grab cover behind the pillars, then peek and fire.',
      '3 HP, 6 shots that recharge, and a dash to break a duel.',
      'First to 8 knockouts takes the room.',
    ],
    category: 'classic-arena',
    consoleCategory: 'action',
  },
  {
    id: 'octo-scramble',
    name: 'Octo Scramble',
    tagline: 'Rebounding plasma discs & speed dashes for 8 players. First to 10.',
    badge: 'DISC BRAWL • 8 PLAYERS',
    maxPlayers: 8,
    accentColor: '#1C1C1C',
    arenaLabel: 'OCTO SCRAMBLE // DISC BRAWL',
    modeKind: 'arena',
    controllerProfile: 'arena-shooter',
    tickRate: 35,
    coverPath: '/art/octo-scramble.jpg',
    howToPlay: [
      'Discs bounce twice, so angle your body, not just the stick.',
      'Dash through a disc to force a ricochet duel.',
      'First to 10 knockouts wins the scramble.',
    ],
    category: 'classic-arena',
    consoleCategory: 'arcade',
  },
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
    coverPath: '/art/mega-arena.jpg',
    howToPlay: [
      '16 players, 2 HP each, no ricochets: pure aim duels.',
      'Dash-slams shove rivals, and the ring shrinks and burns.',
      'First to 12 knockouts, or be the last body standing.',
    ],
    category: 'classic-arena',
    consoleCategory: 'arcade',
  },
  {
    id: 'pulse-sumo',
    name: 'Pulse Sumo',
    tagline: 'No guns. Shove rivals into the shrinking ring. Power-ups, combos, sudden death.',
    badge: 'RING SUMO • 8 PLAYERS',
    maxPlayers: 8,
    accentColor: '#3CE582',
    arenaLabel: 'PULSE SUMO // BURN RING',
    modeKind: 'sumo',
    controllerProfile: 'arena-shooter',
    tickRate: 35,
    coverPath: '/art/pulse-sumo.jpg',
    howToPlay: [
      'No guns: A sends a shockwave, B slam-dashes into rivals.',
      'Grab MEGA, TURBO and SHIELD drops; chain shoves for combos.',
      'The ring shrinks and burns. 3 lives, first to 10 ring-outs.',
    ],
    category: 'classic-arena',
    consoleCategory: 'party',
  },
  {
    id: 'jetpack-rumble',
    name: 'Jetpack Rumble',
    tagline:
      'Side-view jetpack duel: fly, aim 360°, eight guns, buff drops and a 3-minute clock.',
    badge: 'JET DUEL • 8 PLAYERS',
    maxPlayers: 8,
    accentColor: '#FF8A2B',
    arenaLabel: 'JETPACK RUMBLE // SKY ARENA',
    modeKind: 'jetpack',
    controllerProfile: 'arena-shooter',
    tickRate: 35,
    coverPath: '/art/jetpack-rumble.jpg',
    howToPlay: [
      'Left thumb runs and flies; the right stick aims 360° and keeps firing while held.',
      'Walk into crates for SMG, shotgun, bank-shot pistol, sniper, rocket, katana or minigun; grab SHIELD, RAPID, DAMAGE and NANO drops.',
      'First to 12 knockouts, or lead when 3:00 hits zero. A tie goes to sudden death — next KO wins.',
    ],
    category: 'big-tier',
    consoleCategory: 'action',
  },
  {
    id: 'sword-duel',
    name: 'Sword Duel',
    tagline: 'Motion sword duel: slash and thrust with your phone. First to 3 wins.',
    badge: 'SWORD DUEL • 2 PLAYERS',
    maxPlayers: 2,
    accentColor: '#F2C94C',
    arenaLabel: 'SWORD DUEL // MOTION',
    modeKind: 'sword',
    controllerProfile: 'motion-sword',
    tickRate: 60,
    howToPlay: [
      'Hold your phone like a sword. Twist and swing to slash left, right, up, down or thrust.',
      'Guard to block. First to 3 hits wins the duel.',
    ],
    category: 'big-tier',
    consoleCategory: 'action',
  },
];

export const DEFAULT_GAME_ID: GameId = 'mega-arena';

export function getGameDefinition(gameId?: string | null): GameDefinition {
  return (
    GAME_CATALOG.find((g) => g.id === gameId) ??
    GAME_CATALOG.find((g) => g.id === DEFAULT_GAME_ID) ??
    GAME_CATALOG[GAME_CATALOG.length - 1]!
  );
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
  /** Pulse Sumo party state (0 / absent in shooter cartridges). */
  shieldCharges?: number;
  megaMs?: number;
  turboMs?: number;
  comboStreak?: number;
  /** Jetpack Rumble state (absent in every other cartridge). */
  jetFuel?: number;
  maxJetFuel?: number;
  jetting?: boolean;
  fireCooldownMs?: number;
  meleeCooldownMs?: number;
  weapon?: JetpackWeaponId;
  /** Pickup buffs: absorb bar, rapid fire timer and overcharge timer. */
  shieldHp?: number;
  rapidMs?: number;
  damageBoostMs?: number;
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
  /** Jetpack Rumble publishes bullets and grenades; other cartridges send none. */
  kind?: 'bullet' | 'grenade';
}

export interface ShockwavePublicState {
  id: string;
  ownerId: string;
  colorHex: string;
  x: number;
  y: number;
  radius: number;
  maxRadius: number;
}

export type SumoPowerUpKind = 'mega' | 'turbo' | 'shield';

/** Jetpack Rumble crate drops. */
export type JetpackPowerUpKind = 'overshield' | 'rapid' | 'overcharge' | 'nano';

export type TauntCode = 'hype' | 'gg' | 'oops';

export interface PowerUpPublicState {
  id: string;
  kind: SumoPowerUpKind | JetpackPowerUpKind;
  x: number;
  y: number;
  ttlMs: number;
}

export interface TauntPublicState {
  id: string;
  playerId: string;
  colorHex: string;
  code: TauntCode;
  ageMs: number;
}

/** Mini-Militia-style gun loadout for the side-view cartridge. */
export type JetpackWeaponId =
  | 'assault'
  | 'smg'
  | 'shotgun'
  | 'ricochet'
  | 'sniper'
  | 'rocket'
  | 'katana'
  | 'minigun';

/** A floating weapon crate the host draws and a player swaps guns with. */
export interface WeaponCratePublicState {
  id: string;
  weapon: JetpackWeaponId;
  colorHex: string;
  x: number;
  y: number;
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
  /** Sumo cartridges publish their un-aimed shock pulses here; shooters send none. */
  shockwaves?: ShockwavePublicState[];
  powerUps?: PowerUpPublicState[];
  taunts?: TauntPublicState[];
  /** Jetpack Rumble gun crates; other cartridges send none. */
  weaponCrates?: WeaponCratePublicState[];
  suddenDeath?: boolean;
  timeLeftMs?: number;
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
  | 'DUPLICATE_NAME'
  /** Sent by the per-socket rate limiter (createSafeOn), not by the join logic. */
  | 'RATE_LIMITED';


