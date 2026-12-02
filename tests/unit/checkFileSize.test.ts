import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

describe('checkLargeFiles', () => {
  it('reports tracked source files above the requested line limit', async () => {
    expect(existsSync(resolve(process.cwd(), 'scripts/check-file-size.ts'))).toBe(true);

    const { checkLargeFiles } = await import('../../scripts/check-file-size.js');
    const warnings = checkLargeFiles(process.cwd(), 500);

    expect(warnings.some(({ file, lines }) => file === 'server/rooms/RoomManager.ts' && lines > 500)).toBe(true);
    expect(warnings.every(({ lines }) => lines > 500)).toBe(true);
    expect(
      warnings.every(
        ({ file }) => !/(^|[\\/])(node_modules|dist|release|\.git)([\\/]|$)/i.test(file),
      ),
    ).toBe(true);
  });
});
