import {
  computeBakeOffScore,
  rankBakeOffCandidates,
} from '../shared/game/rematchLoop.js';

export { computeBakeOffScore, rankBakeOffCandidates };

export interface BakeOffScorecardInput {
  candidate: string;
  groupSize: number;
  rematch5Rate: number;
  firstFunSeconds: number;
  phoneNativeValue: number;
  participation: number;
  clipWorthiness: number;
  precisionTolerance: number;
  buildCost: number;
  uniqueness: number;
  notes?: string;
}

export function formatBakeOffScorecard(input: BakeOffScorecardInput): string {
  const score = computeBakeOffScore(input);
  const rows: Array<[string, string]> = [
    ['Candidate', input.candidate],
    ['Computed bake-off score', score.toFixed(4)],
    ['Observed group size', String(input.groupSize)],
    ['Five-rematch share', `${(input.rematch5Rate * 100).toFixed(1)}%`],
    ['Median seconds to first fun', input.firstFunSeconds.toFixed(1)],
    ['Phone-native value', `${(input.phoneNativeValue * 100).toFixed(1)}%`],
    ['Participation', `${(input.participation * 100).toFixed(1)}%`],
    ['Clip worthiness', `${(input.clipWorthiness * 100).toFixed(1)}%`],
    ['Precision / tolerance', `${(input.precisionTolerance * 100).toFixed(1)}%`],
    ['Build cost', `${(input.buildCost * 100).toFixed(1)}%`],
    ['Uniqueness', `${(input.uniqueness * 100).toFixed(1)}%`],
  ];
  if (input.notes) rows.push(['Notes', input.notes]);
  return rows.map(([label, value]) => `${label.padEnd(28)} ${value}`).join('\n');
}

function numberArg(args: string[], name: string, fallback: number): number {
  const index = args.indexOf(`--${name}`);
  if (index < 0) return fallback;
  const value = Number(args[index + 1]);
  if (!Number.isFinite(value)) throw new Error(`Invalid --${name} value`);
  return value;
}

function main(args: string[]): void {
  const candidate = args.includes('--candidate')
    ? args[args.indexOf('--candidate') + 1] ?? 'Mega Arena'
    : 'Mega Arena';
  const input: BakeOffScorecardInput = {
    candidate,
    groupSize: numberArg(args, 'group-size', 0),
    rematch5Rate: numberArg(args, 'rematch5', 0),
    firstFunSeconds: numberArg(args, 'first-fun-seconds', 0),
    phoneNativeValue: numberArg(args, 'phone-native', 0),
    participation: numberArg(args, 'participation', 0),
    clipWorthiness: numberArg(args, 'clip-worthiness', 0),
    precisionTolerance: numberArg(args, 'precision', 0),
    buildCost: numberArg(args, 'build-cost', 0),
    uniqueness: numberArg(args, 'uniqueness', 0),
  };
  console.log(formatBakeOffScorecard(input));
}

if (process.argv[1]?.endsWith('playtest-scorecard.ts')) {
  main(process.argv.slice(2));
}
