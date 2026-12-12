import { randomUUID } from 'node:crypto';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';

/** Publish only completed output. The destination stays intact on write, flush or rename failure. */
export async function writeExportFile(
  destination: string,
  contents: string | Uint8Array | AsyncIterable<Uint8Array>
): Promise<void> {
  const entry = await fs.lstat(destination).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== 'ENOENT') throw error;
    return undefined;
  });
  // Follow an existing link just as writeFile did, without replacing the link itself.
  const target = entry?.isSymbolicLink() ? await fs.realpath(destination) : destination;
  const existing = entry?.isSymbolicLink() ? await fs.stat(target) : entry;
  if (existing) {
    if (!existing.isFile()) throw new Error('Export destination is not a regular file.');
    await fs.access(target, fs.constants.W_OK);
  }

  const temporary = path.join(path.dirname(target), '.meo-export-' + randomUUID() + '.tmp');
  const file = await fs.open(temporary, 'wx', existing ? existing.mode & 0o777 : 0o666);
  try {
    try {
      await fs.writeFile(file, contents);
      if ((await file.stat()).size === 0) throw new Error('Export produced an empty file.');
      await file.sync();
    } finally {
      await file.close();
    }
    await fs.rename(temporary, target);
  } catch (error) {
    await fs.unlink(temporary).catch(() => { /* Keep the original export error. */ });
    throw error;
  }
}
