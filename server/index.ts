import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createGameServer } from './app.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const useViteDev = process.argv.includes('--dev');
const port = Number(process.env.PORT || 3000);
const logFilePath = path.resolve(
  __dirname,
  __dirname.includes(`${path.sep}dist${path.sep}`) ? '../../../logs/server.log' : '../logs/server.log'
);

const server = await createGameServer({
  port,
  host: '0.0.0.0',
  allowPortFallback: process.env.STRICT_PORT !== '1',
  useViteDev,
  serveStatic: !useViteDev,
  logFilePath,
});

const shutdown = async () => {
  await server.close();
  process.exit(0);
};

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
