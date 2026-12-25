/**
 * End-to-end verification of Project 3 Phase 4/5 mobile controller + phone host flow:
 *   1. Pair a phone controller at /controller/:sessionId?code=...
 *   2. Send a controller test event and assert the host socket receives it
 *   3. Switch modes without resetting the session, start Phone Host, view on TV display
 *   4. Background the phone and assert paused_backgrounded + notice
 *   5. Second controller joins; invalid and revoked tokens are rejected
 *
 * Run: npx tsx scripts/mobile-controller-e2e.ts
 */

import fs from 'node:fs/promises';
import path from 'node:path';
import { chromium, type Browser, type BrowserContext } from 'playwright-core';
import { io, type Socket } from 'socket.io-client';
import { createGameServer, type RunningGameServer } from '../server/app.js';

const ARTIFACT_DIR =
  'C:\\Users\\itz_k\\.gemini\\antigravity\\brain\\721c2680-d344-46c9-b885-a777c7365d67';
const SHOT_CONTROLLER = path.join(ARTIFACT_DIR, 'phone-controller.png');
const SHOT_NORMAL = path.join(ARTIFACT_DIR, 'phone-normal-game.png');
const SHOT_HOST = path.join(ARTIFACT_DIR, 'phone-host-mode.png');
const SHOT_PAUSED = path.join(ARTIFACT_DIR, 'phone-paused-error.png');
const VIDEO_DIR = path.join(ARTIFACT_DIR, 'phone-host-video');

interface CreateSessionResult {
  ok: boolean;
  sessionId: string;
  hostDeviceId: string;
  hostToken: string;
  pairingCode: string;
  error?: string;
}

interface PairingExchangeResult {
  ok?: boolean;
  sessionId?: string;
  deviceId?: string;
  joinToken?: string;
  tokenId?: string;
  code?: string;
  error?: string;
}

async function postJson<T>(
  url: string,
  body: unknown,
  token?: string
): Promise<{ status: number; json: T }> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(url, { method: 'POST', headers, body: JSON.stringify(body) });
  let json: T;
  try {
    json = (await res.json()) as T;
  } catch {
    json = {} as T;
  }
  return { status: res.status, json };
}

function waitForSocketEvent(socket: Socket, event: string, timeoutMs = 10_000): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      socket.off(event, handler);
      reject(new Error(`Timed out waiting for ${event}`));
    }, timeoutMs);
    const handler = (payload: unknown) => {
      clearTimeout(timer);
      resolve(payload);
    };
    socket.once(event, handler);
  });
}

function expectConnectError(
  url: string,
  auth: Record<string, unknown>,
  timeoutMs = 5_000
): Promise<string> {
  return new Promise((resolve, reject) => {
    const socket = io(url, {
      path: '/socket.io',
      transports: ['websocket'],
      forceNew: true,
      reconnection: false,
      auth,
    });
    const timer = setTimeout(() => {
      socket.disconnect();
      reject(new Error('Timed out waiting for connect_error'));
    }, timeoutMs);
    socket.once('connect_error', (err: Error) => {
      clearTimeout(timer);
      const message = err?.message ?? 'unknown';
      socket.disconnect();
      resolve(message);
    });
  });
}

async function main(): Promise<void> {
  await fs.mkdir(ARTIFACT_DIR, { recursive: true });
  await fs.mkdir(VIDEO_DIR, { recursive: true });

  let gameServer: RunningGameServer | null = null;
  let browser: Browser | null = null;
  let mobileCtx: BrowserContext | null = null;
  let tvCtx: BrowserContext | null = null;
  let hostSocket: Socket | null = null;

  try {
    gameServer = await createGameServer({
      port: 0,
      host: '127.0.0.1',
      serveStatic: true,
      enableExternalGames: false,
      silentLogs: true,
    });
    const baseUrl = `http://127.0.0.1:${gameServer.port}`;
    const signalUrl = `${baseUrl}/session-signal`;

    browser = await chromium.launch({
      headless: true,
      args: ['--autoplay-policy=no-user-gesture-required', '--use-fake-ui-for-media-stream'],
    });

    // 1. Create a laptop session for mega-arena.
    const created = await postJson<CreateSessionResult>(`${baseUrl}/api/sessions`, {
      gameId: 'mega-arena',
      hostType: 'laptop',
      supportedTransports: ['webrtc', 'turn-relay'],
    });
    if (created.status !== 201 || !created.json.ok) {
      throw new Error(`Session create failed: ${JSON.stringify(created)}`);
    }
    const { sessionId, hostDeviceId, hostToken, pairingCode } = created.json;

    // Host signaling socket listens for controller:test-event.
    hostSocket = io(signalUrl, {
      path: '/socket.io',
      transports: ['websocket'],
      forceNew: true,
      reconnection: false,
      auth: { token: hostToken, sessionId, deviceLabel: 'E2E Laptop Host' },
    });
    const hostEvents: unknown[] = [];
    hostSocket.on('controller:test-event', (payload: unknown) => hostEvents.push(payload));
    await waitForSocketEvent(hostSocket, 'session:joined');

    // 2. Mobile controller context pairs via /controller/:sessionId?code=...
    mobileCtx = await browser.newContext({
      viewport: { width: 390, height: 844 },
      hasTouch: true,
      isMobile: true,
    });
    const phonePage = await mobileCtx.newPage();
    const phoneErrors: string[] = [];
    phonePage.on('pageerror', (err) => phoneErrors.push(err.message));

    const pairingResponsePromise = phonePage.waitForResponse(
      (res) => res.url().includes('/api/sessions/pairing/exchange') && res.request().method() === 'POST',
      { timeout: 15_000 }
    );
    await phonePage.goto(`${baseUrl}/controller/${sessionId}?code=${pairingCode}`, {
      waitUntil: 'domcontentloaded',
    });
    await phonePage.getByTestId('pairing-code-input').waitFor({ state: 'visible', timeout: 15_000 });
    const prefilledCode = await phonePage.getByTestId('pairing-code-input').inputValue();
    await phonePage.getByTestId('nickname-input').fill('E2E Phone');
    await phonePage.getByTestId('join-submit-btn').click();
    const pairingResponse = await pairingResponsePromise;
    const pairingStatus = pairingResponse.status();
    if (pairingStatus !== 200) throw new Error(`Pairing exchange failed with HTTP ${pairingStatus}`);

    await phonePage.getByTestId('session-controller-panel').waitFor({ state: 'visible', timeout: 15_000 });
    await phonePage.waitForFunction(
      () =>
        document.querySelector('[data-testid="session-signal-status"]')?.textContent?.includes('PAIRED') === true,
      null,
      { timeout: 15_000 }
    );
    const switcher = phonePage.getByTestId('phone-mode-switcher');
    await switcher.waitFor({ state: 'visible', timeout: 10_000 });
    const initialSessionContext = await switcher.getAttribute('data-session-id');
    if (initialSessionContext !== sessionId) {
      throw new Error(`Expected sessionId ${sessionId}, got ${initialSessionContext}`);
    }
    await phonePage.screenshot({ path: SHOT_CONTROLLER });

    // Send controller test event and assert the host socket receives it.
    await phonePage.getByTestId('session-test-ping-btn').click();
    const deadline = Date.now() + 10_000;
    while (hostEvents.length === 0 && Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 100));
    }
    if (hostEvents.length === 0) throw new Error('Host socket did not receive controller:test-event');
    const firstHostEvent = hostEvents[0] as Record<string, unknown>;

    // 3a. Switch to normal_game: session context must stay the same.
    await phonePage.getByTestId('mode-switch-normal').click();
    await phonePage.waitForFunction(
      () => document.querySelector('[data-testid="phone-mode-switcher"]')?.getAttribute('data-mode') === 'normal_game',
      null,
      { timeout: 5_000 }
    );
    const normalContext = await switcher.getAttribute('data-session-id');
    const normalStatus = await switcher.getAttribute('data-status');
    const normalStillPaired = (
      await phonePage.getByTestId('session-signal-status').textContent()
    )?.includes('PAIRED');
    if (normalContext !== sessionId || normalStatus !== 'active' || !normalStillPaired) {
      throw new Error(
        `Normal mode reset or lost session: context=${normalContext} status=${normalStatus} paired=${normalStillPaired}`
      );
    }
    await phonePage.screenshot({ path: SHOT_NORMAL });

    // 3b. Switch to phone_host_controller and start the phone host stream.
    await phonePage.getByTestId('mode-switch-phone-host').click();
    await phonePage.getByTestId('phone-host-panel').waitFor({ state: 'visible', timeout: 10_000 });
    const hostModeContext = await switcher.getAttribute('data-session-id');
    if (hostModeContext !== sessionId) {
      throw new Error(`Phone host mode changed sessionId: ${hostModeContext}`);
    }
    const startBtn = phonePage.getByTestId('phone-host-start');
    if ((await startBtn.count()) === 0) {
      const reason = await phonePage.getByTestId('phone-host-reason').textContent().catch(() => '');
      throw new Error(`Phone host is not capable in this browser: ${reason}`);
    }
    await startBtn.click();
    const shareUrlEl = phonePage.getByTestId('phone-host-share-url');
    await shareUrlEl.waitFor({ state: 'visible', timeout: 20_000 });
    const shareUrl = (await shareUrlEl.textContent())?.trim() ?? '';
    if (!/\/display\/[^/#\s]+#token=/.test(shareUrl)) {
      throw new Error(`Unexpected phone host share URL: ${shareUrl}`);
    }

    // Open the TV display context with video recording.
    tvCtx = await browser.newContext({
      viewport: { width: 1280, height: 720 },
      recordVideo: { dir: VIDEO_DIR, size: { width: 1280, height: 720 } },
    });
    const tvPage = await tvCtx.newPage();
    const tvErrors: string[] = [];
    tvPage.on('pageerror', (err) => tvErrors.push(err.message));
    const tvVideo = tvPage.video();
    await tvPage.goto(shareUrl, { waitUntil: 'domcontentloaded' });
    await tvPage.waitForFunction(
      () => {
        const video = document.querySelector('video');
        return Boolean(video && video.readyState >= 2 && video.videoWidth > 0);
      },
      null,
      { timeout: 25_000 }
    );
    const tvVideoInfo = await tvPage.evaluate(() => {
      const video = document.querySelector('video');
      const shell = document.querySelector('[data-testid="display-shell"]');
      return {
        readyState: video?.readyState ?? 0,
        videoWidth: video?.videoWidth ?? 0,
        videoHeight: video?.videoHeight ?? 0,
        status: shell?.getAttribute('data-status') ?? null,
      };
    });
    await phonePage.waitForFunction(
      () => document.querySelector('[data-testid="phone-host-start"]')?.hasAttribute('disabled') === true,
      null,
      { timeout: 10_000 }
    ).catch(() => undefined);
    await tvPage.waitForTimeout(1_500);
    await phonePage.screenshot({ path: SHOT_HOST });

    // 3c. Background the phone: paused_backgrounded + truthful notice.
    await phonePage.evaluate(`(() => {
      Object.defineProperty(document, 'hidden', { configurable: true, get: function () { return true; } });
      document.dispatchEvent(new Event('visibilitychange'));
    })()`);
    await phonePage.getByTestId('phone-host-notice').waitFor({ state: 'visible', timeout: 5_000 });
    const pausedState = await phonePage.evaluate(() => ({
      modeStatus: document.querySelector('[data-testid="phone-mode-switcher"]')?.getAttribute('data-status'),
      mode: document.querySelector('[data-testid="phone-mode-switcher"]')?.getAttribute('data-mode'),
      notice: document.querySelector('[data-testid="phone-host-notice"]')?.textContent?.trim() ?? null,
    }));
    await phonePage.screenshot({ path: SHOT_PAUSED });
    if (pausedState.modeStatus !== 'paused_backgrounded' || !pausedState.notice) {
      throw new Error(`Background pause check failed: ${JSON.stringify(pausedState)}`);
    }
    await phonePage.evaluate(`(() => {
      Object.defineProperty(document, 'hidden', { configurable: true, get: function () { return false; } });
      document.dispatchEvent(new Event('visibilitychange'));
    })()`);

    // 4. Second controller join succeeds; invalid and revoked tokens fail.
    const secondJoin = await postJson<PairingExchangeResult>(
      `${baseUrl}/api/sessions/pairing/exchange`,
      { pairingCode, role: 'controller', deviceLabel: 'Second Controller' }
    );
    if (secondJoin.status !== 200 || !secondJoin.json.ok || !secondJoin.json.joinToken) {
      throw new Error(`Second controller join failed: ${JSON.stringify(secondJoin)}`);
    }

    const invalidCode = await postJson<PairingExchangeResult>(
      `${baseUrl}/api/sessions/pairing/exchange`,
      { pairingCode: 'ZZZZZZ', role: 'controller', deviceLabel: 'Bad Code' }
    );
    if (invalidCode.json.ok !== false) {
      throw new Error(`Invalid pairing code was accepted: ${JSON.stringify(invalidCode)}`);
    }

    const invalidSocketError = await expectConnectError(signalUrl, {
      token: 'not-a-real-token',
      sessionId,
      deviceLabel: 'Invalid Token Socket',
    });

    const revokedMint = await postJson<PairingExchangeResult>(
      `${baseUrl}/api/sessions/${encodeURIComponent(sessionId)}/tokens`,
      { role: 'controller', ttlSeconds: 120, deviceLabel: 'Revoked Controller' },
      hostToken
    );
    if (!revokedMint.json.deviceId || !revokedMint.json.joinToken) {
      throw new Error(`Revoked-token test mint failed: ${JSON.stringify(revokedMint)}`);
    }
    const revokeRes = await postJson<{ ok?: boolean }>(
      `${baseUrl}/api/sessions/${encodeURIComponent(sessionId)}/revoke`,
      { deviceId: revokedMint.json.deviceId },
      hostToken
    );
    if (!revokeRes.json.ok) throw new Error(`Revoke failed: ${JSON.stringify(revokeRes)}`);
    const revokedSocketError = await expectConnectError(signalUrl, {
      token: revokedMint.json.joinToken,
      sessionId,
      deviceLabel: 'Revoked Controller',
    });

    if (phoneErrors.length > 0) throw new Error(`Phone pageerrors: ${phoneErrors.join('; ')}`);
    if (tvErrors.length > 0) throw new Error(`TV pageerrors: ${tvErrors.join('; ')}`);

    await tvCtx.close();
    tvCtx = null;
    const recordedVideoPath = tvVideo ? await tvVideo.path() : null;
    const videoStat = recordedVideoPath ? await fs.stat(recordedVideoPath) : null;

    console.log(
      JSON.stringify(
        {
          ok: true,
          sessionId,
          pairing: {
            prefilledCode,
            exchangeHttpStatus: pairingStatus,
            controllerViewRendered: true,
            sessionIdPreserved: true,
          },
          controllerTestEvent: {
            hostReceived: hostEvents.length > 0,
            firstEventAction: firstHostEvent.action ?? null,
            firstEventTargetRole: firstHostEvent.targetRole ?? null,
          },
          modeSwitching: {
            normalMode: { mode: 'normal_game', sessionId: normalContext, status: normalStatus, stillPaired: normalStillPaired },
            phoneHostMode: { mode: 'phone_host_controller', sessionId: hostModeContext },
            screenshotPaths: [SHOT_CONTROLLER, SHOT_NORMAL, SHOT_HOST, SHOT_PAUSED],
          },
          phoneHostDisplay: {
            shareUrlRedacted: shareUrl.replace(/#token=.*$/, '#token=[REDACTED]'),
            tvVideo: tvVideoInfo,
            recordingPath: recordedVideoPath,
            recordingSizeBytes: videoStat?.size ?? 0,
          },
          backgroundPause: pausedState,
          tokenChecks: {
            secondControllerJoinOk: true,
            secondControllerDeviceId: secondJoin.json.deviceId ?? null,
            invalidPairingRejected: {
              status: invalidCode.status,
              code: invalidCode.json.code ?? null,
            },
            invalidTokenSocketError: invalidSocketError,
            revokedTokenSocketError: revokedSocketError,
          },
        },
        null,
        2
      )
    );
  } finally {
    hostSocket?.disconnect();
    await tvCtx?.close().catch(() => undefined);
    await mobileCtx?.close().catch(() => undefined);
    await browser?.close().catch(() => undefined);
    await gameServer?.close().catch(() => undefined);
  }
}

main()
  .then(() => {
    process.exit(0);
  })
  .catch((err) => {
    console.error('mobile-controller-e2e failed:', err);
    process.exit(1);
  });
