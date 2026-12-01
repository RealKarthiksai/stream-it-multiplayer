import { z } from 'zod';
import {
  HeadcountHostViewSchema,
  HeadcountMsgSchema,
  HeadcountPhoneViewSchema,
  type HeadcountHostView,
  type HeadcountMsg,
  type HeadcountPhoneView,
} from '../../../../shared/party/games/headcount.js';
import { requireManifest } from '../../../../shared/party/manifests.js';
import { shuffle } from '../../rng.js';
import type { GameCtx, GameModule } from '../../types.js';
import { QUESTION_PACKS } from './questions.js';

const ROUNDS = 8;
const ANSWER_MS = 12_000;
const GUESS_MS = 12_000;
const REVEAL_MS = 10_000;
const SKIPPED_MS = 4_000;
const EXACT_POINTS = 3;
const NEAR_POINTS = 1;
/** Below this a count could point at one person, so the question is dropped. */
const MIN_VOTERS = 4;

type Phase = HeadcountHostView['phase'];
type Reveal = NonNullable<HeadcountHostView['reveal']>;

export interface HeadcountState {
  questions: string[];
  /** 0-based. */
  round: number;
  phase: Phase;
  /** Secret: never copied into a view, result or log. */
  answers: Map<string, boolean>;
  guesses: Map<string, { n: number; double: boolean }>;
  doubleUsed: Set<string>;
  scores: Map<string, number>;
  reveal: Reveal | null;
  done: boolean;
}

function pickQuestions(ctx: GameCtx): string[] {
  const pool = QUESTION_PACKS.filter((pack) => ctx.options.adultContent || !pack.adult).flatMap(
    (pack) => pack.questions
  );
  let fresh = pool.filter((q) => !ctx.used.has(q));
  if (fresh.length < ROUNDS) {
    ctx.used.clear();
    fresh = pool;
  }
  const picked = shuffle(fresh, ctx.rng).slice(0, ROUNDS);
  for (const q of picked) ctx.used.add(q);
  return picked.map((q) => `Have you ever secretly ${q}`);
}

function enterPhase(s: HeadcountState, phase: Phase, ms: number, ctx: GameCtx): void {
  s.phase = phase;
  ctx.setDeadline(ms);
  ctx.markDirty();
}

function closeAnswers(s: HeadcountState, ctx: GameCtx): void {
  if (s.answers.size < MIN_VOTERS) {
    s.answers.clear();
    enterPhase(s, 'skipped', SKIPPED_MS, ctx);
  } else {
    enterPhase(s, 'guess', GUESS_MS, ctx);
  }
}

function closeGuesses(s: HeadcountState, ctx: GameCtx): void {
  const yesCount = [...s.answers.values()].filter(Boolean).length;
  const distance = (n: number) => Math.abs(n - yesCount);
  const guesses = [...s.guesses].map(([playerId, { n, double }]) => {
    const base = distance(n) === 0 ? EXACT_POINTS : distance(n) === 1 ? NEAR_POINTS : 0;
    return { playerId, guess: n, doubled: double, points: double ? base * 2 : base };
  });
  const best = Math.min(...guesses.map((g) => distance(g.guess)));
  for (const g of guesses) {
    s.scores.set(g.playerId, (s.scores.get(g.playerId) ?? 0) + g.points);
  }
  s.reveal = {
    yesCount,
    guesses,
    closest: guesses.filter((g) => distance(g.guess) === best).map((g) => g.playerId),
  };
  enterPhase(s, 'reveal', REVEAL_MS, ctx);
}

function nextRound(s: HeadcountState, ctx: GameCtx): void {
  if (s.round + 1 >= ROUNDS) {
    s.done = true;
    return;
  }
  s.round += 1;
  s.answers.clear();
  s.guesses.clear();
  s.reveal = null;
  enterPhase(s, 'answer', ANSWER_MS, ctx);
}

/** Who still has to act in the current phase. */
function lockedIn(s: HeadcountState): ReadonlyMap<string, unknown> {
  return s.phase === 'answer' ? s.answers : s.guesses;
}

function advanceIfAllLocked(s: HeadcountState, ctx: GameCtx): void {
  if (s.phase !== 'answer' && s.phase !== 'guess') return;
  const present = ctx.players.filter((p) => p.connected);
  if (present.length === 0 || !present.every((p) => lockedIn(s).has(p.id))) return;
  if (s.phase === 'answer') closeAnswers(s, ctx);
  else closeGuesses(s, ctx);
}

function commonView(s: HeadcountState) {
  return {
    phase: s.phase,
    round: s.round + 1,
    rounds: ROUNDS,
    question: s.questions[s.round]!,
    voters: s.phase === 'guess' || s.phase === 'reveal' ? s.answers.size : null,
  };
}

export const headcount: GameModule<
  HeadcountState,
  HeadcountMsg,
  HeadcountHostView,
  HeadcountPhoneView
> = {
  manifest: requireManifest('headcount'),
  msgSchema: HeadcountMsgSchema as z.ZodType<HeadcountMsg, z.ZodTypeDef, unknown>,
  hostViewSchema: HeadcountHostViewSchema,
  phoneViewSchema: HeadcountPhoneViewSchema,

  create(ctx) {
    ctx.setDeadline(ANSWER_MS);
    return {
      questions: pickQuestions(ctx),
      round: 0,
      phase: 'answer',
      answers: new Map(),
      guesses: new Map(),
      doubleUsed: new Set(),
      scores: new Map(ctx.players.map((p) => [p.id, 0])),
      reveal: null,
      done: false,
    };
  },

  onMessage(s, pid, msg, ctx) {
    const wanted = msg.t === 'answer' ? 'answer' : 'guess';
    if (s.phase !== wanted || msg.round !== s.round + 1) return 'Too late.';
    if (lockedIn(s).has(pid)) return 'Already locked in.';
    if (msg.t === 'answer') {
      s.answers.set(pid, msg.yes);
    } else {
      if (msg.n > s.answers.size) return 'That is more people than answered.';
      if (msg.double && s.doubleUsed.has(pid)) return 'Double is already used.';
      if (msg.double) s.doubleUsed.add(pid);
      s.guesses.set(pid, { n: msg.n, double: msg.double });
    }
    ctx.markDirty();
    advanceIfAllLocked(s, ctx);
  },

  tick(s, _dtMs, ctx) {
    if (s.phase === 'answer') closeAnswers(s, ctx);
    else if (s.phase === 'guess') closeGuesses(s, ctx);
    else nextRound(s, ctx);
  },

  hostView(s, ctx) {
    const locked = lockedIn(s);
    return {
      ...commonView(s),
      lockedIn:
        s.phase === 'answer' || s.phase === 'guess'
          ? ctx.players.filter((p) => locked.has(p.id)).map((p) => p.id)
          : [],
      reveal: s.reveal && {
        ...s.reveal,
        // Seat order: arrival order would hint at who hesitated.
        guesses: ctx.players.flatMap((p) => s.reveal!.guesses.filter((g) => g.playerId === p.id)),
      },
      scores: ctx.players.map((p) => ({ playerId: p.id, score: s.scores.get(p.id) ?? 0 })),
    };
  },

  phoneView(s, pid) {
    return {
      ...commonView(s),
      lockedIn: lockedIn(s).has(pid),
      doubleAvailable: !s.doubleUsed.has(pid),
      yourGuess: s.guesses.get(pid)?.n ?? null,
      yesCount: s.reveal?.yesCount ?? null,
      gained: s.reveal ? s.reveal.guesses.find((g) => g.playerId === pid)?.points ?? 0 : null,
      score: s.scores.get(pid) ?? 0,
    };
  },

  onLeave(s, _pid, ctx) {
    ctx.markDirty();
    advanceIfAllLocked(s, ctx);
  },

  onRejoin(_s, _pid, ctx) {
    ctx.markDirty();
  },

  result(s) {
    if (!s.done) return null;
    return { scores: [...s.scores].map(([playerId, score]) => ({ playerId, score })) };
  },
};
