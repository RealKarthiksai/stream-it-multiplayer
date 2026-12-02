import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseManifest } from '../../shared/library/manifest.js';

const raw: unknown = JSON.parse(readFileSync(resolve(process.cwd(), 'games/manifest.json'), 'utf8'));

describe('games/manifest.json', () => {
  const manifest = parseManifest(raw);

  it('parses, with unique ids', () => {
    expect(manifest.games.length).toBeGreaterThan(0);
    expect(new Set(manifest.games.map((g) => g.id)).size).toBe(manifest.games.length);
  });

  it('never claims a game works or is built: nothing has run on this machine', () => {
    for (const game of manifest.games) {
      expect(game.integration_status, game.id).not.toBe('working');
      expect(game.status, game.id).not.toBe('built');
      expect(game.status, game.id).not.toBe('release-binary-ran');
    }
  });

  it('keeps reference-only games out of integration', () => {
    const refs = manifest.games.filter((g) => g.integration_type === 'reference-only');
    for (const game of refs) expect(game.integration_status).toBe('reference-only');
  });

  it('pins every launchable game to a hashed download', () => {
    const launchable = manifest.games.filter((g) => g.integration_type === 'external-process');
    expect(launchable.map((g) => g.id)).toContain('pixelwheels');
    for (const game of launchable) expect(game.download?.sha256, game.id).toMatch(/^[0-9a-f]{64}$/);
  });
});

describe('manifest schema', () => {
  const game = (overrides: Record<string, unknown>) =>
    parseManifest({ version: 1, games: [{ ...(raw as { games: object[] }).games[0], ...overrides }] });

  it('rejects working without a recorded run', () => {
    expect(() => game({ integration_status: 'working' })).toThrow(/release-binary-ran/);
    expect(() => game({ integration_status: 'working', status: 'release-binary-ran' })).not.toThrow();
  });

  it('rejects built status without a build, unknown fields and duplicate ids', () => {
    expect(() => game({ status: 'built' })).toThrow();
    expect(() => game({ surprise: 1 })).toThrow();
    const first = (raw as { games: object[] }).games[0];
    expect(() => parseManifest({ version: 1, games: [first, first] })).toThrow(/duplicate/);
  });

  it('rejects a reference-only type with an integrated status', () => {
    expect(() => game({ integration_type: 'reference-only' })).toThrow();
  });
});
