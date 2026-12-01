import type { CrowdModifierId, KombatFighterId, RaidClassId } from '../game/rosters.js';

export const MAX_PLAYERS = 16;
export const ROOM_CODE_LENGTH = 6;
export const ROOM_CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';

export type GameId =
  | 'hyper-blitz'
  | 'vice-table'
  | 'syndicate-mole'
  | 'vice-kombat'
  | 'rooftop-smash'
  | 'syndicate-raid'
  | 'pc-gamepad'
  | 'duel-1v1'
  | 'quad-clash'
  | 'octo-scramble'
  | 'mega-arena';

export type ModeKind =
  | 'arena'
  | 'kombat'
  | 'smash'
  | 'raid'
  | 'gamepad'
  | 'blitz'
  | 'table'
  | 'mole';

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

export type ControllerProfile =
  | 'arena-shooter'
  | 'kombat-fighter'
  | 'smash-brawler'
  | 'boss-raid'
  | 'pro-gamepad'
  | 'blitz-pad'
  | 'table-pad'
  | 'mole-pad';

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
    id: 'hyper-blitz',
    name: 'Hyper Blitz',
    tagline:
      '16P WarioWare-style 6s microgame gauntlet: Quick-Draw standoff, Vault Mash, Cross-Phone Bomb Defusal, Sniper Red-Light & Color Traps.',
    badge: 'PARTY CHAOS • 16P',
    maxPlayers: 16,
    accentColor: '#F5C542',
    arenaLabel: 'HYPER BLITZ // 6S MICROGAMES',
    modeKind: 'blitz',
    controllerProfile: 'blitz-pad',
    tickRate: 35,
    category: 'big-tier',
    consoleCategory: 'party',
  },
  {
    id: 'vice-table',
    name: 'Vice Table',
    tagline:
      'High-stakes Syndicate Bluff & Coup showdown for 2-12P: hold-to-peek secret cards on your phone, lie for huge payouts, or call a bluff.',
    badge: 'BLUFF CASINO • 12P',
    maxPlayers: 12,
    accentColor: '#57CC5A',
    arenaLabel: 'VICE TABLE // SYNDICATE BLUFF',
    modeKind: 'table',
    controllerProfile: 'table-pad',
    tickRate: 35,
    category: 'big-tier',
    consoleCategory: 'party',
  },
  {
    id: 'syndicate-mole',
    name: 'Syndicate Mole',
    tagline:
      'Social deduction heist (4-16P): Crew runs tactile phone tasks while secret Moles sabotage lights, strike targets, and lie in live ballots.',
    badge: 'SOCIAL DEDUCTION • 16P',
    maxPlayers: 16,
    accentColor: '#2EC4B6',
    arenaLabel: 'SYNDICATE MOLE // HEIST & BETRAYAL',
    modeKind: 'mole',
    controllerProfile: 'mole-pad',
    tickRate: 35,
    category: 'big-tier',
    consoleCategory: 'party',
  },
  {
    id: 'vice-kombat',
    name: 'Vice Kombat',
    tagline:
      '60Hz 2.5D fighter: 4 unique fighters, directional specials, parries, Overdrive bursts & 8P King-of-the-Hill queue.',
    badge: '60HZ FIGHTER • 2-8P',
    maxPlayers: 8,
    accentColor: '#FF5C35',
    arenaLabel: 'VICE KOMBAT // 60HZ FIGHT',
    modeKind: 'kombat',
    controllerProfile: 'kombat-fighter',
    tickRate: 60,
    category: 'big-tier',
    consoleCategory: 'action',
  },
  {
    id: 'rooftop-smash',
    name: 'Rooftop Smash',
    tagline:
      '8-player platform brawler: knockback % damage, double jumps, directional recoveries, shields & blast zones.',
    badge: 'PLATFORM BRAWLER • 8P',
    maxPlayers: 8,
    accentColor: '#22D3EE',
    arenaLabel: 'ROOFTOP SMASH // 60HZ BRAWL',
    modeKind: 'smash',
    controllerProfile: 'smash-brawler',
    tickRate: 60,
    category: 'big-tier',
    consoleCategory: 'action',
  },
  {
    id: 'syndicate-raid',
    name: 'Syndicate Raid',
    tagline:
      'Co-op or 1v7 Boss Raid against El Patrón Mech-Titan! Pick Vanguard, Striker, Medic, Engineer—or hijack the Boss.',
    badge: 'BOSS RAID • 1-8P',
    maxPlayers: 8,
    accentColor: '#818CF8',
    arenaLabel: 'SYNDICATE RAID // BOSS FIGHT',
    modeKind: 'raid',
    controllerProfile: 'boss-raid',
    tickRate: 60,
    category: 'big-tier',
    consoleCategory: 'action',
  },
  {
    id: 'pc-gamepad',
    name: 'PC Gamepad Bridge',
    tagline:
      'Turn phones into virtual Xbox 360 / 6-button Fightsticks for MK1, Street Fighter 6, Tekken 8, Rocket League & Smash.',
    badge: 'PC BRIDGE • 8P',
    maxPlayers: 8,
    accentColor: '#10B981',
    arenaLabel: 'PC BRIDGE // VIRTUAL XBOX',
    modeKind: 'gamepad',
    controllerProfile: 'pro-gamepad',
    tickRate: 60,
    category: 'big-tier',
    consoleCategory: 'action',
  },
  {
    id: 'duel-1v1',
    name: 'Duel 1v1',
    tagline: 'Ricochet maze duel: 1-hit lasers with 2 wall bounces. First to 5 wins.',
    badge: 'RICOCHET 1V1 • 2P',
    maxPlayers: 2,
    accentColor: '#818CF8',
    arenaLabel: 'DUEL 1V1 // RICOCHET',
    modeKind: 'arena',
    controllerProfile: 'arena-shooter',
    tickRate: 35,
    category: 'classic-arena',
    consoleCategory: 'arcade',
  },
  {
    id: 'quad-clash',
    name: 'Quad Clash',
    tagline: 'Tactical laser tag across cover pillars. 3 HP, rapid shots & dash.',
    badge: 'SQUAD LASER • 4P',
    maxPlayers: 4,
    accentColor: '#22D3EE',
    arenaLabel: 'QUAD CLASH // LASER TAG',
    modeKind: 'arena',
    controllerProfile: 'arena-shooter',
    tickRate: 35,
    category: 'classic-arena',
    consoleCategory: 'arcade',
  },
  {
    id: 'octo-scramble',
    name: 'Octo Scramble',
    tagline: 'Rebounding plasma discs & speed dashes for 8 players. First to 10.',
    badge: 'DISC BRAWL • 8P',
    maxPlayers: 8,
    accentColor: '#10B981',
    arenaLabel: 'OCTO SCRAMBLE // DISC BRAWL',
    modeKind: 'arena',
    controllerProfile: 'arena-shooter',
    tickRate: 35,
    category: 'classic-arena',
    consoleCategory: 'arcade',
  },
  {
    id: 'mega-arena',
    name: 'Mega Arena',
    tagline: '16-player knockout blaster with dash knockback & shrinking plasma ring.',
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

export type FighterAnimState =
  | 'idle'
  | 'walk'
  | 'crouch'
  | 'jump'
  | 'attack_light'
  | 'attack_heavy'
  | 'attack_sweep'
  | 'special_neutral'
  | 'special_forward'
  | 'special_up'
  | 'special_down'
  | 'throw'
  | 'super'
  | 'block'
  | 'parry'
  | 'hitstun'
  | 'knockdown'
  | 'dizzy'
  | 'ko'
  | 'victory';

export interface KombatFighterState {
  playerId: string;
  name: string;
  fighterId: KombatFighterId;
  colorHex: string;
  x: number;
  y: number;
  vx: number;
  vy: number;
  facing: 1 | -1;
  hp: number;
  maxHp: number;
  meter: number; // 0..100
  roundsWon: number;
  anim: FighterAnimState;
  animFrame: number;
  blocking: boolean;
  comboHits: number;
  comboDamage: number;
  grounded: boolean;
  armorFrames: number;
  hitstunFrames: number;
  hitFlashFrames: number;
}

export interface KombatFxEvent {
  id: string;
  kind: 'hit' | 'heavy' | 'block' | 'parry' | 'super' | 'fatality' | 'crate';
  x: number;
  y: number;
  colorHex: string;
  label?: string;
}

export interface KombatSnapshotState {
  round: number;
  maxRounds: number;
  roundTimerSec: number;
  bannerText: string | null;
  hitstopFrames: number;
  activeModifier: CrowdModifierId | null;
  modifierTimerSec: number;
  fighters: KombatFighterState[];
  projectiles: Array<{
    id: string;
    ownerId: string;
    x: number;
    y: number;
    vx: number;
    radius: number;
    colorHex: string;
    kind: 'fireball' | 'blade' | 'kunai' | 'shockwave' | 'crate';
  }>;
  fx: KombatFxEvent[];
  finishHim: {
    active: boolean;
    winnerId: string | null;
    loserId: string | null;
    sequence: Array<'LEFT' | 'RIGHT' | 'UP' | 'DOWN' | 'FATAL'>;
    progress: number;
    remainingMs: number;
    executed: boolean;
  };
  queuePlayerIds: string[];
  crowdVotes: Record<CrowdModifierId, number>;
}

export interface SmashPlatform {
  x: number;
  y: number;
  w: number;
  h: number;
  passThrough: boolean;
}

export interface SmashFighterState {
  playerId: string;
  name: string;
  colorHex: string;
  x: number;
  y: number;
  vx: number;
  vy: number;
  facing: 1 | -1;
  damagePct: number;
  stocks: number;
  jumpsLeft: number;
  shieldHp: number;
  shielding: boolean;
  grounded: boolean;
  attackKind: 'none' | 'jab' | 'smash' | 'up_sp' | 'side_sp' | 'down_sp' | 'dodge';
  attackTimerMs: number;
  hitstunMs: number;
  invulnMs: number;
  koCount: number;
  weaponBuffMs: number;
  respawnMs: number;
}

export interface SmashPickup {
  id: string;
  kind: 'star' | 'bomb' | 'medkit' | 'bat';
  x: number;
  y: number;
}

export interface SmashSnapshotState {
  timeLeftSec: number;
  suddenDeath: boolean;
  blastMargin: number;
  platforms: SmashPlatform[];
  fighters: SmashFighterState[];
  pickups: SmashPickup[];
  fx: KombatFxEvent[];
}

export interface RaidHeroState {
  playerId: string;
  name: string;
  classId: RaidClassId;
  colorHex: string;
  x: number;
  y: number;
  vx: number;
  vy: number;
  angle: number;
  hp: number;
  maxHp: number;
  alive: boolean;
  downed: boolean;
  reviveProgress: number; // 0..100
  skillCooldownMs: number;
  skillMaxCooldownMs: number;
  dashCooldownMs: number;
  ultimateCharge: number; // 0..100
  shieldActiveMs: number;
  damageDealt: number;
  revives: number;
}

export interface RaidHazardZone {
  id: string;
  kind: 'mortar' | 'laser' | 'heal' | 'stasis';
  x: number;
  y: number;
  radius: number;
  angle?: number;
  length?: number;
  progress: number; // 0..1 before detonation / remaining ratio
  ownerId?: string;
}

export interface RaidDeployable {
  id: string;
  kind: 'turret' | 'pylon';
  ownerId: string;
  x: number;
  y: number;
  hp: number;
  maxHp: number;
  colorHex: string;
}

export interface RaidSnapshotState {
  waveTimeSec: number;
  boss: {
    name: string;
    controlledByPlayerId: string | null;
    x: number;
    y: number;
    angle: number;
    hp: number;
    maxHp: number;
    phase: 1 | 2 | 3;
    stagger: number; // 0..100
    staggeredMs: number;
    shielded: boolean;
    telegraphLabel: string | null;
  };
  heroes: RaidHeroState[];
  hazards: RaidHazardZone[];
  deployables: RaidDeployable[];
  projectiles: ProjectilePublicState[];
  fx: KombatFxEvent[];
}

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

export type GamepadBridgePlatform = 'win32' | 'linux' | 'darwin' | 'other';
export type GamepadBridgeBackend = 'vigembus' | 'uinput' | 'monitor-only';

export interface GamepadBridgeSnapshotState {
  driverStatus: 'ready' | 'monitor-only' | 'error';
  driverMessage: string;
  platform?: GamepadBridgePlatform;
  backend?: GamepadBridgeBackend;
  slots: GamepadSlotState[];
}

export type BlitzMiniKind =
  | 'quick-draw'
  | 'mash-race'
  | 'bomb-defuse'
  | 'red-light'
  | 'color-trap';

export type BlitzColorId = 'RED' | 'GOLD' | 'TEAL' | 'VIOLET';

export interface BlitzPlayerStanding {
  playerId: string;
  name: string;
  colorHex: string;
  score: number;
  roundProgress: number; // 0..100
  statusText: string;
  eliminated: boolean;
}

export interface BlitzSnapshotState {
  round: number;
  totalRounds: number;
  miniKind: BlitzMiniKind;
  phase: 'intro' | 'active' | 'reveal';
  timeLeftSec: number;
  promptBanner: string;
  subBanner: string;
  quickDrawGo: boolean;
  redLightState: 'green' | 'warning' | 'red';
  bombDecoderId: string | null;
  bombDecoderName: string | null;
  bombTargetColor: BlitzColorId | null;
  colorTrapWord: BlitzColorId;
  colorTrapInk: BlitzColorId;
  colorTrapAskInk: boolean;
  standings: BlitzPlayerStanding[];
}

export type TableCardRole = 'ASSASSIN' | 'BROKER' | 'ENFORCER' | 'HACKER';
export type TableClaimAction = 'income' | 'tax' | 'steal' | 'assassinate' | 'swap';

export interface TableSeatState {
  playerId: string;
  name: string;
  colorHex: string;
  cash: number;
  cardsLeft: number;
  alive: boolean;
  lastMove: string;
}

export interface TableSnapshotState {
  round: number;
  turnPlayerId: string | null;
  turnPlayerName: string | null;
  phase: 'action' | 'challenge' | 'resolved';
  timeLeftSec: number;
  potCash: number;
  bannerText: string;
  pendingClaim: {
    actorId: string;
    actorName: string;
    actionKind: TableClaimAction;
    claimedRole: TableCardRole | null;
    targetId: string | null;
    targetName: string | null;
  } | null;
  passedPlayerIds: string[];
  seats: TableSeatState[];
}

export interface MoleStation {
  id: string;
  label: string;
  x: number;
  y: number;
}

export interface MolePlayerPublic {
  playerId: string;
  name: string;
  colorHex: string;
  x: number;
  y: number;
  alive: boolean;
  tasksDone: number;
  hasVoted: boolean;
}

export interface MoleBodyMarker {
  playerId: string;
  name: string;
  colorHex: string;
  x: number;
  y: number;
}

export interface MoleSnapshotState {
  phase: 'roam' | 'meeting' | 'results';
  timeLeftSec: number;
  taskProgress: number;
  taskGoal: number;
  lightsOutMs: number;
  bannerText: string;
  stations: MoleStation[];
  bodies: MoleBodyMarker[];
  players: MolePlayerPublic[];
  votes: Record<string, number>;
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
  qrDataUrl: string | null;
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
  kombat?: KombatSnapshotState;
  smash?: SmashSnapshotState;
  raid?: RaidSnapshotState;
  gamepad?: GamepadBridgeSnapshotState;
  blitz?: BlitzSnapshotState;
  table?: TableSnapshotState;
  mole?: MoleSnapshotState;
}

export type JoinErrorCode =
  | 'ROOM_NOT_FOUND'
  | 'ROOM_FULL'
  | 'INVALID_INPUT'
  | 'DUPLICATE_NAME';
