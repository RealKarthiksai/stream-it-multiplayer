import { z } from 'zod';

const count = z.number().int().min(0).max(16);

export const HeadcountMsgSchema = z.discriminatedUnion('t', [
  z.object({ t: z.literal('answer'), round: z.number().int(), yes: z.boolean() }).strict(),
  z
    .object({ t: z.literal('guess'), round: z.number().int(), n: count, double: z.boolean() })
    .strict(),
]);
export type HeadcountMsg = z.infer<typeof HeadcountMsgSchema>;

/** `skipped`: too few answers came in to show a count without pointing at someone. */
export const HeadcountPhaseSchema = z.enum(['answer', 'guess', 'reveal', 'skipped']);

const common = {
  phase: HeadcountPhaseSchema,
  round: z.number().int().min(1),
  rounds: z.number().int().min(1),
  question: z.string(),
  /** People who answered this round; null until answering closes. */
  voters: count.nullable(),
};

export const HeadcountHostViewSchema = z
  .object({
    ...common,
    /** Who has locked in for the current phase, never what they chose. */
    lockedIn: z.array(z.string()),
    reveal: z
      .object({
        yesCount: count,
        guesses: z.array(
          z
            .object({
              playerId: z.string(),
              guess: count,
              doubled: z.boolean(),
              points: z.number().int(),
            })
            .strict()
        ),
        closest: z.array(z.string()),
      })
      .strict()
      .nullable(),
    scores: z.array(z.object({ playerId: z.string(), score: z.number().int() }).strict()),
  })
  .strict();
export type HeadcountHostView = z.infer<typeof HeadcountHostViewSchema>;

/** Carries nobody's Yes or No, not even the reader's own. */
export const HeadcountPhoneViewSchema = z
  .object({
    ...common,
    lockedIn: z.boolean(),
    doubleAvailable: z.boolean(),
    yourGuess: count.nullable(),
    yesCount: count.nullable(),
    gained: z.number().int().nullable(),
    score: z.number().int(),
  })
  .strict();
export type HeadcountPhoneView = z.infer<typeof HeadcountPhoneViewSchema>;
