import { useCallback, useEffect, useRef, useState } from 'react';
import type React from 'react';
import { triggerTactile, type HapticStrength, type VibrationIntensity } from '../utils/tactile.js';

interface MoveStickProps {
  accentColor: string;
  disabled?: boolean;
  onVectorChange: (dx: number, dy: number) => void;
  stickMode?: 'fixed' | 'floating';
  deadzone?: number;
  sensitivity?: number;
  /** Player's vibration level; 'off' skips the press buzz entirely. */
  vibration?: VibrationIntensity;
}

const MAX_TRAVEL_PX = 56;
const DEADZONE = 0.12;
const EDGE_PAD = 76;
/** Matches `.sx-rest` (bottom 150px + half of the 104px ring) so fixed mode anchors there. */
const FIXED_ANCHOR_FROM_BOTTOM = 202;

/**
 * Bottom-left movement stick, laid out the way mobile shooters ship it:
 * the stick is *floating* (the base appears wherever the thumb lands inside the
 * zone) so you never have to look down to find it. Push up to jump, hold up to
 * burn jet fuel.
 */
export function MoveStick({
  accentColor,
  disabled = false,
  onVectorChange,
  stickMode = 'fixed',
  deadzone = DEADZONE,
  sensitivity = 1,
  vibration = 'medium',
}: MoveStickProps) {
  const effectiveDeadzone = Math.min(0.4, Math.max(0.01, deadzone));
  const maxTravel = MAX_TRAVEL_PX / Math.max(0.5, Math.min(2, sensitivity));
  const pressStrength: HapticStrength | null =
    vibration === 'off' ? null : vibration === 'light' ? 'light' : vibration === 'strong' ? 'heavy' : 'medium';
  const zoneRef = useRef<HTMLDivElement | null>(null);
  const pointerIdRef = useRef<number | null>(null);
  const originRef = useRef({ x: 0, y: 0 });
  const latestRef = useRef({ dx: 0, dy: 0 });

  const [origin, setOrigin] = useState<{ x: number; y: number } | null>(null);
  const [knob, setKnob] = useState({ x: 0, y: 0 });
  const [active, setActive] = useState(false);

  const release = useCallback(() => {
    pointerIdRef.current = null;
    setActive(false);
    setOrigin(null);
    setKnob({ x: 0, y: 0 });
    if (latestRef.current.dx !== 0 || latestRef.current.dy !== 0) {
      latestRef.current = { dx: 0, dy: 0 };
      onVectorChange(0, 0);
    }
  }, [onVectorChange]);

  const push = useCallback(
    (dx: number, dy: number) => {
      if (latestRef.current.dx === dx && latestRef.current.dy === dy) return;
      latestRef.current = { dx, dy };
      onVectorChange(dx, dy);
    },
    [onVectorChange]
  );

  const update = useCallback(
    (clientX: number, clientY: number) => {
      const rawX = clientX - originRef.current.x;
      const rawY = clientY - originRef.current.y;
      const distance = Math.hypot(rawX, rawY);
      const angle = Math.atan2(rawY, rawX);
      const clamped = Math.min(distance, maxTravel);

      setKnob({ x: Math.cos(angle) * clamped, y: Math.sin(angle) * clamped });

      if (distance < 1 || clamped / maxTravel < effectiveDeadzone) {
        push(0, 0);
        return;
      }

      const magnitude = clamped / maxTravel;
      const scaled = Math.min(1, ((magnitude - effectiveDeadzone) / (1 - effectiveDeadzone)) * sensitivity);
      push(Math.cos(angle) * scaled, Math.sin(angle) * scaled);
    },
    [effectiveDeadzone, maxTravel, push, sensitivity]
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
    release();
  };

  return (
    <div
      ref={zoneRef}
      className="sx-zone sx-zone-move"
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerEnd}
      onPointerCancel={handlePointerEnd}
      onLostPointerCapture={release}
      onContextMenu={(e) => e.preventDefault()}
      data-testid="joystick-zone"
    >
      {!origin && stickMode === 'floating' && (
        <div className="sx-rest" aria-hidden="true">
          <span className="sx-rest-dot" style={{ backgroundColor: accentColor }} />
        </div>
      )}
      {!origin && stickMode === 'fixed' && (
        <div
          className="sx-base sx-base-anchored"
          data-testid="fixed-stick-base"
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
          <div className="sx-base" style={{ left: origin.x, top: origin.y }} />
          <div
            className={`sx-knob ${active ? 'active' : ''}`}
            data-testid="joystick-knob"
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
      <div className="sx-stick-hint">MOVE / FLY</div>
    </div>
  );
}
