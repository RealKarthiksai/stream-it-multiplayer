import { z } from 'zod';

// games/manifest.json schema. Unknown facts are null, never guessed; `verified` records where
// each known fact came from. Status must never overstate what ran on this machine.

export const INTEGRATION_TYPES = ['web-embedded', 'external-process', 'reference-only'] as const;
export const GAME_STATUSES = [
  'built',
  'release-binary-available',
  'release-binary-ran',
  'not-built',
  'reference-only',
] as const;
export const INTEGRATION_STATUSES = ['working', 'partial', 'reference-only'] as const;
export const BUILD_STATUSES = ['not-attempted', 'built', 'failed'] as const;

const nullableText = z.string().min(1).nullable();
const nullablePlayers = z.number().int().min(1).max(16).nullable();

/** A pinned release archive for `npm run games:fetch`; the hash is checked before extraction. */
export const ManifestDownloadSchema = z
  .object({
    url: z.string().url().startsWith('https://'),
    sha256: z.string().regex(/^[0-9a-f]{64}$/),
    size_bytes: z.number().int().positive(),
    archive: z.literal('zip'),
    /** File name of the game executable inside the archive; the fetch script searches for it. */
    exe_name: z.string().regex(/^[\w.-]+$/),
  })
  .strict();
export type ManifestDownload = z.output<typeof ManifestDownloadSchema>;

export const ManifestGameSchema = z
  .object({
    id: z.string().regex(/^[a-z0-9][a-z0-9-]*$/),
    name: z.string().min(1),
    source_url: z.string().url().nullable(),
    language: nullableText,
    engine: nullableText,
    license: nullableText,
    /** Free text such as "2022"; null when unknown. */
    last_activity: nullableText,
    integration_type: z.enum(INTEGRATION_TYPES),
    min_players: nullablePlayers,
    max_players: nullablePlayers,
    input_modes: z.array(z.enum(['gamepad', 'keyboard', 'mouse', 'touch'])).nullable(),
    camera_mode: nullableText,
    controller_profile: nullableText,
    haptic_profile: nullableText,
    status: z.enum(GAME_STATUSES),
    /** Separate from `status`: what the user can rely on. `working` only after a run on this machine. */
    integration_status: z.enum(INTEGRATION_STATUSES),
    build_status: z.enum(BUILD_STATUSES),
    status_note: z.string().min(1),
    download: ManifestDownloadSchema.nullable().default(null),
    /** field name -> source of the value (gh, readme, spec, reported, brief) */
    verified: z.record(z.string(), z.string().min(1)),
  })
  .strict()
  .superRefine((game, ctx) => {
    const fail = (message: string, path: string) =>
      ctx.addIssue({ code: z.ZodIssueCode.custom, message, path: [path] });

    if (game.min_players !== null && game.max_players !== null && game.min_players > game.max_players) {
      fail('min_players exceeds max_players', 'min_players');
    }
    const referenceOnly = game.integration_type === 'reference-only';
    if (referenceOnly !== (game.status === 'reference-only')) {
      fail('reference-only type and status must go together', 'status');
    }
    if (referenceOnly !== (game.integration_status === 'reference-only')) {
      fail('reference-only type and integration_status must go together', 'integration_status');
    }
    if ((game.status === 'built') !== (game.build_status === 'built')) {
      fail('status built requires build_status built, and the reverse', 'build_status');
    }
    if (game.integration_status === 'working' && game.status !== 'release-binary-ran') {
      fail('working requires status release-binary-ran (a run on this machine)', 'integration_status');
    }
    for (const field of Object.keys(game.verified)) {
      if (!(field in game)) fail(`verified names unknown field ${field}`, 'verified');
    }
  });

export const ManifestSchema = z
  .object({
    version: z.literal(1),
    games: z.array(ManifestGameSchema),
  })
  .strict()
  .superRefine((manifest, ctx) => {
    const seen = new Set<string>();
    for (const game of manifest.games) {
      if (seen.has(game.id)) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, message: `duplicate game id ${game.id}`, path: ['games'] });
      }
      seen.add(game.id);
    }
  });

export type ManifestGame = z.output<typeof ManifestGameSchema>;
export type Manifest = z.output<typeof ManifestSchema>;

export function parseManifest(data: unknown): Manifest {
  return ManifestSchema.parse(data);
}
