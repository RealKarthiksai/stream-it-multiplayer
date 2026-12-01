import crypto from 'node:crypto';
import {
  HostFrameSchema,
  PhoneFrameSchema,
  type HostFrame,
  type PartyAck,
  type PartyGameId,
  type PartyInput,
  type PartyOptions,
  type PhoneFrame,
  type Seat,
  type Stage,
  type Standing,
} from '../../shared/party/contract.js';
import { whyUnavailable } from '../../shared/party/manifests.js';
import { describeError } from '../networking/describeError.js';
import type { PartyRegistry } from './registry.js';
import { createRng } from './rng.js';
import type { AnyGameModule, GameCtx, GamePlayer, GameResult } from './types.js';

const HOWTO_MS = 12_000;
const RESULTS_MS = 10_000;
const PHONE_FRAME_GAP_MS = 100;
const HOST_FRAME_GAP_MS = 1000 / 30;
/** Loop timers fire a little early or late; without slack 30 Hz would collapse to 20 Hz. */
const HOST_GAP_SLACK_MS = 3;
const BOT_GAP_MS = 250;
const MAX_ADVANCE_MS = 1000;
const MAX_STEPS_PER_ADVANCE = 8;
const MSGS_PER_SECOND = 20;
const INPUTS_PER_SECOND = 60;
const PLACE_POINTS = [10, 7, 5, 4, 3, 2, 1];

export interface PartyRosterEntry extends GamePlayer {
  colorHex: string;
  socketId: string;
}

export interface PartyRuntimeDeps {
  games: PartyRegistry;
  /** Everyone in the room, in slot order. */
  roster(): PartyRosterEntry[];
  sendHost(frame: HostFrame, volatile: boolean): void;
  /** Must deliver to exactly this socket. */
  sendPhone(socketId: string, frame: PhoneFrame): void;
  log(category: string, message: string, meta?: Record<string, unknown>): void;
  validateViews: boolean;
  /** Test-only: runs the game clock faster than real time. */
  timeScale?: number;
  seed?: () => number;
}

interface Participant {
  player: GamePlayer;
  ready: boolean;
  socketId: string;
  lastMsgSeq: number;
  lastInputSeq: number;
}

interface Run {
  module: AnyGameModule;
  state: unknown;
  ctx: GameCtx;
}

class TokenBucket {
  private tokens: number;
  private at: number | null = null;

  constructor(private readonly perSecond: number) {
    this.tokens = perSecond;
  }

  take(now: number): boolean {
    const elapsed = this.at === null ? 0 : Math.max(0, now - this.at);
    this.at = now;
    this.tokens = Math.min(this.perSecond, this.tokens + (elapsed / 1000) * this.perSecond);
    if (this.tokens < 1) return false;
    this.tokens -= 1;
    return true;
  }
}

const OK: PartyAck = { ok: true };
const refuse = (error: string): PartyAck => ({ ok: false, error });

/** One room's party: stages, clock, seats, standings and per-player private frames. */
export class PartyRuntime {
  private stage: Stage = 'lobby';
  private runId = '';
  private playlist: AnyGameModule[] = [];
  private index = 0;
  private options: PartyOptions = { adultContent: false };
  private notice: string | null = null;
  private run: Run | null = null;

  private readonly participants = new Map<string, Participant>();
  private players: GamePlayer[] = [];
  private readonly standings = new Map<string, Standing>();
  private readonly usedContent = new Map<PartyGameId, Set<string>>();
  private readonly buckets = new Map<string, { msg: TokenBucket; input: TokenBucket }>();

  private hostConnected = true;
  private clock = 0;
  private stepDebt = 0;
  private botDebt = 0;
  private deadlineAt: number | null = null;
  private lastAdvanceAt: number | null = null;

  private hostDirty = false;
  private hostReliable = false;
  private lastHostSentAt = -Infinity;
  private phonesDirty = false;
  private lastPhoneFlushAt = -Infinity;
  private readonly phoneCache = new Map<
    string,
    { json: string; sentAt: number; socketId: string }
  >();

  constructor(private readonly deps: PartyRuntimeDeps) {}

  get active(): boolean {
    return this.stage !== 'lobby';
  }

  /** True while a game is running, when dropped phones keep their seat longer. */
  get inPlay(): boolean {
    return this.stage === 'howto' || this.stage === 'playing';
  }

  get needsFastTick(): boolean {
    return (
      this.hostConnected &&
      this.stage === 'playing' &&
      this.run !== null &&
      this.run.module.manifest.tickHz > 0
    );
  }

  // ---- host commands ----

  start(playlist: readonly PartyGameId[], options: PartyOptions): PartyAck {
    if (this.active) return refuse('A party is already running.');
    const modules: AnyGameModule[] = [];
    for (const id of playlist) {
      const module = this.deps.games.get(id);
      if (!module) return refuse('That game is not available yet.');
      const reason = this.whyNot(module);
      if (reason) return refuse(reason);
      modules.push(module);
    }
    this.playlist = modules;
    this.index = 0;
    this.options = options;
    this.enterHowto();
    return OK;
  }

  next(): PartyAck {
    switch (this.stage) {
      case 'lobby':
        return refuse('No party is running.');
      case 'howto':
        this.beginPlaying();
        return OK;
      case 'playing':
        return refuse('The game is still running.');
      case 'results':
        this.enterStandings();
        return OK;
      case 'standings': {
        const upcoming = this.playlist[this.index + 1];
        if (!upcoming) return this.end();
        const reason = this.whyNot(upcoming);
        if (reason) return refuse(reason);
        this.index += 1;
        this.enterHowto();
        return OK;
      }
    }
  }

  rematch(): PartyAck {
    if (this.stage !== 'results' && this.stage !== 'standings') {
      return refuse('A rematch can start once the game is over.');
    }
    const reason = this.whyNot(this.playlist[this.index]!);
    if (reason) return refuse(reason);
    this.enterHowto();
    return OK;
  }

  end(): PartyAck {
    if (!this.active) return refuse('No party is running.');
    this.run = null;
    this.participants.clear();
    this.players = [];
    this.runId = '';
    this.notice = null;
    this.enterStage('lobby', null);
    return OK;
  }

  setHostConnected(connected: boolean): void {
    if (connected !== this.hostConnected) {
      this.hostConnected = connected;
      this.markAllDirty();
    }
    if (connected) this.sendHostFrame(performance.now(), false);
  }

  // ---- phone commands ----

  ready(playerId: string, runId: string): PartyAck {
    const participant = this.participants.get(playerId);
    if (!participant) return refuse('You are watching this game.');
    if (this.stage !== 'howto' || runId !== this.runId) return refuse('Too late.');
    participant.ready = true;
    this.markAllDirty();
    return OK;
  }

  message(playerId: string, runId: string, seq: number, msg: unknown): PartyAck {
    const participant = this.participants.get(playerId);
    if (!participant) return refuse('You are watching this game.');
    if (!this.bucketsFor(playerId).msg.take(performance.now())) return refuse('Too fast.');
    if (this.stage !== 'playing' || !this.run || runId !== this.runId) return refuse('Too late.');
    if (seq <= participant.lastMsgSeq) return refuse('Already received.');
    participant.lastMsgSeq = seq;

    const { module, state, ctx } = this.run;
    if (Buffer.byteLength(JSON.stringify(msg) ?? '') > module.manifest.maxMsgBytes) {
      return refuse('Message too large.');
    }
    const parsed = module.msgSchema.safeParse(msg);
    if (!parsed.success) return refuse('Invalid message.');
    const refusal = module.onMessage(state, playerId, parsed.data, ctx);
    this.checkResult();
    return refusal ? refuse(refusal) : OK;
  }

  input(playerId: string, runId: string, seq: number, input: PartyInput): void {
    const participant = this.participants.get(playerId);
    if (!participant || this.stage !== 'playing' || !this.run || runId !== this.runId) return;
    if (seq <= participant.lastInputSeq) return;
    if (!this.bucketsFor(playerId).input.take(performance.now())) return;
    participant.lastInputSeq = seq;
    this.run.module.onInput?.(this.run.state, playerId, input, this.run.ctx);
  }

  // ---- seats ----

  /** Brings seats in line with the room after any join, drop, rejoin or removal. */
  syncRoster(): void {
    const roster = this.deps.roster();
    const byId = new Map(roster.map((entry) => [entry.id, entry]));

    for (const [id, participant] of this.participants) {
      const entry = byId.get(id);
      if (!entry) {
        this.participants.delete(id);
        this.rebuildPlayers();
        this.callModule((run) => run.module.onLeave(run.state, id, run.ctx));
        continue;
      }
      if (entry.socketId !== participant.socketId) {
        // A reloaded phone starts counting again.
        participant.socketId = entry.socketId;
        participant.lastMsgSeq = -1;
        participant.lastInputSeq = -1;
      }
      if (entry.connected !== participant.player.connected) {
        participant.player.connected = entry.connected;
        this.callModule((run) =>
          entry.connected
            ? run.module.onRejoin(run.state, id, run.ctx)
            : run.module.onLeave(run.state, id, run.ctx)
        );
      }
    }
    for (const id of this.standings.keys()) if (!byId.has(id)) this.standings.delete(id);
    for (const id of this.buckets.keys()) if (!byId.has(id)) this.buckets.delete(id);
    for (const id of this.phoneCache.keys()) if (!byId.has(id)) this.phoneCache.delete(id);

    if (this.stage === 'howto') this.seat(roster);
    if (this.stage === 'playing' && !this.players.some((p) => !p.isBot)) {
      this.abort('Everyone left the game.');
    }
    this.markAllDirty();
  }

  /** Sends a player their current private frame at once, after a join or rejoin. */
  resend(playerId: string): void {
    const entry = this.deps.roster().find((p) => p.id === playerId);
    if (!entry || !entry.connected || entry.isBot) return;
    this.phoneCache.delete(playerId);
    const frame = this.guarded(() => this.buildPhoneFrame(entry));
    if (frame) this.sendPhoneFrame(entry, frame, performance.now());
  }

  // ---- clock ----

  advance(now: number): void {
    const elapsed =
      this.lastAdvanceAt === null ? 0 : Math.min(MAX_ADVANCE_MS, now - this.lastAdvanceAt);
    this.lastAdvanceAt = now;
    if (this.hostConnected && this.active) {
      this.advanceClock(Math.max(0, elapsed) * (this.deps.timeScale ?? 1));
    }
    this.flush(now);
  }

  private advanceClock(dt: number): void {
    const run = this.stage === 'playing' ? this.run : null;
    if (run && run.module.manifest.tickHz > 0) {
      this.stepGame(run, dt);
      return;
    }
    this.clock += dt;
    const expired = this.deadlineAt !== null && this.clock >= this.deadlineAt;

    switch (this.stage) {
      case 'howto':
        if (expired || this.everyoneReady()) this.beginPlaying();
        break;
      case 'playing':
        if (expired) {
          this.deadlineAt = null;
          this.callModule((r) => r.module.tick(r.state, 0, r.ctx));
        }
        this.botDebt += dt;
        if (this.botDebt >= BOT_GAP_MS) {
          this.botDebt = 0;
          this.runBots();
        }
        break;
      case 'results':
        if (expired) this.enterStandings();
        break;
    }
  }

  private stepGame(run: Run, dt: number): void {
    const step = 1000 / run.module.manifest.tickHz;
    const maxSteps = Math.ceil(MAX_STEPS_PER_ADVANCE * (this.deps.timeScale ?? 1));
    this.stepDebt = Math.min(this.stepDebt + dt, step * maxSteps);
    while (this.stepDebt >= step && this.run === run && this.stage === 'playing') {
      this.stepDebt -= step;
      this.clock += step;
      this.runBots();
      this.callModule((r) => r.module.tick(r.state, step, r.ctx));
    }
  }

  private runBots(): void {
    for (const player of this.players) {
      if (player.isBot) this.callModule((r) => r.module.bot?.(r.state, player.id, r.ctx));
    }
  }

  private everyoneReady(): boolean {
    let humans = 0;
    for (const { player, ready } of this.participants.values()) {
      if (player.isBot || !player.connected) continue;
      if (!ready) return false;
      humans += 1;
    }
    return humans > 0;
  }

  // ---- stages ----

  private whyNot(module: AnyGameModule): string | null {
    const roster = this.deps.roster();
    return whyUnavailable(module.manifest, {
      humans: roster.filter((p) => !p.isBot && p.connected).length,
      bots: roster.filter((p) => p.isBot).length,
    });
  }

  private enterStage(stage: Stage, durationMs: number | null): void {
    this.stage = stage;
    this.deadlineAt = durationMs === null ? null : this.clock + durationMs;
    this.hostReliable = true;
    this.markAllDirty();
  }

  private enterHowto(): void {
    this.run = null;
    this.runId = crypto.randomUUID();
    this.notice = null;
    this.participants.clear();
    this.seat(this.deps.roster());
    this.enterStage('howto', HOWTO_MS);
    this.deps.log('PARTY_HOWTO', `Next game: ${this.playlist[this.index]!.manifest.id}`, {
      seats: this.participants.size,
    });
  }

  private seat(roster: readonly PartyRosterEntry[]): void {
    const { maxPlayers, bots } = this.playlist[this.index]!.manifest;
    const candidates = [
      ...roster.filter((p) => !p.isBot),
      ...(bots ? roster.filter((p) => p.isBot) : []),
    ];
    for (const entry of candidates) {
      if (this.participants.size >= maxPlayers) break;
      if (this.participants.has(entry.id)) continue;
      const { id, name, slotIndex, isBot, connected, socketId } = entry;
      this.participants.set(id, {
        player: { id, name, slotIndex, isBot, connected },
        ready: isBot,
        socketId,
        lastMsgSeq: -1,
        lastInputSeq: -1,
      });
    }
    this.rebuildPlayers();
  }

  private rebuildPlayers(): void {
    this.players = Array.from(this.participants.values(), (p) => p.player).sort(
      (a, b) => a.slotIndex - b.slotIndex
    );
  }

  private beginPlaying(): void {
    const module = this.playlist[this.index]!;
    const reason = whyUnavailable(module.manifest, {
      humans: this.players.filter((p) => !p.isBot).length,
      bots: this.players.filter((p) => p.isBot).length,
    });
    if (reason) {
      this.abort(reason);
      return;
    }
    for (const participant of this.participants.values()) {
      participant.lastMsgSeq = -1;
      participant.lastInputSeq = -1;
    }
    this.stepDebt = 0;
    this.botDebt = 0;
    this.enterStage('playing', null);
    const ctx = this.createCtx(module.manifest.id);
    const state = this.guarded(() => module.create(ctx));
    if (state === undefined) return;
    this.run = { module, state, ctx };
  }

  private createCtx(gameId: PartyGameId): GameCtx {
    const used = this.usedContent.get(gameId) ?? new Set<string>();
    this.usedContent.set(gameId, used);
    const rng = createRng(this.deps.seed?.() ?? crypto.randomInt(0, 2 ** 32));
    const runtime = this;
    return {
      get now() {
        return runtime.clock;
      },
      get players() {
        return runtime.players;
      },
      options: this.options,
      used,
      rng,
      setDeadline: (ms) => {
        this.deadlineAt = ms === null ? null : this.clock + ms;
        this.markAllDirty();
      },
      markDirty: () => this.markAllDirty(),
    };
  }

  private callModule(fn: (run: Run) => void): void {
    const run = this.run;
    if (!run || this.stage !== 'playing') return;
    this.guarded(() => fn(run));
    this.checkResult();
  }

  private checkResult(): void {
    const run = this.run;
    if (!run || this.stage !== 'playing') return;
    const result = this.guarded(() => run.module.result(run.state));
    if (result) this.finish(result);
  }

  private finish(result: GameResult): void {
    const scored = result.scores.filter((s) => this.participants.has(s.playerId));
    for (const standing of this.standings.values()) {
      standing.lastPoints = null;
      standing.lastScore = null;
    }
    for (const { playerId, score } of scored) {
      const better = scored.filter((s) => s.score > score).length;
      const points = PLACE_POINTS[better] ?? PLACE_POINTS[PLACE_POINTS.length - 1]!;
      this.standings.set(playerId, {
        playerId,
        place: 1,
        total: (this.standings.get(playerId)?.total ?? 0) + points,
        lastPoints: points,
        lastScore: score,
      });
    }
    const all = [...this.standings.values()];
    for (const s of all) s.place = 1 + all.filter((other) => other.total > s.total).length;
    this.deps.log('PARTY_RESULT', `Finished ${this.playlist[this.index]!.manifest.id}`, {
      players: scored.length,
    });
    this.enterStage('results', RESULTS_MS);
  }

  private enterStandings(): void {
    this.run = null;
    this.enterStage('standings', null);
  }

  private abort(notice: string): void {
    this.notice = notice;
    this.enterStandings();
  }

  /** A broken game must not take the server down or wedge the room. */
  private guarded<T>(fn: () => T): T | undefined {
    try {
      return fn();
    } catch (err) {
      this.deps.log('PARTY_ERROR', 'A game was stopped', { error: describeError(err) });
      if (this.run || this.stage === 'playing') {
        this.abort('That game hit a problem and was stopped.');
      }
      return undefined;
    }
  }

  private bucketsFor(playerId: string): { msg: TokenBucket; input: TokenBucket } {
    let buckets = this.buckets.get(playerId);
    if (!buckets) {
      buckets = {
        msg: new TokenBucket(MSGS_PER_SECOND),
        input: new TokenBucket(INPUTS_PER_SECOND),
      };
      this.buckets.set(playerId, buckets);
    }
    return buckets;
  }

  // ---- frames ----

  private markAllDirty(): void {
    this.hostDirty = true;
    this.phonesDirty = true;
  }

  private flush(now: number): void {
    const ticking = this.needsFastTick;
    if (
      this.hostConnected &&
      (this.hostReliable || this.hostDirty || ticking) &&
      (this.hostReliable || now - this.lastHostSentAt >= HOST_FRAME_GAP_MS - HOST_GAP_SLACK_MS)
    ) {
      this.sendHostFrame(now, ticking && !this.hostReliable);
    }
    if ((this.phonesDirty || ticking) && now - this.lastPhoneFlushAt >= PHONE_FRAME_GAP_MS) {
      this.lastPhoneFlushAt = now;
      this.phonesDirty = false;
      for (const entry of this.deps.roster()) {
        if (entry.isBot || !entry.connected) continue;
        const cached = this.phoneCache.get(entry.id);
        if (cached?.socketId === entry.socketId && now - cached.sentAt < PHONE_FRAME_GAP_MS) {
          this.phonesDirty = true;
          continue;
        }
        const frame = this.guarded(() => this.buildPhoneFrame(entry));
        if (!frame) return;
        this.sendPhoneFrame(entry, frame, now);
      }
    }
  }

  private sendHostFrame(now: number, volatile: boolean): void {
    this.lastHostSentAt = now;
    this.hostDirty = false;
    this.hostReliable = false;
    const frame = this.guarded(() => this.buildHostFrame());
    if (!frame) return;
    this.deps.sendHost(frame, volatile);
  }

  private sendPhoneFrame(entry: PartyRosterEntry, frame: PhoneFrame, now: number): void {
    const json = JSON.stringify({ ...frame, serverNow: 0 });
    const cached = this.phoneCache.get(entry.id);
    if (cached?.json === json && cached.socketId === entry.socketId) return;
    this.phoneCache.set(entry.id, { json, sentAt: now, socketId: entry.socketId });
    this.deps.sendPhone(entry.socketId, frame);
  }

  private baseFrame() {
    return {
      runId: this.runId,
      gameId: this.active ? this.playlist[this.index]!.manifest.id : null,
      stage: this.stage,
      serverNow: this.clock,
      deadlineAt: this.deadlineAt,
      paused: !this.hostConnected,
      seats: this.deps.roster().map((entry) => this.toSeat(entry)),
    };
  }

  private toSeat(entry: PartyRosterEntry): Seat {
    const participant = this.participants.get(entry.id);
    return {
      playerId: entry.id,
      slotIndex: entry.slotIndex,
      name: entry.name,
      colorHex: entry.colorHex,
      connected: entry.connected,
      isBot: entry.isBot,
      role: participant || !this.active ? 'player' : 'spectator',
      ready: participant?.ready ?? false,
    };
  }

  private buildHostFrame(): HostFrame {
    const run = this.run;
    const frame: HostFrame = {
      ...this.baseFrame(),
      standings: [...this.standings.values()].sort((a, b) => a.place - b.place),
      playlist: { index: this.index, total: this.playlist.length },
      notice: this.notice,
      view: run ? run.module.hostView(run.state, run.ctx) : null,
    };
    if (this.deps.validateViews) {
      HostFrameSchema.parse(frame);
      if (run) run.module.hostViewSchema.parse(frame.view);
    }
    return frame;
  }

  private buildPhoneFrame(entry: PartyRosterEntry): PhoneFrame {
    const run = this.run;
    const seat = this.toSeat(entry);
    const frame: PhoneFrame = {
      ...this.baseFrame(),
      you: {
        playerId: entry.id,
        slotIndex: entry.slotIndex,
        name: entry.name,
        colorHex: entry.colorHex,
        ready: seat.ready,
        standing: this.standings.get(entry.id) ?? null,
      },
      role: seat.role,
      view:
        run && seat.role === 'player' ? run.module.phoneView(run.state, entry.id, run.ctx) : null,
    };
    if (this.deps.validateViews) {
      PhoneFrameSchema.parse(frame);
      if (frame.view !== null && run) run.module.phoneViewSchema.parse(frame.view);
    }
    return frame;
  }
}
