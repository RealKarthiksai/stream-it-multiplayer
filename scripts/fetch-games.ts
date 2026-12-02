/**
 * Downloads the pinned release of each external game, checks its size and sha256 before
 * anything is extracted, then records the executable in games/local.json.
 *
 *   npm run games:fetch                 every game in games/manifest.json with a download
 *   npm run games:fetch -- pixelwheels  only the named games
 */
import { createHash } from 'node:crypto';
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import type { ReadableStream as WebReadableStream } from 'node:stream/web';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { parseManifest, type ManifestDownload, type ManifestGame } from '../shared/library/manifest.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const GAMES_DIR = path.join(ROOT, 'games');
const DOWNLOADS_DIR = path.join(GAMES_DIR, 'downloads');
const LOCAL_CONFIG = path.join(
  process.env.PULSE_DATA_DIR?.trim() ? path.resolve(process.env.PULSE_DATA_DIR.trim()) : ROOT,
  'games',
  'local.json'
);
const DOWNLOAD_TIMEOUT_MS = 30 * 60_000;
const EXTRACT_TIMEOUT_MS = 10 * 60_000;

const run = promisify(execFile);

function fail(message: string): never {
  throw new Error(message);
}

async function sha256OfFile(file: string): Promise<string> {
  const hash = createHash('sha256');
  for await (const chunk of fs.createReadStream(file)) hash.update(chunk as Buffer);
  return hash.digest('hex');
}

/** Streams to `<archive>.part`, hashing as it goes; only a verified file gets the final name. */
async function download(spec: ManifestDownload, archive: string): Promise<void> {
  if (fs.existsSync(archive) && (await sha256OfFile(archive)) === spec.sha256) {
    console.log(`  archive already verified: ${path.relative(ROOT, archive)}`);
    return;
  }
  const part = `${archive}.part`;
  const res = await fetch(spec.url, { signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS) });
  if (!res.ok || !res.body) fail(`download failed: HTTP ${res.status} for ${spec.url}`);

  const hash = createHash('sha256');
  let received = 0;
  let lastReport = 0;
  const out = fs.createWriteStream(part);
  try {
    for await (const chunk of Readable.fromWeb(res.body as WebReadableStream<Uint8Array>)) {
      const buf = chunk as Buffer;
      received += buf.length;
      if (received > spec.size_bytes) fail(`download is larger than the pinned ${spec.size_bytes} bytes`);
      hash.update(buf);
      if (!out.write(buf)) await new Promise<void>((resolve) => out.once('drain', resolve));
      if (received - lastReport >= 10 * 1024 * 1024) {
        lastReport = received;
        console.log(`  ${Math.round((received / spec.size_bytes) * 100)}%`);
      }
    }
    await new Promise<void>((resolve, reject) => out.end((err?: Error | null) => (err ? reject(err) : resolve())));
  } catch (err) {
    out.destroy();
    fs.rmSync(part, { force: true });
    throw err;
  }

  const digest = hash.digest('hex');
  if (received !== spec.size_bytes || digest !== spec.sha256) {
    fs.rmSync(part, { force: true });
    fail(`verification failed: got ${received} bytes, sha256 ${digest}; expected ${spec.size_bytes}, ${spec.sha256}`);
  }
  fs.renameSync(part, archive);
  console.log(`  sha256 OK (${digest})`);
}

async function extract(archive: string, dest: string): Promise<void> {
  fs.rmSync(dest, { recursive: true, force: true });
  fs.mkdirSync(dest, { recursive: true });
  // Both tools refuse absolute and `..` entry paths by default, so an archive cannot write outside dest.
  if (process.platform === 'win32') {
    // The full path matters: GNU tar from Git Bash may come first on PATH and reads `C:` as a host.
    const tar = path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'tar.exe');
    await run(tar, ['-xf', archive, '-C', dest], { timeout: EXTRACT_TIMEOUT_MS, windowsHide: true });
  } else {
    await run('unzip', ['-q', '-o', archive, '-d', dest], { timeout: EXTRACT_TIMEOUT_MS });
  }
}

/** Breadth-first, so the shallowest match wins over copies nested in sub-folders. */
function findFile(dir: string, name: string): string | null {
  const wanted = name.toLowerCase();
  const queue = [dir];
  while (queue.length > 0) {
    const current = queue.shift()!;
    const entries = fs.readdirSync(current, { withFileTypes: true });
    const hit = entries.find((entry) => entry.isFile() && entry.name.toLowerCase() === wanted);
    if (hit) return path.join(current, hit.name);
    for (const entry of entries) if (entry.isDirectory()) queue.push(path.join(current, entry.name));
  }
  return null;
}

function recordExe(id: string, exe: string): void {
  let config: { version: 1; python?: string; games: Record<string, unknown> } = { version: 1, games: {} };
  if (fs.existsSync(LOCAL_CONFIG)) {
    const parsed = JSON.parse(fs.readFileSync(LOCAL_CONFIG, 'utf8')) as typeof config;
    if (parsed?.version !== 1 || typeof parsed.games !== 'object' || parsed.games === null) {
      fail(`${LOCAL_CONFIG} is not a version 1 local config; fix or delete it`);
    }
    config = parsed;
  }
  const previous = config.games[id];
  const args = previous && typeof previous === 'object' && 'args' in previous ? previous.args : [];
  config.games[id] = { exe, args };
  fs.mkdirSync(path.dirname(LOCAL_CONFIG), { recursive: true });
  const tmp = `${LOCAL_CONFIG}.tmp`;
  fs.writeFileSync(tmp, `${JSON.stringify(config, null, 2)}\n`);
  fs.renameSync(tmp, LOCAL_CONFIG);
}

async function fetchGame(game: ManifestGame & { download: ManifestDownload }): Promise<void> {
  const spec = game.download;
  console.log(`${game.name} (${game.id})`);
  const gameDir = path.join(DOWNLOADS_DIR, game.id);
  fs.mkdirSync(gameDir, { recursive: true });
  const archive = path.join(gameDir, path.basename(new URL(spec.url).pathname));
  await download(spec, archive);

  const dest = path.join(gameDir, 'extracted');
  await extract(archive, dest);
  const exe = findFile(dest, spec.exe_name);
  if (!exe) fail(`${spec.exe_name} not found in ${path.relative(ROOT, dest)}; set games.${game.id}.exe in games/local.json by hand`);
  if (!path.resolve(exe).startsWith(path.resolve(dest) + path.sep)) fail(`refusing ${exe}: outside ${dest}`);
  recordExe(game.id, exe);
  console.log(`  exe: ${exe}`);
  console.log(`  recorded in ${LOCAL_CONFIG}`);
}

async function main(): Promise<void> {
  const manifest = parseManifest(JSON.parse(fs.readFileSync(path.join(GAMES_DIR, 'manifest.json'), 'utf8')));
  const fetchable = manifest.games.filter(
    (game): game is ManifestGame & { download: ManifestDownload } => game.download !== null
  );
  const ids = process.argv.slice(2);
  for (const id of ids) {
    if (!fetchable.some((game) => game.id === id)) {
      fail(`unknown game "${id}"; fetchable: ${fetchable.map((game) => game.id).join(', ') || 'none'}`);
    }
  }
  const selected = ids.length > 0 ? fetchable.filter((game) => ids.includes(game.id)) : fetchable;
  for (const game of selected) await fetchGame(game);
}

main().catch((err: unknown) => {
  console.error(`games:fetch: ${err instanceof Error ? err.message : String(err)}`);
  process.exitCode = 1;
});
