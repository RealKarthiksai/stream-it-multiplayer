import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { detectPhoneHostCapability } from '../phoneHost/phoneHostCapability';
import {
  PhoneHostAdapter,
  type PhoneHostSnapshot,
} from '../phoneHost/PhoneHostAdapter';

export interface PhoneHostPanelProps {
  gameId: string;
  /** Called when the user picks a fallback mode. */
  onFallback?: (fallback: 'normal_game' | 'laptop_or_cloud') => void;
}

const PREVIEW_W = 320;
const PREVIEW_H = 180;

export function PhoneHostPanel({ gameId, onFallback }: PhoneHostPanelProps) {
  const capability = useMemo(() => detectPhoneHostCapability(gameId), [gameId]);
  const adapterRef = useRef<PhoneHostAdapter | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [snapshot, setSnapshot] = useState<PhoneHostSnapshot | null>(null);
  const [starting, setStarting] = useState(false);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    const adapter = new PhoneHostAdapter();
    adapterRef.current = adapter;
    const unsubscribe = adapter.subscribe(setSnapshot);
    return () => {
      unsubscribe();
      adapterRef.current = null;
      void adapter.stop().catch(() => undefined);
    };
  }, []);

  const running =
    snapshot !== null &&
    snapshot.state !== 'idle' &&
    snapshot.state !== 'stopped' &&
    snapshot.state !== 'error';

  // Draw a live 30 fps preview on the dedicated canvas while hosting.
  useEffect(() => {
    if (!running) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    let raf = 0;
    let last = 0;
    const draw = (now: number) => {
      raf = requestAnimationFrame(draw);
      if (now - last < 1000 / 30) return;
      last = now;
      const t = now / 1000;
      ctx.fillStyle = '#0e0f12';
      ctx.fillRect(0, 0, PREVIEW_W, PREVIEW_H);
      ctx.strokeStyle = 'rgba(246,196,83,0.25)';
      ctx.lineWidth = 1;
      for (let x = 0; x <= PREVIEW_W; x += 32) {
        ctx.beginPath();
        ctx.moveTo(x, 0);
        ctx.lineTo(x, PREVIEW_H);
        ctx.stroke();
      }
      for (let y = 0; y <= PREVIEW_H; y += 32) {
        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.lineTo(PREVIEW_W, y);
        ctx.stroke();
      }
      for (let i = 0; i < 6; i += 1) {
        const px = PREVIEW_W / 2 + Math.cos(t * 0.9 + i) * (40 + i * 12);
        const py = PREVIEW_H / 2 + Math.sin(t * 1.3 + i * 1.7) * (24 + i * 6);
        ctx.fillStyle = i % 2 === 0 ? '#22d3ee' : '#f6c453';
        ctx.beginPath();
        ctx.arc(px, py, 5, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.fillStyle = '#f6f2e8';
      ctx.font = 'bold 12px monospace';
      ctx.fillText(`${gameId.toUpperCase()} • PHONE HOST PREVIEW`, 10, 18);
    };
    raf = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(raf);
  }, [running, gameId]);

  const handleStart = useCallback(async () => {
    const adapter = adapterRef.current;
    const canvas = canvasRef.current;
    if (!adapter || !canvas) return;
    setStarting(true);
    try {
      await adapter.start({ gameId, canvas });
    } catch {
      // The adapter snapshot carries the error message.
    } finally {
      setStarting(false);
    }
  }, [gameId]);

  const handleStop = useCallback(async () => {
    await adapterRef.current?.stop().catch(() => undefined);
  }, []);

  const shareUrl =
    snapshot?.displayUrl && snapshot.displayToken
      ? `${snapshot.displayUrl}#token=${encodeURIComponent(snapshot.displayToken)}`
      : null;

  const handleCopy = useCallback(async () => {
    if (!shareUrl) return;
    try {
      await navigator.clipboard.writeText(shareUrl);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch {
      setCopied(false);
    }
  }, [shareUrl]);

  if (!capability.capable) {
    return (
      <section className="phone-host-panel" data-testid="phone-host-panel">
        <h2 className="phone-host-title">PHONE HOST UNAVAILABLE</h2>
        <p className="phone-host-reason" data-testid="phone-host-reason">
          {capability.reason}
        </p>
        {capability.recommendedFallback === 'normal_game' ? (
          <button
            type="button"
            className="ctrl-btn ctrl-btn-primary"
            onClick={() => onFallback?.('normal_game')}
            data-testid="phone-host-fallback-normal"
          >
            Normal Phone Play
          </button>
        ) : (
          <p className="phone-host-note" data-testid="phone-host-fallback-laptop">
            Use Laptop/Cloud Host for this game. Your phone stays a normal controller.
          </p>
        )}
      </section>
    );
  }

  return (
    <section className="phone-host-panel" data-testid="phone-host-panel">
      <h2 className="phone-host-title">PHONE HOST</h2>
      <p className="phone-host-warning" data-testid="phone-host-foreground-warning">
        Phone-host mode must remain foreground and awake; locking/backgrounding pauses the stream.
      </p>

      <canvas
        ref={canvasRef}
        width={PREVIEW_W}
        height={PREVIEW_H}
        className="phone-host-canvas"
        data-testid="phone-host-canvas"
      />

      <div className="phone-host-actions">
        <button
          type="button"
          className="ctrl-btn ctrl-btn-primary"
          disabled={starting || running}
          onClick={() => void handleStart()}
          data-testid="phone-host-start"
        >
          {starting ? 'STARTING…' : 'Start Phone Host'}
        </button>
        <button
          type="button"
          className="ctrl-btn ctrl-btn-danger"
          disabled={!running}
          onClick={() => void handleStop()}
          data-testid="phone-host-stop"
        >
          Stop
        </button>
      </div>

      {snapshot?.notice && (
        <p className="phone-host-alert" role="status" data-testid="phone-host-notice">
          {snapshot.notice}
        </p>
      )}
      {snapshot?.thermalWarning && (
        <p className="phone-host-alert" role="alert" data-testid="phone-host-thermal-warning">
          {snapshot.thermalWarning}
        </p>
      )}
      {snapshot?.error && (
        <p className="phone-host-alert" role="alert" data-testid="phone-host-error">
          {snapshot.error}
        </p>
      )}

      {shareUrl && (
        <div className="phone-host-share">
          <span className="phone-host-share-label">TV DISPLAY URL</span>
          <code className="phone-host-share-url" data-testid="phone-host-share-url">
            {shareUrl}
          </code>
          <button
            type="button"
            className="ctrl-btn ctrl-btn-compact km-mode-toggle"
            onClick={() => void handleCopy()}
            data-testid="phone-host-copy"
          >
            {copied ? 'COPIED' : 'COPY'}
          </button>
        </div>
      )}
    </section>
  );
}
