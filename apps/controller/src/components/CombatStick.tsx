import { useCallback, useEffect, useRef, useState } from 'react';
import type React from 'react';

interface CombatStickProps {
  accentColor: string;
  disabled?: boolean;
  onAimChange: (x: number, y: number) => void;
  onFireStart: () => void;
  onFireStop: () => void;
}

const MAX_TRAVEL_PX = 58;
const DEADZONE = 0.1;
const EDGE_PAD = 84;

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
}: CombatStickProps) {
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
      const clamped = Math.min(distance, MAX_TRAVEL_PX);

      setKnob({ x: Math.cos(angle) * clamped, y: Math.sin(angle) * clamped });

      if (distance < 1 || clamped / MAX_TRAVEL_PX < DEADZONE) return;

      aimRef.current = { x: Math.cos(angle), y: Math.sin(angle) };
      setLockedDeg(Math.round((angle * 180) / Math.PI));
      onAimChange(aimRef.current.x, aimRef.current.y);
    },
    [onAimChange]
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
    const x = Math.min(Math.max(e.clientX - rect.left, EDGE_PAD), rect.width - EDGE_PAD);
    const y = Math.min(Math.max(e.clientY - rect.top, EDGE_PAD), rect.height - EDGE_PAD);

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
      {!origin && (
        <div className="sx-rest sx-rest-aim" aria-hidden="true">
          <span className="sx-rest-dot" style={{ backgroundColor: accentColor }} />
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
