import { useCallback, useEffect, useState } from 'react';
import {
  setTactileAudioEnabled,
  setVibrationIntensity,
  type VibrationIntensity,
} from '../utils/tactile.js';

export type StickMode = 'fixed' | 'floating';

export interface MobileControlSettings {
  stickMode: StickMode;
  sensitivity: number;
  deadzone: number;
  buttonScale: number;
  leftHanded: boolean;
  vibration: VibrationIntensity;
  clickSound: boolean;
}

const STORAGE_KEY = 'pulse-arena:mobile-settings:v1';

export const DEFAULT_MOBILE_SETTINGS: MobileControlSettings = {
  stickMode: 'fixed',
  sensitivity: 1.0,
  deadzone: 0.08,
  buttonScale: 1.0,
  leftHanded: false,
  vibration: 'medium',
  clickSound: true,
};

function loadSettings(): MobileControlSettings {
  if (typeof window === 'undefined') return DEFAULT_MOBILE_SETTINGS;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return DEFAULT_MOBILE_SETTINGS;
    const parsed = JSON.parse(raw) as Partial<MobileControlSettings>;
    return {
      stickMode: parsed.stickMode === 'floating' ? 'floating' : 'fixed',
      sensitivity:
        typeof parsed.sensitivity === 'number' && parsed.sensitivity >= 0.7 && parsed.sensitivity <= 1.5
          ? parsed.sensitivity
          : DEFAULT_MOBILE_SETTINGS.sensitivity,
      deadzone:
        typeof parsed.deadzone === 'number' && parsed.deadzone >= 0.02 && parsed.deadzone <= 0.25
          ? parsed.deadzone
          : DEFAULT_MOBILE_SETTINGS.deadzone,
      buttonScale:
        typeof parsed.buttonScale === 'number' && parsed.buttonScale >= 0.85 && parsed.buttonScale <= 1.2
          ? parsed.buttonScale
          : DEFAULT_MOBILE_SETTINGS.buttonScale,
      leftHanded: Boolean(parsed.leftHanded),
      vibration:
        parsed.vibration === 'off' ||
        parsed.vibration === 'light' ||
        parsed.vibration === 'medium' ||
        parsed.vibration === 'strong'
          ? parsed.vibration
          : DEFAULT_MOBILE_SETTINGS.vibration,
      clickSound:
        typeof parsed.clickSound === 'boolean'
          ? parsed.clickSound
          : DEFAULT_MOBILE_SETTINGS.clickSound,
    };
  } catch {
    return DEFAULT_MOBILE_SETTINGS;
  }
}

export function useMobileSettings() {
  const [settings, setSettings] = useState<MobileControlSettings>(loadSettings);

  useEffect(() => {
    setVibrationIntensity(settings.vibration);
    setTactileAudioEnabled(settings.clickSound);
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
    } catch {
      // Ignore storage quota / private mode errors
    }
  }, [settings]);

  const updateSettings = useCallback((patch: Partial<MobileControlSettings>) => {
    setSettings((prev) => ({ ...prev, ...patch }));
  }, []);

  const resetSettings = useCallback(() => {
    setSettings(DEFAULT_MOBILE_SETTINGS);
  }, []);

  return { settings, updateSettings, resetSettings };
}
