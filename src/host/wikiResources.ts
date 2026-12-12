import * as vscode from 'vscode';
import { collectWikiReferences, isWikiImageTarget, wikiImageExtensions, type ResolvedWikiResources } from '../foundation/wikiReference';
import { resolveUiLanguage } from '../foundation/uiLanguage';
import { load as parseYaml } from 'js-yaml';
import MarkdownIt from 'markdown-it';
import { searchWikiCandidates, shortestWikiTarget, type WikiSearchEntry } from '../application/wikiCandidateSearch';
import type { LinkCandidate } from '../protocol/editorServices';
import { markdownFileExtensions } from '../foundation/markdownFileExtensions';
import { excludedDirectories, extensionPatterns, markdownPatterns, markdownSearchGlob, workspaceSearchExcludes } from './workspaceFileSearch';

export type WikiResourceResolution = {
  uri?: vscode.Uri;
  candidates?: string[];
  issue?: string;
};

type WikiRoot = { uri: vscode.Uri; obsidian: boolean };
type WikiFileIndex = { files: vscode.Uri[]; byName: Map<string, vscode.Uri[]> };
type FileKind = 'notes' | 'images' | 'attachments' | 'bare';
type FileSearch = { pending: Promise<WikiFileIndex>; cancellation?: vscode.CancellationTokenSource };
type FileIndex = {
  searches: Map<FileKind, FileSearch>;
  watcher?: vscode.FileSystemWatcher;
  metadata: Map<string, { title?: string; aliases?: string[] }>;
  metadataJob?: Promise<void>;
  metadataGeneration: number;
};
const roots = new Map<string, Promise<WikiRoot>>();
const indexes = new Map<string, FileIndex>();
const listeners = new Set<(candidatesOnly?: boolean) => void>();
let changeTimer: ReturnType<typeof setTimeout> | undefined;
let candidateTimer: ReturnType<typeof setTimeout> | undefined;
let lifetime = 0;
const markdownExtensions = markdownFileExtensions;
const MAX_INDEX_FILES = 50_000;
const LOOKUP_TIMEOUT_MS = 5000;
const imagePatterns = extensionPatterns(wikiImageExtensions);
const imageSearchGlob = '{' + imagePatterns.join(',') + '}';
const noteSuffix = new RegExp('\\.(?:' + markdownExtensions.map(extension => extension.slice(1)).join('|') + ')$', 'i');
const kindOf = (name: string): FileKind => noteSuffix.test(name) ? 'notes'
  : isWikiImageTarget(name) ? 'images' : /\.[^/]+$/.test(name) ? 'attachments' : 'bare';

function searchWorkspace(root: vscode.Uri, kind: FileKind, token: vscode.CancellationToken) {
  const include = kind === 'notes' ? markdownSearchGlob : kind === 'images' ? imageSearchGlob
    : kind === 'bare' ? '**/*' : '**/*.*';
  const exclude = kind === 'bare' ? ['**/*.*']
    : kind === 'attachments' ? [...markdownPatterns, ...imagePatterns] : [];
  return vscode.workspace.findFiles(new vscode.RelativePattern(root, include),
    workspaceSearchExcludes(root, exclude), MAX_INDEX_FILES + 1, token);
}
const metadataParser = new MarkdownIt();

function issue(uri: vscode.Uri, english: string, chinese: string): string {
  return resolveUiLanguage(vscode.workspace.getConfiguration('meoEnhanced', uri).get('language', 'auto'), vscode.env?.language) === 'zh-CN' ? chinese : english;
}

function incompleteIndex(root: vscode.Uri): Error {
  return new Error(issue(root, 'Wiki file lookup is incomplete; use an explicit relative or vault path.', 'Wiki 文件查找未完成，请使用明确的相对路径或仓库路径。'));
}

/** findFiles only searches open workspaces; a standalone vault uses its filesystem provider. */
async function readVaultFiles(root: vscode.Uri, kind: FileKind, cancellation: vscode.CancellationToken): Promise<vscode.Uri[]> {
  const directories = [root];
  const files: vscode.Uri[] = [];
  let directoriesSeen = 1;
  const deadline = Date.now() + LOOKUP_TIMEOUT_MS;
  let visited = 0;
  while (directories.length) {
    if (cancellation.isCancellationRequested || Date.now() >= deadline) throw incompleteIndex(root);
    const currentDirectory = directories.pop()!;
    for (const [name, type] of await vscode.workspace.fs.readDirectory(currentDirectory)) {
      if (++visited % 1024 === 0 && (cancellation.isCancellationRequested || Date.now() >= deadline)) {
        throw incompleteIndex(root);
      }
      // Bound directory traversal separately so unrelated assets cannot exhaust the note budget.
      if (type & vscode.FileType.Directory) {
        if (excludedDirectories.has(name) || (type & vscode.FileType.SymbolicLink)) continue;
        if (++directoriesSeen > MAX_INDEX_FILES) throw incompleteIndex(root);
        directories.push(vscode.Uri.joinPath(currentDirectory, name));
      } else if ((type & vscode.FileType.File) && kindOf(name) === kind) {
        if (files.length >= MAX_INDEX_FILES) throw incompleteIndex(root);
        files.push(vscode.Uri.joinPath(currentDirectory, name));
      }
    }
  }
  return files;
}

const fold = (value: string, uri: vscode.Uri) => uri.scheme === 'file' && process.platform === 'win32' ? value.toLowerCase() : value;
const parent = (uri: vscode.Uri) => vscode.Uri.joinPath(uri, '..');
async function isFile(uri: vscode.Uri): Promise<boolean> {
  try { return ((await vscode.workspace.fs.stat(uri)).type & vscode.FileType.File) !== 0; } catch { return false; }
}
async function isDirectory(uri: vscode.Uri): Promise<boolean> {
  try { return ((await vscode.workspace.fs.stat(uri)).type & vscode.FileType.Directory) !== 0; } catch { return false; }
}

function rootFor(document: vscode.Uri): Promise<WikiRoot> {
  const directory = parent(document);
  const key = directory.toString();
  let pending = roots.get(key);
  if (!pending) {
    pending = (async () => {
      let cursor = directory;
      for (;;) {
        if (await isDirectory(vscode.Uri.joinPath(cursor, '.obsidian'))) return { uri: cursor, obsidian: true };
        const next = parent(cursor);
        if (next.path === cursor.path) break;
        cursor = next;
      }
      return { uri: vscode.workspace.getWorkspaceFolder(document)?.uri ?? directory, obsidian: false };
    })();
    roots.set(key, pending);
  }
  return pending;
}

function invalidate(entry: FileIndex, namesChanged = true): void {
  if (namesChanged) {
    for (const search of entry.searches.values()) search.cancellation?.cancel();
    entry.searches.clear();
    roots.clear();
  }
  if (changeTimer) clearTimeout(changeTimer);
  changeTimer = setTimeout(() => {
    changeTimer = undefined;
    for (const listener of listeners) listener();
  }, 100);
}

function fileIndexFor(root: vscode.Uri): FileIndex {
  const key = root.toString();
  let entry = indexes.get(key);
  if (!entry) {
    entry = { searches: new Map(), metadata: new Map(), metadataGeneration: 0 };
    indexes.set(key, entry);
    const watcher = vscode.workspace.createFileSystemWatcher(new vscode.RelativePattern(root, '**/*'));
    entry.watcher = watcher;
    const current = entry;
    const relevant = (uri: vscode.Uri) => !/(?:^|\/)(?:\.git|node_modules|dist|\.cache)(?:\/|$)/.test(uri.path.slice(root.path.length));
    const changedName = (uri: vscode.Uri) => {
      if (!relevant(uri)) return;
      // A create/delete event can concern a whole directory, even when
      // its name has a file extension. Retain metadata for unchanged notes.
      current.metadata.delete(uri.toString());
      current.metadataGeneration++;
      current.metadataJob = undefined;
      invalidate(current);
    };
    watcher.onDidCreate(changedName);
    watcher.onDidDelete(changedName);
    // Content changes keep the filename index; note metadata and images refresh independently.
    watcher.onDidChange(uri => {
      if (!relevant(uri)) return;
      if (isWikiImageTarget(uri.path)) invalidate(current, false);
      else if (noteSuffix.test(uri.path)) {
        current.metadata.delete(uri.toString()); current.metadataGeneration++; current.metadataJob = undefined; notifyCandidates();
      }
    });
  }
  return entry;
}

function notifyCandidates(): void {
  if (candidateTimer) return;
  candidateTimer = setTimeout(() => { candidateTimer = undefined; for (const listener of listeners) listener(true); }, 100);
}

function readMetadata(text: string): { title?: string; aliases?: string[] } {
  const prefix = text.slice(0, 65_536);
  const frontmatter = /^\uFEFF?---\r?\n([\s\S]*?)\r?\n(?:---|\.\.\.)(?:\r?\n|$)/.exec(prefix);
  let title: string | undefined, aliases: string[] | undefined;
  if (frontmatter) {
    try {
      const data = parseYaml(frontmatter[1]) as Record<string, unknown> | undefined;
      if (data && typeof data === 'object') {
        title = typeof data.title === 'string' ? data.title.trim() : undefined;
        const raw = data.aliases ?? data.alias;
        aliases = (Array.isArray(raw) ? raw : typeof raw === 'string' ? [raw] : []).filter((value): value is string => typeof value === 'string')
          .map(value => value.trim()).filter(value => value.length > 0 && value.length <= 1000 && !/[\r\n]|\[\[|\]\]/.test(value)).slice(0, 50);
      }
    } catch { /* Invalid frontmatter must not suppress filename suggestions. */ }
  }
  if (!title) {
    const tokens = metadataParser.parse(frontmatter ? prefix.slice(frontmatter[0].length) : prefix, {});
    const heading = tokens.findIndex(node => node.type === 'heading_open' && node.tag === 'h1');
    if (heading >= 0) title = tokens[heading + 1]?.children?.map(node => ['text', 'code_inline', 'image'].includes(node.type) ? node.content : '').join('').trim();
  }
  return { ...(title && title.length <= 1000 && !/[\r\n]|\[\[|\]\]/.test(title) ? { title } : {}), ...(aliases?.length ? { aliases } : {}) };
}

function prepareMetadata(root: vscode.Uri, files: readonly vscode.Uri[]): void {
  const entry = fileIndexFor(root);
  if (entry.metadataJob) return;
  const generation = entry.metadataGeneration, owner = lifetime;
  let next = 0, changed = 0;
  const worker = async () => {
    while (next < files.length && generation === entry.metadataGeneration && owner === lifetime) {
      const uri = files[next++], key = uri.toString();
      if (entry.metadata.has(key)) continue;
      let metadata: { title?: string; aliases?: string[] } = {};
      try {
        const open = vscode.workspace.textDocuments?.find(document => document.uri.toString() === key);
        if (open) metadata = readMetadata(open.getText());
        else {
          const stat = await vscode.workspace.fs.stat(uri);
          if (stat.size <= 2_000_000) metadata = readMetadata(Buffer.from(await vscode.workspace.fs.readFile(uri)).toString('utf8'));
        }
      } catch { /* A transiently unreadable note remains searchable by its filename. */ }
      if (generation !== entry.metadataGeneration || owner !== lifetime) return;
      entry.metadata.set(key, metadata);
      if (++changed % 16 === 0) notifyCandidates();
    }
  };
  entry.metadataJob = Promise.all(Array.from({ length: 4 }, worker)).then(() => { if (changed && generation === entry.metadataGeneration && owner === lifetime) notifyCandidates(); });
}

export async function wikiPathDirectory(path: string, document: vscode.Uri): Promise<vscode.Uri> {
  if (/^\.\.?[\\/]/.test(path)) return vscode.Uri.joinPath(document, '..', path);
  const root = await rootFor(document);
  return vscode.Uri.joinPath(root.uri, path.replace(/^\//, ''));
}

/** Completion and navigation use the same root and complete filename index. */
export async function wikiLinkCandidates(query: string, document: vscode.Uri): Promise<readonly LinkCandidate[]> {
  const root = await rootFor(document), index = await indexedFiles(root.uri, 'notes'), entry = fileIndexFor(root.uri);
  prepareMetadata(root.uri, index.files);
  const paths = index.files
    .map(uri => ({ uri, path: uri.path.slice(root.uri.path.replace(/\/$/, '').length + 1) }))
    .filter(value => value.path.length <= 1000 && !/[\r\n|#]|\[\[|\]\]/.test(value.path));
  const records: WikiSearchEntry[] = paths.map(({ uri, path }) => {
    const open = vscode.workspace.textDocuments?.find(document => document.uri.toString() === uri.toString());
    return { path, name: path.split('/').at(-1)!.replace(noteSuffix, ''),
      ...(open ? readMetadata(open.getText()) : entry.metadata.get(uri.toString())) };
  });
  const directory = document.path.slice(root.uri.path.replace(/\/$/, '').length + 1).split('/').slice(0, -1).join('/');
  const groups = new Map<string, string[]>();
  for (const uri of index.files) {
    const path = uri.path.slice(root.uri.path.replace(/\/$/, '').length + 1);
    const key = fold(path.split('/').at(-1)!.replace(noteSuffix, ''), root.uri);
    const group = groups.get(key) ?? []; group.push(path); groups.set(key, group);
  }
  return searchWikiCandidates(records, query, directory).map(({ entry: candidate, display }) => {
    const sameName = groups.get(fold(candidate.name, root.uri))!;
    const target = shortestWikiTarget(candidate.path, sameName, root.uri.scheme === 'file' && process.platform === 'win32');
    return { label: display, insert: display === candidate.name ? target : `${target}|${display}`, detail: candidate.path };
  }).filter(candidate => candidate.insert.length <= 1000);
}

async function indexedFiles(root: vscode.Uri, kind: FileKind): Promise<WikiFileIndex> {
  const generation = lifetime;
  const entry = fileIndexFor(root);
  let search = entry.searches.get(kind);
  if (!search) {
    const cancellation = new vscode.CancellationTokenSource();
    const token = cancellation.token;
    let timer: ReturnType<typeof setTimeout>;
    const timeout = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => { cancellation.cancel(); reject(incompleteIndex(root)); }, LOOKUP_TIMEOUT_MS);
    });
    const lookup = async () => vscode.workspace.getWorkspaceFolder(root)
      ? searchWorkspace(root, kind, token) : readVaultFiles(root, kind, token);
    const pending = Promise.race([lookup(), timeout]).then(files => {
      if (token.isCancellationRequested || files.length > MAX_INDEX_FILES) throw incompleteIndex(root);
      const prefix = fold(root.path.replace(/\/$/, '') + '/', root);
      const scoped = files.filter(uri => uri.scheme === root.scheme && uri.authority === root.authority
        && fold(uri.path, root).startsWith(prefix) && kindOf(uri.path) === kind);
      if (kind === 'notes') {
        const retained = new Set(scoped.map(uri => uri.toString()));
        for (const key of entry.metadata.keys()) if (!retained.has(key)) entry.metadata.delete(key);
      }
      const byName = new Map<string, vscode.Uri[]>();
      for (const uri of scoped) {
        const name = fold(uri.path.split('/').at(-1)!, root);
        const candidates = byName.get(name) ?? [];
        candidates.push(uri);
        byName.set(name, candidates);
      }
      return { files: scoped, byName };
    }).finally(() => {
      clearTimeout(timer!);
      if (search?.cancellation === cancellation) search.cancellation = undefined;
      cancellation.dispose();
    });
    search = { pending, cancellation };
    entry.searches.set(kind, search);
    pending.catch(() => { if (entry.searches.get(kind) === search) entry.searches.delete(kind); });
  }
  const index = await search.pending;
  if (generation !== lifetime) throw new Error('Wiki lookup cancelled / Wiki 文件查找已取消');
  return entry.searches.get(kind) === search ? index : indexedFiles(root, kind);
}

/** Explicit paths bypass the index. Short names must resolve uniquely within one vault. */
export async function resolveWikiResource(rawTarget: string, document: vscode.Uri): Promise<WikiResourceResolution> {
  const generation = lifetime;
  const hash = rawTarget.indexOf('#');
  const fragment = hash < 0 ? '' : rawTarget.slice(hash + 1);
  const target = (hash < 0 ? rawTarget : rawTarget.slice(0, hash)).trim().replaceAll('\\', '/');
  const withFragment = (uri: vscode.Uri): WikiResourceResolution => ({ uri: fragment ? uri.with({ fragment }) : uri });
  if (!target) return withFragment(document);
  const absolute = /^[a-z]:\//i.test(target);
  if (/^file:/i.test(target) || absolute) {
    try {
      const uri = /^file:/i.test(target) ? vscode.Uri.parse(target, true)
        : document.scheme === 'file' ? vscode.Uri.file(target) : document.with({ path: target, query: '', fragment: '' });
      return await isFile(uri) ? withFragment(uri) : {};
    } catch { return {}; }
  }
  if (/^[a-z][a-z0-9+.-]*:/i.test(target)) return {};
  const variants = /\.[^/]+$/.test(target) ? [target] : [...markdownExtensions.map(ext => `${target}${ext}`), target];
  const documentDirectory = parent(document);
  const findDirect = async (directory: vscode.Uri) => {
    for (const variant of variants) {
      const uri = vscode.Uri.joinPath(directory, variant);
      if (await isFile(uri)) return withFragment(uri);
    }
    return null;
  };
  const root = await rootFor(document);
  if (generation !== lifetime) return {};
  fileIndexFor(root.uri);
  if (target.startsWith('/')) {
    for (const variant of variants) {
      const uri = vscode.Uri.joinPath(root.uri, variant.slice(1));
      if (await isFile(uri)) return withFragment(uri);
    }
    return {};
  }
  if (/^\.\.?\//.test(target)) return await findDirect(documentDirectory) ?? {};
  // A path containing folders has explicit candidates; bare names use the unique-name index.
  if (target.includes('/')) {
    for (const directory of root.obsidian ? [root.uri, documentDirectory] : [documentDirectory, root.uri]) {
      const direct = await findDirect(directory);
      if (direct) return direct;
    }
  }
  try {
    // Extensionless targets may refer to both a note and a literal file.
    // Check both partitions to retain the original ambiguity guarantee.
    const kinds = [...new Set(variants.map(kindOf))];
    const matches = (await Promise.all(kinds.map(async kind => {
      const index = await indexedFiles(root.uri, kind);
      const names = variants.filter(variant => kindOf(variant) === kind).map(variant => fold(variant, root.uri));
      if (!target.includes('/')) return names.flatMap(name => index.byName.get(name) ?? []);
      return index.files.filter(uri => names.some(name => fold(uri.path, root.uri).endsWith('/' + name)));
    }))).flat();
    if (matches.length === 1) return withFragment(matches[0]);
    if (matches.length > 1) {
      const candidates = matches.map(uri => uri.path.slice(root.uri.path.replace(/\/$/, '').length + 1)).sort();
      return { candidates, issue: `${issue(root.uri, 'Multiple Wiki targets; specify the path:', 'Wiki 目标重名，请补全路径：')}\n${candidates.slice(0, 10).join('\n')}` };
    }
    return {};
  } catch (error) {
    return { issue: error instanceof Error ? error.message : 'Wiki file lookup failed / Wiki 文件查找失败' };
  }
}

export async function resolveDocumentWikiResources(text: string, document: vscode.Uri): Promise<ResolvedWikiResources> {
  const targets = [...new Set(collectWikiReferences(text)
    .filter(reference => (!reference.embed || isWikiImageTarget(reference.target))
      && (!/^[a-z][a-z0-9+.-]*:/i.test(reference.target) || /^(?:file:|[a-z]:[\\/])/i.test(reference.target)))
    .map(reference => reference.target))];
  const resources: ResolvedWikiResources = Object.create(null);
  await Promise.all(targets.map(async target => {
    const result = await resolveWikiResource(target, document);
    resources[target] = result.uri ? { uri: result.uri.toString() } : { issue: result.issue ?? issue(document, 'Wiki target not found', 'Wiki 目标不存在') };
  }));
  return resources;
}

export function onDidChangeWikiResources(listener: (candidatesOnly?: boolean) => void): vscode.Disposable {
  listeners.add(listener);
  return { dispose: () => { listeners.delete(listener); } };
}

export function invalidateWikiSearch(): void {
  roots.clear();
  for (const entry of indexes.values()) {
    entry.metadataGeneration++;
    entry.metadataJob = undefined;
    invalidate(entry);
  }
}

export function disposeWikiResources(): void {
  lifetime++;
  if (changeTimer) clearTimeout(changeTimer);
  changeTimer = undefined;
  if (candidateTimer) clearTimeout(candidateTimer);
  candidateTimer = undefined;
  for (const entry of indexes.values()) {
    for (const search of entry.searches.values()) search.cancellation?.cancel();
    entry.watcher?.dispose();
  }
  indexes.clear();
  roots.clear();
  listeners.clear();
}
