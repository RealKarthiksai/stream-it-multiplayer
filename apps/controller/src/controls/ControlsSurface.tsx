import { useCallback, useEffect, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent } from 'react';
import type { ControllerProfileData } from './profileLoader.js';
import { ActionCluster, type AbilityStatePayload } from './ActionCluster.js';
import { FloatingStick } from './FloatingStick.js';
import { PhoneHud } from './PhoneHud.js';
import { PauseButton } from './PauseButton.js';
import { RotateOverlay } from './RotateOverlay.js';
import { OnboardingOverlay } from './OnboardingOverlay.js';
import {
  computeActionArc,
  computeControlScale,
  mirrorActionPositions,
  computeFloatingStickBase,
  type ActionArcLayout,
  type SafeInsets,
} from './geometry.js';
import { canPressAbility, hitTestButton, shouldSwitchButton, type HitButtonPosition } from './hitTest.js';
import { classifyGesture, directionFromFlick, shouldArmCharge } from './gestures.js';
import { applyStickResponse } from './stickMath.js';
import { triggerTactile } from '../utils/tactile.js';
import { TouchInputSource } from './InputSource.js';

type PointerKind = 'stick' | 'button';

/** Fixed stick anchor matching FloatingStick's CSS ghost (18.75% / mirrored 81.25%). */
function fixedStickCenter(
  width: number,
  height: number,
  scale: number,
  mirror: boolean,
): { x: number; y: number } {
  return { x: width * (mirror ? 0.8125 : 0.1875), y: height - 130 * scale };
}

interface ActivePointer {
  kind: PointerKind;
  slot?: 'main' | 's1' | 's2' | 's3' | 's4';
  startX: number;
  startY: number;
  startTime: number;
  chargeTimer?: number;
  moved: number;
}

export function ControlsSurface({
  profile,
  disabled,
  mirror,
  sizeSetting,
  abilityStates,
  hp,
  meter,
  ammo,
  onVectorChange,
  onSlotDown,
  onSlotUp,
  onGesture,
  onPause,
  stickMode = 'floating',
  deadzone,
  sensitivity = 1,
}: {
  profile: ControllerProfileData;
  disabled: boolean;
  mirror: boolean;
  sizeSetting: number;
  stickMode?: 'fixed' | 'floating';
  deadzone?: number;
  sensitivity?: number;
  abilityStates: Partial<Record<AbilityStatePayload['slot'], AbilityStatePayload>>;
  hp?: number;
  meter?: number;
  ammo?: number;
  onVectorChange: (lx: number, ly: number) => void;
  onSlotDown: (slot: AbilityStatePayload['slot']) => void;
  onSlotUp: (slot: AbilityStatePayload['slot']) => void;
  onGesture: (gesture: number) => void;
  onPause: () => void;
}) {
  const surfaceRef = useRef<HTMLDivElement>(null);
  const baseRef = useRef<HTMLDivElement>(null);
  const knobRef = useRef<HTMLDivElement>(null);
  const stickOriginRef = useRef({ x: 0, y: 0 });
  const pointersRef = useRef<Map<number, ActivePointer>>(new Map());
  const touchInputSourceRef = useRef(
    new TouchInputSource((frame) => onVectorChange(frame.lx, frame.ly))
  );
  const [portrait, setPortrait] = useState(false);
  const [showOnboarding, setShowOnboarding] = useState(() => {
    try {
      return localStorage.getItem(`pulse-arena:guide:${profile.id}`) !== 'seen';
    } catch {
      return true;
    }
  });
  const [layout, setLayout] = useState<{ width: number; height: number; scale: number; positions: ActionArcLayout }>({
    width: 800,
    height: 360,
    scale: 1,
    positions: computeActionArc(800, 360, 1),
  });

  const updateLayout = useCallback(() => {
    const rect = surfaceRef.current?.getBoundingClientRect();
    if (!rect) return;
    const styles = getComputedStyle(document.documentElement);
    const parseInset = (name: string) => Number.parseFloat(styles.getPropertyValue(name)) || 0;
    const insets: SafeInsets = {
      top: parseInset('--safe-top'),
      right: parseInset('--safe-right'),
      bottom: parseInset('--safe-bottom'),
      left: parseInset('--safe-left'),
    };
    const scale = computeControlScale(rect.width, rect.height, sizeSetting);
    let positions = computeActionArc(rect.width, rect.height, scale, insets);
    if (mirror) positions = mirrorActionPositions(positions, rect.width, insets);
    setLayout({ width: rect.width, height: rect.height, scale, positions });
    setPortrait(rect.height > rect.width);
    if (stickMode === 'fixed' && baseRef.current) {
      const center = fixedStickCenter(rect.width, rect.height, scale, mirror);
      baseRef.current.style.left = `${center.x}px`;
      baseRef.current.style.top = `${center.y - 120 * scale}px`;
      baseRef.current.classList.add('active');
    } else if (stickMode !== 'fixed' && baseRef.current) {
      baseRef.current.style.left = '';
      baseRef.current.style.top = '';
    }
  }, [mirror, sizeSetting, stickMode]);

  const releaseAll = useCallback(() => {
    for (const active of pointersRef.current.values()) {
      if (active.chargeTimer) window.clearTimeout(active.chargeTimer);
      if (active.slot) onSlotUp(active.slot);
    }
    pointersRef.current.clear();
    touchInputSourceRef.current.release();
    onGesture(0);
    if (knobRef.current) knobRef.current.style.transform = 'translate(-50%, -50%)';
    if (baseRef.current && stickMode !== 'fixed') baseRef.current.classList.remove('active');
  }, [onGesture, onSlotUp, stickMode]);

  useEffect(() => {
    updateLayout();
    const observer = new ResizeObserver(updateLayout);
    if (surfaceRef.current) observer.observe(surfaceRef.current);
    window.addEventListener('orientationchange', releaseAll);
    window.addEventListener('blur', releaseAll);
    document.addEventListener('visibilitychange', releaseAll);
    return () => {
      observer.disconnect();
      window.removeEventListener('orientationchange', releaseAll);
      window.removeEventListener('blur', releaseAll);
      document.removeEventListener('visibilitychange', releaseAll);
      releaseAll();
    };
  }, [updateLayout, releaseAll]);

  const clearCharge = (active: ActivePointer) => {
    if (active.chargeTimer) {
      window.clearTimeout(active.chargeTimer);
      active.chargeTimer = undefined;
    }
  };

  const armCharge = (active: ActivePointer) => {
    clearCharge(active);
    if (active.slot && shouldArmCharge(active.slot)) {
      active.chargeTimer = window.setTimeout(() => {
        onGesture(9);
        triggerTactile('medium');
      }, 250);
    }
  };

  const buttonPositions = (): HitButtonPosition[] => profile.slots.map((slot) => {
    const position = layout.positions[slot.slot];
    return { slot: slot.slot, x: position.x, y: position.y, radius: position.radius };
  });

  const handlePointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (disabled || pointersRef.current.size >= 5) return;
    event.preventDefault();
    const rect = surfaceRef.current?.getBoundingClientRect();
    if (!rect) return;
    const x = event.clientX - rect.left;
    const y = event.clientY - rect.top;
    // Some mobile browsers report a wide contact ellipse for a normal thumb; only a
    // true palm-sized contact (>=100 px) should be ignored.
    if (event.width > 100 || event.height > 100) return;
    if (x < 16 || x > rect.width - 16) return;
    if (x > rect.width * 0.42 && x < rect.width * 0.58) return;

    try { event.currentTarget.setPointerCapture(event.pointerId); } catch {}

    const inStickZone = mirror ? x > rect.width * 0.58 : x < rect.width * 0.42;
    if (inStickZone) {
      const styles = getComputedStyle(document.documentElement);
      const parseInset = (name: string) => Number.parseFloat(styles.getPropertyValue(name)) || 0;
      const insets: SafeInsets = {
        top: parseInset('--safe-top'),
        right: parseInset('--safe-right'),
        bottom: parseInset('--safe-bottom'),
        left: parseInset('--safe-left'),
      };
      const base =
        stickMode === 'fixed'
          ? fixedStickCenter(rect.width, rect.height, layout.scale, mirror)
          : computeFloatingStickBase(
              { x, y },
              rect.width,
              rect.height,
              layout.scale,
              insets,
              mirror,
            );
      stickOriginRef.current = base;
      if (baseRef.current) {
        baseRef.current.style.left = `${base.x}px`;
        baseRef.current.style.top = `${base.y - 120 * layout.scale}px`;
        baseRef.current.classList.add('active');
      }
      pointersRef.current.set(event.pointerId, {
        kind: 'stick',
        startX: x,
        startY: y,
        startTime: performance.now(),
        moved: 0,
      });
      triggerTactile('light');
      return;
    }

    const slot = hitTestButton({ x, y }, buttonPositions(), 12) as
      | AbilityStatePayload['slot']
      | null;
    if (!slot) return;
    const abilityState = abilityStates[slot]?.state ?? 'ready';
    if (!canPressAbility(abilityState)) return;
    const startTime = performance.now();
    const active: ActivePointer = {
      kind: 'button',
      slot: slot as ActivePointer['slot'],
      startX: x,
      startY: y,
      startTime,
      moved: 0,
    };
    armCharge(active);
    pointersRef.current.set(event.pointerId, active);
    onSlotDown(active.slot!);
    triggerTactile('light');
  };

  const handlePointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const active = pointersRef.current.get(event.pointerId);
    if (!active) return;
    event.preventDefault();
    const rect = surfaceRef.current?.getBoundingClientRect();
    if (!rect) return;
    const x = event.clientX - rect.left;
    const y = event.clientY - rect.top;

    if (active.kind === 'stick') {
      const dx = x - stickOriginRef.current.x;
      const dy = y - stickOriginRef.current.y;
      const radius = 60 * layout.scale;
      const distance = Math.hypot(dx, dy);
      const clamped = distance > radius ? radius / distance : 1;
      const knobX = dx * clamped;
      const knobY = dy * clamped;
      if (knobRef.current) knobRef.current.style.transform = `translate(calc(-50% + ${knobX}px), calc(-50% + ${knobY}px))`;
      const normalized = applyStickResponse(
        knobX / radius,
        knobY / radius,
        deadzone ?? profile.stick.deadzone,
        1,
        profile.stick.snap8,
      );
      const sens = Math.max(0.5, Math.min(2, sensitivity));
      const outMag = Math.hypot(normalized.lx, normalized.ly) * sens;
      const outScale = outMag > 1 ? 1 / Math.hypot(normalized.lx, normalized.ly) : sens;
      touchInputSourceRef.current.emitIntent({
        lx: normalized.lx * outScale,
        ly: normalized.ly * outScale,
        rx: 0,
        ry: 0,
        buttons: 0,
      });
      return;
    }

    active.moved = Math.max(active.moved, Math.hypot(x - active.startX, y - active.startY));
    const slot = hitTestButton({ x, y }, buttonPositions(), 12);
    if (slot && slot !== active.slot && active.slot) {
      const activePosition = layout.positions[active.slot];
      const hysteresis = active.slot === 'main' ? 20 : 14;
      if (!shouldSwitchButton(activePosition, { x, y }, activePosition.radius, hysteresis)) return;
      onSlotUp(active.slot!);
      active.slot = slot as ActivePointer['slot'];
      if (active.slot) {
        onSlotDown(active.slot);
        armCharge(active);
      }
    }
  };

  const handlePointerUp = (event: ReactPointerEvent<HTMLDivElement>) => {
    const active = pointersRef.current.get(event.pointerId);
    if (!active) return;
    event.preventDefault();
    if (active.chargeTimer) window.clearTimeout(active.chargeTimer);
    const elapsed = performance.now() - active.startTime;
    if (active.kind === 'button' && active.slot) {
      const rect = surfaceRef.current?.getBoundingClientRect();
      const x = rect ? event.clientX - rect.left : 0;
      const y = rect ? event.clientY - rect.top : 0;
      const dx = x - active.startX;
      const dy = y - active.startY;
      const flick = elapsed < 180 && Math.hypot(dx, dy) >= 28;
      const classification = flick ? 'flick' : classifyGesture(elapsed, active.moved, 250);
      if (classification === 'flick') onGesture(directionFromFlick(dx, dy));
      if (classification === 'charge') onGesture(10);
      onSlotUp(active.slot!);
    }
    if (active.kind === 'stick') {
      touchInputSourceRef.current.release();
      if (knobRef.current) knobRef.current.style.transform = 'translate(-50%, -50%)';
      if (baseRef.current) baseRef.current.classList.remove('active');
    }
    pointersRef.current.delete(event.pointerId);
  };

  const handlePointerCancel = (event: ReactPointerEvent<HTMLDivElement>) => {
    const active = pointersRef.current.get(event.pointerId);
    if (!active) return;
    clearCharge(active);
    if (active.slot) onSlotUp(active.slot);
    if (active.kind === 'stick') {
      touchInputSourceRef.current.release();
      if (knobRef.current) knobRef.current.style.transform = 'translate(-50%, -50%)';
      if (baseRef.current) baseRef.current.classList.remove('active');
    }
    pointersRef.current.delete(event.pointerId);
  };

  const dismissOnboarding = () => {
    try { localStorage.setItem(`pulse-arena:guide:${profile.id}`, 'seen'); } catch {}
    setShowOnboarding(false);
  };

  const style: CSSProperties = { '--controls-scale': layout.scale } as CSSProperties;

  return (
    <div
      ref={surfaceRef}
      className="controls-surface"
      style={style}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerCancel={handlePointerCancel}
      onLostPointerCapture={handlePointerCancel}
      onContextMenu={(event) => event.preventDefault()}
    >
      {portrait && <RotateOverlay />}
      <PhoneHud hp={hp} meter={meter} ammo={ammo} />
      <PauseButton onPause={onPause} />
      <FloatingStick
        baseRef={baseRef}
        knobRef={knobRef}
        active={stickMode === 'fixed' || pointersRef.current.size > 0}
        mirrored={mirror}
      />
      <ActionCluster
        profile={profile}
        positions={layout.positions}
        states={abilityStates}
        showLabels={true}
      />
      <OnboardingOverlay visible={showOnboarding && !portrait} onDismiss={dismissOnboarding} />
    </div>
  );
}
