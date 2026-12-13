import * as fs from 'node:fs/promises';
import type { Stats } from 'node:fs';
import * as path from 'node:path';
import { Readable } from 'node:stream';
import { fileURLToPath } from 'node:url';
import JSZip from 'jszip';
import { documentReferences, isLocalReference, type DocumentReference } from '../application/documentReferences';
import { encodeMarkdownPath } from '../foundation/linkDestination';
import type { ResolvedWikiResources } from '../foundation/wikiReference';
import { getImagePathCandidates } from '../shared/imagePaths';
import { writeExportFile } from './exportFile';

interface ArchiveOptions {
  text: string;
  documentPath: string;
  outputPath: string;
  workspaceRoot?: string;
  imageRoots: readonly string[];
  wikiResources: ResolvedWikiResources;
}

// Do not follow notes recursively or let an untrusted document package arbitrary local files.
const attachment = /\.(?:png|apng|jpe?g|jfif|gif|svg|webp|avif|bmp|ico|tiff?|heic|mp3|mp4|wav|ogg|m4[av]|webm|ogv|mov|vtt|flac|pdf|docx?|xlsx?|pptx?|csv|tsv|od[stp]|rtf|epub|txt|drawio|excalidraw|zip)$/i;
const inside = (root: string, file: string) => {
  const relative = path.relative(root, file);
  return !!relative && !path.isAbsolute(relative) && !relative.split(path.sep).some(part => part.startsWith('.'));
};
const identity = (value: string) => process.platform === 'win32' ? value.toLowerCase() : value;
const networkPath = (value: string) => /^[\\/]{2}/.test(value);

function referencePaths(ref: DocumentReference, options: ArchiveOptions) {
  const raw = ref.target.split(/[?#]/, 1)[0];
  if (ref.syntax === 'wiki') {
    const resource = options.wikiResources[ref.target];
    if (resource?.issue) return [];
    if (resource?.uri) return [fileURLToPath(resource.uri)];
  }
  if (/^file:/i.test(raw)) return [fileURLToPath(raw)];
  const decoded = ref.syntax === 'wiki' ? raw : decodeURIComponent(raw);
  if (networkPath(decoded) || decoded.includes('\0')) return [];
  return getImagePathCandidates(decoded, options.documentPath,
    ref.image ? options.imageRoots : options.workspaceRoot ? [options.workspaceRoot] : [], path, options.workspaceRoot);
}

function allocateName(original: string, names: Set<string>) {
  const extension = path.extname(original);
  const stem = path.basename(original, extension).normalize('NFC')
    .replace(/[\u0000-\u001f<>:"/\\|?*#%[\]]/g, '_').replace(/^[. ]+|[. ]+$/g, '').slice(0, 70) || 'file';
  const portable = /^(?:con|nul|prn|aux|com\d|lpt\d)$/i.test(stem) ? '_' + stem : stem;
  let name = portable + extension;
  for (let counter = 2; names.has(name.toLowerCase()); counter++) name = portable + '-' + counter + extension;
  names.add(name.toLowerCase());
  return 'assets/' + name;
}

// Open attachments lazily, one at a time. A bounded read alone does not catch a
// short read, appended data or an in-place rewrite during streaming.
async function* readAttachment(file: string, expected: Stats) {
  const handle = await fs.open(file, 'r');
  const verify = (actual: Stats, bytes = actual.size) => {
    if (actual.dev !== expected.dev || actual.ino !== expected.ino || actual.size !== expected.size
      || actual.mtimeMs !== expected.mtimeMs || actual.ctimeMs !== expected.ctimeMs || bytes !== expected.size) {
      throw new Error('An attachment changed during export.');
    }
  };
  try {
    verify(await handle.stat());
    let bytes = 0;
    if (expected.size) {
      for await (const chunk of handle.createReadStream({ autoClose: false, end: expected.size - 1 })) {
        bytes += chunk.length;
        yield chunk;
      }
    }
    verify(await handle.stat(), bytes);
  } finally { await handle.close(); }
}

export async function writeMarkdownArchive(options: ArchiveOptions) {
  const { text, outputPath, documentPath } = options;
  const source = await fs.realpath(documentPath).catch(() => path.resolve(documentPath));
  const destination = await fs.lstat(outputPath).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== 'ENOENT') throw error;
    return undefined;
  });
  if (destination?.isSymbolicLink() || path.extname(outputPath).toLowerCase() !== '.zip') {
    throw new Error('Choose a separate .zip output file.');
  }
  // Compare existing files in the same namespace even under a junction or Windows short path.
  const outputIdentity = identity(destination ? await fs.realpath(outputPath) : path.resolve(outputPath));
  if (outputIdentity === identity(source)) throw new Error('Choose a separate .zip output file.');
  const roots = [...new Set([path.dirname(documentPath), ...options.imageRoots, ...(options.workspaceRoot ? [options.workspaceRoot] : [])])];
  const realRoots = (await Promise.all(roots.filter(root => !networkPath(root))
    .map(root => fs.realpath(root).catch(() => '')))).filter(Boolean);
  const { references } = documentReferences(text);
  const archive = new JSZip();
  const inputs: Readable[] = [];
  const assigned = new Map<string, string>(), names = new Set<string>(), skipped = new Set<string>();
  let bytes = 0;
  async function include(ref: DocumentReference) {
    const paths = referencePaths(ref, options);
    for (const candidate of paths) {
      if (networkPath(candidate) || !roots.some(root => inside(root, candidate)) || !attachment.test(candidate)) continue;
      const resolved = await fs.realpath(candidate).catch(() => null);
      if (!resolved) continue;
      if (!attachment.test(resolved) || identity(resolved) === identity(source) || !realRoots.some(root => inside(root, resolved))) return;
      if (identity(resolved) === outputIdentity) throw new Error('The ZIP destination is a referenced attachment.');
      const known = assigned.get(identity(resolved));
      if (known) return known;
      const stat = await fs.stat(resolved).catch(() => null);
      if (!stat?.isFile() || assigned.size >= 512 || bytes + stat.size > 256 * 1024 * 1024) return;
      const name = allocateName(resolved, names);
      bytes += stat.size;
      assigned.set(identity(resolved), name);
      const input = Readable.from(readAttachment(resolved, stat), { objectMode: false });
      inputs.push(input);
      archive.file(name, input, { binary: true });
      return name;
    }
  }
  let cursor = 0;
  const parts: string[] = [];
  const resolvedTargets = new Map<string, string | undefined>();
  for (const ref of references) {
    if (ref.from < cursor || !isLocalReference(ref.target)) continue;
    const key = ref.syntax + ':' + Number(ref.image) + ':' + ref.target;
    if (!resolvedTargets.has(key)) {
      try { resolvedTargets.set(key, await include(ref)); }
      catch (error) {
        if (!(error instanceof URIError || error instanceof TypeError)) throw error;
        resolvedTargets.set(key, undefined);
      }
    }
    const name = resolvedTargets.get(key);
    if (!name) { skipped.add(ref.target); continue; }
    const suffix = ref.target.slice(ref.target.split(/[?#]/, 1)[0].length);
    const target = ref.syntax === 'wiki' ? name : encodeMarkdownPath(name);
    parts.push(text.slice(cursor, ref.from), target, suffix);
    cursor = ref.to;
  }
  parts.push(text.slice(cursor));
  const original = path.basename(documentPath);
  archive.file(/\.(?:md|markdown|mdx|mdc)$/i.test(original) ? original : original + '.md', parts.join(''));
  async function* chunks() {
    const stream = archive.generateNodeStream({ type: 'nodebuffer', streamFiles: true, compression: 'STORE' });
    const output = new Readable().wrap(stream);
    // JSZip can defer an input error while paused by output backpressure. Always
    // wake the writer, including when its next read would otherwise wait forever.
    for (const input of inputs) input.once('error', error => output.destroy(error));
    try { yield* output; }
    finally {
      output.destroy();
      for (const input of inputs) input.destroy();
    }
  }
  await writeExportFile(outputPath, chunks());
  return { included: assigned.size, skipped: skipped.size };
}
