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
  // Library games remap in games/<id>/mapping.json; the phone passes buttons through unchanged.
  'pro-gamepad': {
    slots: [],
    actions: [],
    presets: [
      {
        id: 'passthrough',
        name: 'Gamepad',
        description: 'Buttons go to the game as A, B, X, Y and START',
        bindings: {},
        stickDeadzone: 0.12,
        autoFireHold: false,
        leftHanded: false,
      },
    ],
  },
  // Motion-controlled sword duel: no pad buttons, gestures from phone sensors.
  'motion-sword': {
    slots: [],
    actions: [],
    presets: [
      {
        id: 'motion-default',
        name: 'Motion Sword',
        description: 'Phone motion controls: swing to attack, tilt to guard',
        bindings: {},
        stickDeadzone: 0,
        autoFireHold: false,
        leftHanded: false,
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
    PROFILE_SPECS[profile].presets.find((candidate) => candidate.id === presetId) ??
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
    bindings: { ...config.bindings, [slotA]: valB, [slotB]: valA },
  };
}

export function getActionDisplay(
  profile: ControllerProfile,
  action: string
): { label: string; short: string } {
  const found = PROFILE_SPECS[profile].actions.find((candidate) => candidate.action === action);
  return found
    ? { label: found.label, short: found.short }
    : { label: action.toUpperCase(), short: action.slice(0, 4).toUpperCase() };
}

export function formatMappingSummary(config: ControllerMappingConfig): string {
  const spec = PROFILE_SPECS[config.profile];
  const prefix = config.leftHanded ? 'LH • ' : '';
  const preview = spec.slots
    .slice(0, 3)
    .map((slot) => {
      const action = config.bindings[slot.slotId] ?? slot.defaultAction;
      return `${slot.badge}:${getActionDisplay(config.profile, action).short}`;
    })
    .join(' ');
  return `${prefix}${preview}`;
}
