import crypto from 'node:crypto';

/**
 * Constant-time token comparison. Both sides are hashed first because
 * crypto.timingSafeEqual throws on unequal lengths, which would leak the length.
 */
export function tokensEqual(a: string, b: string): boolean {
  const ha = crypto.createHash('sha256').update(a, 'utf8').digest();
  const hb = crypto.createHash('sha256').update(b, 'utf8').digest();
  return crypto.timingSafeEqual(ha, hb);
}
