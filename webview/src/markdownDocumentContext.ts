import { EditorState, Text } from '@codemirror/state';
import { Tree, type Parser } from '@lezer/common';
import { markdownLanguageHostRanges } from './editor/markdownLanguageHosts';
import type { MarkdownCodeFence, MarkdownContextPart, MarkdownPresentationContext, ParsedFootnotes } from '../../src/foundation/markdownDocumentContext';
import { adoptFootnoteContext, parseFootnotes } from './helpers/footnotes';
import { adoptLiveBlockContext, prepareLiveBlockContext } from './helpers/liveRenderedBlocks';
import { indexWorkerMarkdownBlocks, withMarkdownSyntaxSnapshot } from './helpers/markdownSyntax';
import { adoptDetailsBlockContext, extractDetailsBlocks } from './helpers/markdownSyntax';
import { adoptDocumentMathRanges, collectDocumentMathRanges } from './helpers/displayMathBlocks';
import { adoptMarkdownLiteralRanges, collectMarkdownLiteralRanges } from './helpers/markdownLiteralRanges';
import { adoptCodeFenceSource, readCodeFenceSource } from './helpers/codeFenceSource';
import { collectHtmlDocumentStyles, adoptHtmlDocumentStyles } from './helpers/htmlDocumentStyles';
import { latexDelimitersFacet } from './editor/mathSyntaxPreference';
import { readDocumentTextProjection } from './application/documentTextProjection';

const proseNodes = new Set([
  'Document', 'Paragraph', 'Emphasis', 'StrongEmphasis', 'EmphasisMark',
  'Strikethrough', 'StrikethroughMark', 'Highlight', 'HighlightMark', 'HardBreak',
  'ATXHeading1', 'ATXHeading2', 'ATXHeading3', 'ATXHeading4', 'ATXHeading5', 'ATXHeading6', 'HeaderMark',
  'BulletList', 'OrderedList', 'ListItem', 'ListMark', 'Blockquote', 'QuoteMark'
]);

/** Only the completed outer grammar can prove the absence of literal and
 * embedded-language nodes. Fallback tables, notes and math also read source. */
function isProseOnly(doc: Text, tree: Tree): boolean {
  if (/[|$\\]|\[\^/.test(readDocumentTextProjection(doc))) return false;
  const cursor = tree.cursor();
  do { if (!proseNodes.has(cursor.name)) return false; } while (cursor.next());
  return true;
}

/** A read-only worker context uses the completed outer tree. No View, history,
 * mounted language or DOM is constructed, and no EditorState crosses the wire. */
export function prepareMarkdownDocumentContext(doc: Text, tree: Tree, tabSize: number,
  known?: { footnotes: ParsedFootnotes; code: readonly MarkdownCodeFence[] }, latexDelimiters = false) {
  if (!known && isProseOnly(doc, tree)) {
    const footnotes: ParsedFootnotes = { references: [], definitions: [], numberByLabel: new Map(), referencesByContainerKey: new Map() };
    return { proseOnly: true, footnotes, code: [],
      blocks: () => ({ blocks: [], literals: [], math: [], details: [], htmlStyles: '' }) };
  }
  const state = EditorState.create({ doc, extensions: [EditorState.tabSize.of(tabSize), latexDelimitersFacet.of(latexDelimiters)] });
  if (doc.lines >= 8000) indexWorkerMarkdownBlocks(state, tree, readDocumentTextProjection(doc));
  if (known) {
    adoptFootnoteContext(doc, tree, tabSize, known.footnotes, null);
    adoptCodeFenceSource(doc, tree, tabSize, known.code);
  }
  const primary = withMarkdownSyntaxSnapshot(state, tree, () => ({ footnotes: parseFootnotes(state), code: readCodeFenceSource(state, tree) }));
  return {
    proseOnly: false,
    ...primary,
    blocks: () => withMarkdownSyntaxSnapshot(state, tree, () => ({ blocks: prepareLiveBlockContext(state, tree),
      literals: [...collectMarkdownLiteralRanges(state, tree)], math: collectDocumentMathRanges(state, tree),
      details: /<details\b/i.test(readDocumentTextProjection(doc)) ? extractDetailsBlocks(state, tree) : [],
      htmlStyles: /<(?:style|link)\b/i.test(readDocumentTextProjection(doc))
        ? collectHtmlDocumentStyles(doc, tree) : '' }))
  };
}

/** Only used while parsing independent root blocks. Discover each shape
 * through the normal readers, then translate local offsets and line numbers.
 * Discard the entire projection if any fact depends on surrounding text. */
export function independentMarkdownContext(root: Tree['type'], tabSize: number, latex: boolean) {
  const facts: Required<MarkdownPresentationContext> = { blocks: [], literals: [], math: [], details: [], htmlStyles: '' };
  const code: MarkdownCodeFence[] = [];
  const footnotes: ParsedFootnotes = { references: [], definitions: [], numberByLabel: new Map(), referencesByContainerKey: new Map() };
  const hosts: number[] = [];
  // Inline code and URLs can outnumber root blocks several times over.
  // Keep only the sample and its origin until syntax has left the worker.
  const literalLayouts: MarkdownPresentationContext['literals'][] = [], origins: number[] = [];
  function blocks() {
    for (let i = 0; i < origins.length; i++) {
      const offset = origins[i]!;
      for (const range of literalLayouts[i]!) facts.literals.push({ from: range.from + offset, to: range.to + offset });
    }
    literalLayouts.length = origins.length = 0;
    return facts;
  }
  const cache = new WeakMap<Tree, { lines: number; code: readonly MarkdownCodeFence[]; facts: MarkdownPresentationContext;
    hosts: ReturnType<typeof markdownLanguageHostRanges> }>();
  let lines = 0, supported = true;
  function visit(sample: Tree, text: string, offset: number) {
    if (!supported) return;
    let layout = cache.get(sample);
    if (!layout) {
      const doc = Text.of(text.split('\n'));
      const local = prepareMarkdownDocumentContext(doc, new Tree(root, [sample], [0], text.length), tabSize, undefined, latex);
      const value = local.blocks();
      if (local.footnotes.references.length || local.footnotes.definitions.length || value.details.length || value.htmlStyles
        || value.blocks.some(item => item.htmlFrom !== undefined)
        || value.literals.some(range => range.script || range.htmlCode)
        || value.math.some(range => range.from !== 0 || range.to !== text.length || range.fenceSource
          || !text.startsWith('$$\n') || range.content !== text.slice(3, -3) || range.raw !== text)) {
        supported = false;
        return;
      }
      cache.set(sample, layout = { lines: doc.lines, code: local.code, facts: value, hosts: markdownLanguageHostRanges(sample) });
    }
    for (const range of layout.hosts) hosts.push(offset + range.from, offset + range.to);
    if (layout.facts.literals.length) {
      literalLayouts.push(layout.facts.literals);
      origins.push(offset);
    }
    for (const range of layout.facts.math) facts.math.push({ ...range, from: offset, to: offset + text.length,
      raw: text, content: text.slice(3, -3) });
    for (const { block } of layout.facts.blocks) {
      const hidden = block.lineNumberHiddenFrom <= block.lineNumberHiddenTo ? lines : 0;
      facts.blocks.push({ block: { ...block, startLine: block.startLine + lines, endLine: block.endLine + lines,
        delimiterLine: block.delimiterLine === null ? null : block.delimiterLine + lines,
        lineNumberHiddenFrom: block.lineNumberHiddenFrom + hidden, lineNumberHiddenTo: block.lineNumberHiddenTo + hidden },
        htmlFrom: undefined });
    }
    for (const fence of layout.code) code.push({ ...fence, anchor: fence.anchor + offset, start: fence.start + offset,
      end: fence.end + offset, endLineFrom: fence.endLineFrom + offset, contentFrom: fence.contentFrom + offset,
      contentTo: fence.contentTo + offset, contentStartLine: fence.contentStartLine + lines });
    lines += layout.lines + 1;
  }
  return { visit, result: () => supported ? { proseOnly: false, code, footnotes, blocks,
    languageHosts: new Float64Array(hosts) } : undefined };
}

/** Revision/grammar validation belongs to the worker owner. These source caches
 * are independent of selection, folding and HTML editing, which stay surface-owned. */
export function adoptMarkdownDocumentContext(doc: Text, tree: Tree, tabSize: number,
  part: MarkdownContextPart, parser: Parser, latexDelimiters = false): void {
  if (part.kind === 'footnotes') adoptFootnoteContext(doc, tree, tabSize, part.value, parser);
  else if (part.kind === 'code') adoptCodeFenceSource(doc, tree, tabSize, part.value);
  else {
    adoptLiveBlockContext(doc, tree, tabSize, part.value.blocks);
    adoptMarkdownLiteralRanges(tree, part.value.literals);
    adoptDocumentMathRanges(doc, tree, tabSize, part.value.math, latexDelimiters);
    adoptDetailsBlockContext(doc, tree, tabSize, part.value.details);
    adoptHtmlDocumentStyles(doc, tree, part.value.htmlStyles ?? '');
  }
}
