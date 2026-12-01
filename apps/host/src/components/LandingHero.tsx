import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type React from 'react';
import gsap from 'gsap';
import { motion } from 'motion/react';
import { GAME_CATALOG, type GameId } from '../../../../shared/types/index.js';
import {
  AnimatedConnectBeam,
  BorderBeam,
  NumberTicker,
  PrismShaderCanvas,
  SparklesPrism,
  TiltedCard,
} from '../../../shared/ui/ViralPrimitives.js';
import { SpatialGridHorizon } from './Doodles.js';

interface LandingHeroProps {
  onLaunchGames: (preselectGameId?: GameId) => void;
}

interface MiniBolt {
  id: number;
  x: number;
  y: number;
  vx: number;
  vy: number;
  bounces: number;
}

interface MiniSpark {
  id: number;
  x: number;
  y: number;
}

const FEATURED_HERO_IDS: readonly GameId[] = [
  'vice-kombat',
  'rooftop-smash',
  'syndicate-raid',
  'mega-arena',
];

export function LandingHero({ onLaunchGames }: LandingHeroProps) {
  const stageRef = useRef<HTMLElement | null>(null);
  const heroStackRef = useRef<HTMLDivElement | null>(null);
  const padRef = useRef<HTMLDivElement | null>(null);
  const activePointerRef = useRef<number | null>(null);
  const idCounterRef = useRef(0);

  const [isDragging, setIsDragging] = useState(false);
  const [stickVec, setStickVec] = useState<{ dx: number; dy: number }>({ dx: 0.72, dy: -0.26 });
  const [avatarPos, setAvatarPos] = useState<{ x: number; y: number; angle: number }>({
    x: 42,
    y: 54,
    angle: -0.35,
  });
  const [bolts, setBolts] = useState<MiniBolt[]>([]);
  const [sparks, setSparks] = useState<MiniSpark[]>([]);
  const [scoreCount, setScoreCount] = useState(1240);
  const [mouseRatio, setMouseRatio] = useState<{ x: number; y: number }>({ x: 0.5, y: 0.5 });
  const [parallax, setParallax] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [focusGameId, setFocusGameId] = useState<GameId>('vice-kombat');

  const stickVecRef = useRef(stickVec);
  stickVecRef.current = stickVec;
  const isDraggingRef = useRef(isDragging);
  isDraggingRef.current = isDragging;
  const avatarPosRef = useRef(avatarPos);
  avatarPosRef.current = avatarPos;

  useEffect(() => {
    const ctx = gsap.context(() => {
      gsap.from('.gsap-stage-in', {
        y: 20,
        opacity: 0,
        duration: 0.58,
        stagger: 0.075,
        ease: 'power3.out',
        clearProps: 'transform,opacity',
      });
    }, heroStackRef);
    return () => ctx.revert();
  }, []);

  const fireDemoBolt = useCallback(() => {
    const pos = avatarPosRef.current;
    const id = ++idCounterRef.current;
    const speed = 82;
    setBolts((prev) => [
      ...prev.slice(-9),
      {
        id,
        x: pos.x + Math.cos(pos.angle) * 5,
        y: pos.y + Math.sin(pos.angle) * 5,
        vx: Math.cos(pos.angle) * speed,
        vy: Math.sin(pos.angle) * speed,
        bounces: 2,
      },
    ]);
    setScoreCount((c) => c + 125);
  }, []);

  // Interactive physics simulation inside hero viewport (bounces off outer walls + inner prism pillars)
  useEffect(() => {
    let rafId = 0;
    let lastTime = performance.now();
    let elapsed = 0;
    let autoFireTimer = 0;
    let posX = 42;
    let posY = 54;
    let angle = -0.35;

    const tick = (now: number) => {
      const dt = Math.min(0.05, (now - lastTime) / 1000);
      lastTime = now;
      elapsed += dt;

      let vx = stickVecRef.current.dx;
      let vy = stickVecRef.current.dy;

      if (!isDraggingRef.current) {
        vx = Math.cos(elapsed * 1.15) * 0.84;
        vy = Math.sin(elapsed * 1.8) * 0.64;
        setStickVec({ dx: vx, dy: vy });
      }

      if (Math.hypot(vx, vy) > 0.1) {
        angle = Math.atan2(vy, vx);
      }

      posX = Math.max(12, Math.min(88, posX + vx * 32 * dt));
      posY = Math.max(16, Math.min(84, posY + vy * 32 * dt));
      const nextAvatar = { x: posX, y: posY, angle };
      avatarPosRef.current = nextAvatar;
      setAvatarPos(nextAvatar);

      autoFireTimer += dt;
      if (!isDraggingRef.current && autoFireTimer >= 0.85) {
        autoFireTimer = 0;
        const id = ++idCounterRef.current;
        setBolts((prev) => [
          ...prev.slice(-7),
          {
            id,
            x: posX + Math.cos(angle) * 5,
            y: posY + Math.sin(angle) * 5,
            vx: Math.cos(angle) * 78,
            vy: Math.sin(angle) * 78,
            bounces: 2,
          },
        ]);
      }

      setBolts((prev) => {
        if (prev.length === 0) return prev;
        const nextBolts: MiniBolt[] = [];
        for (const b of prev) {
          let nx = b.x + b.vx * dt;
          let ny = b.y + b.vy * dt;
          let nvx = b.vx;
          let nvy = b.vy;
          let bounces = b.bounces;
          let bounced = false;

          if (nx < 6 || nx > 94) {
            nx = nx < 6 ? 6 : 94;
            nvx = -nvx;
            bounced = true;
          }
          if (ny < 8 || ny > 92) {
            ny = ny < 8 ? 8 : 92;
            nvy = -nvy;
            bounced = true;
          }

          if (bounced) {
            if (bounces <= 0) {
              const sid = ++idCounterRef.current;
              setSparks((s) => [...s.slice(-6), { id: sid, x: nx, y: ny }]);
              continue;
            }
            bounces -= 1;
          }
          nextBolts.push({ ...b, x: nx, y: ny, vx: nvx, vy: nvy, bounces });
        }
        return nextBolts;
      });

      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, []);

  const handleStageMouseMove = (e: React.MouseEvent<HTMLElement>) => {
    const el = stageRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const rx = (e.clientX - rect.left) / Math.max(1, rect.width);
    const ry = (e.clientY - rect.top) / Math.max(1, rect.height);
    setMouseRatio({ x: rx, y: ry });
    setParallax({ x: (rx - 0.5) * 14, y: (ry - 0.5) * 10 });
  };

  const updateStickFromPointer = useCallback((clientX: number, clientY: number) => {
    const el = padRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    const maxR = rect.width * 0.36;
    const rawX = clientX - cx;
    const rawY = clientY - cy;
    const dist = Math.hypot(rawX, rawY);
    const clamped = Math.min(dist, maxR);
    const angle = Math.atan2(rawY, rawX);
    const mag = maxR > 0 ? clamped / maxR : 0;
    setStickVec({
      dx: dist > 0 ? Math.cos(angle) * mag : 0,
      dy: dist > 0 ? Math.sin(angle) * mag : 0,
    });
  }, []);

  const handlePadPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    activePointerRef.current = e.pointerId;
    setIsDragging(true);
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Ignore pointer capture errors
    }
    updateStickFromPointer(e.clientX, e.clientY);
  };

  const handlePadPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (activePointerRef.current !== e.pointerId) return;
    updateStickFromPointer(e.clientX, e.clientY);
  };

  const handlePadPointerEnd = (e: React.PointerEvent<HTMLDivElement>) => {
    if (activePointerRef.current !== e.pointerId) return;
    activePointerRef.current = null;
    setIsDragging(false);
    setStickVec({ dx: 0, dy: 0 });
  };

  const quickModes = useMemo(
    () =>
      FEATURED_HERO_IDS.map((id) => GAME_CATALOG.find((g) => g.id === id)).filter(
        (g): g is NonNullable<typeof g> => Boolean(g)
      ),
    []
  );

  const focusedGame = useMemo(
    () => GAME_CATALOG.find((g) => g.id === focusGameId) ?? quickModes[0]!,
    [quickModes, focusGameId]
  );

  return (
    <main
      ref={stageRef}
      className="pa-hero-stage"
      onMouseMove={handleStageMouseMove}
      data-testid="landing-hero-page"
    >
      {/* LAYER 0: Real OGL Prism WebGL Fluid Backdrop + Spatial Grid */}
      <PrismShaderCanvas mouseRatio={mouseRatio} />
      <div
        className="pa-horizon-parallax"
        style={{
          transform: `translate3d(${-parallax.x}px, ${-parallax.y}px, 0) scale(1.03)`,
        }}
        aria-hidden="true"
      >
        <SpatialGridHorizon />
      </div>

      {/* LAYER 1: Dual Spatial Showcase Stage (Zero SaaS Paragraphs, Instant Visual Clarity) */}
      <section className="pa-hero-grid">
        {/* LEFT COLUMN */}
        <div ref={heroStackRef} className="pa-hero-left">
          <div className="pa-eyebrow-pill gsap-stage-in">
            <span className="pa-pulse-dot" />
            <span>WI-FI COUCH CONSOLE • ZERO APP INSTALL • 2–16 PHONES</span>
          </div>

          <h2 className="pa-hero-headline gsap-stage-in">
            <span className="pa-line-top">ONE DISPLAY.</span>
            <SparklesPrism>
              <span className="pa-line-accent">EVERY PHONE.</span>
            </SparklesPrism>
          </h2>

          {/* Visual 3-Step Flow Diagram */}
          <div className="gsap-stage-in" style={{ width: '100%' }}>
            <AnimatedConnectBeam />
          </div>

          <div className="pa-hero-cta-row gsap-stage-in">
            <motion.button
              type="button"
              whileHover={{ scale: 1.03, y: -2 }}
              whileTap={{ scale: 0.97 }}
              className="pa-btn pa-btn-ceramic pa-btn-xl"
              onClick={() => onLaunchGames()}
              data-testid="hero-start-btn"
            >
              <span>CHOOSE A MODE</span>
              <span className="pa-btn-arrow">→</span>
            </motion.button>
          </div>

          {/* 4-Card Quick-Launch Dock */}
          <div className="pa-quick-dock gsap-stage-in">
            <div className="pa-quick-head">
              <span>INSTANT MODES</span>
              <span className="pa-quick-meta">
                {focusedGame.name.toUpperCase()} · {focusedGame.tickRate}HZ · {focusedGame.maxPlayers}P
              </span>
            </div>
            <div className="pa-quick-grid">
              {quickModes.map((g, idx) => {
                const active = focusGameId === g.id;
                return (
                  <button
                    key={g.id}
                    type="button"
                    className={`pa-quick-tile ${active ? 'active' : ''}`}
                    style={{ '--tile-accent': g.accentColor } as React.CSSProperties}
                    onMouseEnter={() => setFocusGameId(g.id)}
                    onClick={() => onLaunchGames(g.id)}
                  >
                    <span className="pa-tile-idx">0{idx + 1}</span>
                    <span className="pa-tile-cap">{g.maxPlayers}P</span>
                    <span className="pa-tile-name">{g.name}</span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        {/* RIGHT COLUMN: Tilted Spatial Live Console Screen + Floating Telemetry + Ceramic Phone Rig */}
        <div
          className="pa-spatial-rig"
          style={{
            transform: `translate3d(${parallax.x * 0.3}px, ${parallax.y * 0.3}px, 0)`,
          }}
        >
          <TiltedCard className="pa-monitor-card" maxTilt={4} glareColor="rgba(34, 211, 238, 0.16)">
            <BorderBeam colorFrom="#22D3EE" colorTo="#FF5C35" durationSec={6.5} />
            <div className="pa-monitor-chrome">
              <div className="pa-chrome-left">
                <span className="pa-rec-dot" />
                <span>LIVE ARENA PREVIEW // 60HZ</span>
              </div>
              <span className="pa-chrome-right">TEST THE VIRTUAL RIG</span>
            </div>

            <div className="pa-sim-viewport">
              <div className="pa-sim-grid" />
              <div className="pa-sim-ring" />
              <div className="pa-sim-pillar p1" />
              <div className="pa-sim-pillar p2" />

              {sparks.map((s) => (
                <span
                  key={s.id}
                  className="pa-sim-spark"
                  style={{ left: `${s.x}%`, top: `${s.y}%` }}
                />
              ))}

              {bolts.map((b) => (
                <span
                  key={b.id}
                  className="pa-sim-bolt"
                  style={{
                    left: `${b.x}%`,
                    top: `${b.y}%`,
                    transform: `translate(-50%, -50%) rotate(${(Math.atan2(b.vy, b.vx) * 180) / Math.PI}deg)`,
                  }}
                />
              ))}

              <div
                className="pa-sim-orb you"
                style={{ left: `${avatarPos.x}%`, top: `${avatarPos.y}%` }}
              >
                <span className="pa-orb-tag">YOU</span>
                <span
                  className="pa-orb-barrel"
                  style={{ transform: `rotate(${(avatarPos.angle * 180) / Math.PI}deg)` }}
                />
              </div>

              <div className="pa-sim-orb rival-1">
                <span className="pa-orb-tag">P2</span>
              </div>
              <div className="pa-sim-orb rival-2">
                <span className="pa-orb-tag">P3</span>
              </div>
            </div>
          </TiltedCard>

          {/* Bottom-Left Floating Telemetry Card */}
          <div className="pa-float-telemetry" aria-hidden="true">
            <div className="pa-telemetry-top">
              <span className="pa-tel-dot" />
              <span>SYNC TELEMETRY</span>
            </div>
            <div className="pa-telemetry-score">
              <NumberTicker value={scoreCount} /> PTS
            </div>
            <div className="pa-telemetry-bars">
              <span />
              <span />
              <span />
              <span />
            </div>
          </div>

          {/* Bottom-Right Porcelain Ceramic Interactive Phone Rig */}
          <div className="pa-ceramic-handset">
            <BorderBeam colorFrom="#818CF8" colorTo="#22D3EE" durationSec={5} />
            <div className="pa-handset-head">
              <span>{isDragging ? '● LIVE STEERING' : 'PHONE HANDSET'}</span>
              <span className="pa-qr-badge">QR SYNCED</span>
            </div>

            <div className="pa-handset-deck">
              <div
                ref={padRef}
                className="pa-mini-stick-base"
                onPointerDown={handlePadPointerDown}
                onPointerMove={handlePadPointerMove}
                onPointerUp={handlePadPointerEnd}
                onPointerCancel={handlePadPointerEnd}
                data-testid="landing-interactive-stick"
              >
                <div className="pa-mini-stick-ring" />
                <div
                  className={`pa-mini-stick-knob ${isDragging ? 'active' : ''}`}
                  style={{
                    transform: `translate3d(${stickVec.dx * 22}px, ${stickVec.dy * 22}px, 0)`,
                  }}
                />
              </div>

              <button
                type="button"
                className="pa-mini-fire-btn"
                onClick={fireDemoBolt}
                data-testid="landing-demo-fire-btn"
              >
                FIRE
              </button>
            </div>
          </div>
        </div>
      </section>
    </main>
  );
}
