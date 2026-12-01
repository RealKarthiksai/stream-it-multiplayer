import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createGameServer } from './app.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const useViteDev = process.argv.includes('--dev');
const port = Number(process.env.PORT || 3000);
const httpsPort = Number(process.env.HTTPS_PORT || 3443);
const enableHttps = process.env.DISABLE_HTTPS !== '1';
const defaultProtocol =
  enableHttps && process.env.DEFAULT_PROTOCOL !== 'http' ? 'https' : 'http';
const defaultRoot = path.resolve(
  __dirname,
  __dirname.includes(`${path.sep}dist${path.sep}`) ? '../../..' : '..'
);
const dataDir = process.env.PULSE_DATA_DIR?.trim()
  ? path.resolve(process.env.PULSE_DATA_DIR.trim())
  : defaultRoot;
const logFilePath = path.join(dataDir, 'logs', 'server.log');

const server = await createGameServer({
  port,
  httpsPort,
  enableHttps,
  defaultProtocol,
  host: '0.0.0.0',
  allowPortFallback: process.env.STRICT_PORT !== '1',
  useViteDev,
  serveStatic: !useViteDev,
  resourcesDir: process.env.PULSE_RESOURCES_DIR?.trim() || defaultRoot,
  dataDir,
  logFilePath,
});

const shutdown = async () => {
  await server.close();
  process.exit(0);
};

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
