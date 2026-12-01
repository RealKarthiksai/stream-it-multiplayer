import { useEffect, useRef, useState } from 'react';
import './doodle-cursor.css';

export type DoodleCursorVariant =
  | 'default'
  | 'pointer'
  | 'text'
  | 'disabled'
  | 'arena';

interface ClickBurst {
  id: number;
  x: number;
  y: number;
  color: string;
}

const BURST_COLORS = ['#FF6400', '#FFE14D', '#3CE582', '#FFFFFF'];

function detectCursorVariant(target: EventTarget | null): DoodleCursorVariant {
  if (!(target instanceof Element)) return 'default';

  const disabledEl = target.closest(
    'button:disabled, input:disabled, select:disabled, [aria-disabled="true"], .btn:disabled, .ctrl-btn:disabled, .btn-chamfer:disabled, .pb-nav-item:disabled'
  );
  if (disabledEl) return 'disabled';

  if (target.closest('input:not([type="button"]):not([type="submit"]), textarea')) {
    return 'text';
  }

  if (
    target.closest(
      'button, a, select, summary, [role="button"], label[for], .player-slot.filled, .joystick-zone'
    )
  ) {
    return 'pointer';
  }

  if (target.closest('.arena-canvas-frame')) {
    return 'arena';
  }

  return 'default';
}

export function DoodleCursor() {
  const cursorRef = useRef<HTMLDivElement | null>(null);
  const posRef = useRef<{ x: number; y: number }>({ x: -120, y: -120 });
  const rafRef = useRef<number | null>(null);
  const burstIdRef = useRef(0);

  const [visible, setVisible] = useState(() =>
    typeof window !== 'undefined'
      ? window.matchMedia?.('(pointer: fine)').matches ?? true
      : true
  );
  const [variant, setVariant] = useState<DoodleCursorVariant>('default');
  const [pressed, setPressed] = useState(false);
  const [bursts, setBursts] = useState<ClickBurst[]>([]);

  useEffect(() => {
    const syncPosition = () => {
      rafRef.current = null;
      if (cursorRef.current) {
        const { x, y } = posRef.current;
        cursorRef.current.style.transform = `translate3d(${x}px, ${y}px, 0)`;
      }
    };

    const schedulePosition = (x: number, y: number) => {
      posRef.current = { x, y };
      if (rafRef.current === null) {
        rafRef.current = requestAnimationFrame(syncPosition);
      }
    };

    const spawnBurst = (x: number, y: number) => {
      const id = ++burstIdRef.current;
      const color = BURST_COLORS[id % BURST_COLORS.length]!;
      setBursts((prev) => [...prev.slice(-6), { id, x, y, color }]);
      window.setTimeout(() => {
        setBursts((prev) => prev.filter((item) => item.id !== id));
      }, 380);
    };

    const onPointerMove = (e: PointerEvent) => {
      if (e.pointerType === 'touch') {
        setVisible(false);
        return;
      }
      setVisible(true);
      schedulePosition(e.clientX, e.clientY);
      const next = detectCursorVariant(e.target);
      setVariant((prev) => (prev === next ? prev : next));
    };

    const onPointerDown = (e: PointerEvent) => {
      spawnBurst(e.clientX, e.clientY);
      if (e.pointerType === 'touch') {
        setVisible(false);
        return;
      }
      setVisible(true);
      schedulePosition(e.clientX, e.clientY);
      setVariant(detectCursorVariant(e.target));
      setPressed(true);
    };

    const onPointerUp = () => setPressed(false);

    const onMouseLeave = () => {
      setVisible(false);
      setPressed(false);
    };

    window.addEventListener('pointermove', onPointerMove, { passive: true });
    window.addEventListener('pointerdown', onPointerDown, { passive: true });
    window.addEventListener('pointerup', onPointerUp, { passive: true });
    window.addEventListener('pointercancel', onPointerUp, { passive: true });
    document.addEventListener('mouseleave', onMouseLeave);

    return () => {
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('pointerup', onPointerUp);
      window.removeEventListener('pointercancel', onPointerUp);
      document.removeEventListener('mouseleave', onMouseLeave);
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
    };
  }, []);

  return (
    <>
      {bursts.map((burst) => (
        <div
          key={burst.id}
          className="doodle-click-burst"
          style={{ left: burst.x, top: burst.y }}
          aria-hidden="true"
        >
          <svg width="36" height="36" viewBox="0 0 36 36" fill="none">
            <circle cx="18" cy="18" r="13" stroke={burst.color} strokeWidth="2.2" strokeDasharray="5 4" />
            <circle cx="18" cy="18" r="3" fill="#FF6400" stroke="#181716" strokeWidth="1.4" />
          </svg>
        </div>
      ))}

      {visible && (
        <div
          ref={cursorRef}
          className={`doodle-cursor doodle-cursor--${variant} ${pressed ? 'is-pressed' : ''}`}
          data-testid="doodle-cursor"
          data-cursor-state={pressed ? 'pressed' : variant}
          aria-hidden="true"
        >
          {variant === 'default' && (
            <svg width="24" height="26" viewBox="0 0 28 30" fill="none">
              <path
                d="M4.5 3.5 L23 15.2 L14.5 17.2 L18.5 25.5 L14.8 27.2 L10.8 18.8 L5 23.8 Z"
                fill="#FFFFFF"
                stroke="#181716"
                strokeWidth="2.1"
                strokeLinejoin="round"
              />
              <circle cx="6.5" cy="5.5" r="2" fill="#FF6400" />
            </svg>
          )}

          {variant === 'pointer' && (
            <svg width="26" height="28" viewBox="0 0 30 32" fill="none">
              <circle cx="12" cy="5.5" r="3.5" fill="#FF6400" opacity="0.28" />
              <path
                d="M10.5 6 C10.5 4.2, 13.5 4.2, 13.5 6 L13.5 14 L16.2 13.5 C17.5 13.3, 18.6 14.3, 18.6 15.6 L19.8 15.2 C21.1 15.0, 22.2 16.0, 22.2 17.3 L23.2 17.3 C24.4 17.3, 25.4 18.3, 25.2 19.6 L24.2 26.2 C23.7 28.6, 21.5 30, 18.8 30 L12.5 30 C10.2 30, 8.2 28.5, 7.2 26.2 L4.8 20.5 C4.2 19, 5.8 17.6, 7.2 18.6 L10.5 21 Z"
                fill="#F2EAE1"
                stroke="#181716"
                strokeWidth="2.1"
                strokeLinejoin="round"
              />
              <circle cx="12" cy="6" r="1.8" fill="#FF6400" />
            </svg>
          )}

          {variant === 'text' && (
            <svg width="22" height="28" viewBox="0 0 26 32" fill="none">
              <path
                d="M7 5 H19 M7 27 H19 M13 5 V27"
                stroke="#FFFFFF"
                strokeWidth="4.6"
                strokeLinecap="round"
              />
              <path
                d="M7 5 H19 M7 27 H19 M13 5 V27"
                stroke="#181716"
                strokeWidth="2.2"
                strokeLinecap="round"
              />
              <circle cx="13" cy="16" r="2.2" fill="#FF6400" />
            </svg>
          )}

          {variant === 'disabled' && (
            <svg width="26" height="26" viewBox="0 0 32 32" fill="none">
              <circle cx="16" cy="16" r="11" fill="#F2EAE1" stroke="#181716" strokeWidth="2.2" />
              <path d="M9.5 9.5 L22.5 22.5" stroke="#FF6400" strokeWidth="2.8" strokeLinecap="round" />
            </svg>
          )}

          {variant === 'arena' && (
            <svg width="30" height="30" viewBox="0 0 34 34" fill="none">
              <circle
                cx="17"
                cy="17"
                r="10.5"
                stroke="#FF6400"
                strokeWidth="2"
                strokeDasharray="4 3"
              />
              <path
                d="M17 4 V11 M17 23 V30 M4 17 H11 M23 17 H30"
                stroke="#FFFFFF"
                strokeWidth="2"
                strokeLinecap="round"
              />
              <circle cx="17" cy="17" r="2.4" fill="#FF6400" />
            </svg>
          )}
        </div>
      )}
    </>
  );
}
