import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const SOURCE_EXTENSIONS = new Set(['.ts', '.tsx', '.js', '.jsx', '.cjs', '.mjs']);
const EXCLUDED_DIRECTORIES = new Set(['node_modules', 'dist', 'release', '.git']);

export interface LargeFile {
  file: string;
  lines: number;
}

export function checkLargeFiles(root: string, limit = 500): LargeFile[] {
  const trackedFiles = execFileSync('git', ['ls-files', '-z'], {
    cwd: root,
    encoding: 'utf8',
  });

  return trackedFiles
    .split('\0')
    .filter((file) => file.length > 0)
    .filter((file) => SOURCE_EXTENSIONS.has(file.slice(file.lastIndexOf('.')).toLowerCase()))
    .filter((file) => !file.split('/').some((part) => EXCLUDED_DIRECTORIES.has(part.toLowerCase())))
    .filter((file) => existsSync(resolve(root, file)))
    .map((file) => {
      const contents = readFileSync(resolve(root, file), 'utf8');
      const lines =
        contents.length === 0
          ? 0
          : contents.split(/\r\n|\n|\r/).length - (/\r\n$|\n$|\r$/.test(contents) ? 1 : 0);

      return { file, lines };
    })
    .filter(({ lines }) => lines > limit)
    .sort((a, b) => b.lines - a.lines || a.file.localeCompare(b.file));
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  for (const { file, lines } of checkLargeFiles(process.cwd())) {
    console.warn(`WARNING ${file}: ${lines} lines (limit 500)`);
  }
}
