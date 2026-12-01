export type HapticStrength = 'light' | 'medium' | 'heavy';

const HAPTIC_LABEL_ID = 'pulse-ios-haptic-label';
const HAPTIC_INPUT_ID = 'pulse-ios-haptic-switch';

let audioCtx: AudioContext | null = null;
let audioClickEnabled = true;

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
  if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
    const ms = strength === 'heavy' ? [22, 12, 30] : strength === 'medium' ? 16 : 8;
    try {
      navigator.vibrate(ms);
    } catch {
      // Ignore browser vibrate errors
    }
  }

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

  playSwitchMicroClick(strength);
}
