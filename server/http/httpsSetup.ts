import https from 'node:https';
import type { Express } from 'express';
import type { GameIo } from '../game/simulationLoop.js';
import { discoverLanInterfaces } from '../networking/networkDiscovery.js';
import type { ServerLogger } from '../networking/logger.js';
import {
  LocalTlsCertManager,
  getDefaultCertDir,
  type TlsCertBundle,
} from '../networking/tlsCertManager.js';
import { listenWithFallback } from './createHttpServer.js';

export interface HttpsSetupOptions {
  app: Express;
  io: Pick<GameIo, 'attach'>;
  logger: ServerLogger;
  host: string;
  enabled: boolean;
  primaryIp?: string;
  certDir?: string;
  httpsPort?: number;
  allowPortFallback: boolean;
}

/** The HTTPS listener and its certificate state; the bundle changes when LAN IPs change. */
export interface HttpsSetup {
  server: https.Server | null;
  port: number | null;
  readonly certBundle: TlsCertBundle | null;
  readonly certError: string | null;
  ensureSanForIps: (ips: readonly string[]) => void;
}

export async function startHttps(options: HttpsSetupOptions): Promise<HttpsSetup> {
  const { logger } = options;
  let httpsServer: https.Server | null = null;
  let actualHttpsPort: number | null = null;
  let certManager: LocalTlsCertManager | null = null;
  let certBundle: TlsCertBundle | null = null;
  let certError: string | null = null;

  const ensureSanForIps = (ips: readonly string[]): void => {
    if (!certManager || !httpsServer) return;
    try {
      const next = certManager.ensureCerts(ips);
      certBundle = next.bundle;
      if (next.updated) {
        httpsServer.setSecureContext({
          key: certBundle.serverKeyPem,
          cert: certBundle.chainPem,
        });
        logger.log('TLS_CERT_UPDATED', 'Updated local TLS SAN certificate for LAN IPs', {
          sanIps: certBundle.sanIps,
          fingerprint256: certBundle.caFingerprint256,
        });
      }
    } catch (err) {
      certError = err instanceof Error ? err.message : String(err);
      logger.log('TLS_CERT_WARN', `Failed updating LAN SAN cert: ${certError}`);
    }
  };

  if (options.enabled) {
    try {
      const initialInterfaces = discoverLanInterfaces();
      const initialIps = [
        ...initialInterfaces.map((item) => item.address),
        ...(options.primaryIp ? [options.primaryIp] : []),
      ];
      certManager = new LocalTlsCertManager(
        options.certDir ?? getDefaultCertDir(),
        undefined,
        (code, message) => logger.log(code, message)
      );
      const initialCerts = certManager.ensureCerts(initialIps);
      certBundle = initialCerts.bundle;

      httpsServer = https.createServer(
        {
          key: certBundle.serverKeyPem,
          cert: certBundle.chainPem,
        },
        options.app
      );
      httpsServer.on('connection', (tcpSocket) => {
        const socketWithNoDelay = tcpSocket as typeof tcpSocket & {
          setNoDelay?: (noDelay?: boolean) => unknown;
        };
        if (typeof socketWithNoDelay.setNoDelay === 'function') {
          socketWithNoDelay.setNoDelay(true);
        }
      });

      const requestedHttpsPort = options.httpsPort ?? Number(process.env.HTTPS_PORT || 3443);
      actualHttpsPort = await listenWithFallback(
        httpsServer,
        requestedHttpsPort,
        options.host,
        options.allowPortFallback
      );
      options.io.attach(httpsServer);

      if (requestedHttpsPort > 0 && actualHttpsPort !== requestedHttpsPort) {
        logger.log(
          'HTTPS_PORT_FALLBACK',
          `HTTPS port ${requestedHttpsPort} was busy; bound ${actualHttpsPort} instead`
        );
      }
    } catch (err) {
      certError = err instanceof Error ? err.message : String(err);
      logger.log('HTTPS_DISABLED', `Unable to start HTTPS listener: ${certError}`);
      httpsServer = null;
      actualHttpsPort = null;
    }
  }

  return {
    server: httpsServer,
    port: actualHttpsPort,
    get certBundle() {
      return certBundle;
    },
    get certError() {
      return certError;
    },
    ensureSanForIps,
  };
}
