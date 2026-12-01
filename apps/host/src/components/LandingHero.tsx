import { useCallback, useEffect, useRef, useState } from 'react';
import type React from 'react';
import { GAME_CATALOG, type GameId } from '../../../../shared/types/index.js';
import {
  HardwareVents,
  PlayBitDpadLogo,
  SketchCurvedArrow,
  SketchSparkles,
  SketchSquiggle,
  SpeakerMatrix,
} from './Doodles.js';

interface LandingHeroProps {
  onLaunchGames: (preselectGameId?: GameId) => void;
}

interface TrailDot {
  id: number;
  x: number;
  y: number;
}

export function LandingHero({ onLaunchGames }: LandingHeroProps) {
  const flowSectionRef = useRef<HTMLElement | null>(null);
  const padRef = useRef<HTMLDivElement | null>(null);
  const activePointerRef = useRef<number | null>(null);
  const trailCounterRef = useRef(0);

  // Interactive mini-playground state (auto-orbits smoothly when user is not dragging)
  const [isDragging, setIsDragging] = useState(false);
  const [stickVec, setStickVec] = useState<{ dx: number; dy: number }>({ dx: 0.55, dy: -0.35 });
  const [avatarPos, setAvatarPos] = useState<{ x: number; y: number }>({ x: 52, y: 48 });
  const [trails, setTrails] = useState<TrailDot[]>([]);
  const [previewGameId, setPreviewGameId] = useState<GameId>('quad-clash');

  const stickVecRef = useRef(stickVec);
  stickVecRef.current = stickVec;
  const isDraggingRef = useRef(isDragging);
  isDraggingRef.current = isDragging;

  // Live synced simulation loop driving both the hero diorama and interactive playground
  useEffect(() => {
    let rafId = 0;
    let lastTime = performance.now();
    let elapsed = 0;
    let trailAcc = 0;
    let posX = 50;
    let posY = 50;

    const tick = (now: number) => {
      const dt = Math.min(0.05, (now - lastTime) / 1000);
      lastTime = now;
      elapsed += dt;

      let vx = stickVecRef.current.dx;
      let vy = stickVecRef.current.dy;

      if (!isDraggingRef.current) {
        // Smooth figure-8 autopilot so the thumbstick and screen avatar animate together
        vx = Math.cos(elapsed * 1.45) * 0.78;
        vy = Math.sin(elapsed * 2.9) * 0.62;
        setStickVec({ dx: vx, dy: vy });
      }

      posX = Math.max(14, Math.min(86, posX + vx * 34 * dt));
      posY = Math.max(18, Math.min(82, posY + vy * 34 * dt));
      setAvatarPos({ x: posX, y: posY });

      trailAcc += dt;
      if (trailAcc >= 0.09 && Math.hypot(vx, vy) > 0.15) {
        trailAcc = 0;
        const id = ++trailCounterRef.current;
        setTrails((prev) => [...prev.slice(-7), { id, x: posX, y: posY }]);
      }

      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, []);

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

  const scrollToFlow = () => {
    flowSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  const activePreviewGame =
    GAME_CATALOG.find((g) => g.id === previewGameId) ?? GAME_CATALOG[1]!;

  const avatarAngleDeg = (Math.atan2(stickVec.dy, stickVec.dx) * 180) / Math.PI;

  return (
    <main className="landing-stage" data-testid="landing-hero-page">
      {/* SECTION 1: FULL-VIEWPORT PLAYBIT × CAMPUS HERO */}
      <section className="landing-hero-viewport">
        <div className="landing-col-left">
          <div className="hero-tag-row">
            <span className="pb-year-tag">/ 2026 • LOCAL WI-FI PARTY</span>
            <span className="campus-sticker campus-sticker-mint">ZERO DOWNLOAD</span>
          </div>

          <h2 className="landing-headline">
            SCAN ONE QR
            <span className="indent-1">TURN PHONES INTO</span>
            <span className="indent-2">CONTROLLERS</span>
          </h2>

          <SketchSquiggle width={205} color="#FF6400" />

          <div className="landing-cta-row">
            <button
              type="button"
              className="btn-chamfer btn-chamfer-orange landing-cta-main"
              onClick={() => onLaunchGames()}
              data-testid="hero-start-btn"
            >
              PLAY NOW
            </button>
            <button
              type="button"
              className="btn-chamfer btn-chamfer-white"
              onClick={scrollToFlow}
            >
              SEE IT WORK ↓
            </button>
          </div>

          <div className="landing-big-word-left" aria-hidden="true">
            PLAY
          </div>
        </div>

        {/* CENTERPIECE: LIVE ANIMATED LAPTOP ARENA + SYNCED PHONES DIORAMA */}
        <div className="hero-diorama" aria-label="Animated preview showing phones controlling the shared arena">
          {/* Animated SVG Wi-Fi Signal Beams linking Left QR Phone & Right Controller Phone to Center Screen */}
          <svg className="diorama-signals" viewBox="0 0 600 420" fill="none" aria-hidden="true">
            <path
              d="M110 210 C155 150, 200 155, 240 190"
              stroke="#FF6400"
              strokeWidth="2.5"
              strokeDasharray="6 6"
              className="signal-flow-path"
            />
            <path
              d="M490 235 C445 190, 410 190, 365 215"
              stroke="#FFE14D"
              strokeWidth="2.8"
              strokeDasharray="6 6"
              className="signal-flow-path signal-flow-fast"
            />
            <circle cx="240" cy="190" r="5" fill="#FF6400" className="signal-node-pulse" />
            <circle cx="365" cy="215" r="5" fill="#FFE14D" className="signal-node-pulse" />
          </svg>

          {/* Left Orbit Card: Smartphone Scanning QR */}
          <div className="diorama-qr-phone">
            <span className="campus-sticker diorama-scan-sticker">01. SCAN</span>
            <div className="diorama-phone-screen">
              <div className="diorama-qr-box">
                <div className="diorama-qr-squares" />
                <div className="diorama-scan-laser" />
              </div>
              <div className="diorama-pair-badge">
                <span className="dot" />
                <span>PAIRED • 0.2S</span>
              </div>
            </div>
          </div>

          {/* Centerpiece: PlayBit Console / Shared Screen Arena */}
          <div className="diorama-console-shell">
            <div className="diorama-console-top">
              <PlayBitDpadLogo size={20} />
              <span className="diorama-console-name">SHARED SCREEN • 35HZ</span>
              <span className="qr-lcd-dot" />
            </div>

            <div className="diorama-lcd-screen">
              <div className="diorama-lcd-grid" />
              <div className="diorama-court-ring" />
              <span className="diorama-lcd-stamp">LIVE ARENA // 16P MAX</span>

              {/* Trailing pixels for Hero Player */}
              {trails.map((t, idx) => (
                <span
                  key={t.id}
                  className="diorama-trail-pip"
                  style={{
                    left: `${t.x}%`,
                    top: `${t.y}%`,
                    opacity: (idx + 1) / (trails.length + 2),
                    transform: `translate(-50%, -50%) scale(${0.4 + idx * 0.08})`,
                  }}
                />
              ))}

              {/* Hero Controlled Player (synced directly to right-side handheld thumbstick!) */}
              <div
                className="diorama-player-orb hero-orb"
                style={{
                  left: `${avatarPos.x}%`,
                  top: `${avatarPos.y}%`,
                }}
              >
                <span className="diorama-player-tag">YOU</span>
                <span
                  className="diorama-player-visor"
                  style={{ transform: `rotate(${avatarAngleDeg}deg)` }}
                />
              </div>

              {/* Rival Autonomous Orbiting Players */}
              <div className="diorama-player-orb rival-orb-1">
                <span className="diorama-player-tag">NOVA</span>
              </div>
              <div className="diorama-player-orb rival-orb-2">
                <span className="diorama-player-tag">ACE</span>
              </div>
            </div>

            <div className="diorama-console-bottom">
              <HardwareVents />
              <div className="diorama-ab-buttons" aria-hidden="true">
                <span />
                <span />
              </div>
              <SpeakerMatrix rows={3} cols={5} />
            </div>
          </div>

          {/* Right Orbit Card: Live Synced Phone Controller (Interactive!) */}
          <div className="diorama-handheld-phone">
            <span className="campus-sticker campus-sticker-mint diorama-ctrl-sticker">
              {isDragging ? 'LIVE!' : '02. DRAG ME'}
            </span>
            <div className="diorama-handheld-face">
              <div className="diorama-handheld-hud">
                <span className="diorama-led-dot" />
                <span>CONTROLLER</span>
              </div>

              <div
                ref={padRef}
                className="diorama-mini-pad"
                onPointerDown={handlePadPointerDown}
                onPointerMove={handlePadPointerMove}
                onPointerUp={handlePadPointerEnd}
                onPointerCancel={handlePadPointerEnd}
                data-testid="landing-interactive-stick"
              >
                <div className="diorama-mini-ring" />
                <div
                  className={`diorama-mini-knob ${isDragging ? 'active' : ''}`}
                  style={{
                    transform: `translate3d(${stickVec.dx * 24}px, ${stickVec.dy * 24}px, 0)`,
                  }}
                />
              </div>

              <div className="diorama-handheld-footer">
                <HardwareVents />
                <SpeakerMatrix rows={2} cols={4} />
              </div>
            </div>
          </div>
        </div>

        {/* Right Column: Floating Retro Card + Capacity Wordmark */}
        <div className="landing-col-right">
          <div className="floating-arcade-preview" onClick={() => onLaunchGames()}>
            <SketchSparkles className="preview-float-sparkle" />
            <div className="preview-arcade-bezel">
              <div className="preview-sky">
                <span className="preview-sun" />
                <span className="preview-cloud p-c1" />
                <span className="preview-cloud p-c2" />
              </div>
              <div className="preview-hud-bar">
                <span>SQUAD READY</span>
                <span style={{ color: '#FF6400' }}>♥♥♥</span>
              </div>
              <div className="preview-runner" />
              <div className="preview-ground" />
            </div>
            <button type="button" className="preview-pop-arrow" aria-label="Open games">
              ↗
            </button>
          </div>

          <div className="landing-right-caption">
            <div className="stat-chip-stack">
              <span className="pill pill-mono">2–16 PLAYERS</span>
              <span className="pill">ONE WI-FI • ZERO INSTALL</span>
            </div>
            <div className="landing-big-word-right" aria-hidden="true">
              2–16P
            </div>
          </div>
        </div>
      </section>

      {/* SECTION 2: 3-BEAT VISUAL SHOWCASE (INTERACTIVE, MINIMAL TEXT) */}
      <section className="landing-visual-strip" ref={flowSectionRef}>
        {/* BEAT 1: Interactive Player Capacity Morph */}
        <div className="visual-beat-card">
          <div className="beat-top-row">
            <span className="pb-year-tag">01 / PICK CAPACITY</span>
            <SketchCurvedArrow />
          </div>
          <h3 className="beat-title">CHOOSE YOUR SQUAD SIZE</h3>

          <div className="beat-mode-tabs">
            {GAME_CATALOG.map((g) => (
              <button
                key={g.id}
                type="button"
                className={`beat-mode-pill ${previewGameId === g.id ? 'active' : ''}`}
                onClick={() => setPreviewGameId(g.id)}
              >
                {g.maxPlayers}P
              </button>
            ))}
          </div>

          <div className="beat-lcd-box">
            <div className="beat-lcd-head">
              <span>{activePreviewGame.name.toUpperCase()}</span>
              <span style={{ color: '#FF6400' }}>{activePreviewGame.maxPlayers} SLOTS</span>
            </div>
            <div
              className="beat-spawn-matrix"
              style={{
                gridTemplateColumns: `repeat(${
                  activePreviewGame.maxPlayers <= 4 ? 2 : 4
                }, auto)`,
              }}
            >
              {Array.from({ length: activePreviewGame.maxPlayers }, (_, idx) => (
                <span
                  key={`${activePreviewGame.id}-${idx}`}
                  className="beat-spawn-node"
                  style={{
                    animationDelay: `${idx * 45}ms`,
                    backgroundColor: idx % 2 === 0 ? '#FF6400' : '#FFE14D',
                  }}
                />
              ))}
            </div>
          </div>

          <button
            type="button"
            className="btn-chamfer btn-chamfer-white beat-action-btn"
            onClick={() => onLaunchGames(activePreviewGame.id)}
          >
            OPEN {activePreviewGame.maxPlayers}P MODE →
          </button>
        </div>

        {/* BEAT 2: Animated Phone Scan -> Instant Roster */}
        <div className="visual-beat-card">
          <div className="beat-top-row">
            <span className="pb-year-tag">02 / INSTANT JOIN</span>
            <span className="campus-sticker">NO APP STORE</span>
          </div>
          <h3 className="beat-title">CAMERA SCAN TO PLAY</h3>

          <div className="beat-scan-demo">
            <div className="beat-mini-qr">
              <div className="diorama-qr-squares" />
              <div className="diorama-scan-laser" />
            </div>
            <div className="beat-roster-cascade">
              <div className="cascade-chip chip-1">
                <span className="cascade-dot" style={{ background: '#FF3B6B' }} />
                <span>NOVA</span>
                <span className="cascade-badge">ONLINE</span>
              </div>
              <div className="cascade-chip chip-2">
                <span className="cascade-dot" style={{ background: '#00C8F8' }} />
                <span>ACE</span>
                <span className="cascade-badge">ONLINE</span>
              </div>
              <div className="cascade-chip chip-3">
                <span className="cascade-dot" style={{ background: '#3CE582' }} />
                <span>BOLT</span>
                <span className="cascade-badge">ONLINE</span>
              </div>
            </div>
          </div>

          <div className="beat-hardware-footer">
            <HardwareVents />
            <span className="pb-year-tag">AUTO RECONNECT</span>
            <SpeakerMatrix rows={2} cols={5} />
          </div>
        </div>

        {/* BEAT 3: Interactive Launch Pad */}
        <div className="visual-beat-card beat-card-launch">
          <div className="beat-top-row">
            <span className="pb-year-tag">03 / DORM READY</span>
            <SketchSparkles />
          </div>
          <h3 className="beat-title">HOST IT IN ONE CLICK</h3>

          <div className="beat-launch-visual">
            <div className="launch-radar-ring r1" />
            <div className="launch-radar-ring r2" />
            <div className="launch-center-core">
              <PlayBitDpadLogo size={38} />
            </div>
          </div>

          <button
            type="button"
            className="btn-chamfer btn-chamfer-orange beat-action-btn"
            onClick={() => onLaunchGames()}
          >
            CHOOSE A GAME →
          </button>
        </div>
      </section>
    </main>
  );
}
