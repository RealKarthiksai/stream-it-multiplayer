import { useCallback, useEffect, useRef, useState } from 'react';
import type React from 'react';
import { triggerTactile, type HapticStrength, type VibrationIntensity } from '../utils/tactile.js';

interface CombatStickProps {
  accentColor: string;
  disabled?: boolean;
  onAimChange: (x: number, y: number) => void;
  onFireStart: () => void;
  onFireStop: () => void;
  stickMode?: 'fixed' | 'floating';
  deadzone?: number;
  sensitivity?: number;
  /** Player's vibration level; 'off' skips the press buzz entirely. */
  vibration?: VibrationIntensity;
}

const MAX_TRAVEL_PX = 58;
const DEADZONE = 0.1;
const EDGE_PAD = 84;
const FIXED_ANCHOR_FROM_BOTTOM = 202;

/**
 * Bottom-right combat stick, matching how mobile shooters bind the right thumb:
 * drag to swing the aim and the gun keeps firing while your thumb is down, so a
 * hand never has to leave the stick to shoot. The aim stays where you left it.
 */
export function CombatStick({
  accentColor,
  disabled = false,
  onAimChange,
  onFireStart,
  onFireStop,
  stickMode = 'fixed',
  deadzone = DEADZONE,
  sensitivity = 1,
  vibration = 'medium',
}: CombatStickProps) {
  const effectiveDeadzone = Math.min(0.4, Math.max(0.01, deadzone));
  const maxTravel = MAX_TRAVEL_PX / Math.max(0.5, Math.min(2, sensitivity));
  const pressStrength: HapticStrength | null =
    vibration === 'off' ? null : vibration === 'light' ? 'light' : vibration === 'strong' ? 'heavy' : 'medium';
  const zoneRef = useRef<HTMLDivElement | null>(null);
  const pointerIdRef = useRef<number | null>(null);
  const originRef = useRef({ x: 0, y: 0 });
  const aimRef = useRef({ x: 1, y: 0 });

  const [origin, setOrigin] = useState<{ x: number; y: number } | null>(null);
  const [knob, setKnob] = useState({ x: 0, y: 0 });
  const [active, setActive] = useState(false);
  const [lockedDeg, setLockedDeg] = useState<number | null>(null);

  const release = useCallback(() => {
    if (pointerIdRef.current === null) return;
    pointerIdRef.current = null;
    setActive(false);
    setOrigin(null);
    setKnob({ x: 0, y: 0 });
    onFireStop();
  }, [onFireStop]);

  const update = useCallback(
    (clientX: number, clientY: number) => {
      const rawX = clientX - originRef.current.x;
      const rawY = clientY - originRef.current.y;
      const distance = Math.hypot(rawX, rawY);
      const angle = Math.atan2(rawY, rawX);
      const clamped = Math.min(distance, maxTravel);

      setKnob({ x: Math.cos(angle) * clamped, y: Math.sin(angle) * clamped });

      if (distance < 1 || clamped / maxTravel < effectiveDeadzone) return;

      aimRef.current = { x: Math.cos(angle), y: Math.sin(angle) };
      setLockedDeg(Math.round((angle * 180) / Math.PI));
      onAimChange(aimRef.current.x, aimRef.current.y);
    },
    [effectiveDeadzone, maxTravel, onAimChange]
  );

  useEffect(() => {
    const handleInterrupt = () => release();
    const handleVisibility = () => {
      if (document.hidden) release();
    };
    window.addEventListener('blur', handleInterrupt);
    window.addEventListener('pagehide', handleInterrupt);
    document.addEventListener('visibilitychange', handleVisibility);
    return () => {
      window.removeEventListener('blur', handleInterrupt);
      window.removeEventListener('pagehide', handleInterrupt);
      document.removeEventListener('visibilitychange', handleVisibility);
      release();
    };
  }, [release]);

  useEffect(() => {
    if (disabled) release();
  }, [disabled, release]);

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (disabled || pointerIdRef.current !== null) return;
    e.preventDefault();

    const zone = zoneRef.current;
    if (!zone) return;
    const rect = zone.getBoundingClientRect();
    const x =
      stickMode === 'fixed'
        ? rect.width / 2
        : Math.min(Math.max(e.clientX - rect.left, EDGE_PAD), Math.max(EDGE_PAD, rect.width - EDGE_PAD));
    const y =
      stickMode === 'fixed'
        ? Math.max(0, rect.height - FIXED_ANCHOR_FROM_BOTTOM)
        : Math.min(Math.max(e.clientY - rect.top, EDGE_PAD), Math.max(EDGE_PAD, rect.height - EDGE_PAD));

    originRef.current = { x: rect.left + x, y: rect.top + y };
    setOrigin({ x, y });
    setKnob({ x: 0, y: 0 });
    setActive(true);
    pointerIdRef.current = e.pointerId;
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Pointer capture is optional on older mobile browsers
    }
    if (pressStrength) triggerTactile(pressStrength);
    onFireStart();
    update(e.clientX, e.clientY);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (disabled || pointerIdRef.current !== e.pointerId) return;
    e.preventDefault();
    update(e.clientX, e.clientY);
  };

  const handlePointerEnd = (e: React.PointerEvent<HTMLDivElement>) => {
    if (pointerIdRef.current !== e.pointerId) return;
    e.preventDefault();
    try {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    } catch {
      // Ignore release errors
    }
    setLockedDeg((prev) => prev);
    release();
  };

  return (
    <div
      ref={zoneRef}
      className="sx-zone sx-zone-aim"
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerEnd}
      onPointerCancel={handlePointerEnd}
      onLostPointerCapture={release}
      onContextMenu={(e) => e.preventDefault()}
      data-testid="aim-pad"
    >
      {!origin && stickMode === 'floating' && (
        <div className="sx-rest sx-rest-aim" aria-hidden="true">
          <span className="sx-rest-dot" style={{ backgroundColor: accentColor }} />
        </div>
      )}
      {!origin && stickMode === 'fixed' && (
        <div
          className="sx-base sx-base-aim sx-base-anchored"
          data-testid="fixed-aim-base"
          aria-hidden="true"
          style={{
            left: '50%',
            top: `max(0px, calc(100% - ${FIXED_ANCHOR_FROM_BOTTOM}px))`,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          <span className="sx-knob-dot" style={{ backgroundColor: accentColor, opacity: 0.55 }} />
        </div>
      )}
      {origin && (
        <>
          <div className="sx-base sx-base-aim" style={{ left: origin.x, top: origin.y }} />
          <div className="sx-crosshair" style={{ left: origin.x, top: origin.y }}>
            <span className="sx-crosshair-h" />
            <span className="sx-crosshair-v" />
          </div>
          <div
            className={`sx-knob ${active ? 'active' : ''}`}
            data-testid="aim-knob"
            style={{
              left: origin.x + knob.x,
              top: origin.y + knob.y,
              borderColor: accentColor,
              boxShadow: `0 0 0 2px ${accentColor}55, 0 10px 24px rgba(0,0,0,0.45)`,
            }}
          >
            <span className="sx-knob-dot" style={{ backgroundColor: accentColor }} />
          </div>
        </>
      )}
      <div className="sx-stick-hint sx-stick-hint-aim">
        {lockedDeg === null ? 'AIM + SHOOT' : `FIRING ${lockedDeg}°`}
      </div>
    </div>
  );
}
