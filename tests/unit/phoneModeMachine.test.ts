import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createPhoneModeState,
  handleConnectionEvent,
  handleVisibilityChange,
  transitionPhoneMode,
  type PhoneMode,
} from '../../apps/controller/src/mode/phoneModeMachine.js';
import { detectPhoneHostCapability } from '../../apps/controller/src/phoneHost/phoneHostCapability.js';

const MODES: readonly PhoneMode[] = ['normal_game', 'controller', 'phone_host_controller'];

function makeState() {
  return createPhoneModeState({
    sessionId: 'session-abc',
    gameId: 'mega-arena',
    hostIdentity: 'session:session-abc',
  });
}

describe('phoneModeMachine', () => {
  it('preserves session context on every mode transition', () => {
    for (const from of MODES) {
      for (const to of MODES) {
        const start = transitionPhoneMode(makeState(), from);
        expect(start.ok).toBe(true);
        if (!start.ok) continue;
        const result = transitionPhoneMode(start.state, to);
        expect(result.ok).toBe(true);
        if (!result.ok) continue;
        expect(result.state.mode).toBe(to);
        expect(result.state.context.sessionId).toBe('session-abc');
        expect(result.state.context.gameId).toBe('mega-arena');
        expect(result.state.context.hostIdentity).toBe('session:session-abc');
        expect(result.state.context.runtimePreserved).toBe(true);
      }
    }
  });

  it('rejects mode switches while paused in the background', () => {
    const paused = handleVisibilityChange(makeState(), true);
    expect(paused.status).toBe('paused_backgrounded');
    const result = transitionPhoneMode(paused, 'phone_host_controller');
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toBe('invalid_transition');
  });

  it('pauses on hidden and recovers on visible', () => {
    const active = makeState();
    const hidden = handleVisibilityChange(active, true);
    expect(hidden.status).toBe('paused_backgrounded');
    expect(hidden.mode).toBe(active.mode);
    const visible = handleVisibilityChange(hidden, false);
    expect(visible.status).toBe('active');
    expect(visible.context).toEqual(active.context);
  });

  it('moves to reconnecting on disconnect and back to active on connect', () => {
    const reconnecting = handleConnectionEvent(makeState(), 'disconnected');
    expect(reconnecting.status).toBe('reconnecting');
    const active = handleConnectionEvent(reconnecting, 'connected');
    expect(active.status).toBe('active');
  });
});

describe('detectPhoneHostCapability', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  function stubCapableBrowser() {
    class FakeCanvasElement {
      captureStream() {
        return null;
      }
    }
    class FakePeerConnection {}
    vi.stubGlobal('HTMLCanvasElement', FakeCanvasElement);
    vi.stubGlobal('RTCPeerConnection', FakePeerConnection);
    vi.stubGlobal('document', {
      createElement: () => ({ getContext: () => ({}) }),
    });
  }

  it('marks mega-arena capable in a capable browser', () => {
    stubCapableBrowser();
    const result = detectPhoneHostCapability('mega-arena');
    expect(result.capable).toBe(true);
    expect(result.gameCapable).toBe(true);
    expect(result.browserCapable).toBe(true);
    expect(result.checks.canvasCaptureStream).toBe(true);
    expect(result.checks.webrtc).toBe(true);
    expect(result.checks.webgl).toBe(true);
  });

  it('marks sword-duel unsupported with laptop/cloud fallback', () => {
    stubCapableBrowser();
    const result = detectPhoneHostCapability('sword-duel');
    expect(result.capable).toBe(false);
    expect(result.gameCapable).toBe(false);
    expect(result.recommendedFallback).toBe('laptop_or_cloud');
  });

  it('marks external:game unsupported with laptop/cloud fallback', () => {
    stubCapableBrowser();
    const result = detectPhoneHostCapability('external:game');
    expect(result.capable).toBe(false);
    expect(result.gameCapable).toBe(false);
    expect(result.recommendedFallback).toBe('laptop_or_cloud');
  });

  it('falls back to normal phone play when browser checks fail', () => {
    vi.stubGlobal('HTMLCanvasElement', undefined);
    vi.stubGlobal('RTCPeerConnection', undefined);
    vi.stubGlobal('document', undefined);
    const result = detectPhoneHostCapability('mega-arena');
    expect(result.capable).toBe(false);
    expect(result.gameCapable).toBe(true);
    expect(result.browserCapable).toBe(false);
    expect(result.recommendedFallback).toBe('normal_game');
  });
});
