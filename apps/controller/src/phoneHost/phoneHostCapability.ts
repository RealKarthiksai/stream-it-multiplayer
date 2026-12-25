/**
 * Phone host capability check for Project 3 Phase 2.
 * Pure detection: no session, no network, no side effects.
 */

export type PhoneHostFallback = 'normal_game' | 'laptop_or_cloud';

export interface PhoneHostChecks {
  canvasCaptureStream: boolean;
  webrtc: boolean;
  webgl: boolean;
  hardwareConcurrency: number;
}

export interface PhoneHostCapability {
  capable: boolean;
  gameCapable: boolean;
  browserCapable: boolean;
  reason: string;
  recommendedFallback: PhoneHostFallback;
  checks: PhoneHostChecks;
}

/** Games classified as mobile-host-capable in docs/MOBILE-HOST-CAPABILITY-MATRIX.md. */
const MOBILE_HOST_GAMES: ReadonlySet<string> = new Set([
  'mega-arena',
  'pulse-sumo',
  'jetpack-rumble',
  'duel-1v1',
  'quad-clash',
  'octo-scramble',
]);

function hasCanvasCaptureStream(): boolean {
  return (
    typeof HTMLCanvasElement !== 'undefined' &&
    typeof HTMLCanvasElement.prototype.captureStream === 'function'
  );
}

function hasWebRtc(): boolean {
  return typeof RTCPeerConnection !== 'undefined';
}

function hasWebGl(): boolean {
  if (typeof document === 'undefined') return false;
  try {
    const canvas = document.createElement('canvas');
    const gl = canvas.getContext('webgl2') ?? canvas.getContext('webgl');
    return gl !== null;
  } catch {
    return false;
  }
}

function readHardwareConcurrency(): number {
  if (typeof navigator === 'undefined') return 0;
  const value = navigator.hardwareConcurrency;
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 0;
}

export function detectPhoneHostCapability(gameId: string): PhoneHostCapability {
  const checks: PhoneHostChecks = {
    canvasCaptureStream: hasCanvasCaptureStream(),
    webrtc: hasWebRtc(),
    webgl: hasWebGl(),
    hardwareConcurrency: readHardwareConcurrency(),
  };

  const gameCapable = MOBILE_HOST_GAMES.has(gameId);
  const browserCapable = checks.canvasCaptureStream && checks.webrtc && checks.webgl;
  const capable = gameCapable && browserCapable;

  let reason: string;
  if (!gameCapable) {
    if (gameId === 'sword-duel') {
      reason = 'Sword Duel is WebGL-only 3D at 60 Hz: heavy 3D workload for a phone host.';
    } else if (gameId.startsWith('external:')) {
      reason = 'External games run as native processes: native workload, not a phone browser canvas.';
    } else {
      reason = `Unknown game "${gameId}": not classified as mobile-host-capable.`;
    }
  } else if (!browserCapable) {
    const missing: string[] = [];
    if (!checks.canvasCaptureStream) missing.push('canvas.captureStream');
    if (!checks.webrtc) missing.push('RTCPeerConnection');
    if (!checks.webgl) missing.push('WebGL');
    reason = `This browser is missing: ${missing.join(', ')}.`;
  } else {
    reason = 'Game and browser checks passed. Phone host is foreground-only.';
  }

  const recommendedFallback: PhoneHostFallback =
    !gameCapable ? 'laptop_or_cloud' : 'normal_game';

  return {
    capable,
    gameCapable,
    browserCapable,
    reason,
    recommendedFallback,
    checks,
  };
}
