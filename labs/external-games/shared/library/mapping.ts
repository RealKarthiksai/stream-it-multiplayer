import { z } from 'zod';
import {
  BUTTON_BITS,
  BUTTON_NAMES,
  isPressed,
  type InputFrame,
} from '../../../../shared/library/inputFrame.js';

// Second mapping layer: input frame (after the phone remap in shared/game/mappings.ts)
// -> virtual pad buttons/axes or keyboard keys. One file per game: labs/external-games/games/<id>/mapping.json.

export const AXIS_NAMES = ['lx', 'ly', 'rx', 'ry'] as const;
export type AxisName = (typeof AXIS_NAMES)[number];

const AxisNameSchema = z.enum(AXIS_NAMES);
const DeadzoneSchema = z.number().min(0).max(0.5);
const CurveSchema = z.enum(['linear', 'expo']);
const KeySchema = z.string().min(1).max(32);

const ButtonTargetSchema = z.union([
  z.object({ button: z.enum(BUTTON_NAMES) }).strict(),
  z.object({ key: KeySchema }).strict(),
]);

const AxisTargetSchema = z.union([
  z.object({ axis: AxisNameSchema, invert: z.boolean().optional() }).strict(),
  z.object({ keys: z.object({ negative: KeySchema, positive: KeySchema }).strict() }).strict(),
]);

function requireUniqueSources(items: { from: string }[], ctx: z.RefinementCtx, path: string): void {
  const seen = new Set<string>();
  for (const item of items) {
    if (seen.has(item.from)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: `duplicate ${path} source ${item.from}`,
        path: [path],
      });
    }
    seen.add(item.from);
  }
}

export const MappingSchema = z
  .object({
    version: z.literal(1),
    deadzone: DeadzoneSchema.default(0.1),
    curve: CurveSchema.default('linear'),
    buttons: z.array(z.object({ from: z.enum(BUTTON_NAMES), to: ButtonTargetSchema }).strict()).default([]),
    axes: z
      .array(
        z
          .object({
            from: AxisNameSchema,
            to: AxisTargetSchema,
            deadzone: DeadzoneSchema.optional(),
            curve: CurveSchema.optional(),
          })
          .strict(),
      )
      .default([]),
  })
  .strict()
  .superRefine((mapping, ctx) => {
    requireUniqueSources(mapping.buttons, ctx, 'buttons');
    requireUniqueSources(mapping.axes, ctx, 'axes');
  });

export type Mapping = z.output<typeof MappingSchema>;

export function parseMapping(data: unknown): Mapping {
  return MappingSchema.parse(data);
}

export interface PadOutput {
  axes: Record<AxisName, number>;
  /** u16 bit mask, bit layout of BUTTON_BITS */
  buttons: number;
  /** Keys held, sorted and de-duplicated. */
  keys: string[];
}

type MappableFrame = Pick<InputFrame, 'lx' | 'ly' | 'rx' | 'ry' | 'buttons'>;

/** Dead zone is rescaled so output starts at 0 on its edge; `expo` squares the result. */
export function shapeAxis(value: number, deadzone: number, curve: 'linear' | 'expo'): number {
  const magnitude = Math.abs(value);
  if (!(magnitude > deadzone)) return 0;
  const scaled = Math.min(1, (magnitude - deadzone) / (1 - deadzone));
  return Math.sign(value) * (curve === 'expo' ? scaled * scaled : scaled);
}

/** Unmapped controls are dropped. When several sources feed one axis, the larger magnitude wins. */
export function applyMapping(mapping: Mapping, frame: MappableFrame): PadOutput {
  const axes: Record<AxisName, number> = { lx: 0, ly: 0, rx: 0, ry: 0 };
  const keys = new Set<string>();
  let buttons = 0;

  for (const { from, to } of mapping.buttons) {
    if (!isPressed(frame.buttons, from)) continue;
    if ('button' in to) buttons |= 1 << BUTTON_BITS[to.button];
    else keys.add(to.key);
  }

  for (const { from, to, deadzone, curve } of mapping.axes) {
    const dz = deadzone ?? mapping.deadzone;
    const raw = frame[from];
    if ('keys' in to) {
      if (raw > dz) keys.add(to.keys.positive);
      else if (raw < -dz) keys.add(to.keys.negative);
      continue;
    }
    const shaped = shapeAxis(raw, dz, curve ?? mapping.curve) * (to.invert ? -1 : 1);
    if (Math.abs(shaped) > Math.abs(axes[to.axis])) axes[to.axis] = shaped;
  }

  return { axes, buttons, keys: [...keys].sort() };
}
