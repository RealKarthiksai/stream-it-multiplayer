import type { ControllerProfile, GameId } from '../types/index.js';

export interface MappingButtonSlot {
  slotId: string;
  badge: string;
  defaultAction: string;
  label: string;
}

export interface MappingActionOption {
  action: string;
  label: string;
  short: string;
}

export interface MappingPreset {
  id: string;
  name: string;
  description: string;
  bindings: Record<string, string>;
  stickDeadzone?: number;
  invertY?: boolean;
  leftHanded?: boolean;
  autoFireHold?: boolean;
}

export interface ControllerMappingConfig {
  gameId: GameId;
  profile: ControllerProfile;
  presetId: string;
  presetName: string;
  bindings: Record<string, string>;
  stickDeadzone: number;
  invertY: boolean;
  leftHanded: boolean;
  autoFireHold: boolean;
}

interface ProfileMappingSpec {
  slots: readonly MappingButtonSlot[];
  actions: readonly MappingActionOption[];
  presets: readonly MappingPreset[];
}

const PROFILE_SPECS: Record<ControllerProfile, ProfileMappingSpec> = {
  'arena-shooter': {
    slots: [
      { slotId: 'primary', badge: 'A', defaultAction: 'fire', label: 'Primary Button' },
      { slotId: 'secondary', badge: 'B', defaultAction: 'dash', label: 'Secondary Button' },
    ],
    actions: [
      { action: 'fire', label: 'Fire Laser', short: 'FIRE' },
      { action: 'dash', label: 'Boost Dash', short: 'DASH' },
    ],
    presets: [
      {
        id: 'standard',
        name: 'Standard',
        description: 'A fires laser, B boosts dash',
        bindings: { primary: 'fire', secondary: 'dash' },
        stickDeadzone: 0.08,
        autoFireHold: true,
        leftHanded: false,
      },
      {
        id: 'tactical',
        name: 'Tactical Swap',
        description: 'A boosts dash, B fires laser',
        bindings: { primary: 'dash', secondary: 'fire' },
        stickDeadzone: 0.08,
        autoFireHold: true,
        leftHanded: false,
      },
      {
        id: 'southpaw',
        name: 'Left-Handed',
        description: 'Stick on right, triggers on left',
        bindings: { primary: 'fire', secondary: 'dash' },
        stickDeadzone: 0.1,
        autoFireHold: true,
        leftHanded: true,
      },
    ],
  },
  'kombat-fighter': {
    slots: [
      { slotId: 'btn_strike', badge: '1', defaultAction: 'attack', label: 'Slot 1 (Light)' },
      { slotId: 'btn_heavy', badge: '2', defaultAction: 'heavy', label: 'Slot 2 (Heavy)' },
      { slotId: 'btn_special', badge: '3', defaultAction: 'special', label: 'Slot 3 (Special)' },
      { slotId: 'btn_block', badge: '4', defaultAction: 'block', label: 'Slot 4 (Block)' },
      { slotId: 'btn_jump', badge: '5', defaultAction: 'jump', label: 'Slot 5 (Jump)' },
      { slotId: 'btn_throw', badge: '6', defaultAction: 'throw', label: 'Slot 6 (Throw)' },
    ],
    actions: [
      { action: 'attack', label: 'Strike / LP', short: 'STRK' },
      { action: 'heavy', label: 'Heavy / HP', short: 'HVY' },
      { action: 'special', label: 'Special', short: 'SPCL' },
      { action: 'block', label: 'Guard / Parry', short: 'BLK' },
      { action: 'jump', label: 'Jump', short: 'JMP' },
      { action: 'throw', label: 'Throw', short: 'THRW' },
      { action: 'super', label: 'Overdrive Super', short: 'OVR' },
    ],
    presets: [
      {
        id: 'standard',
        name: 'Modern Fighter',
        description: 'Balanced 4/6 button layout',
        bindings: {
          btn_strike: 'attack',
          btn_heavy: 'heavy',
          btn_special: 'special',
          btn_block: 'block',
          btn_jump: 'jump',
          btn_throw: 'throw',
        },
        stickDeadzone: 0.1,
      },
      {
        id: 'bumper-guard',
        name: 'Aggressive Guard',
        description: 'Swap Special and Block for rushdown',
        bindings: {
          btn_strike: 'attack',
          btn_heavy: 'heavy',
          btn_special: 'block',
          btn_block: 'special',
          btn_jump: 'jump',
          btn_throw: 'throw',
        },
        stickDeadzone: 0.08,
      },
      {
        id: 'southpaw',
        name: 'Left-Handed Stick',
        description: 'Mirror stick & fighter buttons',
        bindings: {
          btn_strike: 'attack',
          btn_heavy: 'heavy',
          btn_special: 'special',
          btn_block: 'block',
          btn_jump: 'jump',
          btn_throw: 'throw',
        },
        stickDeadzone: 0.1,
        leftHanded: true,
      },
    ],
  },
  'smash-brawler': {
    slots: [
      { slotId: 'btn_block', badge: 'SHD', defaultAction: 'block', label: 'Guard Slot' },
      { slotId: 'btn_jump', badge: 'JMP', defaultAction: 'jump', label: 'Jump Slot' },
      { slotId: 'btn_attack', badge: 'ATK', defaultAction: 'attack', label: 'Attack Slot' },
      { slotId: 'btn_heavy', badge: 'SMH', defaultAction: 'heavy', label: 'Smash Slot' },
      { slotId: 'btn_special', badge: 'SPC', defaultAction: 'special', label: 'Special Slot' },
      { slotId: 'btn_dash', badge: 'DDG', defaultAction: 'dash', label: 'Dodge Slot' },
    ],
    actions: [
      { action: 'block', label: 'Shield Guard', short: 'SHD' },
      { action: 'jump', label: 'Double Jump', short: 'JMP' },
      { action: 'attack', label: 'Jab / Air', short: 'ATK' },
      { action: 'heavy', label: 'Smash Launch', short: 'SMH' },
      { action: 'special', label: 'Recovery Special', short: 'SPC' },
      { action: 'dash', label: 'Air Dodge', short: 'DDG' },
    ],
    presets: [
      {
        id: 'standard',
        name: 'Smash Standard',
        description: 'Classic platform brawler deck',
        bindings: {
          btn_block: 'block',
          btn_jump: 'jump',
          btn_attack: 'attack',
          btn_heavy: 'heavy',
          btn_special: 'special',
          btn_dash: 'dash',
        },
        stickDeadzone: 0.09,
      },
      {
        id: 'thumb-jump',
        name: 'Thumb-Jump',
        description: 'Puts Jump right beside Attack',
        bindings: {
          btn_block: 'block',
          btn_jump: 'special',
          btn_attack: 'jump',
          btn_heavy: 'heavy',
          btn_special: 'attack',
          btn_dash: 'dash',
        },
        stickDeadzone: 0.09,
      },
      {
        id: 'southpaw',
        name: 'Left-Handed',
        description: 'Mirror stick & smash deck',
        bindings: {
          btn_block: 'block',
          btn_jump: 'jump',
          btn_attack: 'attack',
          btn_heavy: 'heavy',
          btn_special: 'special',
          btn_dash: 'dash',
        },
        stickDeadzone: 0.1,
        leftHanded: true,
      },
    ],
  },
  'boss-raid': {
    slots: [
      { slotId: 'btn_attack', badge: 'PRI', defaultAction: 'attack', label: 'Primary Slot' },
      { slotId: 'btn_special', badge: 'SKL', defaultAction: 'special', label: 'Skill Slot' },
      { slotId: 'btn_dash', badge: 'ROL', defaultAction: 'dash', label: 'Dodge Slot' },
      { slotId: 'btn_super', badge: 'ULT', defaultAction: 'super', label: 'Ultimate Slot' },
    ],
    actions: [
      { action: 'attack', label: 'Primary Strike', short: 'PRI' },
      { action: 'special', label: 'Role Skill', short: 'SKL' },
      { action: 'dash', label: 'Dodge Roll', short: 'ROL' },
      { action: 'super', label: 'Ultimate', short: 'ULT' },
    ],
    presets: [
      {
        id: 'standard',
        name: 'Raid Standard',
        description: 'Class primary, skill, dodge, ultimate',
        bindings: {
          btn_attack: 'attack',
          btn_special: 'special',
          btn_dash: 'dash',
          btn_super: 'super',
        },
        stickDeadzone: 0.09,
      },
      {
        id: 'rush-ult',
        name: 'Swap Skill / Dodge',
        description: 'Quick dodge on top row',
        bindings: {
          btn_attack: 'attack',
          btn_special: 'dash',
          btn_dash: 'special',
          btn_super: 'super',
        },
        stickDeadzone: 0.09,
      },
    ],
  },
  'pro-gamepad': {
    slots: [
      { slotId: 'A', badge: 'A', defaultAction: 'A', label: 'Face Bottom (A)' },
      { slotId: 'B', badge: 'B', defaultAction: 'B', label: 'Face Right (B)' },
      { slotId: 'X', badge: 'X', defaultAction: 'X', label: 'Face Left (X)' },
      { slotId: 'Y', badge: 'Y', defaultAction: 'Y', label: 'Face Top (Y)' },
      { slotId: 'LB', badge: 'LB', defaultAction: 'LB', label: 'Left Bumper' },
      { slotId: 'RB', badge: 'RB', defaultAction: 'RB', label: 'Right Bumper' },
      { slotId: 'LT', badge: 'LT', defaultAction: 'LT', label: 'Left Trigger' },
      { slotId: 'RT', badge: 'RT', defaultAction: 'RT', label: 'Right Trigger' },
    ],
    actions: [
      { action: 'A', label: 'Xbox A', short: 'A' },
      { action: 'B', label: 'Xbox B', short: 'B' },
      { action: 'X', label: 'Xbox X', short: 'X' },
      { action: 'Y', label: 'Xbox Y', short: 'Y' },
      { action: 'LB', label: 'Xbox LB', short: 'LB' },
      { action: 'RB', label: 'Xbox RB', short: 'RB' },
      { action: 'LT', label: 'Xbox LT', short: 'LT' },
      { action: 'RT', label: 'Xbox RT', short: 'RT' },
    ],
    presets: [
      {
        id: 'standard',
        name: 'Xbox 1:1',
        description: 'Direct Xbox 360 output',
        bindings: { A: 'A', B: 'B', X: 'X', Y: 'Y', LB: 'LB', RB: 'RB', LT: 'LT', RT: 'RT' },
        stickDeadzone: 0.08,
      },
      {
        id: 'fighter-modern',
        name: 'Fighter Modern',
        description: 'Swaps RB guard into face cluster',
        bindings: { A: 'A', B: 'RB', X: 'X', Y: 'Y', LB: 'LB', RB: 'B', LT: 'LT', RT: 'RT' },
        stickDeadzone: 0.08,
      },
      {
        id: 'flight-invert',
        name: 'Invert Y-Axis',
        description: 'Inverts vertical stick for racers/flight',
        bindings: { A: 'A', B: 'B', X: 'X', Y: 'Y', LB: 'LB', RB: 'RB', LT: 'LT', RT: 'RT' },
        stickDeadzone: 0.08,
        invertY: true,
      },
    ],
  },
  'blitz-pad': {
    slots: [],
    actions: [],
    presets: [
      {
        id: 'standard',
        name: 'Party Standard',
        description: 'Touch & shake triggers with audio click',
        bindings: {},
        stickDeadzone: 0.08,
      },
      {
        id: 'southpaw',
        name: 'Left-Handed Deck',
        description: 'Mirrors action pads horizontally',
        bindings: {},
        stickDeadzone: 0.08,
        leftHanded: true,
      },
    ],
  },
  'table-pad': {
    slots: [],
    actions: [],
    presets: [
      {
        id: 'standard',
        name: 'Hold-To-Peek',
        description: 'Touch & hold eye shield to inspect cards',
        bindings: {},
        stickDeadzone: 0.08,
      },
      {
        id: 'southpaw',
        name: 'Left-Handed Deck',
        description: 'Mirrors poker action row horizontally',
        bindings: {},
        stickDeadzone: 0.08,
        leftHanded: true,
      },
    ],
  },
  'mole-pad': {
    slots: [],
    actions: [],
    presets: [
      {
        id: 'standard',
        name: 'Agent Standard',
        description: 'Left stick movement, right action triggers',
        bindings: {},
        stickDeadzone: 0.09,
      },
      {
        id: 'southpaw',
        name: 'Left-Handed Agent',
        description: 'Right thumbstick, left action triggers',
        bindings: {},
        stickDeadzone: 0.09,
        leftHanded: true,
      },
    ],
  },
};

export function getProfileButtonSlots(profile: ControllerProfile): readonly MappingButtonSlot[] {
  return PROFILE_SPECS[profile].slots;
}

export function getProfileActionPool(profile: ControllerProfile): readonly MappingActionOption[] {
  return PROFILE_SPECS[profile].actions;
}

export function getProfilePresets(profile: ControllerProfile): readonly MappingPreset[] {
  return PROFILE_SPECS[profile].presets;
}

export function getDefaultMapping(gameId: GameId, profile: ControllerProfile): ControllerMappingConfig {
  const firstPreset = PROFILE_SPECS[profile].presets[0]!;
  return {
    gameId,
    profile,
    presetId: firstPreset.id,
    presetName: firstPreset.name,
    bindings: { ...firstPreset.bindings },
    stickDeadzone: firstPreset.stickDeadzone ?? 0.08,
    invertY: Boolean(firstPreset.invertY),
    leftHanded: Boolean(firstPreset.leftHanded),
    autoFireHold: firstPreset.autoFireHold ?? true,
  };
}

export function applyPresetToMapping(
  gameId: GameId,
  profile: ControllerProfile,
  presetId: string
): ControllerMappingConfig {
  const preset =
    PROFILE_SPECS[profile].presets.find((p) => p.id === presetId) ??
    PROFILE_SPECS[profile].presets[0]!;
  return {
    gameId,
    profile,
    presetId: preset.id,
    presetName: preset.name,
    bindings: { ...preset.bindings },
    stickDeadzone: preset.stickDeadzone ?? 0.08,
    invertY: Boolean(preset.invertY),
    leftHanded: Boolean(preset.leftHanded),
    autoFireHold: preset.autoFireHold ?? true,
  };
}

export function swapButtonSlots(
  config: ControllerMappingConfig,
  slotA: string,
  slotB: string
): ControllerMappingConfig {
  if (slotA === slotB) return config;
  const valA = config.bindings[slotA];
  const valB = config.bindings[slotB];
  if (!valA || !valB) return config;
  return {
    ...config,
    presetId: 'custom',
    presetName: 'Custom',
    bindings: {
      ...config.bindings,
      [slotA]: valB,
      [slotB]: valA,
    },
  };
}

export function getActionDisplay(
  profile: ControllerProfile,
  action: string
): { label: string; short: string } {
  const found = PROFILE_SPECS[profile].actions.find((a) => a.action === action);
  if (found) return { label: found.label, short: found.short };
  return { label: action.toUpperCase(), short: action.slice(0, 4).toUpperCase() };
}

export function formatMappingSummary(config: ControllerMappingConfig): string {
  const spec = PROFILE_SPECS[config.profile];
  const prefix = config.leftHanded ? 'LH • ' : '';
  if (spec.slots.length === 0) {
    return `${prefix}${config.presetName}`;
  }
  const preview = spec.slots
    .slice(0, 3)
    .map((slot) => {
      const action = config.bindings[slot.slotId] ?? slot.defaultAction;
      return `${slot.badge}:${getActionDisplay(config.profile, action).short}`;
    })
    .join(' ');
  return `${prefix}${preview}`;
}
