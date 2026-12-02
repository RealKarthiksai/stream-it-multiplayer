import http from 'node:http';
import https from 'node:https';
import type { RequestHandler } from 'express';

export function isLoopbackAddress(address: string | undefined): boolean {
  return /^(::1|(::ffff:)?127(\.\d{1,3}){3})$/.test(address ?? '');
}

export const loopbackOnly: RequestHandler = (req, res, next) => {
  if (isLoopbackAddress(req.socket.remoteAddress)) next();
  else res.status(403).json({ error: 'Only available on the host computer' });
};

export async function listenWithFallback(
  server: http.Server | https.Server,
  requestedPort: number,
  host: string,
  allowFallback: boolean
): Promise<number> {
  const maxAttempts = allowFallback && requestedPort > 0 ? 20 : 1;
  let candidate = requestedPort;
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    try {
      await new Promise<void>((resolve, reject) => {
        const onError = (err: NodeJS.ErrnoException) => {
          server.off('error', onError);
          reject(err);
        };
        server.once('error', onError);
        server.listen(candidate, host, () => {
          server.off('error', onError);
          resolve();
        });
      });
      const address = server.address();
      return typeof address === 'object' && address ? address.port : candidate;
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code;
      if (code === 'EADDRINUSE' && attempt + 1 < maxAttempts) candidate++;
      else throw err;
    }
  }
  throw new Error(`Unable to bind port starting from ${requestedPort}`);
}
