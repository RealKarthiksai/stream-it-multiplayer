import { execFile, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { resolveSameOrigin } from '../../apps/host/src/library/WebEmbeddedAdapter.js';
import { WindowsGamepadBridge } from '../../server/bridge/WindowsGamepadBridge.js';
import type { GamepadSink } from '../../server/bridge/GamepadSink.js';
import { ROOM_CODE_LENGTH } from '../../shared/types/index.js';
import { KeyboardBridge } from '../../server/library/KeyboardBridge.js';
import { LibraryLaunchSchema, LibraryService } from '../../server/library/LibraryService.js';
import type { LibraryState } from '../../shared/library/state.js';
import { killTree, orphansOf } from '../../server/library/processTree.js';
import { alivePids, killRuns, readRuns } from '../fixtures/fakeGameRuns.js';

vi.mock('../../server/library/processTree.js', async (importActual) => {
  const actual = await importActual<typeof import('../../server/library/processTree.js')>();
  return { ...actual, killTree: vi.fn(actual.killTree) };
});

const FIXTURE = path.resolve('tests/fixtures/fakeGame.mjs');
const SCRIPTS = path.resolve('scripts');
const PYTHON = (process.platform === 'win32' ? ['py', 'python'] : ['python3']).find(
  (command) => spawnSync(command, ['--version']).status === 0
);
const HOST = { roomCode: 'ROOM', hostToken: 'secret', socketId: 'host-socket' };
const PLAYERS = [
  { playerId: 'late', slot: 9 },
  { playerId: 'early', slot: 2 },
];
// Generous: under parallel load, spawning and listing processes has stalled for seconds.
const SLOW = 90_000;

type SlotState = Parameters<GamepadSink['sendSlotState']>[0];

/** The real monitor-only bridge (no driver process), recording what would reach a pad. */
class RecordingPads extends WindowsGamepadBridge {
  readonly sent: SlotState[] = [];
  closed = false;

  constructor() {
    super({ platform: 'darwin' });
  }

  override sendSlotState(payload: SlotState): void {
    this.sent.push(payload);
    super.sendSlotState(payload);
  }

  override close(): void {
    this.closed = true;
    super.close();
  }
}

describe('library service with a fake native game', () => {
  let root: string;
  let control: string;
  let service: LibraryService;
  let pads: RecordingPads[];
  let dryRunKeys: string[];
  let warnings: string[];
  let states: LibraryState[];

  const runs = () => readRuns(control);
  const until = (check: () => void) => vi.waitFor(check, { timeout: 70_000, interval: 25 });
  const runStarted = (count: number) => until(() => expect(runs()).toHaveLength(count));
  const signal = (name: 'crash' | 'quit') => fs.writeFileSync(path.join(control, name), '');
  const phases = () => states.map(({ phase }) => phase).filter((phase, i, all) => phase !== all[i - 1]);
  const expectNoOrphans = () => until(() => expect(alivePids(control)).toEqual([]));
  const writeGames = (file: string, data: unknown) => {
    const target = path.join(root, 'games', file);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, typeof data === 'string' ? data : JSON.stringify(data));
  };
  const local = (game: object) => writeGames('local.json', { version: 1, games: { thextech: game } });
  const pad = (lx: number, buttons: Record<string, boolean> = {}) => ({ lx, ly: 0, buttons, seq: 1 });

  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'library-test-'));
    control = path.join(root, 'control');
    fs.mkdirSync(control);
    fs.mkdirSync(path.join(root, 'scripts'));
    for (const script of ['keyboard_bridge.py', 'keyboard_keys.json']) {
      fs.copyFileSync(path.join(SCRIPTS, script), path.join(root, 'scripts', script));
    }
    // A fixed fixture: the shipped manifest changes with the product's game list.
    writeGames('manifest.json', fs.readFileSync('tests/fixtures/libraryManifest.json', 'utf8'));
    local({ exe: process.execPath, args: [FIXTURE, control], cwd: root });

    pads = [];
    dryRunKeys = [];
    warnings = [];
    states = [];
    service = new LibraryService({
      resourcesDir: root,
      verifyHost: ({ roomCode, hostToken, socketId }) =>
        roomCode === 'ROOM' && hostToken === 'secret' && socketId === 'host-socket',
      createPads: () => {
        const created = new RecordingPads();
        pads.push(created);
        return created;
      },
      keyboardDryRun: (key, down) => dryRunKeys.push(`${down ? '+' : '-'}${key}`),
      onState: (state) => states.push(state),
      onWarning: (message) => warnings.push(message),
    });
  });

  afterEach(async () => {
    try {
      await service.close();
      await expectNoOrphans();
      expect(warnings).toEqual([]);
    } finally {
      killRuns(control);
      fs.rmSync(root, { recursive: true, force: true, maxRetries: 5 });
    }
  }, SLOW);

  it('launches, delivers input only while running, tears the tree down and relaunches', { timeout: SLOW }, async () => {
    expect(service.list().find(({ id }) => id === 'thextech')?.installed).toBe(true);
    expect(service.handlePadState('ROOM', 'early', pad(1))).toBe(false);

    expect(await service.launch(HOST, 'thextech', PLAYERS)).toEqual({ ok: true });
    await runStarted(1);
    expect(service.getState()).toMatchObject({
      phase: 'running',
      libraryId: 'thextech',
      pads: { driverStatus: 'monitor-only' },
    });
    expect(await service.launch(HOST, 'thextech', PLAYERS)).toMatchObject({ ok: false });

    // Seat order, not room slot: "early" (slot 2) is pad 0 and "late" (slot 9) is pad 1.
    const first = pads[0]!;
    expect(service.handlePadState('ROOM', 'early', pad(1, { A: true, nonsense: true }))).toBe(true);
    expect(first.sent.at(-1)).toMatchObject({ slot: 0, lx: 1, buttons: { A: true, B: false } });
    service.handlePadState('ROOM', 'late', pad(-4));
    expect(first.sent.at(-1)).toMatchObject({ slot: 1, lx: -1 });
    const count = first.sent.length;
    service.handlePadState('ROOM', 'stranger', pad(1));
    expect(service.handlePadState('OTHER', 'early', pad(1))).toBe(false);
    expect(first.sent).toHaveLength(count);
    service.playerGone('ROOM', 'late');
    expect(first.sent.at(-1)).toMatchObject({ slot: 1, lx: 0 });

    expect(await service.stop(HOST)).toEqual({ ok: true });
    await expectNoOrphans();
    expect(first.closed).toBe(true);
    expect(first.sent.slice(-2)).toMatchObject([{ lx: 0, buttons: { A: false } }, { lx: 0 }]);
    expect(service.getState()).toMatchObject({
      phase: 'idle',
      lastExit: { libraryId: 'thextech', reason: 'stopped' },
    });

    expect(await service.launch(HOST, 'thextech', PLAYERS)).toEqual({ ok: true });
    await runStarted(2);
    expect(pads).toHaveLength(2);
  });

  it('restarts a crashing game twice, then returns to the shell without orphans', { timeout: SLOW }, async () => {
    expect(await service.launch(HOST, 'thextech', PLAYERS)).toEqual({ ok: true });
    for (const run of [1, 2, 3]) {
      await runStarted(run);
      signal('crash');
    }
    await until(() => expect(service.getState().phase).toBe('idle'));
    expect(phases()).toEqual(['launching', 'running', 'restarting', 'running', 'restarting', 'running', 'stopping', 'idle']);
    expect(service.getState().lastExit).toEqual({ libraryId: 'thextech', reason: 'crashed' });
    expect(runs()).toHaveLength(3);
    await expectNoOrphans();

    expect(await service.launch(HOST, 'thextech', PLAYERS)).toEqual({ ok: true });
    await runStarted(4);
    expect(service.getState().restarts).toBe(0);
  });

  it('does not restart a game the player quit, or one stopped during a restart', { timeout: SLOW }, async () => {
    await service.launch(HOST, 'thextech', PLAYERS);
    await runStarted(1);
    signal('quit');
    await until(() => expect(service.getState().phase).toBe('idle'));
    expect(service.getState().lastExit?.reason).toBe('quit');
    await expectNoOrphans();

    await service.launch(HOST, 'thextech', PLAYERS);
    await runStarted(2);
    signal('crash');
    await until(() => expect(service.getState().phase).toBe('restarting'));
    await service.roomClosed('ROOM');
    expect(service.getState().phase).toBe('idle');
    expect(runs()).toHaveLength(2);
  });

  it('leaves no child behind when the game dies just before it is stopped', { timeout: SLOW }, async () => {
    await service.launch(HOST, 'thextech', PLAYERS);
    await runStarted(1);
    process.kill(runs()[0]!.pid, 'SIGKILL');
    expect(await service.stop(HOST)).toEqual({ ok: true });
    await expectNoOrphans();
    expect(service.getState().lastExit?.reason).toBe('stopped');
  });

  it('stays locked after a failed stop until the game exits', { timeout: SLOW }, async () => {
    await service.launch(HOST, 'thextech', PLAYERS);
    await runStarted(1);
    vi.mocked(killTree).mockRejectedValueOnce(new Error('simulated'));
    expect(await service.stop(HOST)).toMatchObject({ ok: false });
    expect(warnings.splice(0)).toEqual(['Error: simulated']);
    expect(await service.launch(HOST, 'thextech', PLAYERS)).toMatchObject({ ok: false });
    signal('quit');
    await until(() => expect(service.getState().phase).toBe('idle'));
    expect(service.getState().lastExit?.reason).toBe('stopped');
    await expectNoOrphans();
    expect(await service.launch(HOST, 'thextech', PLAYERS)).toEqual({ ok: true });
    await runStarted(2);
  });

  it('refuses everything except a configured game requested by the host', async () => {
    const refused = async (message: RegExp, libraryId = 'thextech', players = PLAYERS) => {
      const result = await service.launch(HOST, libraryId, players);
      expect(result.ok ? 'launched' : result.error).toMatch(message);
    };
    for (const wrong of [{ hostToken: 'guess' }, { socketId: 'phone' }, { roomCode: 'OTHER' }]) {
      expect(await service.launch({ ...HOST, ...wrong }, 'thextech', PLAYERS)).toMatchObject({ ok: false });
    }
    expect(await service.stop(HOST)).toMatchObject({ ok: false });
    await refused(/Unknown game/, '../../evil');
    await refused(/Unknown game/, '__proto__');
    await refused(/cannot be launched/, 'alpha-squadron');
    await refused(/not set up/, 'srb2kart');
    await refused(/takes 1 to 4 players/, 'thextech', []);

    local({ exe: path.join(root, 'missing.exe') });
    await refused(/does not exist/);
    local({ exe: 'node.exe' });
    await refused(/absolute path/);
    writeGames('local.json', '{');
    await refused(/not valid JSON/);
    expect(() => service.list()).toThrow(/local.json is invalid/);

    local({ exe: process.execPath, args: [FIXTURE, control] });
    writeGames('thextech/mapping.json', {
      version: 1,
      buttons: [{ from: 'A', to: { key: 'LWIN' } }, { from: 'B', to: { key: 'SPACE' } }],
    });
    await refused(/mapping.json uses unknown keys: LWIN$/);
    expect(runs()).toEqual([]);

    const request = { roomCode: 'A'.repeat(ROOM_CODE_LENGTH), hostToken: 'secret', libraryId: 'thextech' };
    expect(LibraryLaunchSchema.safeParse(request).success).toBe(true);
    for (const extra of [{ exe: 'cmd.exe' }, { args: [] }, { url: 'https://example.com' }, { libraryId: '../x' }]) {
      expect(LibraryLaunchSchema.safeParse({ ...request, ...extra }).success).toBe(false);
    }
  });

  it.skipIf(!PYTHON)('drives per-player keyboard clusters (dry run)', { timeout: SLOW }, async () => {
    const cluster = (negative: string, positive: string, key: string) => ({
      version: 1,
      axes: [{ from: 'lx', to: { keys: { negative, positive } } }],
      buttons: [{ from: 'A', to: { key } }],
    });
    writeGames('thextech/mapping.json', cluster('LEFT', 'RIGHT', 'ENTER'));
    writeGames('thextech/mapping.p1.json', cluster('A', 'D', 'SPACE'));
    await service.launch(HOST, 'thextech', PLAYERS);
    expect(pads).toEqual([]); // keyboard-only games get no virtual pads
    await until(() =>
      expect(service.getState()).toMatchObject({ pads: null, keyboard: { status: 'ready' }, focus: 'focused' })
    );

    service.handlePadState('ROOM', 'early', pad(-1, { A: true }));
    service.handlePadState('ROOM', 'late', pad(1));
    await until(() => expect(dryRunKeys).toEqual(['+A', '+SPACE', '+RIGHT']));
    service.playerGone('ROOM', 'late');
    service.handlePadState('ROOM', 'early', pad(-1));
    await until(() => expect(dryRunKeys.slice(3)).toEqual(['-RIGHT', '-SPACE']));

    // A crash releases what is still held, and input resumes after the restart.
    signal('crash');
    await until(() => expect(dryRunKeys.slice(5)).toEqual(['-A']));
    await runStarted(2);
    service.handlePadState('ROOM', 'early', pad(1));
    await until(() => expect(dryRunKeys.slice(6)).toEqual(['+D']));
    await service.stop(HOST);
    expect(dryRunKeys.slice(7)).toEqual(['-D']);
  });
});

it.skipIf(!PYTHON)('keyboard bridge logic holds against a mock desktop', { timeout: SLOW }, async () => {
  const script = path.resolve('tests/fixtures/keyboard_bridge_test.py');
  const { stderr } = await promisify(execFile)(PYTHON!, [script], { windowsHide: true });
  expect(stderr).toMatch(/\nOK/);
});

it.skipIf(!PYTHON)('keyboard bridge replays early keys and releases held ones on close', { timeout: SLOW }, async () => {
  const keys: string[] = [];
  const bridge = new KeyboardBridge({
    scriptsDir: SCRIPTS,
    dryRun: true,
    onDryRunKey: (key, down) => keys.push(`${down ? '+' : '-'}${key}`),
  });
  bridge.start();
  bridge.setTarget(process.pid);
  bridge.setKeys(0, ['W']);
  expect(bridge.status).toBe('starting');
  bridge.setKeys(0, ['W']);
  await vi.waitFor(() => expect(keys).toEqual(['+W']), { timeout: 10_000 });
  bridge.setTarget(null);
  bridge.setKeys(0, ['S']); // no target process, no keys
  await vi.waitFor(() => expect(keys).toEqual(['+W', '-W']), { timeout: 5000 });
  bridge.setTarget(process.pid);
  bridge.setKeys(0, ['D']);
  await vi.waitFor(() => expect(keys).toEqual(['+W', '-W', '+D']), { timeout: 5000 });
  await bridge.close();
  expect(keys).toEqual(['+W', '-W', '+D', '-D']);
});

it('finds leftovers of an exited process without touching a reused pid or older processes', () => {
  const rows = [
    { pid: 11, ppid: 10, createdAt: 100 },
    { pid: 12, ppid: 11, createdAt: 120 },
    { pid: 13, ppid: 10, createdAt: 50 },
    { pid: 99, ppid: 1, createdAt: 130 },
  ];
  expect(orphansOf(rows, 10, 90).sort()).toEqual([11, 12]);
  expect(orphansOf([...rows, { pid: 10, ppid: 1, createdAt: 140 }], 10, 90)).toEqual([]);
});

it('embeds only pages from the same origin', () => {
  const base = 'http://192.168.1.5:3000/host/';
  expect(resolveSameOrigin('/library/tether/index.html', base)).toBe('http://192.168.1.5:3000/library/tether/index.html');
  for (const url of ['https://example.com/', '//example.com/x', 'javascript:alert(1)', 'data:text/html,x', 'http://192.168.1.5:4000/']) {
    expect(() => resolveSameOrigin(url, base)).toThrow(/this server/);
  }
});
