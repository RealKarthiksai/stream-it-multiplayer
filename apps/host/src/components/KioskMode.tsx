import type { ReactNode } from 'react';

export interface KioskModeProps {
  active?: boolean;
  attractMode?: boolean;
  onReset?: () => void;
  audienceEnabled?: boolean;
  children?: ReactNode;
}

export function sanitizeAudienceName(name: string): string {
  return name
    .replace(/[^a-zA-Z0-9 _-]/g, '')
    .trim()
    .slice(0, 24);
}

export function canParticipate(lastAt: number, now: number, cooldownMs = 2_000): boolean {
  return now - lastAt >= cooldownMs;
}

export function passesNameFilter(name: string): boolean {
  const banned = /\b(admin|moderator|system)\b/i;
  return sanitizeAudienceName(name).length >= 2 && !banned.test(name);
}

export function KioskMode({
  active = true,
  attractMode = false,
  onReset,
  audienceEnabled = false,
  children,
}: KioskModeProps) {
  return (
    <section
      className={active ? 'kiosk-mode kiosk-mode-active' : 'kiosk-mode'}
      data-attract-mode={attractMode ? 'true' : 'false'}
      data-audience-enabled={audienceEnabled ? 'true' : 'false'}
    >
      {attractMode && <div className="kiosk-attract">SCAN • JOIN • PLAY</div>}
      {children}
      {active && <button type="button" onClick={onReset}>RESET SESSION</button>}
    </section>
  );
}
