import MarkdownIt from 'markdown-it';
import { repeatedTextRun } from '../foundation/repeatedText';
import { normalizeMarkdownInput } from './sourceMappedMarkdown';

// Only block types and source ranges participate in this index. The default
// inline phase would parse every paragraph again for each preprocessing pass.
const structureParser = new MarkdownIt().disable('inline');
structureParser.core.ruler.at('normalize', normalizeMarkdownInput);
// Keep the same parser state, reference environment and nesting for the
// entire scan. Once a root is closed no later list can change its tokens.
// Drain only complete roots, before starting the next non-silent block.
structureParser.block.ruler.before('table', 'meo-inspect-complete-roots', (state, _line, _end, silent) => {
  if (!silent && state.level === 0 && state.tokens.length >= 2048 && state.env.inspectRootToken) {
    for (const node of state.tokens) state.env.inspectRootToken(node, 0);
    state.tokens.length = 0;
  }
  return false;
});

export type MarkdownCodeLineInspection = {
  readonly codeLines: ReadonlySet<number>;
  canInsertInlineHtmlAt(line: number, column: number, end: number, html: string): boolean;
};

/** Code is opaque to table/list normalization and footnote substitution, including
 * fences and indented code inside lists and quotes. Line indexes are zero based. */
export function collectMarkdownCodeLines(markdownText: string, onFenceInfo?: (info: string) => void): Set<number> {
  return scanCodeLines(markdownText, onFenceInfo);
}

/** A balanced, single-line inline tag cannot change block boundaries when
 * inserted after existing paragraph/heading content. Container prefixes and
 * link definitions are not content; use the parser's actual inline source. */
export function inspectMarkdownCodeLines(markdownText: string,
  sourceLines: readonly string[] = markdownText.split(/\r?\n/)) {
  const inlineStarts = new Map<number, number>();
  const tableRows = new Set<number>();
  const roots: number[] = [];
  const codeLines = scanCodeLines(markdownText, undefined, (node, offset) => {
    if (!node.map) return;
    const from = node.map[0] + offset, to = node.map[1] + offset;
    if (node.level === 0) roots.push(from, to);
    if (node.type === 'tr_open') {
      for (let line = from; line < to; line++) tableRows.add(line);
    }
    // Only a possible footnote substitution needs an inline-content proof.
    if (node.type !== 'inline' || !node.content.includes('[^')) return;
    const contentLines = node.content.split('\n');
    for (let index = 0; index < contentLines.length && from + index < to; index++) {
      const line = from + index;
      const content = contentLines[index]!;
      if (!content.trim()) continue;
      const start = sourceLines[line]?.indexOf(content) ?? -1;
      if (start >= 0) inlineStarts.set(line, start);
    }
  });
  const inspection = createCodeLineInspection(sourceLines, codeLines, inlineStarts, tableRows);
  return { ...inspection,
    /** Reuse only independent whole-root removals. A retained blank before each
     * cut and unindented content after it prevent list/code continuation joins.
     * Ambiguous boundaries retain the caller's fresh-parse fallback. */
    withoutLines(removed: ReadonlySet<number>, markers?: ReadonlyMap<number, string>): MarkdownCodeLineInspection | null {
      // Generated isolated comments occupy removed roots without introducing
      // code or joining the retained neighbors. Other replacements reparse.
      if (markers) for (const [line, marker] of markers) {
        if (!removed.has(line) || !/^<!--[-\w: ]*-->$/.test(marker)) return null;
      }
      if (removed.size === 0) return inspection;
      const cuts: [number, number][] = [];
      for (const line of [...removed].sort((a, b) => a - b)) {
        if (!Number.isInteger(line) || line < 0 || line >= sourceLines.length) continue;
        const previous = cuts.at(-1);
        if (previous && previous[1] === line) { previous[1]++; continue; }
        if (line > 0 && sourceLines[line - 1]!.trim()) return null;
        cuts.push([line, line + 1]);
      }
      let root = 0;
      for (const [from, to] of cuts) {
        while (root < roots.length && roots[root + 1]! <= from) root += 2;
        while (root < roots.length && roots[root]! < to) {
          if (roots[root]! < from || roots[root + 1]! > to) return null;
          root += 2;
        }
      }
      // Cuts are ordered. Only their first retained, nonblank successors
      // need an indentation check, even when several cuts share one successor.
      let following = 0;
      for (const [, to] of cuts) {
        following = Math.max(following, to);
        while (following < sourceLines.length && (removed.has(following) || !sourceLines[following]!.trim())) following++;
        if (following < sourceLines.length && /^[ \t]/.test(sourceLines[following]!)) return null;
      }
      // Preserve the original text for inline proofs. Record the new one-based
      // row once per kept line (zero means removed), then remap only actual
      // code, table and reference entries instead of probing every set per row.
      const lines: string[] = [], positions = new Uint32Array(sourceLines.length);
      let cursor = 0;
      for (const [from, to] of cuts) {
        for (; cursor < from; cursor++) positions[cursor] = lines.push(sourceLines[cursor]!);
        if (markers) for (let line = from; line < to; line++) {
          const marker = markers.get(line);
          if (marker !== undefined) lines.push('', marker, '');
        }
        cursor = to;
      }
      for (; cursor < sourceLines.length; cursor++) positions[cursor] = lines.push(sourceLines[cursor]!);
      const mappedCode = new Set<number>(), mappedInline = new Map<number, number>(), mappedRows = new Set<number>();
      for (const line of codeLines) if (positions[line]) mappedCode.add(positions[line]! - 1);
      for (const [line, start] of inlineStarts) if (positions[line]) mappedInline.set(positions[line]! - 1, start);
      for (const line of tableRows) if (positions[line]) mappedRows.add(positions[line]! - 1);
      return createCodeLineInspection(lines, mappedCode, mappedInline, mappedRows);
    }
  };
}

function createCodeLineInspection(sourceLines: readonly string[], codeLines: ReadonlySet<number>,
  inlineStarts: ReadonlyMap<number, number>, tableRows: ReadonlySet<number>): MarkdownCodeLineInspection {
  return {
    codeLines,
    canInsertInlineHtmlAt(line: number, column: number, end: number, html: string) {
      // Removing a label's pipe can also turn a previously invalid table
      // header into a table. Keep fresh parsing in either direction.
      if (/[|\r\n]/.test(sourceLines[line]?.slice(column, end) ?? '') || /[|\r\n]/.test(html)) return false;
      // Table cells have no node.map. The enclosing row does. A balanced tag
      // preserves that row only if the replaced label contains no pipe and
      // the inserted tag introduces neither a pipe nor a line boundary.
      if (tableRows.has(line)) return true;
      const start = inlineStarts.get(line);
      // A duplicate definition can survive extraction as its own paragraph.
      // A balanced reference followed by a colon remains inline. Require the
      // actual inline token (a link definition has none) and isolated lines.
      if (start === 0 && column === 0 && sourceLines[line]?.[end] === ':'
        && !sourceLines[line - 1]?.trim() && !sourceLines[line + 1]?.trim()
        && html.startsWith('<sup class="footnote-ref">') && html.endsWith('</sup>')) return true;
      return start !== undefined && column >= start && !!sourceLines[line]?.slice(start, column).trim();
    }
  };
}

type BlockToken = ReturnType<MarkdownIt['parse']>[number];

// Only the structural inspection is local. Keep a complete repeated section
// and the start of the next one in the parse, proving that both boundaries
// are top-level ATX headings (never text inside a fence or container).
// The renderer still resolves links, footnotes and IDs across the full book.
function repeatedBlockScan(text: string) {
  const run = repeatedTextRun(text);
  if (!run || run.count < 4 || text.includes('\r')) return;
  const { start, period, count } = run;
  const boundary = text.indexOf('\n\n#', start);
  if (boundary < 0 || boundary + 2 >= start + period) return;
  const from = boundary + 2;
  const lineCount = (part: string) => part.split('\n').length - 1;
  const first = lineCount(text.slice(0, from)), stride = lineCount(text.slice(from, from + period));
  const tokens = structureParser.parse(text.slice(0, from + period) + text.slice(from + (count - 1) * period), {});
  const heading = (line: number) => tokens.findIndex(node => node.map?.[0] === line && node.level === 0
    && node.type === 'heading_open' && node.markup.startsWith('#'));
  const begin = heading(first), end = heading(first + stride);
  if (begin < 0 || end <= begin) return;
  return (emit: (node: BlockToken, offset: number) => void) => {
    for (let i = 0; i < begin; i++) emit(tokens[i]!, 0);
    for (let copy = 0; copy < count - 1; copy++) {
      for (let i = begin; i < end; i++) emit(tokens[i]!, copy * stride);
    }
    for (let i = end; i < tokens.length; i++) emit(tokens[i]!, (count - 2) * stride);
  };
}

function scanCodeLines(markdownText: string, onFenceInfo?: (info: string) => void,
  onToken?: (node: BlockToken, offset: number) => void): Set<number> {
  const lines = new Set<number>();
  const emit = (node: BlockToken, offset: number) => {
    onToken?.(node, offset);
    if ((node.type !== 'fence' && node.type !== 'code_block') || !node.map) return;
    if (node.type === 'fence') onFenceInfo?.(node.info);
    // Live accepts standalone indented tables. Preserve that extension while
    // keeping actual code payloads (including table-looking fenced code) opaque.
    if (node.type === 'code_block') {
      const rows = node.content.trim().split('\n');
      if (rows.length >= 2 && rows[0].includes('|')
        && /^\|?\s*:?-{3,}:?\s*(?:\|\s*:?-{3,}:?\s*)*\|?$/.test(rows[1])
        && rows.slice(2).every(row => row.includes('|'))) return;
    }
    for (let index = node.map[0]; index < node.map[1]; index += 1) lines.add(index + offset);
  };
  const replay = repeatedBlockScan(markdownText);
  if (replay) replay(emit);
  else for (const node of structureParser.parse(markdownText, { inspectRootToken: emit })) emit(node, 0);
  return lines;
}
