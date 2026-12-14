import * as path from 'node:path';
import { promises as fs } from 'node:fs';

// Match the declarative files accepted by the worker, nearest directory first.
// The Webview never supplies a file name, directory or URI.
const files = ['.markdownlint.jsonc', '.markdownlint.json', '.markdownlint.yaml', '.markdownlint.yml',
  '.markdownlint-cli2.jsonc', '.markdownlint-cli2.yaml'];

function within(root: string, file: string) {
  const relative = path.relative(root, file);
  return !path.isAbsolute(relative) && relative !== '..' && !relative.startsWith('..' + path.sep);
}

export async function projectLintConfig(directory: string, file: string) {
  const root = await fs.realpath(directory);
  for (let dir = path.dirname(file); within(directory, dir); dir = path.dirname(dir)) {
    const matches = await Promise.all(files.map(async name => {
      const candidate = path.join(dir, name);
      try {
        const resolved = await fs.realpath(candidate);
        if (within(root, resolved) && (await fs.stat(resolved)).isFile()) return candidate;
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
      }
    }));
    const found = matches.find(Boolean);
    if (found) return found;
    if (!path.relative(directory, dir) || path.dirname(dir) === dir) break;
  }
  return undefined;
}
