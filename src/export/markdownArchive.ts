import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { Readable } from 'node:stream';
import JSZip from 'jszip';
import { documentReferences, isLocalReference, type DocumentReference } from '../application/documentReferences';
import type { ResolvedWikiResources } from '../foundation/wikiReference';
import { writeExportFile } from './exportFile';
import {
  allocateName, attachmentKind, attachmentTarget, identity, inside, maxAttachmentBytes, maxAttachmentFiles,
  networkPath, readAttachment, referencePaths
} from '../host/attachmentFiles';

interface ArchiveOptions {
  text: string;
  documentPath: string;
  outputPath: string;
  workspaceRoot?: string;
  imageRoots: readonly string[];
  wikiResources: ResolvedWikiResources;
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
      if (networkPath(candidate) || !roots.some(root => inside(root, candidate)) || !attachmentKind(candidate)) continue;
      const resolved = await fs.realpath(candidate).catch(() => null);
      if (!resolved) continue;
      if (!attachmentKind(resolved) || identity(resolved) === identity(source) || !realRoots.some(root => inside(root, resolved))) return;
      if (identity(resolved) === outputIdentity) throw new Error('The ZIP destination is a referenced attachment.');
      const known = assigned.get(identity(resolved));
      if (known) return known;
      const stat = await fs.stat(resolved).catch(() => null);
      if (!stat?.isFile() || assigned.size >= maxAttachmentFiles || bytes + stat.size > maxAttachmentBytes) return;
      const name = 'assets/' + allocateName(resolved, names);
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
    parts.push(text.slice(cursor, ref.from), attachmentTarget(ref, name));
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
