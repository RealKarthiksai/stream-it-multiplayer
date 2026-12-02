import { useCallback, useEffect, useRef, useState } from 'react';
import type React from 'react';
import { triggerTactile } from '../utils/tactile.js';
import { PocketStickArrows } from './Doodles.js';

interface VirtualJoystickProps {
  accentColor: string;
  disabled?: boolean;
  onVectorChange: (dx: number, dy: number) => void;
  onActiveChange?: (active: boolean) => void;
}

const MAX_TRAVEL_PX = 62;
const DRAG_FOLLOW_LIMIT_PX = 82;
const DEADZONE = 0.08;

export function VirtualJoystick({
  accentColor,
  disabled = false,
  onVectorChange,
  onActiveChange,
}: VirtualJoystickProps) {
  const zoneRef = useRef<HTMLDivElement | null>(null);
  const baseRef = useRef<HTMLDivElement | null>(null);
  const activePointerIdRef = useRef<number | null>(null);
  const originRef = useRef<{ x: number; y: number }>({ x: 0, y: 0 });
  const latestVectorRef = useRef<{ dx: number; dy: number }>({ dx: 0, dy: 0 });
  const hitRimRef = useRef(false);

  const [offset, setOffset] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [baseShift, setBaseShift] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [isActive, setIsActive] = useState(false);
  const [rimPulse, setRimPulse] = useState(false);

  const releaseStick = useCallback(() => {
    activePointerIdRef.current = null;
    hitRimRef.current = false;
    setIsActive(false);
    onActiveChange?.(false);
    setRimPulse(false);
    setOffset({ x: 0, y: 0 });
    setBaseShift({ x: 0, y: 0 });
    if (latestVectorRef.current.dx !== 0 || latestVectorRef.current.dy !== 0) {
      latestVectorRef.current = { dx: 0, dy: 0 };
      onVectorChange(0, 0);
    }
  }, [onVectorChange]);

  const updateFromClientPoint = useCallback(
    (clientX: number, clientY: number) => {
      let dxRaw = clientX - originRef.current.x;
      let dyRaw = clientY - originRef.current.y;
      let distance = Math.hypot(dxRaw, dyRaw);
      const angle = Math.atan2(dyRaw, dxRaw);

      // Floating follow: if the player's thumb drifts well past the rim, pull origin along
      // smoothly inside the touch zone so blind thumb drift never loses steering direction.
      if (distance > DRAG_FOLLOW_LIMIT_PX && zoneRef.current) {
        const excess = distance - DRAG_FOLLOW_LIMIT_PX;
        const zoneRect = zoneRef.current.getBoundingClientRect();
        const pad = 42;
        const nextOriginX = Math.max(
          zoneRect.left + pad,
          Math.min(zoneRect.right - pad, originRef.current.x + Math.cos(angle) * excess)
        );
        const nextOriginY = Math.max(
          zoneRect.top + pad,
          Math.min(zoneRect.bottom - pad, originRef.current.y + Math.sin(angle) * excess)
        );

        const baseRect = baseRef.current?.getBoundingClientRect();
        if (baseRect) {
          const restX = zoneRect.left + zoneRect.width / 2;
          const restY = zoneRect.top + zoneRect.height / 2;
          setBaseShift({ x: nextOriginX - restX, y: nextOriginY - restY });
        }

        originRef.current = { x: nextOriginX, y: nextOriginY };
        dxRaw = clientX - nextOriginX;
        dyRaw = clientY - nextOriginY;
        distance = Math.hypot(dxRaw, dyRaw);
      }

      const clampedDist = Math.min(distance, MAX_TRAVEL_PX);
      const clampedX = distance > 0 ? Math.cos(angle) * clampedDist : 0;
      const clampedY = distance > 0 ? Math.sin(angle) * clampedDist : 0;
      setOffset({ x: clampedX, y: clampedY });

      const normalizedMag = clampedDist / MAX_TRAVEL_PX;
      const atRim = normalizedMag >= 0.96;
      if (atRim && !hitRimRef.current) {
        hitRimRef.current = true;
        setRimPulse(true);
        triggerTactile('light');
      } else if (!atRim && hitRimRef.current) {
        hitRimRef.current = false;
        setRimPulse(false);
      }

      if (normalizedMag < DEADZONE) {
        if (latestVectorRef.current.dx !== 0 || latestVectorRef.current.dy !== 0) {
          latestVectorRef.current = { dx: 0, dy: 0 };
          onVectorChange(0, 0);
        }
        return;
      }

      const scaledMag = (normalizedMag - DEADZONE) / (1 - DEADZONE);
      const dx = Math.cos(angle) * scaledMag;
      const dy = Math.sin(angle) * scaledMag;
      latestVectorRef.current = { dx, dy };
      onVectorChange(dx, dy);
    },
    [onVectorChange]
  );

  useEffect(() => {
    const handleInterrupt = () => {
      releaseStick();
    };
    const handleVisibility = () => {
      if (document.hidden) {
        releaseStick();
      }
    };
    window.addEventListener('blur', handleInterrupt);
    window.addEventListener('pagehide', handleInterrupt);
    document.addEventListener('visibilitychange', handleVisibility);
    return () => {
      window.removeEventListener('blur', handleInterrupt);
      window.removeEventListener('pagehide', handleInterrupt);
      document.removeEventListener('visibilitychange', handleVisibility);
      releaseStick();
    };
  }, [releaseStick]);

  useEffect(() => {
    if (disabled) {
      releaseStick();
    }
  }, [disabled, releaseStick]);

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (disabled) return;
    if (activePointerIdRef.current !== null) return;
    e.preventDefault();

    const zoneEl = zoneRef.current;
    if (!zoneEl) return;
    const zoneRect = zoneEl.getBoundingClientRect();
    const restX = zoneRect.left + zoneRect.width / 2;
    const restY = zoneRect.top + zoneRect.height / 2;

    // Anchor floating stick origin directly where the thumb touched inside the zone
    const pad = 42;
    const anchorX = Math.max(zoneRect.left + pad, Math.min(zoneRect.right - pad, e.clientX));
    const anchorY = Math.max(zoneRect.top + pad, Math.min(zoneRect.bottom - pad, e.clientY));
    originRef.current = { x: anchorX, y: anchorY };
    setBaseShift({ x: anchorX - restX, y: anchorY - restY });

    activePointerIdRef.current = e.pointerId;
    setIsActive(true);
    onActiveChange?.(true);
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Ignore on environments without pointer capture support
    }

    triggerTactile('light');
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
    releaseStick();
  };

  return (
    <div
      ref={zoneRef}
      className="joystick-zone"
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerEnd}
      onPointerCancel={handlePointerEnd}
      onLostPointerCapture={releaseStick}
      onContextMenu={(e) => e.preventDefault()}
      data-testid="joystick-zone"
    >
      <div
        className={`joystick-stage ${rimPulse ? 'rim-thump' : ''}`}
        style={{
          transform: `translate3d(${baseShift.x}px, ${baseShift.y}px, 0)`,
        }}
      >
        <PocketStickArrows active={isActive} />
        {isActive && <div className="doodle-stick-pulse" />}
        <div ref={baseRef} className="joystick-base" data-testid="joystick-base">
          <div className="joystick-ring" />
          <div className="joystick-crosshair-h" />
          <div className="joystick-crosshair-v" />
          <div
            className={`joystick-knob ${isActive ? 'active' : ''}`}
            data-testid="joystick-knob"
            style={{
              backgroundColor: accentColor,
              boxShadow: `0 0 24px ${accentColor}88`,
              transform: `translate3d(${offset.x}px, ${offset.y}px, 0)`,
            }}
          >
            <div className="joystick-knob-core" />
          </div>
        </div>
      </div>
      <div className="joystick-caption" data-testid="joystick-status">
        {isActive ? '● FLOATING STICK LIVE' : 'TOUCH ANYWHERE TO ANCHOR STICK'}
      </div>
    </div>
  );
}
