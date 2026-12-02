export type HapticStrength = 'light' | 'medium' | 'heavy';
const LABEL_ID = 'pulse-ios-haptic-label';
const INPUT_ID = 'pulse-ios-haptic-switch';
let audioEnabled = true;
let hapticsEnabled = true;

export function setTactileAudioEnabled(enabled: boolean): void { audioEnabled = enabled; }
export function setHapticsEnabled(enabled: boolean): void { hapticsEnabled = enabled; }
export function triggerTactile(strength: HapticStrength = 'light'): void {
  if (hapticsEnabled && typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
    try {
      navigator.vibrate(strength === 'heavy' ? [22, 12, 30] : strength === 'medium' ? [16] : [8]);
    } catch {}
  }
  if (typeof document !== 'undefined') {
    try {
      ensureIosHapticSwitch();
      document.getElementById(LABEL_ID)?.click();
    } catch {}
  }
  if (!audioEnabled || typeof window === 'undefined') return;
  try {
    const AudioCtor = window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtor) return;
    const ctx = new AudioCtor();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    const now = ctx.currentTime;
    osc.frequency.setValueAtTime(strength === 'heavy' ? 145 : 320, now);
    gain.gain.setValueAtTime(0.05, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.016);
    osc.connect(gain); gain.connect(ctx.destination);
    osc.start(now); osc.stop(now + 0.016);
  } catch {}
}
export function ensureIosHapticSwitch(): void {
  if (typeof document === 'undefined' || document.getElementById(INPUT_ID)) return;
  const wrapper = document.createElement('div');
  wrapper.setAttribute('aria-hidden', 'true');
  wrapper.style.position = 'fixed'; wrapper.style.left = '-9999px';
  wrapper.style.top = '0'; wrapper.style.width = '1px'; wrapper.style.height = '1px';
  wrapper.style.opacity = '0.001'; wrapper.style.pointerEvents = 'none';
  const input = document.createElement('input');
  input.type = 'checkbox'; input.id = INPUT_ID;
  input.setAttribute('switch', ''); input.tabIndex = -1;
  const label = document.createElement('label');
  label.id = LABEL_ID; label.htmlFor = INPUT_ID;
  wrapper.appendChild(input); wrapper.appendChild(label); document.body.appendChild(wrapper);
}
