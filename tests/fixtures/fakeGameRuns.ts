import fs from 'node:fs';
import path from 'node:path';

export interface FakeGameRun {
  pid: number;
  childPid: number;
}

/** Every start of tests/fixtures/fakeGame.mjs with this control dir, oldest first. */
export function readRuns(controlDir: string): FakeGameRun[] {
  const log = path.join(controlDir, 'runs.log');
  if (!fs.existsSync(log)) return [];
  return fs
    .readFileSync(log, 'utf8')
    .split('\n')
    .filter(Boolean)
    .map((line) => JSON.parse(line) as FakeGameRun);
}

export function alivePids(controlDir: string): number[] {
  return readRuns(controlDir)
    .flatMap(({ pid, childPid }) => [pid, childPid])
    .filter((pid) => {
      try {
        process.kill(pid, 0);
        return true;
      } catch {
        return false;
      }
    });
}

/** Safety net after a test, whatever the code under test did: nothing the fixture started survives. */
export function killRuns(controlDir: string): void {
  for (const pid of alivePids(controlDir)) {
    try {
      process.kill(pid, 'SIGKILL');
    } catch {
      // exited in the meantime
    }
  }
}
