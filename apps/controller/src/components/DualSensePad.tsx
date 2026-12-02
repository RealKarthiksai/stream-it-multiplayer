import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import type { ControllerProfile, WeaponId } from '../../../../shared/types/index.js';
import type {
  ControllerHudPayload,
  PlayerActionKind,
} from '../../../../shared/events/index.js';
import { getWeaponDef } from '../../../../shared/game/layouts.js';
import type { MobileControlSettings } from '../hooks/useMobileSettings.js';
import {
  triggerGameHaptic,
  triggerTactile,
  unlockHaptics,
} from '../utils/tactile.js';

interface DualSensePadProps {
  profile: ControllerProfile;
  playerId: string;
  accentColor: string;
  loadoutId?: string;
  disabled: boolean;
  hp?: number;
  maxHp?: number;
  ammo?: number;
  maxAmmo?: number;
  hud?: ControllerHudPayload | null;
  settings: MobileControlSettings;
  transportLabel?: string;
  onVectorChange: (lx: number, ly: number) => void;
  onAction?: (action: PlayerActionKind) => void;
  onStartFireHold?: () => void;
  onStopFireHold?: () => void;
  onPadStateChange?: (
    lx: number,
    ly: number,
    buttons: Record<string, boolean>,
    rx?: number,
    ry?: number
  ) => void;
}

interface AnalogStickProps {
  label: string;
  subLabel: string;
  disabled: boolean;
  sizeClass?: 'large' | 'compact';
  floating?: boolean;
  sensitivity?: number;
  deadzone?: number;
  testId: string;
  onMove: (x: number, y: number) => void;
}

function AnalogStick({
  label,
  subLabel,
  disabled,
  sizeClass = 'large',
  floating = false,
  sensitivity = 1,
  deadzone = 0.08,
  testId,
  onMove,
}: AnalogStickProps) {
  const zoneRef = useRef<HTMLDivElement | null>(null);
  const padRef = useRef<HTMLDivElement | null>(null);
  const pointerIdRef = useRef<number | null>(null);
  const originRef = useRef<{ x: number; y: number } | null>(null);
  const rimTickedRef = useRef(false);
  const [knob, setKnob] = useState({
    x: 0,
    y: 0,
    offsetX: 0,
    offsetY: 0,
    angleDeg: 0,
    mag: 0,
    active: false,
  });

  const releaseStick = useCallback(() => {
    if (pointerIdRef.current !== null) {
      pointerIdRef.current = null;
      originRef.current = null;
      rimTickedRef.current = false;
      setKnob({ x: 0, y: 0, offsetX: 0, offsetY: 0, angleDeg: 0, mag: 0, active: false });
      onMove(0, 0);
    }
  }, [onMove]);

  useEffect(() => {
    if (disabled) releaseStick();
  }, [disabled, releaseStick]);

  useEffect(() => {
    const onBlur = () => releaseStick();
    window.addEventListener('blur', onBlur);
    return () => {
      window.removeEventListener('blur', onBlur);
      releaseStick();
    };
  }, [releaseStick]);

  const updateFromClient = (clientX: number, clientY: number, offsetX = 0, offsetY = 0) => {
    const el = padRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const center = originRef.current ?? {
      x: rect.left + rect.width / 2,
      y: rect.top + rect.height / 2,
    };
    const maxRadius = Math.max(24, rect.width * 0.35);
    const dx = clientX - center.x;
    const dy = clientY - center.y;
    const dist = Math.hypot(dx, dy);
    const clampedDist = Math.min(dist, maxRadius);
    const angle = Math.atan2(dy, dx);
    const angleDeg = (angle * 180) / Math.PI;
    const clampedX = dist > 0 ? Math.cos(angle) * clampedDist : 0;
    const clampedY = dist > 0 ? Math.sin(angle) * clampedDist : 0;

    const normMag = clampedDist / maxRadius;
    if (normMag >= 0.94 && !rimTickedRef.current) {
      rimTickedRef.current = true;
      triggerTactile('light');
    } else if (normMag < 0.8) {
      rimTickedRef.current = false;
    }

    if (normMag < deadzone) {
      setKnob({ x: clampedX, y: clampedY, offsetX, offsetY, angleDeg, mag: normMag, active: true });
      onMove(0, 0);
      return;
    }

    const scaled = Math.min(1, ((normMag - deadzone) / (1 - deadzone)) * sensitivity);
    const nx = Number(((clampedX / (clampedDist || 1)) * scaled).toFixed(3));
    const ny = Number(((clampedY / (clampedDist || 1)) * scaled).toFixed(3));
    setKnob({ x: clampedX, y: clampedY, offsetX, offsetY, angleDeg, mag: scaled, active: true });
    onMove(nx, ny);
  };

  const handlePointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (disabled) return;
    e.preventDefault();
    unlockHaptics();
    if (pointerIdRef.current !== null) return;
    pointerIdRef.current = e.pointerId;
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Ignore pointer capture errors
    }

    let offsetX = 0;
    let offsetY = 0;
    if (floating && padRef.current && zoneRef.current) {
      const zoneRect = zoneRef.current.getBoundingClientRect();
      const padRect = padRef.current.getBoundingClientRect();
      const restCx = padRect.left + padRect.width / 2;
      const restCy = padRect.top + padRect.height / 2;
      const maxOffX = Math.max(0, (zoneRect.width - padRect.width) / 2);
      const maxOffY = Math.max(0, (zoneRect.height - padRect.height) / 2);
      offsetX = Math.max(-maxOffX, Math.min(maxOffX, e.clientX - restCx));
      offsetY = Math.max(-maxOffY, Math.min(maxOffY, e.clientY - restCy));
      originRef.current = { x: restCx + offsetX, y: restCy + offsetY };
    } else if (padRef.current) {
      const rect = padRef.current.getBoundingClientRect();
      originRef.current = { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
    }

    triggerTactile('light');
    updateFromClient(e.clientX, e.clientY, offsetX, offsetY);
  };

  const handlePointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (pointerIdRef.current !== e.pointerId) return;
    e.preventDefault();
    updateFromClient(e.clientX, e.clientY, knob.offsetX, knob.offsetY);
  };

  const handlePointerEnd = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (pointerIdRef.current !== e.pointerId) return;
    e.preventDefault();
    try {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    } catch {
      // Ignore
    }
    releaseStick();
  };

  return (
    <div
      ref={zoneRef}
      className={`touch-stick-slot ${sizeClass} ${floating ? 'floating-zone' : ''}`}
      onPointerDown={floating ? handlePointerDown : undefined}
      onPointerMove={floating ? handlePointerMove : undefined}
      onPointerUp={floating ? handlePointerEnd : undefined}
      onPointerCancel={floating ? handlePointerEnd : undefined}
    >
      <div
        ref={padRef}
        className={`touch-stick-well ${sizeClass} ${knob.active ? 'active' : ''} ${disabled ? 'disabled' : ''}`}
        style={
          {
            '--ds-intensity': knob.mag.toFixed(2),
            '--ds-angle': `${knob.angleDeg.toFixed(1)}deg`,
            transform:
              knob.offsetX !== 0 || knob.offsetY !== 0
                ? `translate3d(${knob.offsetX}px, ${knob.offsetY}px, 0)`
                : undefined,
          } as CSSProperties
        }
        onPointerDown={!floating ? handlePointerDown : undefined}
        onPointerMove={!floating ? handlePointerMove : undefined}
        onPointerUp={!floating ? handlePointerEnd : undefined}
        onPointerCancel={!floating ? handlePointerEnd : undefined}
        onContextMenu={(e) => e.preventDefault()}
        data-testid={testId}
        role="slider"
        aria-label={label}
      >
        <div className="touch-stick-orbit" />
        {knob.active && knob.mag > 0.12 && <div className="touch-stick-beam" />}
        <div
          className="touch-stick-knob"
          style={{
            transform: `translate3d(${knob.x}px, ${knob.y}px, 0) scale(${knob.active ? 1.04 : 1})`,
          }}
        >
          <div className="touch-stick-dish" />
          <span className="touch-stick-tag">{label}</span>
        </div>
      </div>
      <span className="touch-stick-caption">
        {floating ? `${subLabel} · FLOAT` : subLabel}
      </span>
    </div>
  );
}

type GlyphShape = 'cross' | 'circle' | 'triangle' | 'square';

function PsGlyph({ shape }: { shape: GlyphShape }) {
  if (shape === 'triangle') {
    return (
      <svg viewBox="0 0 24 24" className="ds-glyph" aria-hidden="true">
        <polygon points="12,4.5 20.5,19 3.5,19" />
      </svg>
    );
  }
  if (shape === 'circle') {
    return (
      <svg viewBox="0 0 24 24" className="ds-glyph" aria-hidden="true">
        <circle cx="12" cy="12" r="7.2" />
      </svg>
    );
  }
  if (shape === 'square') {
    return (
      <svg viewBox="0 0 24 24" className="ds-glyph" aria-hidden="true">
        <rect x="5.2" y="5.2" width="13.6" height="13.6" rx="1.6" />
      </svg>
    );
  }
  return (
    <svg viewBox="0 0 24 24" className="ds-glyph" aria-hidden="true">
      <line x1="6.2" y1="6.2" x2="17.8" y2="17.8" />
      <line x1="17.8" y1="6.2" x2="6.2" y2="17.8" />
    </svg>
  );
}

export function DualSensePad({
  profile,
  playerId,
  accentColor,
  loadoutId,
  disabled,
  hp,
  maxHp,
  ammo,
  maxAmmo,
  hud,
  settings,
  transportLabel,
  onVectorChange,
  onAction,
  onStartFireHold,
  onStopFireHold,
}: DualSensePadProps) {
  const leftStickRef = useRef({ x: 0, y: 0 });
  const rightStickRef = useRef({ x: 0, y: 0 });
  const rightFireActiveRef = useRef(false);
  const [pressedMap, setPressedMap] = useState<Record<string, boolean>>({});

  const handleLeftStick = useCallback(
    (lx: number, ly: number) => {
      leftStickRef.current = { x: lx, y: ly };
      onVectorChange(lx, ly);
    },
    [onVectorChange]
  );

  const handleRightStick = useCallback(
    (rx: number, ry: number) => {
      rightStickRef.current = { x: rx, y: ry };
      const leftIdle = Math.hypot(leftStickRef.current.x, leftStickRef.current.y) < 0.12;
      const rightMag = Math.hypot(rx, ry);
      if (leftIdle && rightMag > 0.12) {
        onVectorChange(rx, ry);
      } else if (leftIdle && rightMag === 0) {
        onVectorChange(0, 0);
      }
      if (rightMag >= 0.7 && !rightFireActiveRef.current) {
        rightFireActiveRef.current = true;
        triggerGameHaptic('arena-shooter', 'fire');
        onStartFireHold?.();
      } else if (rightMag < 0.45 && rightFireActiveRef.current) {
        rightFireActiveRef.current = false;
        onStopFireHold?.();
      }
    },
    [onStartFireHold, onStopFireHold, onVectorChange]
  );

  useEffect(() => {
    return () => {
      if (rightFireActiveRef.current) {
        rightFireActiveRef.current = false;
        onStopFireHold?.();
      }
    };
  }, [onStopFireHold]);

  const setVisualPressed = (id: string, down: boolean) => {
    setPressedMap((prev) => (prev[id] === down ? prev : { ...prev, [id]: down }));
  };

  const triggerButtonDown = (
    id: string,
    _padButton: string,
    hapticKey: string,
    modeAction?: PlayerActionKind,
    holdFire = false
  ) => {
    if (disabled) return;
    unlockHaptics();
    setVisualPressed(id, true);
    triggerGameHaptic(profile, hapticKey);

    if (holdFire) {
      onStartFireHold?.();
      return;
    }

    if (modeAction) {
      onAction?.(modeAction);
    }
  };

  const triggerButtonUp = (
    id: string,
    _padButton: string,
    holdFire = false
  ) => {
    setVisualPressed(id, false);
    if (holdFire) {
      onStopFireHold?.();
    }
  };

  const bindBtn = (
    id: string,
    padButton: string,
    hapticKey: string,
    modeAction?: PlayerActionKind,
    opts?: { holdFire?: boolean }
  ) => ({
    onPointerDown: (e: ReactPointerEvent<HTMLButtonElement>) => {
      e.preventDefault();
      try {
        e.currentTarget.setPointerCapture(e.pointerId);
      } catch {
        // Ignore
      }
      triggerButtonDown(id, padButton, hapticKey, modeAction, opts?.holdFire);
    },
    onPointerUp: (e: ReactPointerEvent<HTMLButtonElement>) => {
      e.preventDefault();
      triggerButtonUp(id, padButton, opts?.holdFire);
    },
    onPointerCancel: () => triggerButtonUp(id, padButton, opts?.holdFire),
    onContextMenu: (e: ReactPointerEvent<HTMLButtonElement>) => e.preventDefault(),
  });

  const weapon = getWeaponDef(loadoutId as WeaponId | undefined);

  // Clean centered status pill — adapts per game, zero shoulder buttons!
  const renderStatusBar = () => {
    const hpList =
      typeof hp === 'number' && typeof maxHp === 'number' && maxHp > 0
        ? Array.from({ length: maxHp }, (_, idx) => idx < hp)
        : null;
    const ammoList =
      typeof ammo === 'number' && typeof maxAmmo === 'number' && maxAmmo > 0
        ? Array.from({ length: maxAmmo }, (_, idx) => idx < ammo)
        : null;
    return (
      <div className="touch-center-island">
        <div className="touch-island-row">
          <div className="touch-telemetry-core">
            {hpList && (
              <div className="ds-led-row" aria-label={`HP ${hp} of ${maxHp}`}>
                {hpList.map((on, i) => (
                  <span key={i} className={`ds-hp-pip ${on ? 'on' : ''}`}>
                    ♥
                  </span>
                ))}
              </div>
            )}
            {ammoList && (
              <div className="ds-ammo-strip" aria-label={`Ammo ${ammo} of ${maxAmmo}`}>
                {ammoList.map((on, i) => (
                  <span key={i} className={`ds-ammo-cell ${on ? 'on' : ''}`} />
                ))}
              </div>
            )}
            <span className="touch-stat-chip">{weapon.name.toUpperCase()}</span>
          </div>
        </div>
      </div>
    );
  };

  // Tailored Right-Thumb Action Cluster for Arena Shooter (NO L1/L2/R1/R2!)
  const renderRightCluster = () => (
    <div className="touch-right-arc-cluster arena-mode" role="group" aria-label="Aim and Combat Controls">
      <div className="touch-right-stick-pos">
        <AnalogStick
          label="AIM"
          subLabel="AIM · SHOOT"
          disabled={disabled}
          sizeClass="compact"
          sensitivity={settings.sensitivity}
          deadzone={settings.deadzone}
          testId="right-stick"
          onMove={handleRightStick}
        />
      </div>

      <button
        type="button"
        className={`ps-arc-btn arena-dash ${pressedMap.B ? 'active' : ''}`}
        disabled={disabled}
        data-testid="dash-btn"
        {...bindBtn('B', 'B', 'dash', 'dash')}
      >
        <PsGlyph shape="circle" />
        <span>DASH</span>
      </button>

      <button
        type="button"
        className={`ps-arc-btn ps-arc-hero arena-fire ${pressedMap.A ? 'active' : ''}`}
        disabled={disabled}
        data-testid="fire-btn"
        {...bindBtn('A', 'A', 'fire', 'fire', { holdFire: true })}
      >
        <PsGlyph shape="cross" />
        <span>FIRE</span>
      </button>
    </div>
  );

  return (
    <div
      className={`touchpad-surface ${settings.leftHanded ? 'left-handed' : ''}`}
      style={
        {
          '--ds-accent': accentColor,
          '--ctrl-scale': String(settings.buttonScale),
        } as CSSProperties
      }
      data-testid="dualsense-pad"
      data-mode={profile}
    >
      <div className="touchpad-top-bar single-center">{renderStatusBar()}</div>

      <div className="touchpad-play-deck">
        <div className="touch-left-zone">
          <AnalogStick
            label="MOVE"
            subLabel="MOVE"
            disabled={disabled}
            sizeClass="large"
            floating={settings.stickMode === 'floating'}
            sensitivity={settings.sensitivity}
            deadzone={settings.deadzone}
            testId="left-stick"
            onMove={handleLeftStick}
          />
        </div>

        <div className="touch-right-zone">{renderRightCluster()}</div>
      </div>
    </div>
  );
}
