import * as fs from 'node:fs/promises';
import { createHash } from 'node:crypto';
import type { Stats } from 'node:fs';
import * as path from 'node:path';
import * as vscode from 'vscode';
import type { DocumentReference } from '../application/documentReferences';
import type { ImageStorageContext } from './imageStorage';
import type { UiLanguage } from '../foundation/uiLanguage';
import { attachmentSelection, type AttachmentItem } from '../foundation/attachmentSelection';
import type { AttachmentEdit, AttachmentOrganization, ReviewAttachments } from '../protocol/editorServices';
import { ensureCanonicalDirectory, isUnsafeWindowsSegment, resolveClipboardImageDirectory } from './clipboardImageSave';
import { resolveWikiResource } from './wikiResources';
import {
  attachmentKind, attachmentNames, attachmentTarget, identity, inside, maxAttachmentFiles,
  networkPath, readAttachment, referencePaths, verifyAttachment
} from './attachmentFiles';

type Request = {
  document: vscode.Uri;
  language: UiLanguage;
  text: string;
  signal: AbortSignal;
  review: ReviewAttachments;
  readReferences(text: string): Promise<readonly DocumentReference[]>;
  imageRoots(): Promise<string[]>;
  readImageStorage(): ImageStorageContext;
};
type Source = { file: string; stat: Stats; refs: DocumentReference[]; external: boolean };
const cancelled: AttachmentOrganization = { attachmentEdits: [] };
const displayPath = (value: string) => value.replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g, '�');

async function collect(request: Request, documentPath: string, workspaceRoot?: string) {
  const { document, signal, text } = request;
  const refs = await request.readReferences(text);
  signal.throwIfAborted();
  const imageRoots = await request.imageRoots();
  const root = await fs.realpath(workspaceRoot ?? path.dirname(documentPath));
  const files = new Map<string, Source>();
  const seen = new Map<string, Source | undefined>();
  const skipped = new Set<string>();
  async function resolve(ref: DocumentReference) {
    const wikiResources = Object.create(null);
    if (ref.syntax === 'wiki') {
      const { uri } = await resolveWikiResource(ref.target, document);
      if (!uri || uri.scheme !== 'file' || uri.authority) return;
      wikiResources[ref.target] = { uri: uri.toString() };
    }
    for (const candidate of referencePaths(ref, { documentPath, workspaceRoot, imageRoots, wikiResources })) {
      if (networkPath(candidate) || !attachmentKind(candidate)) continue;
      const file = await fs.realpath(candidate).catch(() => null);
      if (!file) continue;
      if (!attachmentKind(file) || networkPath(file) || identity(file) === identity(documentPath)) return;
      const known = files.get(identity(file));
      if (known) return known;
      const stat = await fs.stat(file).catch(() => null);
      if (!stat?.isFile()) return;
      const source: Source = { file, stat, refs: [], external: !inside(root, file) };
      files.set(identity(file), source);
      return source;
    }
  }
  let cursor = 0;
  for (const ref of refs) {
    signal.throwIfAborted();
    if (ref.from < cursor) continue;
    const raw = ref.target.split(/[?#]/, 1)[0];
    let decoded = raw;
    try { if (ref.syntax !== 'wiki') decoded = decodeURIComponent(raw); } catch { /* Leave malformed paths untouched. */ }
    if (!attachmentKind(decoded) || networkPath(decoded) || /^file:\/\/[^/]/i.test(decoded)) continue;
    const key = ref.syntax + ':' + Number(ref.image) + ':' + raw;
    if (!seen.has(key)) {
      if (seen.size >= maxAttachmentFiles) { skipped.add(raw); continue; }
      try { seen.set(key, await resolve(ref)); }
      catch (error) {
        if (!(error instanceof URIError || error instanceof TypeError)) throw error;
        seen.set(key, undefined);
      }
    }
    const source = seen.get(key);
    if (source) {
      source.refs.push(ref);
      cursor = ref.to;
    } else skipped.add(raw);
  }
  return { sources: [...files.values()], skipped };
}

function relativeFolder(file: string, folder: string) {
  const relative = path.relative(path.dirname(file), folder).split(path.sep).join('/');
  if (path.isAbsolute(relative) || networkPath(folder) || /[\0\r\n]/.test(relative)) return null;
  return relative.startsWith('../') || relative === '..' ? relative : relative ? './' + relative : '.';
}

function typedFolder(documentPath: string, input: string) {
  const value = input.trim();
  if (!value || networkPath(value) || /[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/.test(value)
    || /^[a-z][a-z\d+.-]*:/i.test(value) && !(process.platform === 'win32' && /^[a-z]:[\\/]/i.test(value))) return null;
  const normalized = value.replace(/\\/g, '/');
  if (process.platform === 'win32' && normalized.replace(/^[a-z]:\//i, '').split('/')
    .some(part => part && part !== '.' && part !== '..' && isUnsafeWindowsSegment(part))) return null;
  const folder = path.resolve(path.dirname(documentPath), normalized);
  return relativeFolder(documentPath, folder) === null ? null : folder;
}

// Sources already use real paths. Compare like for like (including Windows 8.3
// aliases), but keep the original destination for validation, writes and links.
async function canonicalFolder(folder: string) {
  return (await fs.realpath(folder)).replace(/^([a-z]:)$/i, '$1' + path.sep);
}

async function prepareFolder(folder: string) {
  const base = path.parse(folder).root;
  await ensureCanonicalDirectory(await canonicalFolder(base), base, folder);
}

async function digest(file: string, stat: Stats, signal: AbortSignal) {
  const hash = createHash('sha256');
  for await (const chunk of readAttachment(file, stat)) {
    signal.throwIfAborted();
    hash.update(chunk);
  }
  return hash.digest('hex');
}

// An undo intentionally leaves the file behind. Reuse an identical copy on retry.
async function copy(source: Source, folder: string, names: Map<string, string>, signal: AbortSignal) {
  let originalHash: string | undefined;
  await prepareFolder(folder);
  for (const name of attachmentNames(source.file)) {
    signal.throwIfAborted();
    const existing = names.get(name.toLowerCase());
    if (existing) {
      const file = path.join(folder, existing);
      const stat = await fs.lstat(file).catch(() => null);
      if (stat?.isFile() && stat.size === source.stat.size) {
        originalHash ??= await digest(source.file, source.stat, signal);
        if (originalHash === await digest(file, stat, signal)) {
          verifyAttachment(stat, await fs.lstat(file));
          return existing;
        }
      }
      continue;
    }
    const destination = path.join(folder, name);
    signal.throwIfAborted();
    let handle;
    try { handle = await fs.open(destination, 'wx'); }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'EEXIST') continue;
      throw error;
    }
    let opened: Stats | undefined;
    try {
      opened = await handle.stat();
      for await (const chunk of readAttachment(source.file, source.stat)) {
        signal.throwIfAborted();
        await handle.writeFile(chunk);
      }
      await handle.close();
      names.set(name.toLowerCase(), name);
      return name;
    } catch (error) {
      await handle.close().catch(() => {});
      const now = await fs.lstat(destination).catch(() => null);
      if (opened && now?.dev === opened.dev && now.ino === opened.ino) await fs.unlink(destination).catch(() => {});
      throw error;
    }
  }
  throw new Error('No available attachment name.');
}

export async function organizeDocumentAttachments(request: Request): Promise<AttachmentOrganization> {
  const { document, language, signal, text } = request;
  const t = (zh: string, en: string) => language === 'zh-CN' ? zh : en;
  const title = t('整理文档附件', 'Organize attachments');
  if (document.scheme !== 'file' || document.authority || networkPath(document.fsPath) ||
      !(await fs.stat(document.fsPath).catch(() => null))?.isFile()) {
    return { attachmentEdits: [], warning: t('请先将文档保存为本地文件。', 'Save the document as a local file first.') };
  }
  const documentPath = document.fsPath;
  const workspace = vscode.workspace.getWorkspaceFolder(document)?.uri;
  const { sources, skipped } = await collect(request, documentPath, workspace?.scheme === 'file' ? workspace.fsPath : undefined);
  signal.throwIfAborted();
  if (!sources.length && !skipped.size) return { attachmentEdits: [] };
  let folder: string;
  try {
    folder = resolveClipboardImageDirectory({ ...request.readImageStorage(), documentFsPath: documentPath }).targetDirectory;
  } catch {
    return { attachmentEdits: [], warning: t('附件保存位置无效，请在“图片与附件”中检查路径。',
      'Invalid attachment folder. Check the path in Images & files.') };
  }
  const itemsFor = (destinationKey: string | undefined) => sources.map<AttachmentItem>(source => ({
    inPlace: identity(path.dirname(source.file)) === destinationKey,
    kind: attachmentKind(source.file)!, bytes: source.stat.size, references: source.refs.length,
    externalPath: source.external ? displayPath(source.file) : undefined
  }));
  const missing = [...skipped].map(displayPath);
  let keepInput = false;
  let folderError: string | undefined;
  for (let revision = 1; ; revision++) {
    signal.throwIfAborted();
    const relative = relativeFolder(documentPath, folder);
    // The proposed folder may not exist yet. A preview must never create it.
    const items = itemsFor(await canonicalFolder(folder).then(identity, () => undefined));
    signal.throwIfAborted();
    const decision = await request.review({
      revision, documentName: displayPath(path.basename(documentPath)), folder: displayPath(folder),
      relative: relative === null ? null : displayPath(relative), items, missing, keepInput,
      folderError: folderError ?? (relative === null ? t('整理需要相对链接，请临时选择与文档同盘的本地目录。',
        'Relative links require a local folder on the same drive. Choose one for this operation.') : undefined)
    });
    signal.throwIfAborted();
    if (!decision || decision.revision !== revision) return cancelled;
    if (decision.choice === 'folder') {
      const picked = await vscode.window.showOpenDialog({ title, canSelectFolders: true, canSelectFiles: false,
        canSelectMany: false, defaultUri: vscode.Uri.file(path.dirname(documentPath)) });
      folderError = undefined;
      keepInput = true;
      if (picked?.[0]?.scheme === 'file' && !picked[0].authority) {
        folder = picked[0].fsPath;
        keepInput = false;
      }
      continue;
    }
    keepInput = true;
    const destination = decision.destination === undefined ? folder : typedFolder(documentPath, decision.destination);
    const prefix = destination && relativeFolder(documentPath, destination);
    if (!destination || !prefix) {
      folderError = t('请输入有效的相对路径，或与文档同盘的本地路径。', 'Enter a relative path or a local path on the same drive.');
      continue;
    }
    const selected = new Set(decision.selected);
    if (decision.selected.some(index => !sources[index]?.external)) return cancelled;
    const summary = attachmentSelection(items, selected, prefix, text.length);
    if (summary.issue === 'references') {
      folderError = t('引用数量或路径总长度超出限制。', 'Too many references or too much path data.');
      continue;
    }
    if (summary.issue || !summary.count) return cancelled;
    const files = sources.filter((source, index) => !source.external || selected.has(index));
    let names: Map<string, string>;
    let destinationKey: string;
    try {
      await prepareFolder(destination);
      destinationKey = identity(await canonicalFolder(destination));
      names = new Map((await fs.readdir(destination)).map(name => [name.toLowerCase(), name]));
    } catch {
      folderError = t('无法使用此文件夹。请检查路径和写入权限，避开符号链接和目录联接。',
        'Check the folder path and write permissions. Avoid symbolic links and junctions.');
      continue;
    }
    const edits: AttachmentEdit[] = [];
    const failed: string[] = [];
    for (const source of files) {
      signal.throwIfAborted();
      try {
        verifyAttachment(source.stat, await fs.lstat(source.file));
        const inPlace = identity(path.dirname(source.file)) === destinationKey;
        if (source.refs.every(ref => ref.syntax === 'wiki') && /[#|\[\]\r\n]/.test(inPlace ? prefix + '/' + path.basename(source.file) : prefix)) {
          failed.push(source.file);
          continue;
        }
        const name = inPlace ? path.basename(source.file) : await copy(source, destination, names, signal);
        const target = prefix + '/' + name;
        for (const ref of source.refs) {
          if (ref.syntax === 'wiki' && /[#|\[\]\r\n]/.test(target)) { failed.push(source.file); continue; }
          const insert = attachmentTarget(ref, target);
          if (insert !== text.slice(ref.from, ref.to)) edits.push({ from: ref.from, to: ref.to, insert });
        }
      } catch {
        signal.throwIfAborted();
        failed.push(source.file);
      }
    }
    edits.sort((a, b) => a.from - b.from);
    const warning = failed.length ? t('以下附件未能整理，保留原链接：', 'Could not organize these attachments. Original links kept: ') +
      [...new Set(failed)].map(displayPath).join(', ').slice(0, 1500) : undefined;
    return { attachmentEdits: edits, warning };
  }
}
