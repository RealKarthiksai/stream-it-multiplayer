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

const BURST_COLORS = ['#FFE14D', '#FF4D88', '#34E87A', '#2F5DFF'];

function detectCursorVariant(target: EventTarget | null): DoodleCursorVariant {
  if (!(target instanceof Element)) return 'default';

  const disabledEl = target.closest(
    'button:disabled, input:disabled, select:disabled, [aria-disabled="true"], .btn:disabled, .ctrl-btn:disabled'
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
      }, 420);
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

    const onPointerUp = () => {
      setPressed(false);
    };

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
            <path
              d="M18 3 L18 8.5 M18 27.5 L18 33 M3 18 L8.5 18 M27.5 18 L33 18 M7.4 7.4 L11.3 11.3 M24.7 24.7 L28.6 28.6 M28.6 7.4 L24.7 11.3 M11.3 24.7 L7.4 28.6"
              stroke="#FFFFFF"
              strokeWidth="4.4"
              strokeLinecap="round"
            />
            <path
              d="M18 3 L18 8.5 M18 27.5 L18 33 M3 18 L8.5 18 M27.5 18 L33 18 M7.4 7.4 L11.3 11.3 M24.7 24.7 L28.6 28.6 M28.6 7.4 L24.7 11.3 M11.3 24.7 L7.4 28.6"
              stroke="#181715"
              strokeWidth="2.3"
              strokeLinecap="round"
            />
            <circle cx="18" cy="18" r="2.8" fill={burst.color} stroke="#181715" strokeWidth="1.6" />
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
            <svg width="28" height="30" viewBox="0 0 34 36" fill="none">
              <path
                d="M5.5 4.5 C5.4 3.4, 6.4 3.0, 7.6 3.7 L26.5 15.2 C28.1 16.2, 27.6 18.6, 25.8 18.9 L18.2 20.0 L21.8 27.4 C22.4 28.7, 21.6 30.1, 20.2 30.7 L18.3 31.4 C16.9 31.9, 15.6 31.1, 15.0 29.8 L11.4 22.3 L6.8 27.1 C5.5 28.4, 3.8 27.5, 4.0 25.7 Z"
                fill="#FFFFFF"
                stroke="#181715"
                strokeWidth="2.5"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
              {pressed && (
                <path
                  d="M2.5 2.2 L4.5 4.2 M1.2 7.5 L3.8 7.5 M7.2 1.2 L7.2 3.8"
                  stroke="#181715"
                  strokeWidth="2.1"
                  strokeLinecap="round"
                />
              )}
            </svg>
          )}

          {variant === 'pointer' && (
            <svg width="30" height="32" viewBox="0 0 38 40" fill="none" className="cursor-hand-svg">
              {/* Radiating doodle click lines around index fingertip */}
              <path
                d="M14.5 1.8 L14.5 5.4 M7.8 4.4 L10.3 7.1 M21.2 4.4 L18.7 7.1"
                stroke="#181715"
                strokeWidth="2.2"
                strokeLinecap="round"
                className="cursor-action-ticks"
              />
              {/* Hand-drawn ink pointing hand */}
              <path
                d="M12.2 10.6 C12.1 8.1, 16.9 8.1, 16.9 10.6 L16.9 18.2 C18.2 17.2, 20.9 17.3, 21.0 19.6 C22.5 18.6, 25.2 18.9, 25.3 21.3 C26.7 20.7, 29.0 21.4, 28.8 24.0 L27.6 31.0 C26.9 34.4, 24.4 36.4, 20.4 36.4 L14.8 36.4 C11.4 36.4, 9.0 34.2, 7.6 30.8 L5.0 24.4 C4.1 22.3, 6.4 20.6, 8.2 22.2 L12.1 25.5 Z"
                fill="#FFFFFF"
                stroke="#181715"
                strokeWidth="2.5"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
              <path
                d="M16.9 22.0 L16.9 26.5 M21.0 22.6 L21.0 26.8 M25.2 23.6 L24.9 27.2"
                stroke="#181715"
                strokeWidth="1.9"
                strokeLinecap="round"
              />
            </svg>
          )}

          {variant === 'text' && (
            <svg width="22" height="28" viewBox="0 0 26 32" fill="none">
              <path
                d="M5.5 5.2 Q9.5 4.2 13 6.2 Q16.5 4.2 20.5 5.2 M5.5 26.8 Q9.5 27.8 13 25.8 Q16.5 27.8 20.5 26.8 M13 6.2 Q11.4 16 13 25.8 M9.5 16 Q13 15.4 16.5 16"
                stroke="#FFFFFF"
                strokeWidth="5"
                strokeLinecap="round"
              />
              <path
                d="M5.5 5.2 Q9.5 4.2 13 6.2 Q16.5 4.2 20.5 5.2 M5.5 26.8 Q9.5 27.8 13 25.8 Q16.5 27.8 20.5 26.8 M13 6.2 Q11.4 16 13 25.8 M9.5 16 Q13 15.4 16.5 16"
                stroke="#181715"
                strokeWidth="2.3"
                strokeLinecap="round"
              />
            </svg>
          )}

          {variant === 'disabled' && (
            <svg width="26" height="26" viewBox="0 0 32 32" fill="none">
              <circle
                cx="16"
                cy="16"
                r="11.5"
                fill="#FFFFFF"
                stroke="#181715"
                strokeWidth="2.5"
              />
              <path
                d="M9.2 9.2 L22.8 22.8"
                stroke="#E63946"
                strokeWidth="3.2"
                strokeLinecap="round"
              />
              <circle
                cx="16"
                cy="16"
                r="11.5"
                fill="none"
                stroke="#181715"
                strokeWidth="2.4"
              />
            </svg>
          )}

          {variant === 'arena' && (
            <svg width="28" height="28" viewBox="0 0 34 34" fill="none">
              <path
                d="M17 4.2 Q16.2 10.5 17 13.5 M17 20.5 Q17.8 23.5 17 29.8 M4.2 17 Q10.5 17.8 13.5 17 M20.5 17 Q23.5 16.2 29.8 17"
                stroke="#FFFFFF"
                strokeWidth="5"
                strokeLinecap="round"
              />
              <circle
                cx="17"
                cy="17"
                r="10"
                fill="none"
                stroke="#181715"
                strokeWidth="1.9"
                strokeDasharray="5 4"
              />
              <path
                d="M17 4.2 Q16.2 10.5 17 13.5 M17 20.5 Q17.8 23.5 17 29.8 M4.2 17 Q10.5 17.8 13.5 17 M20.5 17 Q23.5 16.2 29.8 17"
                stroke="#181715"
                strokeWidth="2.4"
                strokeLinecap="round"
              />
              <circle cx="17" cy="17" r="2.6" fill="#FF5C8D" stroke="#181715" strokeWidth="1.6" />
            </svg>
          )}
        </div>
      )}
    </>
  );
}
