import * as vscode from 'vscode';
import { candidateTextMatch } from '../foundation/candidateText';
import type { LinkCandidate } from '../protocol/editorServices';

/** One bibliography entry, as the citation menu shows it. */
export type BibliographyEntry = { readonly key: string; readonly author: string; readonly year: string; readonly title: string };

const ignoredEntryTypes = new Set(['comment', 'string', 'preamble']);

/** Reads `{...}` or `"..."` (balanced braces) or a bare word starting at `start`. */
function readFieldValue(body: string, start: number): { value: string; end: number } {
  let index = start;
  while (/\s/.test(body[index] ?? '')) index++;
  const open = body[index];
  if (open === '{' || open === '"') {
    let depth = 0, cursor = index;
    for (; cursor < body.length; cursor++) {
      const character = body[cursor];
      if (character === '\\') { cursor++; continue; }
      if (character === '{') depth++;
      else if (character === '}') { depth--; if (open === '{' && depth === 0) break; }
      else if (character === '"' && open === '"' && depth === 0 && cursor > index) break;
    }
    return { value: body.slice(index + 1, cursor), end: cursor + 1 };
  }
  const bare = /^[^,}\s]*/.exec(body.slice(index))![0];
  return { value: bare, end: index + bare.length };
}

/** Plain text of a BibTeX value: accents, commands and grouping braces removed. */
function plainBibText(value: string): string {
  return value
    .replace(/\\(?:[`'^"~=.]|[uvHcdbtk](?=[\s{]))\s*\{?\\?([a-zA-Z])\}?/g, '$1')
    .replace(/\\(?:textit|textbf|emph|textsc|textup|textsl|mkbibquote|enquote)\s*\{/g, '{')
    .replace(/\\[a-zA-Z]+\s*/g, '')
    .replace(/[{}]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Surnames of a BibTeX name list (`Last, First and First Last`). */
function surnames(value: string): string {
  const names = plainBibText(value).split(/\s+and\s+/).map(name => name.trim()).filter(Boolean);
  const last = names.map(name => name.includes(',') ? name.slice(0, name.indexOf(',')).trim() : name.split(' ').at(-1) ?? name);
  return last.length > 3 ? last.slice(0, 3).join(', ') + ' et al.' : last.join(', ');
}

export function parseBibtex(text: string): BibliographyEntry[] {
  const entries: BibliographyEntry[] = [];
  const header = /@([a-zA-Z]+)\s*([{(])\s*([^,\s{}()]+)\s*,/g;
  for (let match = header.exec(text); match; match = header.exec(text)) {
    if (ignoredEntryTypes.has(match[1].toLowerCase())) continue;
    // The entry ends at the delimiter that closes the header's opening one;
    // with `(`, parentheses inside braced values do not count.
    const open = match[2], close = open === '{' ? '}' : ')';
    let depth = 1, braces = 0, cursor = header.lastIndex;
    for (; cursor < text.length && depth > 0; cursor++) {
      const character = text[cursor];
      if (character === '\\') { cursor++; continue; }
      if (open === '(' && character === '{') braces++;
      else if (open === '(' && character === '}') braces--;
      else if (character === open && (open === '{' || braces === 0)) depth++;
      else if (character === close && (open === '{' || braces === 0)) depth--;
    }
    const body = text.slice(header.lastIndex, cursor - 1), fields = new Map<string, string>();
    const field = /([a-zA-Z][\w-]*)\s*=/g;
    for (let found = field.exec(body); found; found = field.exec(body)) {
      const { value, end } = readFieldValue(body, field.lastIndex);
      fields.set(found[1].toLowerCase(), value);
      field.lastIndex = Math.max(field.lastIndex, end);
    }
    const names = fields.get('author') ?? fields.get('editor') ?? '';
    entries.push({
      key: match[3],
      author: names ? surnames(names) : '',
      year: plainBibText(fields.get('year') ?? fields.get('date') ?? '').slice(0, 4),
      title: plainBibText(fields.get('title') ?? '')
    });
    header.lastIndex = Math.max(header.lastIndex, cursor);
  }
  return entries;
}

/** Paths of a `bibliography:` field in YAML front matter (scalar, flow list or block list). */
export function frontmatterBibliographies(text: string): string[] {
  const frontmatter = /^---\r?\n([\s\S]*?)\r?\n(?:---|\.\.\.)\s*(?:\r?\n|$)/.exec(text);
  if (!frontmatter) return [];
  const lines = frontmatter[1].split(/\r?\n/), paths: string[] = [];
  const unquote = (value: string) => value.trim().replace(/^(['"])(.*)\1$/, '$2').trim();
  for (let index = 0; index < lines.length; index++) {
    const field = /^bibliography\s*:\s*(.*)$/.exec(lines[index]);
    if (!field) continue;
    const value = field[1].replace(/\s+#.*$/, '').trim();
    if (value.startsWith('[')) paths.push(...value.replace(/^\[|\]$/g, '').split(',').map(unquote));
    else if (value) paths.push(unquote(value));
    else for (let item = index + 1; item < lines.length && /^\s+-\s*/.test(lines[item]); item++) paths.push(unquote(lines[item].replace(/^\s+-\s*/, '')));
  }
  return paths.filter(Boolean);
}

async function exists(uri: vscode.Uri): Promise<boolean> {
  try { return ((await vscode.workspace.fs.stat(uri)).type & vscode.FileType.File) !== 0; } catch { return false; }
}

const isAbsolute = (path: string) => /^(?:[a-zA-Z]:[\\/]|[\\/])/.test(path);

/** Bibliographies of a document: its front matter, then `meoEnhanced.citations.bibliographies`, then Pandoc Citer's defaults. */
export async function documentBibliographies(document: vscode.Uri): Promise<vscode.Uri[]> {
  const folder = vscode.workspace.getWorkspaceFolder(document)?.uri;
  const directory = vscode.Uri.joinPath(document, '..');
  const open = vscode.workspace.textDocuments?.find(candidate => candidate.uri.toString() === document.toString());
  let text = open?.getText();
  if (text === undefined) {
    try { text = Buffer.from(await vscode.workspace.fs.readFile(document)).toString('utf8'); } catch { text = ''; }
  }
  const configuration = vscode.workspace.getConfiguration(undefined, document);
  const own = configuration.get<unknown>('meoEnhanced.citations.bibliographies', []);
  const useCiter = configuration.get<unknown>('PandocCiter.UseDefaultBib', true) !== false;
  const citerList = useCiter ? configuration.get<unknown>('PandocCiter.DefaultBibs', []) : [];
  const citerSingle = useCiter ? configuration.get<unknown>('PandocCiter.DefaultBib', '') : '';
  const strings = (value: unknown) => Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : typeof value === 'string' && value ? [value] : [];
  const resolved: vscode.Uri[] = [], seen = new Set<string>();
  const add = async (path: string, bases: readonly (vscode.Uri | undefined)[]) => {
    const expanded = path.replace(/\$\{workspaceFolder\}/g, folder?.fsPath ?? '').trim();
    if (!expanded) return;
    const candidates = isAbsolute(expanded) ? [vscode.Uri.file(expanded)] : bases.flatMap(base => base ? [vscode.Uri.joinPath(base, expanded)] : []);
    for (const candidate of candidates) {
      if (seen.has(candidate.toString()) || !await exists(candidate)) continue;
      seen.add(candidate.toString()); resolved.push(candidate); return;
    }
  };
  // Pandoc resolves front matter paths against the working directory; try the document folder first.
  for (const path of frontmatterBibliographies(text)) await add(path, [directory, folder]);
  for (const path of [...strings(own), ...strings(citerList), ...strings(citerSingle)]) await add(path, [folder, directory]);
  return resolved;
}

const cache = new Map<string, { mtime: number; size: number; entries: readonly BibliographyEntry[] }>();

async function bibliographyEntries(uri: vscode.Uri): Promise<readonly BibliographyEntry[]> {
  const stat = await vscode.workspace.fs.stat(uri);
  const cached = cache.get(uri.toString());
  if (cached && cached.mtime === stat.mtime && cached.size === stat.size) return cached.entries;
  if (stat.size > 20_000_000) return [];
  const entries = /\.bib(?:tex)?$/i.test(uri.path) ? parseBibtex(Buffer.from(await vscode.workspace.fs.readFile(uri)).toString('utf8')) : [];
  cache.set(uri.toString(), { mtime: stat.mtime, size: stat.size, entries });
  return entries;
}

export function rankCitations(entries: readonly (BibliographyEntry & { readonly source: string })[], query: string): LinkCandidate[] {
  const ranked = entries.flatMap(entry => {
    const key = candidateTextMatch(entry.key, query);
    const other = query ? candidateTextMatch([entry.author, entry.year, entry.title].join(' '), query) : null;
    const rank = Math.min(key?.rank ?? Infinity, other ? other.rank + 50 : Infinity);
    return rank === Infinity ? [] : [{ entry, rank }];
  }).sort((a, b) => a.rank - b.rank || a.entry.key.localeCompare(b.entry.key));
  return ranked.slice(0, 50).map(({ entry }) => {
    const reference = [entry.author, entry.year && `(${entry.year})`].filter(Boolean).join(' ');
    const detail = [reference, entry.title].filter(Boolean).join(' · ') || entry.source;
    return { label: entry.key.slice(0, 1000), insert: entry.key.slice(0, 1000), detail: detail.slice(0, 300) };
  });
}

export async function citationCandidates(query: string, document: vscode.Uri): Promise<LinkCandidate[]> {
  const entries: (BibliographyEntry & { source: string })[] = [], keys = new Set<string>();
  for (const uri of await documentBibliographies(document)) {
    let found: readonly BibliographyEntry[];
    try { found = await bibliographyEntries(uri); } catch { continue; }
    const source = vscode.workspace.asRelativePath(uri, false);
    for (const entry of found) if (!keys.has(entry.key)) { keys.add(entry.key); entries.push({ ...entry, source }); }
  }
  return rankCitations(entries, query);
}
