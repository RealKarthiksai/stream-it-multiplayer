import fs from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import type { HapticEventId } from '../../shared/haptics.js';
import type { LaunchPlayer } from '../../shared/library/adapter.js';
import { BUTTON_NAMES, buttonMask } from '../../shared/library/inputFrame.js';
import { parseManifest, type Manifest, type ManifestGame } from '../../shared/library/manifest.js';
import { parseMapping, type Mapping } from '../../shared/library/mapping.js';
import type { LibraryExitReason, LibraryState } from '../../shared/library/state.js';
import { HostRoomActionSchema } from '../../shared/schemas/index.js';
import { WindowsGamepadBridge } from '../bridge/WindowsGamepadBridge.js';
import type { GamepadSink } from '../bridge/GamepadSink.js';
import { ExternalProcessAdapter, type ProcessSpec } from './ExternalProcessAdapter.js';
import { KeyboardBridge, loadKeyVocabulary } from './KeyboardBridge.js';
import { LibraryError } from './LibraryError.js';
import { IDENTITY_MAPPING, MAX_NATIVE_PLAYERS, VirtualPadAdapter, mappingKeys } from './VirtualPadAdapter.js';

/** The only launch fields a client may send; paths and arguments come from games/local.json. */
export const LibraryLaunchSchema = HostRoomActionSchema.extend({
  libraryId: z.string().regex(/^[a-z0-9][a-z0-9-]{0,63}$/),
}).strict();

const isAbsolutePath = (value: string) => path.isAbsolute(value);

const LocalGameSchema = z
  .object({
    exe: z
      .string()
      .refine(isAbsolutePath, 'exe must be an absolute path')
      // Batch files and shortcuts would need a shell.
      .refine((exe) => process.platform !== 'win32' || /\.exe$/i.test(exe), 'exe must be an .exe file'),
    args: z.array(z.string().max(1024)).max(64).default([]),
    cwd: z.string().refine(isAbsolutePath, 'cwd must be an absolute path').optional(),
  })
  .strict();

const LocalConfigSchema = z
  .object({
    version: z.literal(1),
    /** Interpreter for the bridge scripts, for example one in a venv with vgamepad. */
    python: z.string().refine(isAbsolutePath, 'python must be an absolute path').optional(),
    games: z.record(z.string(), LocalGameSchema).default({}),
  })
  .strict();

type LocalConfig = z.output<typeof LocalConfigSchema>;

export interface HostAuth {
  roomCode: string;
  hostToken: string;
  socketId: string;
}

export type LibraryResult = { ok: true } | { ok: false; error: string };

export interface LibraryEntry extends ManifestGame {
  /** The host configured this game and the file exists. Says nothing about whether it works. */
  installed: boolean;
}

export interface PadStateInput {
  lx: number;
  ly: number;
  rx?: number;
  ry?: number;
  buttons: Record<string, boolean>;
  seq: number;
  sentAt?: number;
}

export interface LibraryServiceOptions {
  /** Holds games/ and scripts/. */
  resourcesDir: string;
  verifyHost: (auth: HostAuth) => boolean;
  /** Default: games/local.json in resourcesDir. */
  localConfigPath?: string;
  /** Called on every change; idle with `lastExit` set means "return to the shell". */
  onState?: (state: LibraryState, roomCode: string) => void;
  onHaptic?: (playerId: string, eventId: HapticEventId, intensity?: number) => void;
  onWarning?: (message: string) => void;
  /** Tests: replaces the ViGEm/uinput bridge. */
  createPads?: () => GamepadSink;
  /** Tests: the keyboard helper reports keys here and never touches the desktop. */
  keyboardDryRun?: (key: string, down: boolean) => void;
}

interface Session {
  libraryId: string;
  roomCode: string;
  adapter: ExternalProcessAdapter;
  pads: VirtualPadAdapter;
  keyboard: KeyboardBridge;
}

const UNAUTHORIZED: LibraryResult = { ok: false, error: "Only this room's host can do that." };
const clampAxis = (value: number) => Math.min(1, Math.max(-1, value));

/** Game library of this machine: one running game at a time, started and stopped by a room's host. */
export class LibraryService {
  private readonly gamesDir: string;
  private readonly scriptsDir: string;
  private readonly localConfigPath: string;
  private session: Session | null = null;
  private lastExit: LibraryState['lastExit'] = null;
  private closed = false;

  constructor(private readonly options: LibraryServiceOptions) {
    this.gamesDir = path.join(options.resourcesDir, 'games');
    this.scriptsDir = path.join(options.resourcesDir, 'scripts');
    this.localConfigPath = options.localConfigPath ?? path.join(this.gamesDir, 'local.json');
  }

  /** Throws when a config file is malformed. Local paths are never part of the result. */
  list(): LibraryEntry[] {
    const local = this.readLocalConfig();
    return this.readManifest().games.map((game) => {
      const config = localGame(local, game.id);
      return { ...game, installed: config !== null && isFile(config.exe) };
    });
  }

  /** Idle state for a room that has no library game (another room may be running one). */
  getStateForRoom(roomCode: string): LibraryState {
    if (!this.session || this.session.roomCode === roomCode) return this.getState();
    return {
      phase: 'idle',
      libraryId: null,
      roomCode: null,
      restarts: 0,
      pads: null,
      keyboard: { status: 'off', error: null },
      focus: null,
      lastExit: null,
    };
  }

  getState(): LibraryState {
    const { session } = this;
    if (!session) {
      return {
        phase: 'idle',
        libraryId: null,
        roomCode: null,
        restarts: 0,
        pads: null,
        keyboard: { status: 'off', error: null },
        focus: null,
        lastExit: this.lastExit,
      };
    }
    const { adapter, pads, keyboard } = session;
    return {
      phase: adapter.phase === 'stopped' ? 'stopping' : adapter.phase,
      libraryId: session.libraryId,
      roomCode: session.roomCode,
      restarts: adapter.restarts,
      pads: pads.padStatus,
      keyboard: { status: keyboard.status, error: keyboard.errorMessage },
      focus: keyboard.focus,
      lastExit: this.lastExit,
    };
  }

  async launch(auth: HostAuth, libraryId: string, players: readonly LaunchPlayer[]): Promise<LibraryResult> {
    if (!this.options.verifyHost(auth)) return UNAUTHORIZED;
    if (this.closed) return { ok: false, error: 'The server is shutting down.' };
    if (this.session) return { ok: false, error: 'A game is already running.' };

    let session: Session;
    try {
      session = this.prepare(auth.roomCode, libraryId);
    } catch (err) {
      return { ok: false, error: this.describe(err) };
    }
    // Set before the first await: a second launch must see it.
    this.session = session;
    this.lastExit = null;
    try {
      await session.adapter.launch(players);
      return { ok: true };
    } catch (err) {
      this.end(session, 'launch-failed');
      return { ok: false, error: this.describe(err) };
    }
  }

  /** Resolves once the game and its whole process tree are gone. */
  async stop(auth: HostAuth): Promise<LibraryResult> {
    if (!this.options.verifyHost(auth)) return UNAUTHORIZED;
    const { session } = this;
    if (session?.roomCode !== auth.roomCode) return { ok: false, error: 'No game is running in this room.' };
    return this.stopSession(session);
  }

  runsIn(roomCode: string): boolean {
    return this.session?.roomCode === roomCode;
  }

  /** True when the room's input belongs to a library game, so no simulation may also handle it. */
  handlePadState(roomCode: string, playerId: string, pad: PadStateInput): boolean {
    const { session } = this;
    if (session?.roomCode !== roomCode) return false;
    session.adapter.onInput(playerId, {
      slot: 0,
      seq: pad.seq & 0xffff,
      t: Math.trunc(pad.sentAt ?? 0) & 0xffff,
      lx: clampAxis(pad.lx),
      ly: clampAxis(pad.ly),
      rx: clampAxis(pad.rx ?? 0),
      ry: clampAxis(pad.ry ?? 0),
      buttons: buttonMask(BUTTON_NAMES.filter((name) => pad.buttons[name] === true)),
    });
    return true;
  }

  /** Releases everything a disconnected player held; the pad stays theirs. */
  playerGone(roomCode: string, playerId: string): void {
    if (this.session?.roomCode === roomCode) this.session.pads.release(playerId);
  }

  async roomClosed(roomCode: string): Promise<void> {
    if (this.session?.roomCode === roomCode) await this.stopSession(this.session);
  }

  async close(): Promise<void> {
    this.closed = true;
    if (this.session) await this.stopSession(this.session);
  }

  private async stopSession(session: Session): Promise<LibraryResult> {
    try {
      await session.adapter.teardown();
    } catch (err) {
      // The session stays until the adapter reports the game gone: nothing may start next to it.
      return { ok: false, error: this.describe(err) };
    }
    this.end(session, 'stopped');
    return { ok: true };
  }

  private end(session: Session, reason: LibraryExitReason): void {
    if (this.session !== session) return;
    this.session = null;
    this.lastExit = { libraryId: session.libraryId, reason };
    this.options.onState?.(this.getState(), session.roomCode);
  }

  private prepare(roomCode: string, libraryId: string): Session {
    const game = this.readManifest().games.find(({ id }) => id === libraryId);
    if (!game) throw new LibraryError('Unknown game.');
    if (game.integration_type !== 'external-process') {
      throw new LibraryError(`${game.name} cannot be launched from this library.`);
    }
    const local = this.readLocalConfig();
    const config = localGame(local, game.id);
    if (!config) throw new LibraryError(`${game.name} is not set up in games/local.json.`);
    if (!isFile(config.exe)) throw new LibraryError(`The file set for ${game.name} in games/local.json does not exist.`);

    const spec: ProcessSpec = { exe: config.exe, args: config.args, cwd: config.cwd ?? path.dirname(config.exe) };
    const maxPlayers = Math.min(game.max_players ?? MAX_NATIVE_PLAYERS, MAX_NATIVE_PLAYERS);
    const notify = () => {
      if (this.session === session) this.options.onState?.(this.getState(), roomCode);
    };
    const keyboard = new KeyboardBridge({
      scriptsDir: this.scriptsDir,
      pythonBin: local.python,
      dryRun: this.options.keyboardDryRun !== undefined,
      onDryRunKey: this.options.keyboardDryRun,
      onChange: notify,
    });
    const pads = new VirtualPadAdapter({
      id: game.id,
      maxPlayers,
      mappings: this.readMappings(game.id, maxPlayers),
      createPads:
        this.options.createPads ??
        (() => new WindowsGamepadBridge({ resourcesDir: this.options.resourcesDir, pythonBin: local.python })),
      keyboard,
      onHaptic: this.options.onHaptic,
    });
    const adapter = new ExternalProcessAdapter({
      id: game.id,
      spec,
      pads,
      onPhase: notify,
      onEnded: (reason) => this.end(session, reason),
      onWarning: this.options.onWarning,
    });
    const session: Session = { libraryId: game.id, roomCode, adapter, pads, keyboard };
    return session;
  }

  /** games/<id>/mapping.json for everyone; mapping.p1.json .. mapping.p4.json override one player. */
  private readMappings(id: string, maxPlayers: number): Mapping[] {
    const dir = path.join(this.gamesDir, id);
    const shared = this.readMapping(path.join(dir, 'mapping.json')) ?? IDENTITY_MAPPING;
    return Array.from(
      { length: maxPlayers },
      (_, index) => this.readMapping(path.join(dir, `mapping.p${index + 1}.json`)) ?? shared
    );
  }

  private readMapping(file: string): Mapping | null {
    const mapping = readConfig(file, parseMapping);
    if (!mapping) return null;
    const keys = mappingKeys(mapping);
    if (keys.length > 0) {
      const vocabulary = loadKeyVocabulary(this.scriptsDir);
      const unknown = keys.filter((key) => !vocabulary.has(key));
      if (unknown.length > 0) {
        throw new LibraryError(`${path.basename(file)} uses unknown keys: ${[...new Set(unknown)].join(', ')}`);
      }
    }
    return mapping;
  }

  private readManifest(): Manifest {
    return readConfig(path.join(this.gamesDir, 'manifest.json'), parseManifest) ?? { version: 1, games: [] };
  }

  private readLocalConfig(): LocalConfig {
    return (
      readConfig(this.localConfigPath, (data) => LocalConfigSchema.parse(data)) ?? { version: 1, games: {} }
    );
  }

  /** Clients get only our own messages: system errors contain local paths. */
  private describe(err: unknown): string {
    if (err instanceof LibraryError) return err.message;
    this.options.onWarning?.(String(err));
    return 'The game could not be started or stopped. See the server log.';
  }
}

function localGame(config: LocalConfig, id: string): LocalConfig['games'][string] | null {
  return Object.hasOwn(config.games, id) ? (config.games[id] ?? null) : null;
}

function isFile(file: string): boolean {
  return fs.statSync(file, { throwIfNoEntry: false })?.isFile() ?? false;
}

/** Null when the file does not exist. */
function readConfig<T>(file: string, parse: (data: unknown) => T): T | null {
  let text: string;
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw err;
  }
  try {
    // Notepad saves a byte order mark.
    return parse(JSON.parse(text.replace(/^﻿/, '')));
  } catch (err) {
    const detail =
      err instanceof z.ZodError
        ? err.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`).join('; ')
        : 'not valid JSON';
    throw new LibraryError(`${path.basename(file)} is invalid (${detail}).`);
  }
}
