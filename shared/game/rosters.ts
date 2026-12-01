export interface KombatFighterDef {
  id: 'vex' | 'kai' | 'titan' | 'nyx';
  name: string;
  title: string;
  archetype: string;
  primaryColor: string;
  accentColor: string;
  speed: number;
  weight: number;
  power: number;
  moves: {
    neutralSpecial: string;
    forwardSpecial: string;
    upSpecial: string;
    downSpecial: string;
    superName: string;
    fatalityName: string;
  };
}

export type KombatFighterId = KombatFighterDef['id'];

export const KOMBAT_FIGHTERS: readonly KombatFighterDef[] = [
  {
    id: 'vex',
    name: 'VEX',
    title: 'Crimson Enforcer',
    archetype: 'ALL-ROUNDER',
    primaryColor: '#E02835',
    accentColor: '#F5C542',
    speed: 1.0,
    weight: 1.0,
    power: 1.0,
    moves: {
      neutralSpecial: 'Hellfire Bolt',
      forwardSpecial: 'Shadow Rush',
      upSpecial: 'Rising Uppercut',
      downSpecial: 'Low Sweep Mine',
      superName: 'CRIMSON X-RAY',
      fatalityName: 'SOLAR EXECUTION',
    },
  },
  {
    id: 'kai',
    name: 'KAI',
    title: 'Cyber Ronin',
    archetype: 'KATANA ZONER',
    primaryColor: '#2EC4B6',
    accentColor: '#F5EFE0',
    speed: 1.08,
    weight: 0.94,
    power: 0.96,
    moves: {
      neutralSpecial: 'Blade Crescent',
      forwardSpecial: 'Iai Flash Cut',
      upSpecial: 'Dragon Cyclone',
      downSpecial: 'Parry Counter',
      superName: 'THOUSAND CUTS',
      fatalityName: 'ZENITH SEVER',
    },
  },
  {
    id: 'titan',
    name: 'TITAN',
    title: 'Iron Goliath',
    archetype: 'HEAVY GRAPPLER',
    primaryColor: '#FF9E44',
    accentColor: '#C81D25',
    speed: 0.86,
    weight: 1.24,
    power: 1.22,
    moves: {
      neutralSpecial: 'Seismic Shockwave',
      forwardSpecial: 'Armored Bull Charge',
      upSpecial: 'Skybreaker Slam',
      downSpecial: 'Crushing Command Grab',
      superName: 'EARTHSHATTER',
      fatalityName: 'ANNIHILATION SLAM',
    },
  },
  {
    id: 'nyx',
    name: 'NYX',
    title: 'Neon Phantom',
    archetype: 'TELEPORT RUSHDOWN',
    primaryColor: '#9D5CFF',
    accentColor: '#FF6B5A',
    speed: 1.18,
    weight: 0.86,
    power: 0.92,
    moves: {
      neutralSpecial: 'Twin Plasma Kunai',
      forwardSpecial: 'Phase Behind Strike',
      upSpecial: 'Phantom Dive',
      downSpecial: 'Shadow Slide',
      superName: 'VOID BARRAGE',
      fatalityName: 'PHANTOM ECLIPSE',
    },
  },
] as const;

export function getKombatFighter(id?: string | null): KombatFighterDef {
  return KOMBAT_FIGHTERS.find((f) => f.id === id) ?? KOMBAT_FIGHTERS[0]!;
}

export interface RaidClassDef {
  id: 'vanguard' | 'striker' | 'medic' | 'engineer' | 'boss';
  name: string;
  roleLabel: string;
  color: string;
  maxHp: number;
  speed: number;
  primaryLabel: string;
  skillLabel: string;
  ultimateLabel: string;
  description: string;
}

export type RaidClassId = RaidClassDef['id'];

export const RAID_CLASSES: readonly RaidClassDef[] = [
  {
    id: 'vanguard',
    name: 'VANGUARD',
    roleLabel: 'SHIELD TANK',
    color: '#F5C542',
    maxHp: 180,
    speed: 285,
    primaryLabel: 'HEAVY BATON',
    skillLabel: 'AEGIS WALL',
    ultimateLabel: 'SHOCK SLAM',
    description: 'High armor & directional barrier that blocks boss laser beams.',
  },
  {
    id: 'striker',
    name: 'STRIKER',
    roleLabel: 'BLADE DPS',
    color: '#E02835',
    maxHp: 115,
    speed: 355,
    primaryLabel: 'DUAL SLASH',
    skillLabel: 'CRIT LUNGE',
    ultimateLabel: 'BLADE STORM',
    description: 'High-speed melee bursts & stagger damage on weak spots.',
  },
  {
    id: 'medic',
    name: 'MEDIC',
    roleLabel: 'FIELD SUPPORT',
    color: '#57CC5A',
    maxHp: 120,
    speed: 325,
    primaryLabel: 'PULSE DART',
    skillLabel: 'HEAL BEACON',
    ultimateLabel: 'SURGE REVIVE',
    description: 'Drops squad healing rings & revives downed allies fast.',
  },
  {
    id: 'engineer',
    name: 'ENGINEER',
    roleLabel: 'TURRET TECH',
    color: '#2EC4B6',
    maxHp: 120,
    speed: 315,
    primaryLabel: 'ARC CARBINE',
    skillLabel: 'AUTO TURRET',
    ultimateLabel: 'STASIS MINE',
    description: 'Deploys automated firing turrets & boss-staggering traps.',
  },
  {
    id: 'boss',
    name: 'EL PATRÓN',
    roleLabel: 'RAID BOSS (1vALL)',
    color: '#FF6B5A',
    maxHp: 2200,
    speed: 225,
    primaryLabel: 'PLASMA SALVO',
    skillLabel: 'MORTAR RAIN',
    ultimateLabel: 'MEGA BEAM',
    description: 'Take control of the giant Mech-Titan and crush the squad!',
  },
] as const;

export function getRaidClass(id?: string | null): RaidClassDef {
  return RAID_CLASSES.find((c) => c.id === id) ?? RAID_CLASSES[1]!;
}

export interface CrowdModifierDef {
  id: 'double-meter' | 'low-gravity' | 'meteor-drop' | 'hyper-heal';
  label: string;
  description: string;
}

export const CROWD_MODIFIERS: readonly CrowdModifierDef[] = [
  { id: 'double-meter', label: '2X OVERDRIVE', description: 'Super meter charges twice as fast for 10s' },
  { id: 'low-gravity', label: 'MOON JUMP', description: 'Low gravity aerial combos for 10s' },
  { id: 'meteor-drop', label: 'STAGE HAZARD', description: 'Drops an explosive gold crate mid-stage' },
  { id: 'hyper-heal', label: 'SECOND WIND', description: 'Small adrenaline heal boost to trailing fighter' },
] as const;

export type CrowdModifierId = CrowdModifierDef['id'];
