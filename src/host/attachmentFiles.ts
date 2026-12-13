import * as fs from 'node:fs/promises';
import type { Stats } from 'node:fs';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { DocumentReference } from '../application/documentReferences';
import { encodeMarkdownPath } from '../foundation/linkDestination';
import type { ResolvedWikiResources } from '../foundation/wikiReference';
import { getImagePathCandidates } from './imagePaths';

export const maxAttachmentFiles = 512;
export const maxAttachmentBytes = 256 * 1024 * 1024;

export function attachmentTarget(ref: DocumentReference, name: string) {
  const suffix = ref.target.slice(ref.target.split(/[?#]/, 1)[0].length);
  return (ref.syntax === 'wiki' ? name : encodeMarkdownPath(name)) + suffix;
}

// Do not follow notes recursively or let an untrusted document package arbitrary local files.
export function attachmentKind(file: string) {
  if (/\.(?:png|apng|jpe?g|jfif|gif|svg|webp|avif|bmp|ico|tiff?|heic)$/i.test(file)) return 'image';
  if (/\.(?:mp3|mp4|wav|ogg|m4[av]|webm|ogv|mov|vtt|flac)$/i.test(file)) return 'media';
  if (/\.(?:pdf|docx?|xlsx?|pptx?|csv|tsv|od[stp]|rtf|epub|txt|drawio|excalidraw|zip)$/i.test(file)) return 'other';
}
export const inside = (root: string, file: string) => {
  const relative = path.relative(root, file);
  return !!relative && !path.isAbsolute(relative) && !relative.split(path.sep).some(part => part.startsWith('.'));
};
export const identity = (value: string) => process.platform === 'win32' ? value.toLowerCase() : value;
export const networkPath = (value: string) => /^[\\/]{2}/.test(value);

export function referencePaths(ref: DocumentReference, options: {
  documentPath: string; imageRoots: readonly string[]; workspaceRoot?: string; wikiResources: ResolvedWikiResources;
}) {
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

export function* attachmentNames(original: string) {
  const extension = path.extname(original);
  const stem = path.basename(original, extension).normalize('NFC')
    .replace(/[\u0000-\u001f<>:"/\\|?*#%[\]]/g, '_').replace(/^[. ]+|[. ]+$/g, '').slice(0, 70) || 'file';
  const portable = /^(?:con|nul|prn|aux|com\d|lpt\d)$/i.test(stem) ? '_' + stem : stem;
  yield portable + extension;
  for (let counter = 2; ; counter++) yield portable + '-' + counter + extension;
}

export function allocateName(original: string, names: Set<string>) {
  for (const name of attachmentNames(original)) {
    if (names.has(name.toLowerCase())) continue;
    names.add(name.toLowerCase());
    return name;
  }
  throw new Error('No available attachment name.');
}

// Open attachments lazily, one at a time. A bounded read alone does not catch a
// short read, appended data or an in-place rewrite during streaming.
export function verifyAttachment(expected: Stats, actual: Stats, bytes = actual.size) {
  if (!actual.isFile() || actual.dev !== expected.dev || actual.ino !== expected.ino || actual.size !== expected.size
    || actual.mtimeMs !== expected.mtimeMs || actual.ctimeMs !== expected.ctimeMs || bytes !== expected.size) {
    throw new Error('An attachment changed while reading it.');
  }
}

export async function* readAttachment(file: string, expected: Stats) {
  const handle = await fs.open(file, 'r');
  try {
    verifyAttachment(expected, await handle.stat());
    let bytes = 0;
    if (expected.size) {
      for await (const chunk of handle.createReadStream({ autoClose: false, end: expected.size - 1 })) {
        bytes += chunk.length;
        yield chunk;
      }
    }
    verifyAttachment(expected, await handle.stat(), bytes);
  } finally { await handle.close(); }
}
