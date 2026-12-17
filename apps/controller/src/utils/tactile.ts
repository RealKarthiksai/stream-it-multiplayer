import type { ControllerProfile } from '../../../../shared/types/index.js';

export type HapticStrength = 'light' | 'medium' | 'heavy';
export type VibrationIntensity = 'off' | 'light' | 'medium' | 'strong';

const HAPTIC_LABEL_ID = 'pulse-ios-haptic-label';
const HAPTIC_INPUT_ID = 'pulse-ios-haptic-switch';

let audioCtx: AudioContext | null = null;
let audioClickEnabled = true;
let hapticsEnabled = true;
let vibrationIntensity: VibrationIntensity = 'medium';
/** Result of the last `navigator.vibrate` call; false means the OS refused it. */
let lastVibrateAccepted: boolean | null = null;
/** True once the audio micro-click carries the feedback instead of the motor. */
let audioFallbackActive = false;

export interface HapticStatus {
  vibrateSupported: boolean;
  lastVibrateAccepted: boolean | null;
  isIos: boolean;
  audioFallbackActive: boolean;
}

function isVibrateSupported(): boolean {
  return typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function';
}

function detectIos(): boolean {
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent ?? '';
  if (/iPad|iPhone|iPod/.test(ua)) return true;
  // iPadOS reports a desktop user agent but keeps multi-touch.
  return navigator.platform === 'MacIntel' && (navigator.maxTouchPoints ?? 0) > 1;
}

/**
 * The single place that touches `navigator.vibrate`. It records whether the browser accepted
 * the pattern, because `false` means the OS silenced it (iOS, muted vibration, battery saver).
 * The audio click then takes over as the fallback cue.
 */
function vibrate(pattern: number | number[]): boolean {
  if (!isVibrateSupported()) {
    lastVibrateAccepted = null;
    audioFallbackActive = true;
    return false;
  }
  try {
    const accepted = navigator.vibrate(pattern);
    lastVibrateAccepted = accepted === true;
    if (accepted !== true) audioFallbackActive = true;
    return accepted === true;
  } catch {
    lastVibrateAccepted = false;
    audioFallbackActive = true;
    return false;
  }
}

export function getHapticStatus(): HapticStatus {
  return {
    vibrateSupported: isVibrateSupported(),
    lastVibrateAccepted,
    isIos: detectIos(),
    audioFallbackActive,
  };
}

const INTENSITY_SCALE: Record<VibrationIntensity, number> = {
  off: 0,
  light: 0.6,
  medium: 1,
  strong: 1.45,
};

export function setVibrationIntensity(level: VibrationIntensity): void {
  vibrationIntensity = level;
  setHapticsEnabled(level !== 'off');
}

export function getVibrationIntensity(): VibrationIntensity {
  return vibrationIntensity;
}

const GAME_ACTION_PATTERNS: Partial<Record<ControllerProfile, Record<string, readonly number[]>>> = {
  'arena-shooter': {
    fire: [11],
    dash: [14, 16, 10],
  },
};

function scalePattern(pattern: readonly number[]): number[] {
  const scale = INTENSITY_SCALE[vibrationIntensity];
  if (scale <= 0) return [];
  return pattern.map((ms, idx) =>
    idx % 2 === 0 ? Math.max(4, Math.round(ms * scale)) : ms
  );
}

export function triggerGameHaptic(profile: ControllerProfile, action: string): void {
  const raw = GAME_ACTION_PATTERNS[profile]?.[action];
  if (!raw) {
    triggerTactile('medium');
    return;
  }
  const scaled = scalePattern(raw);
  if (scaled.length > 0) {
    triggerHapticPattern(scaled);
  }
  const strength: HapticStrength =
    action === 'heavy' || action === 'super' || action === 'fire'
      ? 'heavy'
      : action === 'jump' || action === 'attack' || action === 'dpad'
        ? 'light'
        : 'medium';
  playSwitchMicroClick(strength);
}

export function setHapticsEnabled(enabled: boolean): void {
  hapticsEnabled = enabled;
  if (!enabled) vibrate(0);
}

export function isHapticsEnabled(): boolean {
  return hapticsEnabled;
}

export function unlockHaptics(): void {
  if (hapticsEnabled) vibrate(1);
  if (typeof window !== 'undefined' && audioClickEnabled) {
    try {
      if (!audioCtx) {
        const AudioCtor =
          window.AudioContext ||
          (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
        if (AudioCtor) audioCtx = new AudioCtor();
      }
      if (audioCtx?.state === 'suspended') {
        void audioCtx.resume().catch(() => {});
      }
    } catch {
      // Ignore Web Audio errors
    }
  }
}

export function triggerHapticPattern(pattern: readonly number[]): void {
  if (!hapticsEnabled || pattern.length === 0) return;
  vibrate([...pattern]);
  if (typeof document !== 'undefined') {
    ensureIosHapticSwitch();
    const label = document.getElementById(HAPTIC_LABEL_ID);
    if (label) {
      try {
        label.click();
      } catch {
        // Ignore if Safari rejects non-gesture click
      }
    }
  }
}

export function setTactileAudioEnabled(enabled: boolean): void {
  audioClickEnabled = enabled;
}

export function isTactileAudioEnabled(): boolean {
  return audioClickEnabled;
}

/**
 * Ensures the hidden iOS 18+ `<input type="checkbox" switch>` + `<label>` pair exists
 * in the DOM so Safari Taptic Engine ticks can be fired from user gestures.
 */
export function ensureIosHapticSwitch(): void {
  if (typeof document === 'undefined') return;
  if (document.getElementById(HAPTIC_INPUT_ID)) return;

  const wrapper = document.createElement('div');
  wrapper.setAttribute('aria-hidden', 'true');
  wrapper.style.position = 'fixed';
  wrapper.style.left = '-9999px';
  wrapper.style.top = '0';
  wrapper.style.width = '1px';
  wrapper.style.height = '1px';
  wrapper.style.opacity = '0.001';
  wrapper.style.pointerEvents = 'none';
  wrapper.style.overflow = 'hidden';

  const input = document.createElement('input');
  input.type = 'checkbox';
  input.id = HAPTIC_INPUT_ID;
  input.setAttribute('switch', '');
  input.tabIndex = -1;

  const label = document.createElement('label');
  label.id = HAPTIC_LABEL_ID;
  label.htmlFor = HAPTIC_INPUT_ID;

  wrapper.appendChild(input);
  wrapper.appendChild(label);
  document.body.appendChild(wrapper);
}

function playSwitchMicroClick(strength: HapticStrength): void {
  if (!audioClickEnabled || typeof window === 'undefined') return;
  try {
    if (!audioCtx) {
      const AudioCtor =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtor) return;
      audioCtx = new AudioCtor();
    }
    if (audioCtx.state === 'suspended') {
      void audioCtx.resume().catch(() => {});
    }

    const now = audioCtx.currentTime;
    const osc = audioCtx.createOscillator();
    const gain = audioCtx.createGain();
    const duration = strength === 'heavy' ? 0.038 : strength === 'medium' ? 0.025 : 0.016;
    const startFreq = strength === 'heavy' ? 145 : strength === 'medium' ? 210 : 320;
    const endFreq = strength === 'heavy' ? 42 : 70;
    const peakGain = strength === 'heavy' ? 0.24 : strength === 'medium' ? 0.16 : 0.1;

    osc.type = 'triangle';
    osc.frequency.setValueAtTime(startFreq, now);
    osc.frequency.exponentialRampToValueAtTime(endFreq, now + duration);

    gain.gain.setValueAtTime(peakGain, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + duration);

    osc.connect(gain);
    gain.connect(audioCtx.destination);
    osc.start(now);
    osc.stop(now + duration);
  } catch {
    // Ignore Web Audio errors on restricted devices
  }
}

/**
 * Triggers hardware haptics on Android (`navigator.vibrate`) and iOS 18+ Safari
 * (`<input type="checkbox" switch>` label click), paired with zero-latency Web Audio
 * mechanical micro-click pseudo-haptics that work everywhere.
 */
export function triggerTactile(strength: HapticStrength = 'light'): void {
  if (hapticsEnabled && vibrationIntensity !== 'off') {
    const base = strength === 'heavy' ? [22, 12, 30] : strength === 'medium' ? [16] : [8];
    const scaled = scalePattern(base);
    if (scaled.length > 0) vibrate(scaled);

    if (typeof document !== 'undefined') {
      ensureIosHapticSwitch();
      const label = document.getElementById(HAPTIC_LABEL_ID);
      if (label) {
        try {
          label.click();
        } catch {
          // Ignore if Safari rejects non-gesture click
        }
      }
    }
  }

  playSwitchMicroClick(strength);
}
