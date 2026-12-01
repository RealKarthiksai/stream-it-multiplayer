import { useCallback, useEffect, useRef, useState } from 'react';
import type React from 'react';
import { DoodleJoystickArrows, HardwareVents, SpeakerMatrix } from './Doodles.js';

interface VirtualJoystickProps {
  accentColor: string;
  disabled?: boolean;
  onVectorChange: (dx: number, dy: number) => void;
}

const MAX_TRAVEL_PX = 62;
const DEADZONE = 0.08;

export function VirtualJoystick({
  accentColor,
  disabled = false,
  onVectorChange,
}: VirtualJoystickProps) {
  const baseRef = useRef<HTMLDivElement | null>(null);
  const activePointerIdRef = useRef<number | null>(null);
  const centerRef = useRef<{ x: number; y: number }>({ x: 0, y: 0 });
  const latestVectorRef = useRef<{ dx: number; dy: number }>({ dx: 0, dy: 0 });

  const [offset, setOffset] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [isActive, setIsActive] = useState(false);

  const releaseStick = useCallback(() => {
    activePointerIdRef.current = null;
    setIsActive(false);
    setOffset({ x: 0, y: 0 });
    if (latestVectorRef.current.dx !== 0 || latestVectorRef.current.dy !== 0) {
      latestVectorRef.current = { dx: 0, dy: 0 };
      onVectorChange(0, 0);
    }
  }, [onVectorChange]);

  const updateFromClientPoint = useCallback(
    (clientX: number, clientY: number) => {
      const dxRaw = clientX - centerRef.current.x;
      const dyRaw = clientY - centerRef.current.y;
      const distance = Math.hypot(dxRaw, dyRaw);
      const clampedDist = Math.min(distance, MAX_TRAVEL_PX);
      const angle = Math.atan2(dyRaw, dxRaw);

      const clampedX = distance > 0 ? Math.cos(angle) * clampedDist : 0;
      const clampedY = distance > 0 ? Math.sin(angle) * clampedDist : 0;
      setOffset({ x: clampedX, y: clampedY });

      const normalizedMag = clampedDist / MAX_TRAVEL_PX;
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

  // Stop immediately on browser interruption, tab switch, or loss of focus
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
    if (activePointerIdRef.current !== null) return; // Ignore secondary multitouch fingers
    e.preventDefault();

    const baseEl = baseRef.current;
    if (!baseEl) return;

    const rect = baseEl.getBoundingClientRect();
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
      navigator.vibrate(8);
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
    releaseStick();
  };

  return (
    <div
      className="joystick-zone"
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerEnd}
      onPointerCancel={handlePointerEnd}
      onLostPointerCapture={releaseStick}
      onContextMenu={(e) => e.preventDefault()}
      data-testid="joystick-zone"
    >
      <div className="joystick-top-hardware">
        <HardwareVents />
        <div className="start-select-pills" aria-hidden="true">
          <span className="pill-decal">SELECT</span>
          <span className="pill-decal">START</span>
        </div>
        <SpeakerMatrix rows={3} cols={5} />
      </div>
      <div className="joystick-stage">
        <DoodleJoystickArrows active={isActive} />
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
              transform: `translate3d(${offset.x}px, ${offset.y}px, 0)`,
            }}
          >
            <div className="joystick-knob-core" />
          </div>
        </div>
      </div>
      <div className="joystick-caption" data-testid="joystick-status">
        {isActive ? 'ACTIVE • RELEASE TO BRAKE' : 'DRAG THUMBSTICK TO STEER'}
      </div>
    </div>
  );
}
