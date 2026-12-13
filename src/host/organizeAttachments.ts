import * as fs from 'node:fs/promises';
import { createHash } from 'node:crypto';
import type { Stats } from 'node:fs';
import * as path from 'node:path';
import * as vscode from 'vscode';
import type { DocumentReference } from '../application/documentReferences';
import { defaultImageStorage } from '../foundation/imageStorage';
import type { UiLanguage } from '../foundation/uiLanguage';
import { maxAttachmentEditCharacters, maxAttachmentEdits, type AttachmentEdit, type AttachmentOrganization } from '../protocol/editorServices';
import { ensureCanonicalDirectory, resolveClipboardImageDirectory } from './clipboardImageSave';
import { resolveWikiResource } from './wikiResources';
import {
  attachmentKind, attachmentNames, attachmentTarget, identity, inside, maxAttachmentBytes, maxAttachmentFiles,
  networkPath, readAttachment, referencePaths, verifyAttachment
} from './attachmentFiles';

type Request = {
  document: vscode.Uri;
  language: UiLanguage;
  text: string;
  signal: AbortSignal;
  readReferences(text: string): Promise<readonly DocumentReference[]>;
  imageRoots(): Promise<string[]>;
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

async function prepareFolder(folder: string) {
  const base = path.parse(folder).root;
  const canonical = (await fs.realpath(base)).replace(/^([a-z]:)$/i, '$1' + path.sep);
  await ensureCanonicalDirectory(canonical, base, folder);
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
  const missing = () => skipped.size ? t('保留原链接（未找到或超出限制）', 'Unresolved or over limit, kept unchanged') +
    ' (' + skipped.size + ')\n' + [...skipped].slice(0, 4).map(value => displayPath(value).slice(0, 140)).join('\n') : '';
  if (!sources.length) {
    await vscode.window.showInformationMessage(t('没有可整理的本地附件。', 'No local attachments to organize.'),
      { modal: true, detail: missing() });
    return cancelled;
  }
  let folder = resolveClipboardImageDirectory({ documentFsPath: documentPath,
    imageStorage: { ...defaultImageStorage, mode: 'perDocument' } }).targetDirectory;
  const external = sources.filter(source => source.external);
  let selected = new Set<Source>();
  const change = t('选择文件夹…', 'Choose folder…');
  const review = t('选择外部附件…', 'Select external files…');
  const confirm = t('整理附件', 'Organize');
  for (;;) {
    signal.throwIfAborted();
    const prefix = relativeFolder(documentPath, folder);
    const files = sources.filter(source => !source.external || selected.has(source));
    const bytes = files.reduce((sum, source) => sum + source.stat.size, 0);
    const images = files.filter(source => attachmentKind(source.file) === 'image').length;
    const media = files.filter(source => attachmentKind(source.file) === 'media').length;
    const occurrences = files.reduce((sum, source) => sum + source.refs.length, 0);
    const maxLength = occurrences * ((prefix?.length ?? 0) * 3 + 256) + text.length;
    const issue = prefix === null ? t('请选择与文档同盘的本地目录。', 'Choose a local folder on the same drive.') :
      occurrences > maxAttachmentEdits || maxLength > maxAttachmentEditCharacters ?
        t('引用数量或路径总长度超出限制。', 'Too many references or too much path data.') :
      bytes > maxAttachmentBytes ? t('附件总量超过 256 MiB。', 'Attachments exceed 256 MiB.') : '';
    const detail = [
      t('文档：', 'Document: ') + displayPath(documentPath), t('目标：', 'Destination: ') + displayPath(folder),
      t('图片 ', 'Images ') + images + t('，音视频 ', ', media ') + media + t('，其他 ', ', other ') +
        (files.length - images - media) + ' · ' + (bytes / 1048576).toFixed(2) + ' MiB',
      external.length ? t('已选择工作区外附件 ', 'External files selected: ') + selected.size + ' / ' + external.length : '',
      missing(), issue,
      t('复制附件并将引用改为相对路径。保留原件，不覆盖同名文件。撤销只恢复链接。',
        'Copy files and use relative paths. Originals and existing files are kept. Undo restores links only.')
    ].filter(Boolean).join('\n\n');
    const actions = [...(!issue && files.length ? [confirm] : []), change, ...(external.length ? [review] : [])];
    const choice = await vscode.window.showInformationMessage(title, { modal: true, detail }, ...actions);
    signal.throwIfAborted();
    if (choice === change) {
      const picked = await vscode.window.showOpenDialog({ title, canSelectFolders: true, canSelectFiles: false,
        canSelectMany: false, defaultUri: vscode.Uri.file(path.dirname(documentPath)) });
      if (picked?.[0]?.scheme === 'file' && !picked[0].authority) folder = picked[0].fsPath;
      continue;
    }
    if (choice === review) {
      const picked = await vscode.window.showQuickPick(external.map(source => ({
        label: displayPath(path.basename(source.file)), detail: displayPath(source.file), source, picked: selected.has(source)
      })), { title: review, canPickMany: true, matchOnDetail: true,
        placeHolder: t('只选择信任且愿意复制到目标目录的文件', 'Select only trusted files you want copied to the destination') });
      if (picked) selected = new Set(picked.map(item => item.source));
      continue;
    }
    if (choice !== confirm || !prefix || issue || !files.length) return cancelled;
    let names: Map<string, string>;
    try {
      await prepareFolder(folder);
      names = new Map((await fs.readdir(folder)).map(name => [name.toLowerCase(), name]));
    } catch {
      return { attachmentEdits: [], warning: t('无法使用目标文件夹。请检查权限，并选择不经过符号链接或目录联接的路径。',
        'Cannot use the destination. Check permissions and choose a path without symbolic links or junctions.') };
    }
    const edits: AttachmentEdit[] = [];
    const failed: string[] = [];
    for (const source of files) {
      signal.throwIfAborted();
      try {
        verifyAttachment(source.stat, await fs.lstat(source.file));
        const inPlace = identity(path.dirname(source.file)) === identity(folder);
        if (source.refs.every(ref => ref.syntax === 'wiki') && /[#|\[\]\r\n]/.test(inPlace ? prefix + '/' + path.basename(source.file) : prefix)) {
          failed.push(source.file);
          continue;
        }
        const name = inPlace ? path.basename(source.file) : await copy(source, folder, names, signal);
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
    if (!edits.length && !warning) void vscode.window.showInformationMessage(t('附件路径已是相对路径，无需更新。', 'Attachment paths are already up to date.'));
    return { attachmentEdits: edits, warning };
  }
}
