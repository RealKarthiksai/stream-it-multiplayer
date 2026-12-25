/**
 * End-to-end verification of Pulse Arena TV Display modes using Playwright Chromium:
 *   Test 1: Laptop Phaser canvas -> WebRTC -> /display/:sessionId receiver + video recording + Stop Casting cleanup
 *   Test 2: Denied navigator.mediaDevices.getDisplayMedia permission -> PERMISSION_DENIED UI + host stays functional
 *   Test 3: /display/hdmi?room=TEST -> HDMI instructions + Enter Fullscreen button
 *
 * Run: npx tsx scripts/tv-display-e2e.ts
 */

import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { chromium, type Browser, type BrowserContext } from 'playwright-core';
import { createGameServer, type RunningGameServer } from '../server/app.js';

const ARTIFACT_DIR =
  'C:\\Users\\itz_k\\.gemini\\antigravity\\brain\\721c2680-d6b7-453b-a24c-b5793c39ff28';
const SCREENSHOT_PATH = path.join(ARTIFACT_DIR, 'tv-receiver-connected.png');
const VIDEO_DIR = path.join(ARTIFACT_DIR, 'tv-video');

interface TrackCleanupProof {
  capturedStreams: number;
  totalTracks: number;
  stopCalls: number;
  trackStates: Array<{ kind: string; readyState: string }>;
  allTracksEnded: boolean;
}

async function main(): Promise<void> {
  await fs.mkdir(ARTIFACT_DIR, { recursive: true });
  await fs.mkdir(VIDEO_DIR, { recursive: true });

  let gameServer: RunningGameServer | null = null;
  let browser: Browser | null = null;
  let hostCtx: BrowserContext | null = null;
  let tvCtx: BrowserContext | null = null;
  let hdmiCtx: BrowserContext | null = null;

  try {
    gameServer = await createGameServer({
      port: 0,
      host: '127.0.0.1',
      serveStatic: true,
      enableExternalGames: false,
      silentLogs: true,
    });

    const baseUrl = `http://127.0.0.1:${gameServer.port}`;

    browser = await chromium.launch({
      headless: true,
      args: [
        '--autoplay-policy=no-user-gesture-required',
        '--use-fake-ui-for-media-stream',
      ],
    });

    const envInfo = {
      os: `${os.platform()} ${os.release()} (${os.arch()})`,
      node: process.version,
      chromium: browser.version(),
      serverUrl: baseUrl,
    };

    // =========================================================================
    // Test 1: Laptop game -> WebRTC -> /display/:sessionId receiver + recording
    // =========================================================================
    hostCtx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
    const hostPage = await hostCtx.newPage();
    const hostErrors: string[] = [];
    hostPage.on('pageerror', (err) => hostErrors.push(err.message));

    await hostPage.goto(baseUrl, { waitUntil: 'domcontentloaded' });

    // Observe captureStream tracks and stop() calls without altering behavior.
    // Passed as a JS string so tsx/esbuild does not inject __name() helpers.
    await hostPage.evaluate(`(() => {
      const tracker = { capturedStreams: 0, tracks: [], stopCalls: 0 };
      window.__tvCaptureTracker = tracker;
      const origStop = MediaStreamTrack.prototype.stop;
      MediaStreamTrack.prototype.stop = function () {
        tracker.stopCalls += 1;
        return origStop.apply(this, arguments);
      };
      const origCaptureStream = HTMLCanvasElement.prototype.captureStream;
      if (typeof origCaptureStream === 'function') {
        HTMLCanvasElement.prototype.captureStream = function () {
          const stream = origCaptureStream.apply(this, arguments);
          tracker.capturedStreams += 1;
          for (const track of stream.getTracks()) {
            tracker.tracks.push(track);
          }
          return stream;
        };
      }
    })()`);

    // Wait for lobby room creation and add 2 AI bots, then launch mega-arena.
    const addBotBtn = hostPage.getByTestId('add-bot-btn');
    await addBotBtn.waitFor({ state: 'visible', timeout: 15_000 });
    await hostPage.waitForFunction(
      () => {
        const el = document.querySelector('[data-testid="add-bot-btn"]') as HTMLButtonElement | null;
        return Boolean(el && !el.disabled);
      },
      null,
      { timeout: 15_000 }
    );
    await addBotBtn.click();
    await hostPage.getByTestId('roster-player-0').waitFor({ state: 'visible', timeout: 10_000 });
    await addBotBtn.click();
    await hostPage.getByTestId('roster-player-1').waitFor({ state: 'visible', timeout: 10_000 });

    const startGameBtn = hostPage.getByTestId('start-game-btn');
    await hostPage.waitForFunction(
      () => {
        const el = document.querySelector('[data-testid="start-game-btn"]') as HTMLButtonElement | null;
        return Boolean(el && !el.disabled);
      },
      null,
      { timeout: 10_000 }
    );
    await startGameBtn.click();

    // Wait for active Phaser <canvas> inside .arena-canvas-frame.
    await hostPage.waitForFunction(
      () => {
        const canvas = document.querySelector('.arena-canvas-frame canvas') as HTMLCanvasElement | null;
        return Boolean(canvas && canvas.width > 0 && canvas.height > 0);
      },
      null,
      { timeout: 15_000 }
    );

    // Open TV Display panel and click Send to TV (WebRTC).
    await hostPage.getByTestId('tv-display-btn').click();
    await hostPage.getByTestId('tv-display-panel').waitFor({ state: 'visible', timeout: 10_000 });
    await hostPage.getByTestId('tv-send-webrtc-btn').click();

    const shareUrlInput = hostPage.getByTestId('tv-share-url');
    await shareUrlInput.waitFor({ state: 'visible', timeout: 15_000 });
    const shareUrl = await shareUrlInput.inputValue();
    if (!/\/display\/[^/#?]+#token=/.test(shareUrl)) {
      throw new Error(`Unexpected TV receiver URL: ${shareUrl}`);
    }

    // Open TV receiver in a second BrowserContext with video recording enabled.
    tvCtx = await browser.newContext({
      viewport: { width: 1280, height: 720 },
      recordVideo: {
        dir: VIDEO_DIR,
        size: { width: 1280, height: 720 },
      },
    });
    const tvPage = await tvCtx.newPage();
    const tvErrors: string[] = [];
    tvPage.on('pageerror', (err) => tvErrors.push(err.message));
    const tvVideo = tvPage.video();

    await tvPage.goto(shareUrl, { waitUntil: 'domcontentloaded' });

    // Wait for <video> on TV receiver to have live frames (readyState >= 2 && videoWidth > 0).
    await tvPage.waitForFunction(
      () => {
        const video = document.querySelector('video');
        return Boolean(video && video.readyState >= 2 && video.videoWidth > 0);
      },
      null,
      { timeout: 20_000 }
    );

    const tvVideoInfo = await tvPage.evaluate(() => {
      const video = document.querySelector('video');
      const shell = document.querySelector('[data-testid="display-shell"]');
      return {
        readyState: video?.readyState ?? 0,
        videoWidth: video?.videoWidth ?? 0,
        videoHeight: video?.videoHeight ?? 0,
        status: shell?.getAttribute('data-status') ?? null,
        urlAfterStrip: window.location.href,
      };
    });

    await tvPage.screenshot({ path: SCREENSHOT_PATH });

    // Keep receiver streaming for ~1.5s so the video captures live frames and Host polls getStats().
    await tvPage.waitForTimeout(1_500);

    // Wait for Host TvDisplayPanel diagnostics to populate from getStats().
    await hostPage.waitForFunction(
      () => {
        const diag = document.querySelector('[data-testid="tv-diagnostics"]');
        if (!diag) return false;
        const connText = diag.querySelector('.tv-diag-conn')?.textContent ?? '';
        const dds = Array.from(diag.querySelectorAll('dd')).map((el) => el.textContent?.trim() ?? '');
        const framesSentIdx = Array.from(diag.querySelectorAll('dt')).findIndex(
          (el) => el.textContent?.trim() === 'framesSent'
        );
        const framesSentVal = framesSentIdx >= 0 ? Number(dds[framesSentIdx]) : 0;
        return connText.includes('connected') && Number.isFinite(framesSentVal) && framesSentVal > 0;
      },
      null,
      { timeout: 15_000 }
    );

    const hostDiagnostics = await hostPage.evaluate(() => {
      const diag = document.querySelector('[data-testid="tv-diagnostics"]');
      const adapterStatus =
        document.querySelector('[data-testid="tv-adapter-status"]')?.textContent?.trim() ?? null;
      const connectionSummary = diag?.querySelector('.tv-diag-conn')?.textContent?.trim() ?? null;
      const stats: Record<string, string> = {};
      if (diag) {
        const items = diag.querySelectorAll('.tv-diag-grid > div');
        items.forEach((item) => {
          const dt = item.querySelector('dt')?.textContent?.trim();
          const dd = item.querySelector('dd')?.textContent?.trim();
          if (dt && dd !== undefined) stats[dt] = dd;
        });
      }
      return { adapterStatus, connectionSummary, stats };
    });

    // Click Stop Casting on Host page and verify cleanup + receiver closed state.
    await hostPage.getByTestId('tv-stop-casting-btn').click();
    await hostPage.waitForFunction(
      () => document.querySelector('[data-testid="tv-adapter-status"]')?.textContent?.trim() === 'idle',
      null,
      { timeout: 10_000 }
    );

    await tvPage.waitForFunction(
      () => {
        const status = document.querySelector('[data-testid="display-shell"]')?.getAttribute('data-status');
        return status === 'session-closed' || status === 'disconnected';
      },
      null,
      { timeout: 10_000 }
    );

    const tvClosedState = await tvPage.evaluate(() => ({
      dataStatus: document.querySelector('[data-testid="display-shell"]')?.getAttribute('data-status'),
      statusText: document.querySelector('[data-testid="display-status"]')?.textContent?.trim(),
    }));

    const cleanupProof: TrackCleanupProof = await hostPage.evaluate(() => {
      const status =
        document.querySelector('[data-testid="tv-adapter-status"]')?.textContent?.trim() ?? null;
      const tracker = (
        window as unknown as {
          __tvCaptureTracker?: {
            capturedStreams: number;
            tracks: MediaStreamTrack[];
            stopCalls: number;
          };
        }
      ).__tvCaptureTracker;
      const trackStates = (tracker?.tracks ?? []).map((t) => ({
        kind: t.kind,
        readyState: t.readyState,
      }));
      return {
        adapterStatus: status,
        capturedStreams: tracker?.capturedStreams ?? 0,
        totalTracks: trackStates.length,
        stopCalls: tracker?.stopCalls ?? 0,
        trackStates,
        allTracksEnded: trackStates.length > 0 && trackStates.every((t) => t.readyState === 'ended'),
      };
    }) as TrackCleanupProof & { adapterStatus: string | null };

    if (!cleanupProof.allTracksEnded || cleanupProof.stopCalls < 1) {
      throw new Error(`Track cleanup verification failed: ${JSON.stringify(cleanupProof)}`);
    }

    await tvCtx.close();
    tvCtx = null;
    const recordedVideoPath = tvVideo ? await tvVideo.path() : null;
    const videoStat = recordedVideoPath ? await fs.stat(recordedVideoPath) : null;

    if (tvErrors.length > 0) {
      throw new Error(`TV receiver pageerrors: ${tvErrors.join('; ')}`);
    }

    // =========================================================================
    // Test 2: Denied getDisplayMedia permission
    // =========================================================================
    await hostPage.getByTestId('tv-close-btn').click();
    await hostPage.getByTestId('back-to-lobby-btn').click();
    await hostPage.getByTestId('add-bot-btn').waitFor({ state: 'visible', timeout: 10_000 });

    await hostPage.evaluate(`(() => {
      const rejectDenied = () => Promise.reject(new DOMException('Permission denied', 'NotAllowedError'));
      if (!navigator.mediaDevices) {
        Object.defineProperty(navigator, 'mediaDevices', {
          configurable: true,
          value: { getDisplayMedia: rejectDenied },
        });
      } else {
        Object.defineProperty(navigator.mediaDevices, 'getDisplayMedia', {
          configurable: true,
          writable: true,
          value: rejectDenied,
        });
      }
    })()`);

    await hostPage.getByTestId('tv-display-btn').click();
    await hostPage.getByTestId('tv-display-panel').waitFor({ state: 'visible', timeout: 10_000 });
    // Trigger NO_CANVAS in lobby so Use Screen/Window Capture (Fallback) button appears.
    await hostPage.getByTestId('tv-send-webrtc-btn').click();
    const fallbackBtn = hostPage.getByTestId('tv-fallback-capture-btn');
    await fallbackBtn.waitFor({ state: 'visible', timeout: 10_000 });
    await fallbackBtn.click();

    const errorAlert = hostPage.getByTestId('tv-webrtc-error');
    await hostPage.waitForFunction(
      () => {
        const text = document.querySelector('[data-testid="tv-webrtc-error"]')?.textContent ?? '';
        return text.includes('PERMISSION_DENIED');
      },
      null,
      { timeout: 10_000 }
    );
    const deniedPermissionMessage = (await errorAlert.textContent())?.trim() ?? '';

    // Verify Host UI remains functional after permission denial.
    await hostPage.getByTestId('tv-close-btn').click();
    await hostPage.getByTestId('tv-display-panel').waitFor({ state: 'detached', timeout: 5_000 });
    const hostStillFunctional = await hostPage.evaluate(() => {
      const addBtn = document.querySelector('[data-testid="add-bot-btn"]') as HTMLButtonElement | null;
      const startBtn = document.querySelector('[data-testid="start-game-btn"]') as HTMLButtonElement | null;
      return Boolean(addBtn && !addBtn.disabled && startBtn && !startBtn.disabled);
    });
    if (!hostStillFunctional) {
      throw new Error('Host page did not remain functional after denied getDisplayMedia');
    }
    if (hostErrors.length > 0) {
      throw new Error(`Host pageerrors: ${hostErrors.join('; ')}`);
    }

    await hostCtx.close();
    hostCtx = null;

    // =========================================================================
    // Test 3: HDMI route (/display/hdmi?room=TEST)
    // =========================================================================
    hdmiCtx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
    const hdmiPage = await hdmiCtx.newPage();
    const hdmiErrors: string[] = [];
    hdmiPage.on('pageerror', (err) => hdmiErrors.push(err.message));

    await hdmiPage.goto(`${baseUrl}/display/hdmi?room=TEST`, { waitUntil: 'domcontentloaded' });
    await hdmiPage.getByTestId('hdmi-instructions').waitFor({ state: 'visible', timeout: 10_000 });
    await hdmiPage.getByTestId('hdmi-fullscreen-btn').waitFor({ state: 'visible', timeout: 10_000 });

    const hdmiResult = await hdmiPage.evaluate(() => {
      const shell = document.querySelector('[data-testid="display-shell"]');
      const instructions = document.querySelector('[data-testid="hdmi-instructions"]');
      const fullscreenBtn = document.querySelector('[data-testid="hdmi-fullscreen-btn"]') as HTMLButtonElement | null;
      const sessionBadge = document.querySelector('.display-session');
      return {
        status: shell?.getAttribute('data-status') ?? null,
        roomBadge: sessionBadge?.textContent?.trim() ?? null,
        instructionsPresent: Boolean(instructions?.textContent?.includes('OS Extend mode')),
        fullscreenButtonText: fullscreenBtn?.textContent?.trim() ?? null,
        fullscreenButtonDisabled: fullscreenBtn?.disabled ?? true,
      };
    });

    if (
      hdmiResult.status !== 'hdmi' ||
      !hdmiResult.instructionsPresent ||
      hdmiResult.fullscreenButtonText !== 'Enter Fullscreen' ||
      hdmiResult.fullscreenButtonDisabled
    ) {
      throw new Error(`HDMI route check failed: ${JSON.stringify(hdmiResult)}`);
    }
    if (hdmiErrors.length > 0) {
      throw new Error(`HDMI pageerrors: ${hdmiErrors.join('; ')}`);
    }

    await hdmiCtx.close();
    hdmiCtx = null;

    console.log(
      JSON.stringify(
        {
          ok: true,
          environment: envInfo,
          test1WebRtcCast: {
            shareUrlRedacted: shareUrl.replace(/#token=.*$/, '#token=[REDACTED]'),
            tvVideoReady: tvVideoInfo,
            screenshotPath: SCREENSHOT_PATH,
            recordingPath: recordedVideoPath,
            recordingSizeBytes: videoStat?.size ?? 0,
            hostDiagnostics,
            cleanupProof,
            tvClosedState,
          },
          test2DeniedPermission: {
            errorText: deniedPermissionMessage,
            hostStillFunctional,
          },
          test3HdmiRoute: hdmiResult,
        },
        null,
        2
      )
    );
  } finally {
    await hdmiCtx?.close().catch(() => undefined);
    await tvCtx?.close().catch(() => undefined);
    await hostCtx?.close().catch(() => undefined);
    await browser?.close().catch(() => undefined);
    await gameServer?.close().catch(() => undefined);
  }
}

main()
  .then(() => {
    process.exit(0);
  })
  .catch((err) => {
    console.error('tv-display-e2e failed:', err);
    process.exit(1);
  });
