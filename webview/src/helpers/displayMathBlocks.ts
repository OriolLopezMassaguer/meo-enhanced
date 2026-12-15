import { readDocumentTextProjection } from '../application/documentTextProjection';
import { EditorState, type Text } from '@codemirror/state';
import type { Tree } from '@lezer/common';
import { parseFrontmatterCandidate } from './frontmatter';
import { isSuggestionAddress } from '../application/inputSuggestions';
import type { MathCompletionBody } from '../editor/mathCompletion';
import { isMathFenceLanguage, mathFenceBodyRange, mathFenceContent } from '../../../src/shared/mathFence';
import { getCodeBlockSourceLines, parseBlockLinePrefix } from './blockIndent';
import { collectLatexMathRanges, findFencedDisplayMathEnd } from './math';
import { collectMarkdownLiteralRanges } from './markdownLiteralRanges';
import { getFencedCodeInfo, resolvedSyntaxTree, resolvedSyntaxTreeAt, parseOwnedMarkdownSpan, visitMarkdownBlocks } from './markdownSyntax';
import { markdownStructureIdentity } from '../editor/markdownStructure';
import type { MarkdownLiteralRange, MarkdownMathRange } from '../../../src/foundation/markdownDocumentContext';
import { indexOrderedSourceRanges, indexSourceRanges } from './sourceRangeIndex';
import { latexDelimitersFacet } from '../editor/mathSyntaxPreference';
import { mathDelimiterLength } from './math';

export type DocumentMathRange = MarkdownMathRange;

/** Project only a previously owned, closed display span while document facts
 * are pending. Do not seed the authoritative document-range cache. */
export function boundedDisplayMathRange(state: EditorState, anchor: number, to: number): DocumentMathRange | null {
  if (anchor < 0 || to > state.doc.length || to <= anchor || to - anchor > 32_768) return null;
  const closing = state.doc.lineAt(to - 1);
  if (closing.to - anchor > 32_768 || state.doc.sliceString(to, closing.to).trim()) return null;
  const parsed = parseOwnedMarkdownSpan(state, anchor, closing.to);
  if (!parsed) return null;
  const local = EditorState.create({ doc: parsed.state.doc, extensions: [EditorState.tabSize.of(state.tabSize),
    latexDelimitersFacet.of(state.facet(latexDelimitersFacet))] });
  const range = collectDocumentMathRanges(local, parsed.tree, [], { from: 0, to: local.doc.length }).find(candidate =>
    candidate.fencedDisplay && candidate.mode === 'display' && local.doc.lineAt(candidate.from).number === 1
    && local.doc.lineAt(candidate.to - 1).number === local.doc.lines && parsed.originalPosition(candidate.to) === to);
  if (!range) return null;
  const from = parsed.originalPosition(range.from);
  return { ...range, from, to, raw: state.doc.sliceString(from, to), ...(range.fenceSource ? { fenceSource: {
    ...range.fenceSource, from: parsed.originalPosition(range.fenceSource.from),
    prefix: parsed.indentation + range.fenceSource.prefix
  } } : {}) };
}

type MathSnapshot = {
  tree: Tree; tabSize: number; latexDelimiters: boolean; bytes: number;
  ranges: readonly DocumentMathRange[];
  fenced?: readonly DocumentMathRange[];
  mathIndex?: ReturnType<typeof indexOrderedSourceRanges<DocumentMathRange>>;
  literalIndex?: ReturnType<typeof indexOrderedSourceRanges<MarkdownLiteralRange>>;
  possibleUnclosedDisplay?: boolean;
};
const fullRangeCache = new Map<EditorState['doc'], MathSnapshot>();
let fullRangeBytes = 0;
const copyRanges = (ranges: readonly DocumentMathRange[]) => ranges.map(range => ({ ...range,
  ...(range.fenceSource ? { fenceSource: { ...range.fenceSource } } : {}) }));

export function adoptDocumentMathRanges(doc: EditorState['doc'], tree: Tree, tabSize: number,
  ranges: readonly DocumentMathRange[], latexDelimiters = false): void {
  const old = fullRangeCache.get(doc);
  if (old) fullRangeBytes -= old.bytes;
  fullRangeCache.delete(doc);
  const bytes = doc.length * 2 + ranges.reduce((sum, range) => sum
    + (range.content.length + range.raw.length + (range.fenceSource?.text.length ?? 0)) * 2 + 128, 0);
  fullRangeCache.set(doc, { tree, tabSize, latexDelimiters, ranges: copyRanges(ranges), bytes }); fullRangeBytes += bytes;
  while ((fullRangeBytes > 4 * 1024 * 1024 || fullRangeCache.size > 4) && fullRangeCache.size > 1) {
    const oldest = fullRangeCache.keys().next().value!;
    fullRangeBytes -= fullRangeCache.get(oldest)!.bytes; fullRangeCache.delete(oldest);
  }
}

function cachedMathSnapshot(state: EditorState, tree: Tree): MathSnapshot | undefined {
  const cached = fullRangeCache.get(state.doc);
  if (!cached || cached.tabSize !== state.tabSize || cached.latexDelimiters !== state.facet(latexDelimitersFacet)
    || markdownStructureIdentity(cached.tree) !== markdownStructureIdentity(tree)) return;
  fullRangeCache.delete(state.doc); fullRangeCache.set(state.doc, cached);
  return cached;
}

/** Full-document readers share the accepted snapshot. The public collector
 * still returns independent copies, including nested fence source positions. */
function mathSnapshot(state: EditorState, tree: Tree): MathSnapshot {
  const cached = cachedMathSnapshot(state, tree);
  if (cached) return cached;
  collectDocumentMathRanges(state, tree);
  return fullRangeCache.get(state.doc)!;
}

export function readFencedDisplayMathRanges(state: EditorState, tree: Tree = resolvedSyntaxTree(state)): readonly Readonly<DocumentMathRange>[] {
  const snapshot = mathSnapshot(state, tree);
  return snapshot.fenced ??= snapshot.ranges.filter(range => range.fencedDisplay);
}

/** Keep enclosing formulas when a viewport starts partway through a block.
 * Build this index only for readers that need positional lookups. */
export function readMathRangesBetween(state: EditorState, from: number, to: number,
  tree: Tree = resolvedSyntaxTree(state)): readonly Readonly<DocumentMathRange>[] {
  const snapshot = mathSnapshot(state, tree);
  return (snapshot.mathIndex ??= indexOrderedSourceRanges(snapshot.ranges)).between(from, to);
}

// Both scanners return source-ordered ranges. Keep the furthest end so
// overlapping containers work as well as disjoint ones in a single pass.
function filterStartsOutside<T extends { from: number }>(items: readonly T[], containers: readonly { from: number; to: number }[]): T[] {
  let next = 0, coveredUntil = -1;
  return items.filter(item => {
    while (next < containers.length && containers[next]!.from <= item.from) {
      coveredUntil = Math.max(coveredUntil, containers[next++]!.to);
    }
    return item.from >= coveredUntil;
  });
}

/** Delimiter scanning and parsed TeX fences feed the same display component.
 * Ordinary code remains literal, and an unclosed fence stays editable source. */
export function collectDocumentMathRanges(
  state: EditorState,
  tree: Tree = resolvedSyntaxTree(state),
  excludedRanges: readonly { from: number; to: number }[] = [],
  scope?: { from: number; to: number }
): DocumentMathRange[] {
  const cacheable = !scope && excludedRanges.length === 0;
  const cached = cacheable ? cachedMathSnapshot(state, tree) : undefined;
  if (cached) return copyRanges(cached.ranges);
  const source = scope ? state.doc.sliceString(scope.from, scope.to) : readDocumentTextProjection(state.doc);
  const latexDelimiters = state.facet(latexDelimitersFacet);
  // A scoped read may be inside a fence whose opener lies outside the slice.
  if (!scope && !source.includes('$') && !source.includes('~~~') && !source.includes('```')
    && (!latexDelimiters || !/\\[([]/.test(source))) {
    if (cacheable) adoptDocumentMathRanges(state.doc, tree, state.tabSize, [], latexDelimiters);
    return [];
  }
  const literalRanges = collectMarkdownLiteralRanges(state, tree, scope);
  const baseOffset = scope?.from ?? 0;
  const scriptRanges = literalRanges.filter(range => range.script);
  const ordinary = scriptRanges.length ? literalRanges.filter(range => !range.script) : literalRanges;
  const exclusions = excludedRanges.length ? [...ordinary, ...excludedRanges] : ordinary;
  const candidates: DocumentMathRange[] = collectLatexMathRanges(source, {
    baseOffset,
    excludedRanges: scope ? exclusions.filter(range => range.to > scope.from && range.from < scope.to)
      .map(range => ({ from: Math.max(0, range.from - baseOffset), to: range.to - baseOffset })) : exclusions,
    includeEmptyDisplay: true,
    latexDelimiters
  });
  const scripts = filterStartsOutside(scriptRanges, candidates);
  const ranges = scripts.length ? filterStartsOutside(candidates, scripts) : candidates;
  // A partial span can start inside a fence whose opener is outside the slice.
  const partial = scope && (scope.from !== 0 || scope.to < state.doc.length);
  const delimiterCount = ranges.length;
  let overlapsExcluded: ReturnType<typeof indexSourceRanges> | undefined;
  if (partial || source.includes('```') || source.includes('~~~')) visitMarkdownBlocks(state, tree, 'blocks', { ...scope, enter(node) {
    if (node.name === 'Paragraph' || node.name === 'Table' || node.name === 'CodeBlock'
      || node.name.startsWith('ATXHeading') || node.name.startsWith('SetextHeading')) return false;
    if (node.name !== 'FencedCode') return;
    if (!isMathFenceLanguage(getFencedCodeInfo(state, node))) return false;
    const opening = state.doc.lineAt(node.from);
    const closing = state.doc.lineAt(Math.max(node.from, node.to - 1));
    const last = node.node.lastChild;
    if (closing.number <= opening.number || last?.name !== 'CodeMark'
      || state.doc.lineAt(last.from).number !== closing.number) return false;
    if (excludedRanges.length) {
      overlapsExcluded ??= indexSourceRanges(excludedRanges, 'overlaps');
      if (overlapsExcluded(node.from, node.to)) return false;
    }
    const lines = getCodeBlockSourceLines(state, node.node).filter(line => !line.isFence);
    const text = lines.map(line => state.doc.sliceString(line.prefixTo, line.to)).join('\n');
    const firstContent = lines.find(line => line.prefixTo < line.to);
    ranges.push({ from: node.from, to: node.to, mode: 'display', fencedDisplay: true,
      content: mathFenceContent(text, state.facet(latexDelimitersFacet)), raw: state.doc.sliceString(node.from, node.to),
      fenceSource: { text, from: lines[0]?.prefixTo ?? closing.from,
        prefix: firstContent ? state.doc.sliceString(firstContent.from, firstContent.prefixTo)
          : parseBlockLinePrefix(closing.text, state.tabSize).prefix } });
    return false;
  } });
  if (ranges.length > delimiterCount) ranges.sort((left, right) => left.from - right.from);
  if (cacheable) adoptDocumentMathRanges(state.doc, tree, state.tabSize, ranges, latexDelimiters);
  return ranges;
}

/** Source/copy boundaries belong to document lines, regardless of delimiter length. */
export function getDisplayMathSource(state: EditorState, range: DocumentMathRange) {
  const firstNumber = state.doc.lineAt(range.from).number + 1;
  const closing = state.doc.lineAt(range.to - 1);
  if (firstNumber >= closing.number) return null;
  const first = state.doc.line(firstNumber);
  const last = state.doc.line(closing.number - 1);
  const prefix = range.fenceSource?.prefix ?? parseBlockLinePrefix(closing.text, state.tabSize).prefix;
  const text = range.fenceSource?.text ?? state.doc.sliceString(first.from, last.to).split('\n')
    .map(line => line.startsWith(prefix) ? line.slice(prefix.length) : line === prefix.trimEnd() ? '' : line).join('\n');
  return { first, last, prefix, text, from: range.fenceSource?.from ?? Math.min(first.to, first.from + prefix.length) };
}

export function getDisplayMathCopySource(state: EditorState, range: DocumentMathRange) {
  const source = getDisplayMathSource(state, range);
  if (!source) return null;
  const body = range.fenceSource ? mathFenceBodyRange(source.text, state.facet(latexDelimitersFacet)) : { from: 0, to: source.text.length };
  const lines = source.text.split('\n');
  const position = (offset: number) => {
    const before = source.text.slice(0, offset).split('\n');
    const index = before.length - 1;
    const line = state.doc.line(source.first.number + index);
    // Container prefixes can differ on blank lines; map through each actual line.
    return line.to - lines[index]!.length + before[index]!.length;
  };
  return { text: source.text.slice(body.from, body.to), from: position(body.from), to: position(body.to) };
}

// Text children end at line boundaries, so neither two-character marker
// crosses a child. Edits only invalidate counts on the changed branches.
type DisplayMarkers = { dollars: number; brackets: number };
const displayMarkers = new WeakMap<Text, DisplayMarkers>();
function countDisplayMarkers(doc: Text): DisplayMarkers {
  const cached = displayMarkers.get(doc);
  if (cached) return cached;
  let dollars = 0, brackets = 0;
  if (doc.children) {
    for (const child of doc.children) {
      const counts = countDisplayMarkers(child);
      dollars += counts.dollars;
      brackets += counts.brackets;
    }
  } else {
    const text = doc.sliceString(0);
    for (let i = text.indexOf('$$'); i >= 0; i = text.indexOf('$$', i + 1)) dollars++;
    for (let i = text.indexOf('\\['); i >= 0; i = text.indexOf('\\[', i + 2)) brackets++;
  }
  const counts = { dollars, brackets };
  displayMarkers.set(doc, counts);
  return counts;
}

/** Every possible opener must be accounted for by a completed display before
 * we skip the virtual closing line. Escaped, overlapping, literal and unknown
 * markers deliberately overcount and fall back to the normal scanner. */
function possibleUnclosedDisplay(doc: Text, snapshot: MathSnapshot): boolean {
  const counts = countDisplayMarkers(doc);
  let remaining = counts.dollars + (snapshot.latexDelimiters ? counts.brackets : 0);
  if (!remaining) return false;
  for (const range of snapshot.ranges) {
    if (!range.fencedDisplay || range.fenceSource) continue;
    // A dollar display consumes two identical markers. A bracket display
    // consumes one opener and a distinct closer.
    remaining -= range.raw.startsWith('$$') ? 2 : 1;
  }
  return remaining !== 0;
}

function displayMayPrecedeCaret(doc: Text, snapshot: MathSnapshot, position: number): boolean {
  if (snapshot.possibleUnclosedDisplay !== undefined) return snapshot.possibleUnclosedDisplay;
  // A virtual closer only examines text before the caret. On first paint
  // that prefix is usually tiny. A negative answer here is position-local
  // and must not suppress completion later in the document.
  if (position <= 4096 && doc.length > 8192) {
    const prefix = doc.sliceString(0, position);
    if (!prefix.includes('$$') && !(snapshot.latexDelimiters && prefix.includes('\\['))) return false;
  }
  snapshot.possibleUnclosedDisplay = possibleUnclosedDisplay(doc, snapshot);
  return snapshot.possibleUnclosedDisplay;
}

/** Editable source bounds may include unfinished math. They are input context,
 * never a replacement for complete ranges used by rendering or export. */
export function getMathCompletionBody(state: EditorState, position: number,
  tree: Tree = resolvedSyntaxTreeAt(state, position, 10)): MathCompletionBody | null {
  if (position === 0) return null;
  const frontmatter = parseFrontmatterCandidate(state);
  if (frontmatter && position >= frontmatter.from && position <= frontmatter.to) return null;
  let node = tree.resolveInner(position, -1);
  for (let ancestor = node; ; ancestor = ancestor.parent!) {
    if (ancestor.name === 'FencedCode') {
      if (!isMathFenceLanguage(getFencedCodeInfo(state, { node: ancestor }))) return null;
      const opening = state.doc.lineAt(ancestor.from), last = ancestor.lastChild;
      const closed = last?.name === 'CodeMark' && last.from > opening.to;
      const to = closed ? state.doc.lineAt(last!.from).from : ancestor.to;
      if (position <= opening.to || (closed ? position >= to : position > to)) return null;
      return { from: opening.to + 1, to, display: true,
        prefix: parseBlockLinePrefix(state.doc.lineAt(position).text, state.tabSize).prefix };
    }
    if (!ancestor.parent) break;
  }
  const range = readMathRangesBetween(state, position, position, tree).find(range => position > range.from && position < range.to);
  if (range) {
    const source = range.fencedDisplay ? getDisplayMathSource(state, range) : null;
    return { from: source?.from ?? range.from + mathDelimiterLength(range),
      to: range.fencedDisplay ? state.doc.lineAt(range.to - 1).from : range.to - mathDelimiterLength(range),
      display: range.mode === 'display', prefix: source?.prefix ?? '' };
  }
  for (;;) {
    if (/^(?:InlineCode|CodeBlock|CodeInfo|HTMLBlock|HTMLTag|CommentBlock|ProcessingInstruction|Autolink|URL|LinkTitle|LinkLabel)$/.test(node.name)) return null;
    if (!node.parent) break; node = node.parent;
  }
  const line = state.doc.lineAt(position), before = state.sliceDoc(line.from, position);
  if (isSuggestionAddress(before)) return null;
  const snapshot = mathSnapshot(state, tree);
  const latexDelimiters = snapshot.latexDelimiters;
  const checkInline = before.includes('$') || latexDelimiters && before.includes('\\(');
  const checkDisplay = displayMayPrecedeCaret(state.doc, snapshot, position);
  if (!checkInline && !checkDisplay) return null;
  const literals = collectMarkdownLiteralRanges(state, tree);
  // A virtual closing delimiter recognizes editing context only. It is never
  // written to the document or shared with preview/export's complete syntax.
  if (checkInline) {
    if (snapshot.literalIndex?.ranges !== literals) snapshot.literalIndex = indexOrderedSourceRanges(literals);
    const local = snapshot.literalIndex.between(line.from, position + 1)
      .filter(range => !range.script).map(range => ({ from: range.from - line.from, to: range.to - line.from }));
    const inline = (latexDelimiters ? ['$', '\\)'] : ['$']).flatMap(closer =>
      collectLatexMathRanges(before + closer, { latexDelimiters, excludedRanges: local })
        .filter(range => range.to === before.length + closer.length && range.mode === 'inline')).at(-1);
    // A virtual closer must not turn a price into math. Numeric starts need an
    // explicit TeX cue or operator until the author supplies a real closing $.
    const ambiguousNumber = inline?.raw.startsWith('$') && /^[+-]?(?:\d|\.\d)/.test(inline.content)
      && !/\\(?!\$)|[_^{}=+*/<>-]/.test(inline.content.replace(/^[+-]/, ''));
    if (inline && !ambiguousNumber && (!inline.raw.startsWith('$') || !/^\d+(?:[.,]\d+)?\s+[A-Za-z]{2}/.test(inline.content))) {
      return { from: line.from + inline.from + mathDelimiterLength(inline), to: line.to, display: false, prefix: '' };
    }
  }
  // Only a display opener can match the synthetic closing line below.
  if (!checkDisplay) return null;
  const beforeHead = state.sliceDoc(0, position);
  if (!beforeHead.includes('$$') && !(latexDelimiters && beforeHead.includes('\\['))) return null;
  const prefix = parseBlockLinePrefix(line.text, state.tabSize).prefix;
  const excluded = literals.filter(range => !range.script);
  const display = (latexDelimiters ? ['$$', '\\]'] : ['$$']).flatMap(closer => {
    const closing = '\n' + prefix + closer;
    return collectLatexMathRanges(beforeHead + closing, { latexDelimiters, excludedRanges: excluded, includeEmptyDisplay: true })
      .filter(range => range.fencedDisplay && range.to === beforeHead.length + closing.length);
  }).at(-1);
  if (!display) return null;
  const opening = state.doc.lineAt(display.from);
  const end = findFencedDisplayMathEnd(readDocumentTextProjection(state.doc), opening.to + 1, state.sliceDoc(opening.from, display.from), display.raw.startsWith('\\[') ? '\\]' : '$$');
  return { from: display.from + 2, to: end.closed ? state.doc.lineAt(end.to).from : end.to, display: true, prefix };
}
