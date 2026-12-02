import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import type { ControllerProfile } from '../../../../shared/types/index.js';
import type {
  ControllerHudPayload,
  PlayerActionKind,
} from '../../../../shared/events/index.js';
import {
  CROWD_MODIFIERS,
  type CrowdModifierId,
  getKombatFighter,
  getRaidClass,
} from '../../../../shared/game/rosters.js';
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
  onCrowdVote?: (modifierId: CrowdModifierId) => void;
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
  onCrowdVote,
  onStartFireHold,
  onStopFireHold,
  onPadStateChange,
}: DualSensePadProps) {
  const leftStickRef = useRef({ x: 0, y: 0 });
  const rightStickRef = useRef({ x: 0, y: 0 });
  const buttonsRef = useRef<Record<string, boolean>>({});
  const rightFireActiveRef = useRef(false);
  const [pressedMap, setPressedMap] = useState<Record<string, boolean>>({});
  const [kombatDpad, setKombatDpad] = useState(false);
  const [votedMod, setVotedMod] = useState<CrowdModifierId | null>(null);

  const emitGamepad = useCallback(() => {
    if (profile !== 'pro-gamepad' || !onPadStateChange) return;
    onPadStateChange(
      leftStickRef.current.x,
      leftStickRef.current.y,
      { ...buttonsRef.current },
      rightStickRef.current.x,
      rightStickRef.current.y
    );
  }, [onPadStateChange, profile]);

  const handleLeftStick = useCallback(
    (lx: number, ly: number) => {
      leftStickRef.current = { x: lx, y: ly };
      if (profile === 'pro-gamepad') {
        emitGamepad();
      } else {
        onVectorChange(lx, ly);
      }
    },
    [emitGamepad, onVectorChange, profile]
  );

  const handleRightStick = useCallback(
    (rx: number, ry: number) => {
      rightStickRef.current = { x: rx, y: ry };
      if (profile === 'pro-gamepad') {
        emitGamepad();
        return;
      }
      const leftIdle = Math.hypot(leftStickRef.current.x, leftStickRef.current.y) < 0.12;
      const rightMag = Math.hypot(rx, ry);
      if (leftIdle && rightMag > 0.12) {
        onVectorChange(rx, ry);
      } else if (leftIdle && rightMag === 0) {
        onVectorChange(0, 0);
      }
      if (profile === 'arena-shooter') {
        if (rightMag >= 0.7 && !rightFireActiveRef.current) {
          rightFireActiveRef.current = true;
          triggerGameHaptic('arena-shooter', 'fire');
          onStartFireHold?.();
        } else if (rightMag < 0.45 && rightFireActiveRef.current) {
          rightFireActiveRef.current = false;
          onStopFireHold?.();
        }
      }
    },
    [emitGamepad, onStartFireHold, onStopFireHold, onVectorChange, profile]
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
    padButton: string,
    hapticKey: string,
    modeAction?: PlayerActionKind,
    holdFire = false
  ) => {
    if (disabled) return;
    unlockHaptics();
    setVisualPressed(id, true);
    triggerGameHaptic(profile, hapticKey);

    if (profile === 'pro-gamepad') {
      buttonsRef.current = { ...buttonsRef.current, [padButton]: true };
      emitGamepad();
      return;
    }

    if (holdFire && profile === 'arena-shooter') {
      onStartFireHold?.();
      return;
    }

    if (modeAction) {
      onAction?.(modeAction);
    }
  };

  const triggerButtonUp = (
    id: string,
    padButton: string,
    holdFire = false,
    releaseBlock = false
  ) => {
    setVisualPressed(id, false);
    if (profile === 'pro-gamepad') {
      if (buttonsRef.current[padButton]) {
        buttonsRef.current = { ...buttonsRef.current, [padButton]: false };
        emitGamepad();
      }
      return;
    }
    if (holdFire && profile === 'arena-shooter') {
      onStopFireHold?.();
    }
    if (releaseBlock && (profile === 'kombat-fighter' || profile === 'smash-brawler')) {
      onAction?.('block_release');
    }
  };

  const bindBtn = (
    id: string,
    padButton: string,
    hapticKey: string,
    modeAction?: PlayerActionKind,
    opts?: { holdFire?: boolean; releaseBlock?: boolean }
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
      triggerButtonUp(id, padButton, opts?.holdFire, opts?.releaseBlock);
    },
    onPointerCancel: () => triggerButtonUp(id, padButton, opts?.holdFire, opts?.releaseBlock),
    onContextMenu: (e: ReactPointerEvent<HTMLButtonElement>) => e.preventDefault(),
  });

  const dpadMove = (dx: number, dy: number, dir: string) => ({
    onPointerDown: (e: ReactPointerEvent<HTMLButtonElement>) => {
      e.preventDefault();
      if (disabled) return;
      unlockHaptics();
      setVisualPressed(dir, true);
      triggerGameHaptic(profile, 'dpad');
      if (profile === 'pro-gamepad') {
        buttonsRef.current = { ...buttonsRef.current, [dir]: true };
        emitGamepad();
      } else {
        onVectorChange(dx, dy);
      }
    },
    onPointerUp: (e: ReactPointerEvent<HTMLButtonElement>) => {
      e.preventDefault();
      setVisualPressed(dir, false);
      if (profile === 'pro-gamepad') {
        buttonsRef.current = { ...buttonsRef.current, [dir]: false };
        emitGamepad();
      } else {
        onVectorChange(0, 0);
      }
    },
    onPointerCancel: () => {
      setVisualPressed(dir, false);
      if (profile === 'pro-gamepad') {
        buttonsRef.current = { ...buttonsRef.current, [dir]: false };
        emitGamepad();
      } else {
        onVectorChange(0, 0);
      }
    },
    onContextMenu: (e: ReactPointerEvent<HTMLButtonElement>) => e.preventDefault(),
  });

  const kombatHud = hud?.kombat;
  const smashHud = hud?.smash;
  const raidHud = hud?.raid;

  // Vice Kombat special states: Finish Him & Spectator Queue
  if (profile === 'kombat-fighter' && kombatHud) {
    const fighterDef = getKombatFighter(loadoutId);
    const finishState = kombatHud.finishHim;
    if (finishState?.active && finishState.winnerId === playerId) {
      const nextStep = finishState.sequence[finishState.progress];
      const btns: Array<{ label: string; symbol: string; action: PlayerActionKind }> = [
        { label: '← LEFT', symbol: 'LEFT', action: 'fatality_left' },
        { label: '↓ DOWN', symbol: 'DOWN', action: 'fatality_down' },
        { label: '→ RIGHT', symbol: 'RIGHT', action: 'fatality_right' },
        { label: 'FATAL!', symbol: 'FATAL', action: 'fatality_exec' },
      ];
      return (
        <div className="touchpad-surface" data-testid="fatality-prompt-pad">
          <div className="fatality-pad" style={{ margin: 'auto', maxWidth: 520, width: '100%' }}>
            <div className="fatality-banner">FINISH HIM</div>
            <div className="fatality-sub">
              {fighterDef.moves.fatalityName} · {(finishState.remainingMs / 1000).toFixed(1)}s
            </div>
            <div className="fatality-code-strip">
              {finishState.sequence.map((sym, idx) => (
                <span
                  key={idx}
                  className={`fatality-step ${
                    idx < finishState.progress ? 'done' : idx === finishState.progress ? 'next' : ''
                  }`}
                >
                  {sym}
                </span>
              ))}
            </div>
            <div className="fatality-btn-grid">
              {btns.map((b) => (
                <button
                  key={b.action}
                  type="button"
                  className={`fatality-input-btn ${nextStep === b.symbol ? 'highlight' : ''}`}
                  onPointerDown={(e) => {
                    e.preventDefault();
                    triggerGameHaptic('kombat-fighter', 'heavy');
                    onAction?.(b.action);
                  }}
                >
                  {b.label}
                </button>
              ))}
            </div>
          </div>
        </div>
      );
    }

    const isQueued = !kombatHud.activePlayerIds.includes(playerId);
    if (isQueued) {
      const queueIdx = kombatHud.queuePlayerIds.indexOf(playerId);
      return (
        <div className="touchpad-surface" data-testid="kombat-spectator-pad">
          <div className="spectator-queue-pad" style={{ margin: 'auto', maxWidth: 620, width: '100%' }}>
            <div className="queue-banner">UP NEXT #{queueIdx >= 0 ? queueIdx + 1 : '1'}</div>
            <p className="queue-sub">Vote for an arena modifier while waiting for your match:</p>
            <div className="crowd-vote-grid">
              {CROWD_MODIFIERS.map((mod) => (
                <button
                  key={mod.id}
                  type="button"
                  className={`crowd-vote-btn ${votedMod === mod.id ? 'voted' : ''}`}
                  disabled={votedMod !== null}
                  onClick={() => {
                    setVotedMod(mod.id);
                    triggerTactile('medium');
                    onCrowdVote?.(mod.id);
                  }}
                >
                  <strong>{mod.label}</strong>
                  <span>{mod.description}</span>
                </button>
              ))}
            </div>
          </div>
        </div>
      );
    }
  }

  // Clean centered status pill — adapts per game, zero shoulder buttons!
  const renderStatusBar = () => {
    if (profile === 'arena-shooter') {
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
            </div>
          </div>
        </div>
      );
    }

    if (profile === 'kombat-fighter') {
      const fighterDef = getKombatFighter(loadoutId);
      const myFighter = kombatHud?.fighters.find((f) => f.playerId === playerId);
      const meter = myFighter?.meter ?? 0;
      return (
        <div className="touch-center-island">
          <div className="touch-island-row">
            <button
              type="button"
              className="touch-mini-pill"
              onClick={() => setKombatDpad((prev) => !prev)}
            >
              {kombatDpad ? 'USE STICK' : 'USE D-PAD'}
            </button>
            <div className="touch-telemetry-core">
              <span className="touch-island-label">{fighterDef.name.toUpperCase()}</span>
              <span className="touch-stat-chip">
                HP {myFighter?.hp ?? 100} · METER {meter}%
              </span>
            </div>
          </div>
        </div>
      );
    }

    if (profile === 'smash-brawler') {
      const me = smashHud?.fighters.find((f) => f.playerId === playerId);
      const pct = me?.damagePct ?? 0;
      const stocks = me?.stocks ?? 3;
      return (
        <div className="touch-center-island">
          <div className="touch-island-row">
            <div className="touch-telemetry-core">
              <span className="touch-stat-chip">{pct}% DMG</span>
              <span className="touch-island-label">{'●'.repeat(Math.max(0, stocks))}</span>
            </div>
          </div>
        </div>
      );
    }

    if (profile === 'boss-raid') {
      const cls = getRaidClass(loadoutId);
      const myHero = raidHud?.heroes.find((h) => h.playerId === playerId);
      const ult = myHero?.ultimateCharge ?? 0;
      return (
        <div className="touch-center-island">
          <div className="touch-island-row">
            <div className="touch-telemetry-core">
              <span className="touch-island-label">{cls.name.toUpperCase()}</span>
              <span className="touch-stat-chip">ULT {ult}%</span>
            </div>
          </div>
        </div>
      );
    }

    return (
      <div className="touch-center-island">
        <div className="touch-island-row">
          <button
            type="button"
            className={`touch-mini-pill ${pressedMap.BACK ? 'active' : ''}`}
            disabled={disabled}
            {...bindBtn('BACK', 'BACK', 'dpad')}
          >
            BACK
          </button>
          <div className="touch-telemetry-core">
            <span className="touch-island-label">{transportLabel ?? 'PC BRIDGE'}</span>
          </div>
          <button
            type="button"
            className={`touch-mini-pill ${pressedMap.START ? 'active' : ''}`}
            disabled={disabled}
            {...bindBtn('START', 'START', 'dpad')}
          >
            START
          </button>
        </div>
      </div>
    );
  };

  // Tailored Right-Thumb Action Cluster per Game (NO L1/L2/R1/R2!)
  const renderRightCluster = () => {
    // 1. ARENA SHOOTER: Aim Stick + Primary FIRE & Secondary DASH
    if (profile === 'arena-shooter') {
      return (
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
    }

    // 2. VICE KOMBAT: All fighting moves right under your thumb (LIGHT, HEAVY, SPECIAL, THROW, BLOCK, JUMP, OVERDRIVE)
    if (profile === 'kombat-fighter') {
      const fighterDef = getKombatFighter(loadoutId);
      const myFighter = kombatHud?.fighters.find((f) => f.playerId === playerId);
      const meterReady = (myFighter?.meter ?? 0) >= 100;
      return (
        <div className="touch-fighter-deck" role="group" aria-label="Fighter Controls">
          <div className="touch-fighter-utility">
            <button
              type="button"
              className={`touch-thumb-pill ${pressedMap.BLK ? 'active' : ''}`}
              disabled={disabled}
              {...bindBtn('BLK', 'LB', 'block', 'block', { releaseBlock: true })}
            >
              BLOCK
            </button>
            <button
              type="button"
              className={`touch-thumb-pill ${pressedMap.JMP ? 'active' : ''}`}
              disabled={disabled}
              {...bindBtn('JMP', 'UP', 'jump', 'jump')}
            >
              JUMP
            </button>
            <button
              type="button"
              className={`touch-thumb-pill ${meterReady ? 'ready' : ''} ${pressedMap.SUP ? 'active' : ''}`}
              disabled={disabled || !meterReady}
              {...bindBtn('SUP', 'RT', 'super', 'super')}
            >
              {meterReady ? 'OVERDRIVE' : 'METER'}
            </button>
          </div>
          <div className="touch-action-diamond">
            <button
              type="button"
              className={`ps-arc-btn ps-dia-top ${pressedMap.Y ? 'active' : ''}`}
              disabled={disabled}
              {...bindBtn('Y', 'Y', 'heavy', 'heavy')}
            >
              <PsGlyph shape="triangle" />
              <span>HEAVY</span>
            </button>
            <button
              type="button"
              className={`ps-arc-btn ps-dia-left ${pressedMap.X ? 'active' : ''}`}
              disabled={disabled}
              {...bindBtn('X', 'X', 'attack', 'attack')}
            >
              <PsGlyph shape="square" />
              <span>LIGHT</span>
            </button>
            <button
              type="button"
              className={`ps-arc-btn ps-dia-right ${pressedMap.B ? 'active' : ''}`}
              disabled={disabled}
              {...bindBtn('B', 'B', 'throw', 'throw')}
            >
              <PsGlyph shape="circle" />
              <span>THROW</span>
            </button>
            <button
              type="button"
              className={`ps-arc-btn ps-arc-hero ps-dia-bottom ${pressedMap.A ? 'active' : ''}`}
              disabled={disabled}
              {...bindBtn('A', 'A', 'special', 'special')}
            >
              <PsGlyph shape="cross" />
              <span>{fighterDef.moves.neutralSpecial.split(' ')[0] ?? 'SPECIAL'}</span>
            </button>
          </div>
        </div>
      );
    }

    // 3. ROOFTOP SMASH: SHIELD + DODGE pills + JUMP/ATTACK/SMASH/SPECIAL diamond
    if (profile === 'smash-brawler') {
      return (
        <div className="touch-fighter-deck" role="group" aria-label="Brawler Controls">
          <div className="touch-fighter-utility">
            <button
              type="button"
              className={`touch-thumb-pill ${pressedMap.SHD ? 'active' : ''}`}
              disabled={disabled}
              {...bindBtn('SHD', 'LB', 'block', 'block', { releaseBlock: true })}
            >
              SHIELD
            </button>
            <button
              type="button"
              className={`touch-thumb-pill ${pressedMap.DDG ? 'active' : ''}`}
              disabled={disabled}
              {...bindBtn('DDG', 'RB', 'dash', 'dash')}
            >
              DODGE
            </button>
          </div>
          <div className="touch-action-diamond">
            <button
              type="button"
              className={`ps-arc-btn ps-dia-top ${pressedMap.Y ? 'active' : ''}`}
              disabled={disabled}
              {...bindBtn('Y', 'Y', 'special', 'special')}
            >
              <PsGlyph shape="triangle" />
              <span>SPECIAL</span>
            </button>
            <button
              type="button"
              className={`ps-arc-btn ps-dia-left ${pressedMap.X ? 'active' : ''}`}
              disabled={disabled}
              {...bindBtn('X', 'X', 'attack', 'attack')}
            >
              <PsGlyph shape="square" />
              <span>ATTACK</span>
            </button>
            <button
              type="button"
              className={`ps-arc-btn ps-dia-right ${pressedMap.B ? 'active' : ''}`}
              disabled={disabled}
              {...bindBtn('B', 'B', 'heavy', 'heavy')}
            >
              <PsGlyph shape="circle" />
              <span>SMASH</span>
            </button>
            <button
              type="button"
              className={`ps-arc-btn ps-arc-hero ps-dia-bottom ${pressedMap.A ? 'active' : ''}`}
              disabled={disabled}
              {...bindBtn('A', 'A', 'jump', 'jump')}
            >
              <PsGlyph shape="cross" />
              <span>JUMP</span>
            </button>
          </div>
        </div>
      );
    }

    // 4. SYNDICATE RAID: Class primary, skill w/ cooldown, dodge, and ultimate
    if (profile === 'boss-raid') {
      const cls = getRaidClass(loadoutId);
      const isBoss = raidHud?.bossPlayerId === playerId || cls.id === 'boss';
      const myHero = raidHud?.heroes.find((h) => h.playerId === playerId);
      const ult = myHero?.ultimateCharge ?? 0;
      const skillCd = myHero?.skillCooldownMs ?? 0;
      const raidDisabled = disabled || Boolean(myHero?.downed);
      return (
        <div className="touch-action-diamond" role="group" aria-label="Raid Ability Controls">
          <button
            type="button"
            className={`ps-arc-btn ps-dia-top ${pressedMap.Y ? 'active' : ''}`}
            disabled={raidDisabled || (!isBoss && skillCd > 0)}
            {...bindBtn('Y', 'Y', 'special', 'special')}
          >
            <PsGlyph shape="triangle" />
            <span>{!isBoss && skillCd > 0 ? `${(skillCd / 1000).toFixed(1)}S` : cls.skillLabel.split(' ')[0]}</span>
          </button>
          <button
            type="button"
            className={`ps-arc-btn ps-dia-left ${pressedMap.X ? 'active' : ''} ${isBoss || ult >= 100 ? 'ready' : ''}`}
            disabled={raidDisabled || (!isBoss && ult < 100)}
            {...bindBtn('X', 'X', 'super', 'super')}
          >
            <PsGlyph shape="square" />
            <span>{isBoss || ult >= 100 ? 'ULT' : `${ult}%`}</span>
          </button>
          <button
            type="button"
            className={`ps-arc-btn ps-dia-right ${pressedMap.B ? 'active' : ''}`}
            disabled={raidDisabled}
            {...bindBtn('B', 'B', 'dash', 'dash')}
          >
            <PsGlyph shape="circle" />
            <span>DODGE</span>
          </button>
          <button
            type="button"
            className={`ps-arc-btn ps-arc-hero ps-dia-bottom ${pressedMap.A ? 'active' : ''}`}
            disabled={raidDisabled}
            {...bindBtn('A', 'A', 'attack', 'attack')}
          >
            <PsGlyph shape="cross" />
            <span>{cls.primaryLabel.split(' ')[0] ?? 'ATTACK'}</span>
          </button>
        </div>
      );
    }

    // 5. PC GAMEPAD BRIDGE: Twin-Stick + PS5 Arc (A, B, X, Y + Right Stick, zero L1/L2/R1/R2)
    return (
      <div className="touch-right-arc-cluster" role="group" aria-label="Aim Stick and Gamepad Buttons">
        <div className="touch-right-stick-pos">
          <AnalogStick
            label="R3"
            subLabel="CAMERA"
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
          className={`ps-arc-btn ps-arc-sqr ${pressedMap.X ? 'active' : ''}`}
          disabled={disabled}
          data-testid="ps-btn-square"
          {...bindBtn('X', 'X', 'X')}
        >
          <PsGlyph shape="square" />
          <span>X</span>
        </button>

        <button
          type="button"
          className={`ps-arc-btn ps-arc-tri ${pressedMap.Y ? 'active' : ''}`}
          disabled={disabled}
          data-testid="ps-btn-triangle"
          {...bindBtn('Y', 'Y', 'Y')}
        >
          <PsGlyph shape="triangle" />
          <span>Y</span>
        </button>

        <button
          type="button"
          className={`ps-arc-btn ps-arc-cir ${pressedMap.B ? 'active' : ''}`}
          disabled={disabled}
          data-testid="ps-btn-circle"
          {...bindBtn('B', 'B', 'B')}
        >
          <PsGlyph shape="circle" />
          <span>B</span>
        </button>

        <button
          type="button"
          className={`ps-arc-btn ps-arc-hero ps-arc-crs ${pressedMap.A ? 'active' : ''}`}
          disabled={disabled}
          data-testid="ps-btn-cross"
          {...bindBtn('A', 'A', 'A')}
        >
          <PsGlyph shape="cross" />
          <span>A</span>
        </button>
      </div>
    );
  };

  const myRaidHero =
    profile === 'boss-raid' ? raidHud?.heroes.find((h) => h.playerId === playerId) : undefined;
  const stickDisabled = disabled || Boolean(myRaidHero?.downed);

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

      {myRaidHero?.downed && (
        <div className="respawn-banner ds-respawn-float">
          DOWNED · REVIVING ({myRaidHero.reviveProgress}%)
        </div>
      )}

      <div className="touchpad-play-deck">
        <div className="touch-left-zone">
          {profile === 'kombat-fighter' && kombatDpad ? (
            <div className="touch-kombat-dpad" aria-label="Fighter D-Pad">
              <button type="button" className={`touch-dpad-key up ${pressedMap.UP ? 'active' : ''}`} disabled={stickDisabled} {...dpadMove(0, -1, 'UP')}>▲</button>
              <button type="button" className={`touch-dpad-key left ${pressedMap.LEFT ? 'active' : ''}`} disabled={stickDisabled} {...dpadMove(-1, 0, 'LEFT')}>◀</button>
              <button type="button" className={`touch-dpad-key right ${pressedMap.RIGHT ? 'active' : ''}`} disabled={stickDisabled} {...dpadMove(1, 0, 'RIGHT')}>▶</button>
              <button type="button" className={`touch-dpad-key down ${pressedMap.DOWN ? 'active' : ''}`} disabled={stickDisabled} {...dpadMove(0, 1, 'DOWN')}>▼</button>
            </div>
          ) : (
            <AnalogStick
              label="MOVE"
              subLabel={profile === 'pro-gamepad' ? 'L3 · MOVE' : 'MOVE'}
              disabled={stickDisabled}
              sizeClass="large"
              floating={settings.stickMode === 'floating'}
              sensitivity={settings.sensitivity}
              deadzone={settings.deadzone}
              testId="left-stick"
              onMove={handleLeftStick}
            />
          )}
          {profile === 'pro-gamepad' && (
            <div className="touch-mini-dpad" aria-label="D-Pad">
              <button type="button" className={`touch-dpad-key up ${pressedMap.UP ? 'active' : ''}`} disabled={disabled} {...dpadMove(0, -1, 'UP')} aria-label="Up">▲</button>
              <button type="button" className={`touch-dpad-key left ${pressedMap.LEFT ? 'active' : ''}`} disabled={disabled} {...dpadMove(-1, 0, 'LEFT')} aria-label="Left">◀</button>
              <button type="button" className={`touch-dpad-key right ${pressedMap.RIGHT ? 'active' : ''}`} disabled={disabled} {...dpadMove(1, 0, 'RIGHT')} aria-label="Right">▶</button>
              <button type="button" className={`touch-dpad-key down ${pressedMap.DOWN ? 'active' : ''}`} disabled={disabled} {...dpadMove(0, 1, 'DOWN')} aria-label="Down">▼</button>
            </div>
          )}
        </div>

        <div className="touch-right-zone">{renderRightCluster()}</div>
      </div>
    </div>
  );
}
