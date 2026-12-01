import type { z } from 'zod';
import type { GameManifest, PartyInput, PartyOptions } from '../../shared/party/contract.js';

export interface GamePlayer {
  id: string;
  name: string;
  slotIndex: number;
  isBot: boolean;
  connected: boolean;
}

/** Everything a game may touch. Modules never import io, sockets or Date. */
export interface GameCtx {
  /** Game clock in ms; stops while the party is paused. */
  readonly now: number;
  /** Seeded, uniform in [0, 1). */
  rng(): number;
  /** Seated players in slot order, including those whose phone dropped. */
  readonly players: readonly GamePlayer[];
  readonly options: Readonly<PartyOptions>;
  /** Content keys this room has already seen in this game, kept across matches. */
  readonly used: Set<string>;
  /** Shows a countdown. Games with tickHz 0 get one `tick` call when it expires. */
  setDeadline(ms: number | null): void;
  /** Call after any change that should reach a screen. */
  markDirty(): void;
}

export interface GameResult {
  /** Higher is better; equal scores share a place. */
  scores: Array<{ playerId: string; score: number }>;
}

export interface GameModule<S, Msg, HV, PV> {
  manifest: GameManifest;
  msgSchema: z.ZodType<Msg, z.ZodTypeDef, unknown>;
  hostViewSchema: z.ZodType<HV, z.ZodTypeDef, unknown>;
  phoneViewSchema: z.ZodType<PV, z.ZodTypeDef, unknown>;
  create(ctx: GameCtx): S;
  /** Returns a reason to refuse the message, or nothing when it was accepted. */
  onMessage(s: S, pid: string, msg: Msg, ctx: GameCtx): string | void;
  onInput?(s: S, pid: string, input: PartyInput, ctx: GameCtx): void;
  /** Fixed step for tickHz 30/60; deadline expiry (dtMs 0) for tickHz 0. */
  tick(s: S, dtMs: number, ctx: GameCtx): void;
  hostView(s: S, ctx: GameCtx): HV;
  phoneView(s: S, pid: string, ctx: GameCtx): PV;
  /** Acts for a bot by changing state: every tick, or 4 times a second for tickHz 0. */
  bot?(s: S, pid: string, ctx: GameCtx): void;
  /** Phone dropped (seat kept) or player removed (no longer in `ctx.players`). */
  onLeave(s: S, pid: string, ctx: GameCtx): void;
  onRejoin(s: S, pid: string, ctx: GameCtx): void;
  result(s: S): GameResult | null;
}

// Each module's own state and message types are opaque to the runtime.
export type AnyGameModule = GameModule<any, any, any, any>;
