import { useCallback, useEffect, useRef, useState } from 'react';
import type React from 'react';

interface AimPadProps {
  accentColor: string;
  disabled?: boolean;
  onAimChange: (x: number, y: number) => void;
}

const MAX_TRAVEL_PX = 54;
const DEADZONE = 0.12;

/**
 * Right-thumb aim pad for the side-view cartridge.
 *
 * Drag anywhere in the pad to swing the aim; the last direction stays locked when
 * the thumb lifts, so you can let go, press FIRE and keep shooting exactly where
 * you aimed. The knob springs home on release, the aim does not.
 */
export function AimPad({ accentColor, disabled = false, onAimChange }: AimPadProps) {
  const padRef = useRef<HTMLDivElement | null>(null);
  const activePointerIdRef = useRef<number | null>(null);
  const centerRef = useRef<{ x: number; y: number }>({ x: 0, y: 0 });
  const lockedAimRef = useRef<{ x: number; y: number } | null>(null);

  const [offset, setOffset] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [isActive, setIsActive] = useState(false);
  const [lockedDeg, setLockedDeg] = useState<number | null>(null);

  const releasePad = useCallback(() => {
    activePointerIdRef.current = null;
    setIsActive(false);
    setOffset({ x: 0, y: 0 });
  }, []);

  const updateFromClientPoint = useCallback(
    (clientX: number, clientY: number) => {
      const dx = clientX - centerRef.current.x;
      const dy = clientY - centerRef.current.y;
      const distance = Math.hypot(dx, dy);
      if (distance < 1) return;

      const clamped = Math.min(distance, MAX_TRAVEL_PX);
      const angle = Math.atan2(dy, dx);
      setOffset({ x: Math.cos(angle) * clamped, y: Math.sin(angle) * clamped });

      if (clamped / MAX_TRAVEL_PX < DEADZONE) return;

      lockedAimRef.current = { x: Math.cos(angle), y: Math.sin(angle) };
      setLockedDeg(Math.round((angle * 180) / Math.PI));
      onAimChange(lockedAimRef.current.x, lockedAimRef.current.y);
    },
    [onAimChange]
  );

  useEffect(() => {
    const handleInterrupt = () => releasePad();
    const handleVisibility = () => {
      if (document.hidden) releasePad();
    };
    window.addEventListener('blur', handleInterrupt);
    window.addEventListener('pagehide', handleInterrupt);
    document.addEventListener('visibilitychange', handleVisibility);
    return () => {
      window.removeEventListener('blur', handleInterrupt);
      window.removeEventListener('pagehide', handleInterrupt);
      document.removeEventListener('visibilitychange', handleVisibility);
      releasePad();
    };
  }, [releasePad]);

  useEffect(() => {
    if (disabled) releasePad();
  }, [disabled, releasePad]);

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (disabled) return;
    if (activePointerIdRef.current !== null) return;
    e.preventDefault();

    const pad = padRef.current;
    if (!pad) return;
    const rect = pad.getBoundingClientRect();
    centerRef.current = {
      x: rect.left + rect.width / 2,
      y: rect.top + rect.height / 2,
    };

    activePointerIdRef.current = e.pointerId;
    setIsActive(true);
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Ignore on environments without pointer capture support
    }
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      navigator.vibrate(6);
    }
    updateFromClientPoint(e.clientX, e.clientY);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (disabled) return;
    if (activePointerIdRef.current !== e.pointerId) return;
    e.preventDefault();
    updateFromClientPoint(e.clientX, e.clientY);
  };

  const handlePointerEnd = (e: React.PointerEvent<HTMLDivElement>) => {
    if (activePointerIdRef.current !== e.pointerId) return;
    e.preventDefault();
    try {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    } catch {
      // Ignore release errors
    }
    releasePad();
  };

  return (
    <div
      ref={padRef}
      className="aim-pad"
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerEnd}
      onPointerCancel={handlePointerEnd}
      onLostPointerCapture={releasePad}
      onContextMenu={(e) => e.preventDefault()}
      data-testid="aim-pad"
    >
      <div className="aim-ring" />
      <div className="aim-crosshair-h" />
      <div className="aim-crosshair-v" />
      <div
        className={`aim-knob ${isActive ? 'active' : ''}`}
        data-testid="aim-knob"
        style={{
          backgroundColor: accentColor,
          transform: `translate3d(${offset.x}px, ${offset.y}px, 0)`,
        }}
      >
        <div className="aim-knob-core" />
      </div>
      <div className="aim-caption" data-testid="aim-status">
        {lockedDeg === null ? 'DRAG TO AIM' : `AIM LOCKED ${lockedDeg}°`}
      </div>
    </div>
  );
}
