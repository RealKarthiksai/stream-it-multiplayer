import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  CaptureError,
  captureCanvasStream,
  captureDisplayStream,
  stopMediaStream,
} from '../../apps/host/src/display/captureAdapter.js';
import {
  BitrateHysteresisController,
  MIN_BITRATE_BPS,
  QUALITY_PROFILES,
} from '../../apps/host/src/display/qualityProfiles.js';

describe('tvDisplayCapture', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  describe('captureCanvasStream', () => {
    it('returns the MediaStream produced by canvas.captureStream on success', () => {
      const fakeStream = { getTracks: () => [] } as unknown as MediaStream;
      const captureStream = vi.fn().mockReturnValue(fakeStream);
      const canvas = { captureStream } as unknown as HTMLCanvasElement;

      const result = captureCanvasStream(canvas, 60);

      expect(result).toBe(fakeStream);
      expect(captureStream).toHaveBeenCalledTimes(1);
      expect(captureStream).toHaveBeenCalledWith(60);
    });

    it('throws CaptureError with CAPTURE_TAINTED when canvas.captureStream throws SecurityError', () => {
      const canvas = {
        captureStream: vi.fn(() => {
          throw new DOMException('tainted', 'SecurityError');
        }),
      } as unknown as HTMLCanvasElement;

      let caught: unknown;
      try {
        captureCanvasStream(canvas, 30);
      } catch (err) {
        caught = err;
      }

      expect(caught).toBeInstanceOf(CaptureError);
      expect((caught as CaptureError).code).toBe('CAPTURE_TAINTED');
    });

    it('throws CaptureError with CAPTURE_UNSUPPORTED when captureStream is unavailable', () => {
      const canvas = {} as unknown as HTMLCanvasElement;

      let caught: unknown;
      try {
        captureCanvasStream(canvas, 30);
      } catch (err) {
        caught = err;
      }

      expect(caught).toBeInstanceOf(CaptureError);
      expect((caught as CaptureError).code).toBe('CAPTURE_UNSUPPORTED');
    });
  });

  describe('captureDisplayStream', () => {
    it('returns the MediaStream when getDisplayMedia resolves', async () => {
      const fakeStream = { getTracks: () => [] } as unknown as MediaStream;
      const getDisplayMedia = vi.fn().mockResolvedValue(fakeStream);
      vi.stubGlobal('navigator', {
        mediaDevices: { getDisplayMedia },
      });

      const stream = await captureDisplayStream(60);

      expect(stream).toBe(fakeStream);
      expect(getDisplayMedia).toHaveBeenCalledWith({
        video: { frameRate: 60 },
        audio: true,
      });
    });

    it('catches NotAllowedError and throws CaptureError with PERMISSION_DENIED', async () => {
      const getDisplayMedia = vi
        .fn()
        .mockRejectedValue(new DOMException('Permission denied', 'NotAllowedError'));
      vi.stubGlobal('navigator', {
        mediaDevices: { getDisplayMedia },
      });

      await expect(captureDisplayStream(30)).rejects.toMatchObject({
        name: 'CaptureError',
        code: 'PERMISSION_DENIED',
      });
    });

    it('catches AbortError and throws CaptureError with PERMISSION_DENIED', async () => {
      const getDisplayMedia = vi
        .fn()
        .mockRejectedValue(new DOMException('Selection cancelled', 'AbortError'));
      vi.stubGlobal('navigator', {
        mediaDevices: { getDisplayMedia },
      });

      let caught: unknown;
      try {
        await captureDisplayStream(30);
      } catch (err) {
        caught = err;
      }

      expect(caught).toBeInstanceOf(CaptureError);
      expect((caught as CaptureError).code).toBe('PERMISSION_DENIED');
    });
  });

  describe('stopMediaStream', () => {
    it('calls track.stop() on all tracks and handles null safely', () => {
      expect(() => stopMediaStream(null)).not.toThrow();

      const stopVideo = vi.fn();
      const stopAudio = vi.fn(() => {
        throw new Error('already stopped');
      });
      const stream = {
        getTracks: () => [
          { kind: 'video', stop: stopVideo },
          { kind: 'audio', stop: stopAudio },
        ],
      } as unknown as MediaStream;

      expect(() => stopMediaStream(stream)).not.toThrow();
      expect(stopVideo).toHaveBeenCalledTimes(1);
      expect(stopAudio).toHaveBeenCalledTimes(1);
    });
  });

  describe('QUALITY_PROFILES', () => {
    it('defines low, balanced, and high profiles with expected dimensions, fps, and max bitrate', () => {
      expect(Object.keys(QUALITY_PROFILES).sort()).toEqual(['balanced', 'high', 'low']);

      expect(QUALITY_PROFILES.low).toEqual({
        id: 'low',
        label: '720p30',
        width: 1280,
        height: 720,
        fps: 30,
        maxBitrateBps: 1_500_000,
      });

      expect(QUALITY_PROFILES.balanced).toEqual({
        id: 'balanced',
        label: '720p60',
        width: 1280,
        height: 720,
        fps: 60,
        maxBitrateBps: 3_000_000,
      });

      expect(QUALITY_PROFILES.high).toEqual({
        id: 'high',
        label: '1080p60',
        width: 1920,
        height: 1080,
        fps: 60,
        maxBitrateBps: 6_000_000,
      });
    });
  });

  describe('BitrateHysteresisController', () => {
    it('steps down 25% after 2 consecutive degraded samples (packetLossPct > 3 or rttMs > 180)', () => {
      const controller = new BitrateHysteresisController(QUALITY_PROFILES.balanced);
      expect(controller.currentBitrateBps).toBe(3_000_000);

      // 1st degraded sample (packet loss > 3%) does not step down yet.
      expect(controller.update({ packetLossPct: 3.1, rttMs: 25 })).toBe(3_000_000);
      // 2nd consecutive degraded sample (RTT > 180 ms) triggers a 25% step-down.
      expect(controller.update({ packetLossPct: 0, rttMs: 181 })).toBe(2_250_000);

      // Boundary values (<= 3% loss and <= 180 ms RTT) are treated as clean.
      expect(controller.update({ packetLossPct: 3, rttMs: 180 })).toBe(2_250_000);
      expect(controller.update({ packetLossPct: 4, rttMs: 50 })).toBe(2_250_000);
      expect(controller.update({ packetLossPct: 0, rttMs: 200 })).toBe(
        Math.floor(2_250_000 * 0.75)
      );
    });

    it('steps up 15% after 4 consecutive clean samples', () => {
      const controller = new BitrateHysteresisController(QUALITY_PROFILES.balanced);

      // Step down once: 3_000_000 -> 2_250_000
      controller.update({ packetLossPct: 5, rttMs: 20 });
      controller.update({ packetLossPct: 5, rttMs: 20 });
      expect(controller.currentBitrateBps).toBe(2_250_000);

      // First 3 clean samples hold bitrate steady.
      expect(controller.update({ packetLossPct: 0, rttMs: 20 })).toBe(2_250_000);
      expect(controller.update({ packetLossPct: 1, rttMs: 50 })).toBe(2_250_000);
      expect(controller.update({ packetLossPct: 3, rttMs: 180 })).toBe(2_250_000);

      // 4th consecutive clean sample steps up by 15%.
      expect(controller.update({ packetLossPct: 0.5, rttMs: 40 })).toBe(
        Math.floor(2_250_000 * 1.15)
      );
    });

    it('does not oscillate on single degraded or isolated clean spikes', () => {
      const controller = new BitrateHysteresisController(QUALITY_PROFILES.balanced);

      // Alternating single degraded spike + clean samples never steps down.
      for (let i = 0; i < 6; i += 1) {
        expect(controller.update({ packetLossPct: 10, rttMs: 300 })).toBe(3_000_000);
        expect(controller.update({ packetLossPct: 0, rttMs: 20 })).toBe(3_000_000);
      }

      // Step down once to 2_250_000, then check 3 clean + 1 spike resets clean streak.
      controller.update({ packetLossPct: 4, rttMs: 20 });
      controller.update({ packetLossPct: 4, rttMs: 20 });
      expect(controller.currentBitrateBps).toBe(2_250_000);

      controller.update({ packetLossPct: 0, rttMs: 20 });
      controller.update({ packetLossPct: 0, rttMs: 20 });
      controller.update({ packetLossPct: 0, rttMs: 20 });
      // Single degraded sample resets clean streak without stepping down or up.
      expect(controller.update({ packetLossPct: 0, rttMs: 220 })).toBe(2_250_000);
      // Needs a fresh 4-sample clean streak to step up.
      expect(controller.update({ packetLossPct: 0, rttMs: 20 })).toBe(2_250_000);
      expect(controller.update({ packetLossPct: 0, rttMs: 20 })).toBe(2_250_000);
      expect(controller.update({ packetLossPct: 0, rttMs: 20 })).toBe(2_250_000);
      expect(controller.update({ packetLossPct: 0, rttMs: 20 })).toBe(
        Math.floor(2_250_000 * 1.15)
      );
    });

    it('clamps bitrate to [300_000, profile.maxBitrateBps]', () => {
      const controller = new BitrateHysteresisController(QUALITY_PROFILES.low);
      expect(MIN_BITRATE_BPS).toBe(300_000);

      // Repeatedly degrade until clamped at 300_000 bps.
      for (let i = 0; i < 20; i += 1) {
        controller.update({ packetLossPct: 8, rttMs: 250 });
      }
      expect(controller.currentBitrateBps).toBe(300_000);

      // Repeatedly feed clean samples until clamped at profile.maxBitrateBps (1_500_000).
      for (let i = 0; i < 60; i += 1) {
        controller.update({ packetLossPct: 0, rttMs: 15 });
      }
      expect(controller.currentBitrateBps).toBe(QUALITY_PROFILES.low.maxBitrateBps);
    });
  });
});
