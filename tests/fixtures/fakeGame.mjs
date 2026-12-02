// Stand-in for a native game. Usage: node fakeGame.mjs <control dir>
// Starts one child process, appends {pid, childPid} to runs.log, then obeys files in the control dir:
// "crash" (deleted first, exit 3, child left behind) and "quit" (exit 0, child left behind).
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const dir = process.argv[2];
// Detached on Windows: Node would otherwise take its children down with it and leave nothing to clean up.
const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], {
  stdio: 'ignore',
  detached: process.platform === 'win32',
  windowsHide: true,
});
child.once('spawn', () => {
  fs.appendFileSync(path.join(dir, 'runs.log'), `${JSON.stringify({ pid: process.pid, childPid: child.pid })}\n`);
});

setInterval(() => {
  for (const [name, code] of [['crash', 3], ['quit', 0]]) {
    const file = path.join(dir, name);
    if (!fs.existsSync(file)) continue;
    fs.rmSync(file);
    process.exit(code);
  }
}, 25);
