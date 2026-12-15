import { documentReferences, isLocalReference, type DocumentReference } from './documentReferences';
import { currentMarkdownHeadings } from './markdownHeadings';
import { maxCheckCharacters, maxDocumentIssues, type DocumentIssue } from '../foundation/documentIssues';

export type DocumentScan = {
  issues: DocumentIssue[];
  writingStart: number;
  local: DocumentReference[][];
  limited: boolean;
};
export type DocumentScanner = (text: string, writing: boolean, signal?: AbortSignal) => Promise<DocumentScan>;

/** Pure snapshot work. The extension runs this on its existing Preview worker, never on the VS Code event loop. */
export function scanDocument(text: string, writing: boolean, checkActive?: () => void): DocumentScan {
  checkActive?.();
  if (text.length > maxCheckCharacters) return { issues: [], writingStart: 0, local: [], limited: true };
  const { references, anchors, footnotes, footnoteUses, literals } = documentReferences(text, { includeLiterals: writing });
  checkActive?.();
  const issues: DocumentIssue[] = [];
  let limited = false;
  const add = (kind: DocumentIssue['kind'], from: number, to: number, detail = '') => {
    if (issues.length < maxDocumentIssues) issues.push({ kind, from, to, detail: detail.slice(0, 140) });
    else limited = true;
  };
  let previous = 0, line = 1, from = 0;
  for (const heading of currentMarkdownHeadings(text)) {
    anchors.add(heading.anchor);
    while (line < heading.line) { from = text.indexOf('\n', from) + 1; line++; }
    if (previous && heading.level > previous + 1) {
      // A skipped level is H3 or deeper. Select only its ATX marker, preserving list and quote prefixes.
      const marker = text.indexOf('#', from);
      if (marker >= 0) add('headingLevel', marker, marker + heading.level, 'H' + previous + ' → H' + heading.level);
    }
    previous = heading.level;
  }
  for (const use of footnoteUses) if (!footnotes.has(use.label)) add('footnote', use.from, use.to, use.label);
  const local = new Map<string, DocumentReference[]>();
  for (const ref of references) {
    if (ref.target.startsWith('#')) {
      let anchor = ref.target.slice(1);
      try { anchor = decodeURIComponent(anchor); } catch { /* Keep literal fragment. */ }
      if (anchor && !anchors.has(anchor) && !anchors.has(anchor.toLowerCase())) add('fragment', ref.from, ref.to, ref.target);
    } else if (isLocalReference(ref.target)) {
      const key = ref.syntax + ':' + Number(ref.image) + ':' + ref.target;
      if (!local.has(key) && local.size >= 300) { limited = true; continue; }
      const group = local.get(key) ?? [];
      // One extra occurrence is enough to report truncation if this file is missing.
      if (group.length <= maxDocumentIssues) group.push(ref);
      local.set(key, group);
    }
  }
  const writingStart = issues.length;
  checkActive?.();
  if (writing) {
    // Suggestions are opt-in. Mask source literals and paths before looking at prose.
    // Stop at a new opener so repeated unclosed delimiters cannot rescan the whole document.
    for (const match of text.matchAll(/\$\$[\s\S]*?\$\$|\$[^$\n]+\$|\\\[(?:(?!\\\[)[\s\S])*?\\\]|\\\((?:(?!\\\()[^\n])*?\\\)|https?:\/\/\S+|(?<![\w.-])[\w.-]+(?:[\\/][^\s\\/]+)+/g)) {
      literals.push({ from: match.index!, to: match.index! + match[0].length });
    }
    // Preserve UTF-16 offsets without allocating an array entry per character.
    let cursor = 0;
    const parts: string[] = [];
    for (const { from, to } of literals.sort((a, b) => a.from - b.from)) {
      if (to <= cursor) continue;
      if (cursor < from) parts.push(text.slice(cursor, from));
      parts.push(' '.repeat(to - Math.max(cursor, from)));
      cursor = to;
    }
    const prose = cursor ? parts.join('') + text.slice(cursor) : text;
    for (const match of prose.matchAll(/(\b(?:TODO|FIXME|TBD|XXX)\b|待补充|待完善|待确认|占位文字)|(\p{Script=Han}[A-Za-z0-9]|[A-Za-z0-9]\p{Script=Han})|(?<=\p{Script=Han})[,;:!?](?=\p{Script=Han})|(?<=[a-zA-Z])[，；：！？](?=[a-zA-Z])/gu)) {
      const value = match[0];
      const kind = match[1] ? 'todo' : match[2] ? 'spacing' : 'punctuation';
      add(kind, match.index!, match.index! + value.length, value);
      if (limited && issues.length >= maxDocumentIssues) break;
    }
  }
  return { issues, writingStart, local: [...local.values()], limited };
}

/** Only the host resolves workspace resources. Cancelled scans never start another batch. */
export async function checkDocument(text: string, writing: boolean,
  exists: (ref: DocumentReference) => Promise<boolean | undefined>,
  { scan, signal }: { scan?: DocumentScanner; signal?: AbortSignal } = {}) {
  signal?.throwIfAborted();
  const result = scan ? await scan(text, writing, signal) : scanDocument(text, writing);
  signal?.throwIfAborted();
  const issues = result.issues.slice(0, result.writingStart);
  let limited = result.limited;
  for (let start = 0; start < result.local.length; start += 8) {
    if (issues.length >= maxDocumentIssues) { limited = true; break; }
    const groups = result.local.slice(start, start + 8);
    const results = await Promise.all(groups.map(group => exists(group[0]).catch(() => undefined)));
    signal?.throwIfAborted();
    results.forEach((found, index) => {
      if (found === undefined) limited = true;
      else if (!found) for (const ref of groups[index]) {
        if (issues.length >= maxDocumentIssues) { limited = true; break; }
        issues.push({ kind: ref.image ? 'missingImage' : 'missingLink', from: ref.from, to: ref.to, detail: ref.target.slice(0, 140) });
      }
    });
  }
  issues.push(...result.issues.slice(result.writingStart));
  if (limited || issues.length > maxDocumentIssues) {
    issues.splice(maxDocumentIssues - 1, issues.length, { kind: 'partial', from: 0, to: 0, detail: '' });
  }
  return issues;
}
