import { useEffect, useRef, useState } from 'react';
import type React from 'react';
import { Mesh, Program, Renderer, Triangle } from 'ogl';

const VERTEX_SHADER = `
attribute vec2 position;
void main() {
  gl_Position = vec4(position, 0.0, 1.0);
}
`;

// Original 60fps WebGL Prism Fluid Shader — Deep Ink Obsidian + Indigo + Glacier Aqua + Warm Tangerine
const FRAGMENT_SHADER = `
precision highp float;

uniform float uTime;
uniform vec2 uResolution;
uniform vec2 uMouse;

float hash(vec2 p) {
  return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
}

float noise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(hash(i + vec2(0.0, 0.0)), hash(i + vec2(1.0, 0.0)), u.x),
    mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x),
    u.y
  );
}

float fbm(vec2 p) {
  float v = 0.0;
  float a = 0.5;
  for (int i = 0; i < 4; i++) {
    v += a * noise(p);
    p *= 2.04;
    a *= 0.5;
  }
  return v;
}

void main() {
  vec2 uv = gl_FragCoord.xy / max(uResolution.xy, vec2(1.0));
  vec2 p = uv * 2.0 - 1.0;
  p.x *= uResolution.x / max(uResolution.y, 1.0);

  vec2 mouseShift = (uMouse - 0.5) * 0.28;
  float t = uTime * 0.16;

  float q = fbm(p * 1.15 + vec2(t, -t * 0.55) + mouseShift);
  float r = fbm(p * 1.65 + q + vec2(-t * 0.45, t * 0.6));
  float flow = fbm(p * 1.1 + r);

  // Midnight Ink -> Deep Cobalt Indigo -> Glacier Aqua -> Electric Tangerine
  vec3 cInk = vec3(0.036, 0.044, 0.072);
  vec3 cCobalt = vec3(0.145, 0.165, 0.39);
  vec3 cAqua = vec3(0.13, 0.82, 0.93);
  vec3 cTangerine = vec3(1.0, 0.36, 0.21);

  vec3 col = mix(cInk, cCobalt, smoothstep(-0.1, 0.9, flow) * 0.62);

  // Smooth Diagonal Prism Ribbon
  float ribbon = exp(-pow((uv.y - 0.48 + (uv.x - 0.5) * 0.35 + (q - 0.5) * 0.45) * 3.1, 2.0));
  col += cAqua * ribbon * 0.26 * (0.6 + 0.4 * r);

  // Interactive Kinetic Tangerine Pulse near right stage
  float pulseDist = length((uv - vec2(0.74, 0.46) - mouseShift * 0.32) * vec2(1.0, 1.35));
  col += cTangerine * smoothstep(0.68, 0.0, pulseDist) * (0.28 + 0.16 * q);

  // Subtle top-left indigo ambient depth
  float leftDist = length((uv - vec2(0.18, 0.78)) * vec2(1.1, 1.2));
  col += cCobalt * smoothstep(0.8, 0.0, leftDist) * 0.3;

  // Micro texture grain to prevent banding
  float grain = (hash(gl_FragCoord.xy + fract(uTime * 19.0)) - 0.5) * 0.022;
  col += grain;

  gl_FragColor = vec4(clamp(col, 0.0, 1.0), 1.0);
}
`;

export function PrismShaderCanvas({
  mouseRatio = { x: 0.5, y: 0.5 },
  className = '',
}: {
  mouseRatio?: { x: number; y: number };
  className?: string;
}) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const mouseRef = useRef(mouseRatio);
  mouseRef.current = mouseRatio;

  useEffect(() => {
    const container = hostRef.current;
    if (!container) return;

    let rafId = 0;
    let renderer: Renderer | null = null;
    let handleResize = () => {};

    try {
      renderer = new Renderer({
        alpha: true,
        dpr: Math.min(window.devicePixelRatio || 1, 1.5),
        antialias: false,
      });
      const gl = renderer.gl;
      gl.clearColor(0.036, 0.044, 0.072, 1);
      container.appendChild(gl.canvas);
      gl.canvas.style.width = '100%';
      gl.canvas.style.height = '100%';
      gl.canvas.style.display = 'block';

      const geometry = new Triangle(gl);
      const program = new Program(gl, {
        vertex: VERTEX_SHADER,
        fragment: FRAGMENT_SHADER,
        uniforms: {
          uTime: { value: 0 },
          uResolution: { value: [container.clientWidth || 1280, container.clientHeight || 720] },
          uMouse: { value: [0.5, 0.5] },
        },
      });
      const mesh = new Mesh(gl, { geometry, program });

      handleResize = () => {
        if (!renderer || !container) return;
        const w = Math.max(1, container.clientWidth);
        const h = Math.max(1, container.clientHeight);
        renderer.setSize(w, h);
        program.uniforms.uResolution.value = [gl.canvas.width, gl.canvas.height];
      };
      handleResize();
      window.addEventListener('resize', handleResize);

      const start = performance.now();
      const loop = (now: number) => {
        program.uniforms.uTime.value = (now - start) * 0.001;
        program.uniforms.uMouse.value = [mouseRef.current.x, 1 - mouseRef.current.y];
        renderer?.render({ scene: mesh });
        rafId = requestAnimationFrame(loop);
      };
      rafId = requestAnimationFrame(loop);

      return () => {
        cancelAnimationFrame(rafId);
        window.removeEventListener('resize', handleResize);
        if (gl.canvas.parentNode === container) {
          container.removeChild(gl.canvas);
        }
        gl.getExtension('WEBGL_lose_context')?.loseContext();
      };
    } catch {
      return undefined;
    }
  }, []);

  return <div ref={hostRef} className={`vp-shader-bg ${className}`} aria-hidden="true" />;
}

export function TiltedCard({
  children,
  className = '',
  style,
  maxTilt = 6,
  glareColor = 'rgba(34, 211, 238, 0.14)',
  ...rest
}: React.HTMLAttributes<HTMLDivElement> & {
  maxTilt?: number;
  glareColor?: string;
}) {
  const cardRef = useRef<HTMLDivElement | null>(null);
  const [tilt, setTilt] = useState({ rx: 0, ry: 0, gx: 50, gy: 50, active: false });

  const handleMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.pointerType === 'touch') return;
    const el = cardRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const px = (e.clientX - rect.left) / Math.max(1, rect.width);
    const py = (e.clientY - rect.top) / Math.max(1, rect.height);
    setTilt({
      rx: (0.5 - py) * maxTilt * 2,
      ry: (px - 0.5) * maxTilt * 2,
      gx: px * 100,
      gy: py * 100,
      active: true,
    });
  };

  const handleLeave = () => {
    setTilt({ rx: 0, ry: 0, gx: 50, gy: 50, active: false });
  };

  return (
    <div
      ref={cardRef}
      className={`vp-tilted-card ${className}`}
      onPointerMove={handleMove}
      onPointerLeave={handleLeave}
      style={{
        ...style,
        transform: `perspective(1000px) rotateX(${tilt.rx.toFixed(2)}deg) rotateY(${tilt.ry.toFixed(2)}deg) scale3d(${tilt.active ? '1.012, 1.012, 1.012' : '1, 1, 1'})`,
      }}
      {...rest}
    >
      <div
        className="vp-tilt-glare"
        style={{
          opacity: tilt.active ? 1 : 0,
          background: `radial-gradient(circle 280px at ${tilt.gx}% ${tilt.gy}%, ${glareColor}, transparent 70%)`,
        }}
        aria-hidden="true"
      />
      {children}
    </div>
  );
}

export function BorderBeam({
  colorFrom = '#22D3EE',
  colorTo = '#FF5C35',
  durationSec = 6,
}: {
  colorFrom?: string;
  colorTo?: string;
  durationSec?: number;
}) {
  return (
    <span
      className="vp-border-beam"
      style={
        {
          '--beam-from': colorFrom,
          '--beam-to': colorTo,
          '--beam-duration': `${durationSec}s`,
        } as React.CSSProperties
      }
      aria-hidden="true"
    />
  );
}

export function NumberTicker({
  value,
  prefix = '',
}: {
  value: number;
  prefix?: string;
}) {
  const [display, setDisplay] = useState(value);
  const currentRef = useRef(value);

  useEffect(() => {
    const startVal = currentRef.current;
    const delta = value - startVal;
    if (delta === 0) return;

    let rafId = 0;
    const t0 = performance.now();
    const duration = 360;

    const step = (now: number) => {
      const p = Math.min(1, (now - t0) / duration);
      const eased = 1 - Math.pow(1 - p, 3);
      const val = Math.round(startVal + delta * eased);
      currentRef.current = val;
      setDisplay(val);
      if (p < 1) rafId = requestAnimationFrame(step);
    };
    rafId = requestAnimationFrame(step);
    return () => cancelAnimationFrame(rafId);
  }, [value]);

  return (
    <>
      {prefix}
      {display.toLocaleString('en-US')}
    </>
  );
}

export function AnimatedConnectBeam() {
  return (
    <div className="vp-connect-beam-row" aria-label="Host screen, QR pairing, and multi-phone gameplay">
      <div className="vp-beam-node">
        <div className="vp-node-icon aqua">
          <svg width="24" height="22" viewBox="0 0 28 24" fill="none" aria-hidden="true">
            <rect x="2" y="2" width="24" height="16" rx="3" stroke="#22D3EE" strokeWidth="2.2" fill="#090C14" />
            <path d="M9 22 H19 M14 18 V22" stroke="#22D3EE" strokeWidth="2.2" />
          </svg>
        </div>
        <span>1. HOST DISPLAY</span>
      </div>

      <svg className="vp-beam-svg" viewBox="0 0 72 20" fill="none" aria-hidden="true">
        <path d="M2 10 H70" stroke="rgba(255,255,255,0.14)" strokeWidth="2" strokeLinecap="round" />
        <path
          className="vp-beam-pulse"
          d="M2 10 H70"
          stroke="url(#paBeamA)"
          strokeWidth="2.8"
          strokeLinecap="round"
        />
        <defs>
          <linearGradient id="paBeamA" x1="0" y1="0" x2="72" y2="0" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="transparent" />
            <stop offset="50%" stopColor="#22D3EE" />
            <stop offset="100%" stopColor="#818CF8" />
          </linearGradient>
        </defs>
      </svg>

      <div className="vp-beam-node">
        <div className="vp-node-icon indigo">
          <svg width="22" height="24" viewBox="0 0 24 26" fill="none" aria-hidden="true">
            <rect x="5" y="2" width="14" height="22" rx="3" stroke="#818CF8" strokeWidth="2.2" fill="#090C14" />
            <rect x="8.5" y="6.5" width="7" height="7" stroke="#22D3EE" strokeWidth="1.5" />
            <line x1="7" y1="10" x2="17" y2="10" stroke="#FF5C35" strokeWidth="1.6" />
          </svg>
        </div>
        <span>2. QR CONNECT</span>
      </div>

      <svg className="vp-beam-svg" viewBox="0 0 72 20" fill="none" aria-hidden="true">
        <path d="M2 10 H70" stroke="rgba(255,255,255,0.14)" strokeWidth="2" strokeLinecap="round" />
        <path
          className="vp-beam-pulse delay"
          d="M2 10 H70"
          stroke="url(#paBeamB)"
          strokeWidth="2.8"
          strokeLinecap="round"
        />
        <defs>
          <linearGradient id="paBeamB" x1="0" y1="0" x2="72" y2="0" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="transparent" />
            <stop offset="50%" stopColor="#818CF8" />
            <stop offset="100%" stopColor="#FF5C35" />
          </linearGradient>
        </defs>
      </svg>

      <div className="vp-beam-node">
        <div className="vp-node-icon tangerine">
          <svg width="24" height="24" viewBox="0 0 26 26" fill="none" aria-hidden="true">
            <circle cx="13" cy="13" r="9.5" stroke="#FF5C35" strokeWidth="2" />
            <path d="M13 2 V8 M13 18 V24 M2 13 H8 M18 13 H24" stroke="#F8FAFC" strokeWidth="2" />
            <circle cx="13" cy="13" r="3" fill="#FF5C35" />
          </svg>
        </div>
        <span>3. PLAY 2–16P</span>
      </div>
    </div>
  );
}

export function SparklesPrism({ children }: { children: React.ReactNode }) {
  return (
    <span className="vp-sparkles-wrap">
      <svg className="vp-spark s1" width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden="true">
        <path d="M12 0 L14.8 9.2 L24 12 L14.8 14.8 L12 24 L9.2 14.8 L0 12 L9.2 9.2 Z" fill="#22D3EE" />
      </svg>
      <svg className="vp-spark s2" width="11" height="11" viewBox="0 0 24 24" fill="none" aria-hidden="true">
        <path d="M12 0 L14.8 9.2 L24 12 L14.8 14.8 L12 24 L9.2 14.8 L0 12 L9.2 9.2 Z" fill="#FF5C35" />
      </svg>
      <svg className="vp-spark s3" width="12" height="12" viewBox="0 0 24 24" fill="none" aria-hidden="true">
        <path d="M12 0 L14.8 9.2 L24 12 L14.8 14.8 L12 24 L9.2 14.8 L0 12 L9.2 9.2 Z" fill="#818CF8" />
      </svg>
      {children}
    </span>
  );
}
