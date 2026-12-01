import { ZodError } from 'zod';

/** Log-safe summary. Zod messages can quote the offending value, so only paths are kept. */
export function describeError(err: unknown): string {
  if (err instanceof ZodError) {
    return `ZodError ${err.issues.map((i) => `${i.path.join('.')}:${i.code}`).join(', ')}`;
  }
  return err instanceof Error ? `${err.name}: ${err.message}` : typeof err;
}
