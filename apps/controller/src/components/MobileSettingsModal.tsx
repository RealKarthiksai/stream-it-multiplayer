import { useState } from 'react';
import type { MobileControlSettings } from '../hooks/useMobileSettings.js';
import { triggerTactile, type VibrationIntensity } from '../utils/tactile.js';
import { HapticStatusPill } from './HapticStatusPill.js';
import {
  isTelemetryEnabled,
  setTelemetryEnabled,
} from '../utils/telemetry.js';

interface MobileSettingsModalProps {
  open: boolean;
  settings: MobileControlSettings;
  onUpdate: (patch: Partial<MobileControlSettings>) => void;
  onReset: () => void;
  onClose: () => void;
}

function getStoredOfflineLan(): boolean {
  try {
    return localStorage.getItem('pulse-arena:offline-lan') === 'true';
  } catch {
    return false;
  }
}

export function MobileSettingsModal({
  open,
  settings,
  onUpdate,
  onReset,
  onClose,
}: MobileSettingsModalProps) {
  const [telemetryEnabled, setTelemetryEnabledState] = useState(isTelemetryEnabled);
  const [offlineLan, setOfflineLan] = useState(getStoredOfflineLan);
  if (!open) return null;

  const vibrationLevels: Array<{ id: VibrationIntensity; label: string }> = [
    { id: 'off', label: 'OFF' },
    { id: 'light', label: 'LIGHT' },
    { id: 'medium', label: 'MED' },
    { id: 'strong', label: 'STRONG' },
  ];

  const sizeChoices = [
    { value: 0.88, label: 'SMALL' },
    { value: 1.0, label: 'DEFAULT' },
    { value: 1.14, label: 'LARGE' },
  ];

  return (
    <div
      className="mobile-settings-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="Controller Settings"
      onPointerDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      data-testid="mobile-settings-modal"
    >
      <div className="mobile-settings-card">
        <div className="mobile-settings-head">
          <div>
            <h3>CONTROLLER SETTINGS</h3>
            <p>Saved automatically for mobile play</p>
          </div>
          <button
            type="button"
            className="ms-close-btn"
            onClick={onClose}
            data-testid="close-settings-btn"
          >
            DONE
          </button>
        </div>

        <div className="mobile-settings-grid">
          <div className="ms-row">
            <div className="ms-label">
              <strong>MOVEMENT STICK</strong>
              <span>{settings.stickMode === 'floating' ? 'Follows first touch' : 'Anchored in place'}</span>
            </div>
            <div className="ms-seg">
              <button
                type="button"
                className={settings.stickMode === 'fixed' ? 'active' : ''}
                onClick={() => onUpdate({ stickMode: 'fixed' })}
              >
                FIXED
              </button>
              <button
                type="button"
                className={settings.stickMode === 'floating' ? 'active' : ''}
                onClick={() => onUpdate({ stickMode: 'floating' })}
              >
                FLOATING
              </button>
            </div>
          </div>

          <div className="ms-row">
            <div className="ms-label">
              <strong>STICK SENSITIVITY</strong>
              <span>{Math.round(settings.sensitivity * 100)}% response</span>
            </div>
            <input
              type="range"
              min="0.8"
              max="1.4"
              step="0.05"
              value={settings.sensitivity}
              onChange={(e) => onUpdate({ sensitivity: Number(e.target.value) })}
              className="ms-slider"
              aria-label="Stick sensitivity"
            />
          </div>

          <div className="ms-row">
            <div className="ms-label">
              <strong>STICK DEADZONE</strong>
              <span>{Math.round(settings.deadzone * 100)}% center rest</span>
            </div>
            <input
              type="range"
              min="0.04"
              max="0.18"
              step="0.02"
              value={settings.deadzone}
              onChange={(e) => onUpdate({ deadzone: Number(e.target.value) })}
              className="ms-slider"
              aria-label="Stick deadzone"
            />
          </div>

          <div className="ms-row">
            <div className="ms-label">
              <strong>BUTTON SIZE</strong>
              <span>Controls scale</span>
            </div>
            <div className="ms-seg">
              {sizeChoices.map((c) => (
                <button
                  key={c.label}
                  type="button"
                  className={Math.abs(settings.buttonScale - c.value) < 0.03 ? 'active' : ''}
                  onClick={() => onUpdate({ buttonScale: c.value })}
                >
                  {c.label}
                </button>
              ))}
            </div>
          </div>

          <div className="ms-row">
            <div className="ms-label">
              <strong>VIBRATION</strong>
              <span>Adapts per game action</span>
            </div>
            <div className="ms-seg">
              {vibrationLevels.map((lvl) => (
                <button
                  key={lvl.id}
                  type="button"
                  className={settings.vibration === lvl.id ? 'active' : ''}
                  onClick={() => {
                    onUpdate({ vibration: lvl.id });
                    if (lvl.id !== 'off') triggerTactile('medium');
                  }}
                >
                  {lvl.label}
                </button>
              ))}
            </div>
          </div>

          <HapticStatusPill />

          <div className="ms-row">
            <div className="ms-label">
              <strong>LAYOUT &amp; AUDIO</strong>
              <span>Swap sides or click feedback</span>
            </div>
            <div className="ms-seg">
              <button
                type="button"
                className={settings.leftHanded ? 'active' : ''}
                onClick={() => onUpdate({ leftHanded: !settings.leftHanded })}
              >
                {settings.leftHanded ? 'LEFTY ON' : 'STANDARD'}
              </button>
              <button
                type="button"
                className={settings.clickSound ? 'active' : ''}
                onClick={() => onUpdate({ clickSound: !settings.clickSound })}
              >
                {settings.clickSound ? 'CLICK ON' : 'CLICK OFF'}
              </button>
            </div>
          </div>

          <div className="ms-row">
            <div className="ms-label">
              <strong>ANONYMOUS USAGE METRICS</strong>
              <span>Stored locally and sent only to this game host</span>
            </div>
            <div className="ms-seg">
              <button
                type="button"
                className={telemetryEnabled ? 'active' : ''}
                aria-pressed={telemetryEnabled}
                onClick={() => {
                  const next = !telemetryEnabled;
                  setTelemetryEnabled(next);
                  setTelemetryEnabledState(next);
                }}
              >
                {telemetryEnabled ? 'ON' : 'OFF'}
              </button>
            </div>
          </div>

          <div className="ms-row">
            <div className="ms-label">
              <strong>OFFLINE LAN MODE</strong>
              <span>Advanced: phones must share the host Wi-Fi and use HTTP on the local network.</span>
            </div>
            <div className="ms-seg">
              <button
                type="button"
                className={offlineLan ? 'active' : ''}
                aria-pressed={offlineLan}
                onClick={() => {
                  const next = !offlineLan;
                  setOfflineLan(next);
                  try {
                    localStorage.setItem('pulse-arena:offline-lan', String(next));
                  } catch {
                    // Storage exceptions must not block local play.
                  }
                }}
              >
                {offlineLan ? 'ON' : 'OFF'}
              </button>
            </div>
          </div>
        </div>

        <div className="mobile-settings-foot">
          <button type="button" className="ms-reset-btn" onClick={onReset}>
            RESET DEFAULTS
          </button>
        </div>
      </div>
    </div>
  );
}
