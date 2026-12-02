import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const root = process.cwd();

describe('external game quarantine', () => {
  it('keeps the game manifest under labs/external-games', () => {
    expect(existsSync(resolve(root, 'labs/external-games/games/manifest.json'))).toBe(true);
  });

  it('keeps native launch imports out of the default server', () => {
    const app = readFileSync(resolve(root, 'server/app.ts'), 'utf8');

    const hasNativeLaunchImports = /WindowsGamepadBridge|ExternalProcessAdapter|processTree/.test(app);

    expect(hasNativeLaunchImports).toBe(false);
  });

  it('keeps the native gamepad UI out of the default controller', () => {
    const app = readFileSync(resolve(root, 'apps/controller/src/App.tsx'), 'utf8');

    expect(app.includes('GamepadBridgePad')).toBe(false);
  });

  it('keeps the native bridge monitor out of the default host canvas', () => {
    const canvas = readFileSync(resolve(root, 'apps/host/src/components/ArenaCanvas.tsx'), 'utf8');

    expect(canvas.includes('GamepadBridgeMonitor')).toBe(false);
  });

  it('does not package scripts as Electron extra resources', () => {
    const packageJson = JSON.parse(readFileSync(resolve(root, 'package.json'), 'utf8')) as {
      build?: { extraResources?: Array<{ from?: string }> };
    };

    expect(packageJson.build?.extraResources?.some(({ from }) => from === 'scripts')).toBe(false);
  });

  it('limits Vite file access to app and shared sources', async () => {
    const config = await import('../../vite.config.js');
    const allow = config.default.server?.fs?.allow ?? [];

    expect(allow).toEqual([resolve(root, 'apps'), resolve(root, 'shared')]);
  });
});
