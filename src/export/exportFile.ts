import { randomUUID } from 'node:crypto';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

type ExportContents = string | Uint8Array | AsyncIterable<Uint8Array>;
const pendingWrites = new Map<string, Promise<void>>();

/** Simultaneous replacements can fail on Windows. Preserve invocation order for the same destination. */
export async function writeExportFile(destination: string, contents: ExportContents): Promise<void> {
  const absolute = path.resolve(destination);
  const key = process.platform === 'win32' ? absolute.toLowerCase() : absolute;
  const previous = pendingWrites.get(key);
  const publish = () => publishExport(absolute, contents);
  const current = previous ? previous.then(publish, publish) : publish();
  pendingWrites.set(key, current);
  try {
    await current;
  } finally {
    if (pendingWrites.get(key) === current) pendingWrites.delete(key);
  }
}

/** Publish only completed output. The destination stays intact on write, flush or rename failure. */
async function publishExport(destination: string, contents: ExportContents): Promise<void> {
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
    await replaceFile(temporary, target);
  } catch (error) {
    await fs.unlink(temporary).catch(() => { /* Keep the original export error. */ });
    throw error;
  }
}

// Windows may briefly deny replacement even after the preceding writer closed.
// Retry only the atomic rename, never truncate or remove a busy destination.
async function replaceFile(temporary: string, target: string): Promise<void> {
  const waits = [10, 30, 60, 100];
  for (let attempt = 0; ; attempt++) {
    try {
      await fs.rename(temporary, target);
      return;
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      const wait = waits[attempt];
      if (process.platform !== 'win32' || wait === undefined ||
        (code !== 'EPERM' && code !== 'EACCES' && code !== 'EBUSY')) throw error;
      await delay(wait);
    }
  }
}
