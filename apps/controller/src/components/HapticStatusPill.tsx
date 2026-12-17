import { useState } from 'react';
import { getHapticStatus, triggerTactile, unlockHaptics } from '../utils/tactile.js';

type PillKind = 'ready' | 'ios' | 'blocked';

function pillFor(status: ReturnType<typeof getHapticStatus>): { kind: PillKind; label: string } {
  if (!status.vibrateSupported) {
    return status.isIos
      ? { kind: 'ios', label: 'IOS TAPTIC + SOUND' }
      : { kind: 'blocked', label: 'VIBRATION BLOCKED — USING AUDIO CLICK' };
  }
  if (status.lastVibrateAccepted === false) {
    return { kind: 'blocked', label: 'VIBRATION BLOCKED — USING AUDIO CLICK' };
  }
  return { kind: 'ready', label: 'HAPTICS READY' };
}

/**
 * Tells the player whether the phone's motor is really running. The test button fires inside
 * the click gesture, so the audio fallback is unlocked even when the OS refuses vibration.
 */
export function HapticStatusPill() {
  const [status, setStatus] = useState(getHapticStatus);
  const pill = pillFor(status);

  const runTest = () => {
    unlockHaptics();
    triggerTactile('heavy');
    setStatus(getHapticStatus());
  };

  return (
    <div className="haptic-status" data-testid="haptic-status">
      <span
        className={`haptic-pill haptic-${pill.kind}`}
        data-testid="haptic-status-pill"
        data-kind={pill.kind}
      >
        {pill.label}
      </span>
      <button
        type="button"
        className="ctrl-btn haptic-test-btn"
        onClick={runTest}
        data-testid="test-vibration-btn"
      >
        TEST VIBRATION
      </button>
    </div>
  );
}
