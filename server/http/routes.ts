import fs from 'node:fs';
import path from 'node:path';
import express, { type Express, type Request } from 'express';
import type { ViteDevServer } from 'vite';
import { RoomCodeSchema } from '../../shared/schemas/index.js';
import { getGameDefinition, type TransportProtocol } from '../../shared/types/index.js';
import {
  buildTrustUrl,
  discoverLanInterfaces,
  generateJoinQrDataUrl,
  pickPrimaryLanIp,
} from '../networking/networkDiscovery.js';
import type { ServerLogger } from '../networking/logger.js';
import { renderTrustSetupHtml } from '../networking/trustPageHtml.js';
import type { RoomManager } from '../rooms/RoomManager.js';
import type { SessionManager } from '../sessions/SessionManager.js';
import { RateLimiter } from '../security/RateLimiter.js';
import { loopbackOnly } from './createHttpServer.js';
import type { HttpsSetup } from './httpsSetup.js';

export interface ApiRouteDeps {
  host: string;
  port: number;
  primaryIp?: string;
  defaultProtocol?: TransportProtocol;
  https: HttpsSetup;
  logger: ServerLogger;
  roomManager: RoomManager;
  sessionManager: SessionManager;
  /** STUN/TURN servers configured on this host, if any. */
  iceServers?: ReadonlyArray<{ urls: string | string[]; username?: string; credential?: string }>;
}

export function registerApiRoutes(app: Express, deps: ApiRouteDeps): void {
  const { host, port: actualPort, https, logger, roomManager, sessionManager } = deps;
  const actualHttpsPort = https.port;

  const clientKey = (req: Request): string =>
    req.ip ?? req.socket.remoteAddress ?? 'unknown';
  // Expensive endpoints get a per-address budget; QR images are cached per target.
  const qrRequests = new RateLimiter(30, 10_000);
  const interfaceRefreshes = new RateLimiter(10, 10_000);
  const QR_CACHE_TTL_MS = 60_000;
  const QR_CACHE_MAX_ENTRIES = 32;
  const qrCache = new Map<string, { at: number; trustUrl: string; qrDataUrl: string }>();

  app.get('/api/health', loopbackOnly, (_req, res) => {
    const interfaces = discoverLanInterfaces();
    res.json({
      ok: true,
      port: actualPort,
      httpsPort: actualHttpsPort,
      httpsEnabled: actualHttpsPort !== null,
      host,
      uptimeSeconds: Math.round(process.uptime()),
      interfaces,
      primaryIp: deps.primaryIp ?? pickPrimaryLanIp(interfaces),
      activeRooms: roomManager.listRooms().length,
      packaged: process.env.PULSE_PACKAGED === '1',
    });
  });

  app.post('/api/guest/forget', loopbackOnly, (req, res) => {
    const guestId = typeof req.body?.guestId === 'string' ? req.body.guestId : '';
    if (!guestId || guestId.length > 128) {
      res.status(400).json({ ok: false, error: 'Invalid guestId' });
      return;
    }
    sessionManager.forgetGuest(guestId);
    res.json({ ok: true });
  });

  app.get('/api/network-interfaces', async (req, res) => {
    const wantsRefresh = req.query.refresh === '1';
    if (wantsRefresh && !interfaceRefreshes.check(clientKey(req)).allowed) {
      res.status(429).json({ error: 'Too many network scans. Try again in a few seconds.' });
      return;
    }
    const interfaces = discoverLanInterfaces(undefined, { forceRefresh: wantsRefresh });
    if (interfaces.length > 0) {
      // Cert work runs in child processes; only the response waits for the new SAN list.
      await https.ensureSanForIps(interfaces.map((i) => i.address));
    }
    res.json({
      interfaces,
      primaryIp: deps.primaryIp ?? pickPrimaryLanIp(interfaces),
    });
  });

  app.get('/api/webrtc/ice', (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json({ iceServers: deps.iceServers ?? [] });
  });

  app.get('/api/tls/status', (_req, res) => {
    const interfaces = discoverLanInterfaces();
    const primaryLanIp = deps.primaryIp ?? pickPrimaryLanIp(interfaces);
    const certBundle = https.certBundle;
    res.json({
      httpsEnabled: actualHttpsPort !== null,
      httpPort: actualPort,
      httpsPort: actualHttpsPort,
      defaultProtocol: actualHttpsPort !== null ? (deps.defaultProtocol ?? 'https') : 'http',
      primaryIp: primaryLanIp,
      sanIps: certBundle?.sanIps ?? [],
      caFingerprint256: certBundle?.caFingerprint256 ?? null,
      validTo: certBundle?.validTo ?? null,
      caDownloadPath: certBundle ? '/api/tls/ca.crt' : null,
      trustPath: '/trust',
      certError: https.certError,
    });
  });

  app.get('/api/tls/ca.crt', (_req, res) => {
    const certBundle = https.certBundle;
    if (!certBundle) {
      res.status(404).send('Local TLS CA certificate is not initialized.');
      return;
    }
    res.setHeader('Content-Type', 'application/x-x509-ca-cert');
    res.setHeader('Content-Disposition', 'attachment; filename="pulse-arena-local-ca.crt"');
    res.setHeader('Cache-Control', 'no-store');
    res.send(certBundle.caCertPem);
  });

  app.get('/api/tls/trust-qr', async (req, res) => {
    const interfaces = discoverLanInterfaces();
    const rawIp = typeof req.query.ip === 'string' ? req.query.ip : undefined;
    const rawRoom = typeof req.query.room === 'string' ? req.query.room : undefined;
    const targetIp = rawIp ?? deps.primaryIp ?? pickPrimaryLanIp(interfaces);
    if (!targetIp) {
      res.status(400).json({ ok: false, error: 'No LAN IPv4 address available' });
      return;
    }
    if (!qrRequests.check(clientKey(req)).allowed) {
      res.status(429).json({ ok: false, error: 'Too many QR requests. Try again in a few seconds.' });
      return;
    }
    const cacheKey = `${targetIp}|${rawRoom ?? ''}`;
    const cached = qrCache.get(cacheKey);
    if (cached && Date.now() - cached.at < QR_CACHE_TTL_MS) {
      res.json({ ok: true, trustUrl: cached.trustUrl, qrDataUrl: cached.qrDataUrl });
      return;
    }
    try {
      const trustUrl = buildTrustUrl(targetIp, actualPort, rawRoom);
      const qrDataUrl = await generateJoinQrDataUrl(trustUrl);
      if (qrCache.size >= QR_CACHE_MAX_ENTRIES) {
        const oldest = qrCache.keys().next().value;
        if (oldest !== undefined) qrCache.delete(oldest);
      }
      qrCache.set(cacheKey, { at: Date.now(), trustUrl, qrDataUrl });
      res.json({ ok: true, trustUrl, qrDataUrl });
    } catch (err) {
      res.status(400).json({ ok: false, error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.get('/trust', (req, res) => {
    const interfaces = discoverLanInterfaces();
    const hostHdr = (req.headers.host ?? '').split(':')[0]?.trim() || null;
    const fallbackIp = deps.primaryIp ?? pickPrimaryLanIp(interfaces);
    const lanIp = hostHdr && /^\d{1,3}(\.\d{1,3}){3}$/.test(hostHdr) && !hostHdr.startsWith('127.') ? hostHdr : fallbackIp;
    const rawRoom = typeof req.query.room === 'string' ? req.query.room : null;
    const parsedRoom = rawRoom ? RoomCodeSchema.safeParse(rawRoom) : null;
    const html = renderTrustSetupHtml({
      lanIp,
      httpPort: actualPort,
      httpsPort: actualHttpsPort,
      roomCode: parsedRoom?.success ? parsedRoom.data : null,
      caFingerprint256: https.certBundle?.caFingerprint256 ?? null,
      httpsReady: actualHttpsPort !== null,
    });
    res.status(200).set('Content-Type', 'text/html; charset=utf-8').send(html);
  });

  app.get('/api/logs', loopbackOnly, (_req, res) => {
    res.json({ logs: logger.getRecentLogs() });
  });

  app.get('/api/rooms/:roomCode', (req, res) => {
    const parsedCode = RoomCodeSchema.safeParse(req.params.roomCode);
    if (!parsedCode.success) {
      res.status(400).json({ exists: false, error: 'Invalid room code format' });
      return;
    }
    const room = roomManager.getRoom(parsedCode.data);
    if (!room) {
      res.status(404).json({ exists: false, error: 'Room not found' });
      return;
    }
    const game = getGameDefinition(room.gameId);
    res.json({
      exists: true,
      roomCode: room.roomCode,
      gameId: game.id,
      gameName: game.name,
      modeKind: game.modeKind,
      controllerProfile: game.controllerProfile,
      phase: room.phase,
      connectedCount: room.players.connectedCount(),
      totalPlayers: room.players.listPlayers().length,
      maxPlayers: room.maxPlayers,
    });
  });
}

export interface ClientRouteOptions {
  resourcesDir: string;
  useViteDev?: boolean;
  serveStatic?: boolean;
}

/** Serves the host and controller pages; returns the Vite dev server so it can be closed. */
export async function registerClientRoutes(
  app: Express,
  options: ClientRouteOptions
): Promise<ViteDevServer | null> {
  const { resourcesDir } = options;
  if (options.useViteDev) {
    const { createServer: createViteServer } = await import('vite');
    const viteDevServer = await createViteServer({
      configFile: path.join(resourcesDir, 'vite.config.ts'),
      server: { middlewareMode: true },
      appType: 'custom',
    });
    app.use(viteDevServer.middlewares);

    app.get(['/', '/host'], async (req, res, next) => {
      try {
        const htmlPath = path.join(resourcesDir, 'apps', 'host', 'index.html');
        const rawHtml = fs.readFileSync(htmlPath, 'utf-8');
        const transformed = await viteDevServer.transformIndexHtml(req.originalUrl, rawHtml);
        res.status(200).set({ 'Content-Type': 'text/html' }).end(transformed);
      } catch (err) {
        next(err);
      }
    });

    app.get(['/join', '/join/:roomCode', '/controller', '/controller/:sessionId'], async (req, res, next) => {
      try {
        const htmlPath = path.join(resourcesDir, 'apps', 'controller', 'index.html');
        const rawHtml = fs.readFileSync(htmlPath, 'utf-8');
        const transformed = await viteDevServer.transformIndexHtml(req.originalUrl, rawHtml);
        res.status(200).set({ 'Content-Type': 'text/html' }).end(transformed);
      } catch (err) {
        next(err);
      }
    });

    app.get('/motion', async (req, res, next) => {
      try {
        const htmlPath = path.join(resourcesDir, 'apps', 'controller', 'index.html');
        const rawHtml = fs.readFileSync(htmlPath, 'utf-8');
        const transformed = await viteDevServer.transformIndexHtml(req.originalUrl, rawHtml);
        res.status(200).set({ 'Content-Type': 'text/html' }).end(transformed);
      } catch (err) {
        next(err);
      }
    });

    app.get('/motion/:roomCode', async (req, res, next) => {
      try {
        const htmlPath = path.join(resourcesDir, 'apps', 'controller', 'index.html');
        const rawHtml = fs.readFileSync(htmlPath, 'utf-8');
        const transformed = await viteDevServer.transformIndexHtml(req.originalUrl, rawHtml);
        res.status(200).set({ 'Content-Type': 'text/html' }).end(transformed);
      } catch (err) {
        next(err);
      }
    });

    app.get(['/display', '/display/:sessionId'], async (req, res, next) => {
      try {
        const htmlPath = path.join(resourcesDir, 'apps', 'display', 'index.html');
        const rawHtml = fs.readFileSync(htmlPath, 'utf-8');
        const transformed = await viteDevServer.transformIndexHtml(req.originalUrl, rawHtml);
        res.status(200).set({ 'Content-Type': 'text/html' }).end(transformed);
      } catch (err) {
        next(err);
      }
    });

    return viteDevServer;
  }

  if (options.serveStatic !== false) {
    const distClientDir = path.join(resourcesDir, 'dist', 'client');
    const hostHtmlPath = path.join(distClientDir, 'host', 'index.html');
    const controllerHtmlPath = path.join(distClientDir, 'controller', 'index.html');
    const displayHtmlPath = path.join(distClientDir, 'display', 'index.html');

    if (fs.existsSync(distClientDir)) {
      app.use(express.static(distClientDir, { index: false }));
      app.get(['/', '/host'], (_req, res) => {
        if (fs.existsSync(hostHtmlPath)) {
          res.sendFile(hostHtmlPath);
        } else {
          res.status(404).send('Host build not found. Run npm run build.');
        }
      });
      app.get(['/join', '/join/:roomCode', '/controller', '/controller/:sessionId'], (_req, res) => {
        if (fs.existsSync(controllerHtmlPath)) {
          res.sendFile(controllerHtmlPath);
        } else {
          res.status(404).send('Controller build not found. Run npm run build.');
        }
      });

      app.get('/motion', (_req, res) => {
        if (fs.existsSync(controllerHtmlPath)) {
          res.sendFile(controllerHtmlPath);
        } else {
          res.status(404).send('Controller build not found. Run npm run build.');
        }
      });

      app.get('/motion/:roomCode', (_req, res) => {
        if (fs.existsSync(controllerHtmlPath)) {
          res.sendFile(controllerHtmlPath);
        } else {
          res.status(404).send('Controller build not found. Run npm run build.');
        }
      });

      app.get(['/display', '/display/:sessionId'], (_req, res) => {
        if (fs.existsSync(displayHtmlPath)) {
          res.sendFile(displayHtmlPath);
        } else {
          res.status(404).send('Display build not found. Run npm run build.');
        }
      });
    }
  }
  return null;
}
