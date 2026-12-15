import { ChangeSet, type Text } from '@codemirror/state';
import { DocInput } from '@codemirror/language';
import { TreeFragment, type Tree } from '@lezer/common';
import { markdownLanguage } from '@codemirror/lang-markdown';
import type { MarkdownParser } from '@lezer/markdown';
import { getInlineMarkdownExtensions } from './helpers/inlineMarkdownParser';
import { createMarkdownTreeEncoder, reuseMarkdownTreeGroups } from './editor/markdownTreeTransfer';
import { encodeBlockPayload, type MarkdownParseRequest, type MarkdownParseResponse } from './editor/markdownParseProtocol';
import { independentMarkdownContext, prepareMarkdownDocumentContext } from './markdownDocumentContext';
import { projectMarkdownDocumentContext } from './markdownContextProjection';
import type { MarkdownSourceContext } from './editor/markdownSourceContext';
import { encodeMarkdownLanguageHosts, mapUnchangedLanguageHosts } from './editor/markdownLanguageHosts';
import { repeatedMarkdownSections } from './editor/repeatedMarkdownSections';
import { parseIndependentBlocks, reparseIsolatedParagraph, withParagraphLayouts } from './editor/markdownParagraphLayouts';
import { rememberDocumentTextProjection } from './application/documentTextProjection';
import { markdownText } from './adapters/markdownText';
import { decodeOpeningText, repeatedTextCandidate } from '../../src/foundation/repeatedText';

// Bootstrap the existing shared grammar exactly as the editing surface does.
// Node IDs are verified on receipt; palette props remain surface-owned.
const grammars = [false, true].map(enabled => withParagraphLayouts((markdownLanguage.parser as MarkdownParser).configure([
  ...getInlineMarkdownExtensions(enabled), { remove: ['Emoji'] }
])));
let latexDelimiters = false;
let markdownStructureGrammar = grammars[0]!;
const markdownStructureGrammarIdentity = markdownStructureGrammar.nodeSet.types.map(type => type.name).join('\0');

let doc: Text | undefined, revision = 0;
let completed: Tree | undefined;
let sourceContext: MarkdownSourceContext | undefined;
let independentHosts: Float64Array | undefined;
let fragments: readonly TreeFragment[] = [];
const encoder = createMarkdownTreeEncoder();

self.onmessage = ({ data: request }: MessageEvent<MarkdownParseRequest>) => {
  try {
    let update: ChangeSet | undefined;
    let initialText: string | undefined;
    // Independent blocks already supply all initial facts from the string.
    // Build the worker's editable Text while the receiver unpacks syntax.
    function currentDocument(): Text {
      if (!doc) {
        if (initialText === undefined) throw new Error('Markdown parser needs its initial document');
        doc = markdownText(initialText);
        rememberDocumentTextProjection(doc, initialText);
      }
      return doc;
    }
    let independent: (ReturnType<typeof prepareMarkdownDocumentContext> & { languageHosts: Float64Array }) | undefined;
    if (!Number.isSafeInteger(request.id) || request.id <= revision || request.base !== revision) throw new Error('Markdown parser revision mismatch');
    if (!Number.isSafeInteger(request.tabSize) || request.tabSize <= 0 || typeof request.blocks !== 'boolean') throw new Error('Invalid Markdown context request');
    if (request.latexDelimiters !== undefined && typeof request.latexDelimiters !== 'boolean') throw new Error('Invalid math syntax preference');
    const nextLatexDelimiters = request.latexDelimiters === true;
    if (doc && nextLatexDelimiters !== latexDelimiters) throw new Error('Math syntax changed without a fresh parser');
    latexDelimiters = nextLatexDelimiters;
    markdownStructureGrammar = grammars[Number(latexDelimiters)]!;
    if (request.text !== undefined || request.binary !== undefined) {
      // A validated nonzero base can also carry a dense replacement.
      // Discard all old parse spans but preserve the revision and tree codec.
      if (doc && request.binary !== undefined) throw new Error('Unexpected binary parser reset');
      sourceContext = undefined;
      const text = initialText = request.text ?? decodeOpeningText(request.binary, request.textLength);
      doc = undefined;
      completed = undefined;
      // Prefer exact periodic fragments for repeated books. For dense reports
      // avoid building an index of irregular sections unless layout reuse fails.
      if (!repeatedTextCandidate(text) && (text.length >= 4_194_304 || currentDocument().lines >= 8000)) {
        const collector = request.blocks
          ? independentMarkdownContext(markdownStructureGrammar.nodeSet.types.find(type => type.isTop)!, request.tabSize, latexDelimiters)
          : undefined;
        completed = parseIndependentBlocks(markdownStructureGrammar, text, collector?.visit);
        if (completed) independent = collector?.result();
      }
      fragments = completed ? [] : repeatedMarkdownSections(markdownStructureGrammar, currentDocument(), text);
    } else {
      if (!doc) throw new Error('Markdown parser needs its initial document');
      const changes = ChangeSet.fromJSON(request.changes), ranges: Array<{ fromA: number; toA: number; fromB: number; toB: number }> = [];
      update = changes;
      changes.iterChangedRanges((fromA, toA, fromB, toB) => ranges.push({ fromA, toA, fromB, toB }));
      if (!changes.empty) {
        const before = doc;
        doc = changes.apply(before);
        completed = completed && before.lines >= 8000 && ranges.length === 1
          ? reparseIsolatedParagraph(markdownStructureGrammar, completed, before, doc, ranges[0]!) : undefined;
        fragments = completed ? [] : TreeFragment.applyChanges(fragments, ranges);
      }
    }
    if (!completed) {
      // This dedicated worker owns one in-flight revision. Main-thread parsing
      // still has a time budget; yielding here only adds nested timer delays.
      // Disposal and timeout terminate it externally; the owner still validates
      // the exact revision before publication and queues intervening edits.
      completed = reuseMarkdownTreeGroups(markdownStructureGrammar.parse(new DocInput(currentDocument()), fragments), sourceContext?.tree);
    }
    const tree = completed;
    if (tree.length !== (initialText?.length ?? currentDocument().length) || tree.type.name !== 'Document') throw new Error('Markdown parser produced incomplete structure');
    fragments = TreeFragment.addTree(tree, fragments); revision = request.id;
    const projected = sourceContext && update && projectMarkdownDocumentContext(sourceContext, currentDocument(), tree, request.tabSize, update);
    const prepared = projected ? undefined : independent ?? prepareMarkdownDocumentContext(currentDocument(), tree, request.tabSize, undefined, latexDelimiters);
    const encoded = encoder.encode(tree);
    // Independent layouts bypass the ordinary per-branch host cache. Keep
    // their compact index across proven prose edits, never across a reparse.
    independentHosts = independent?.languageHosts ?? (projected && update && independentHosts
      ? mapUnchangedLanguageHosts(independentHosts, update) : undefined);
    const languageHosts = independentHosts?.slice() ?? (prepared?.proseOnly ? new Float64Array(0) : encodeMarkdownLanguageHosts(tree));
    self.postMessage({ id: request.id, kind: 'syntax', grammar: markdownStructureGrammarIdentity, length: tree.length,
      tree: encoded.value, languageHosts, tabSize: request.tabSize, ...(projected ? { projectedFrom: request.base }
        : { footnotes: prepared!.footnotes, code: prepared!.code }) } satisfies MarkdownParseResponse,
      { transfer: [...encoded.transfers, languageHosts.buffer] });
    let blocks = projected?.blocks;
    if (request.blocks) {
      blocks ??= (prepared ?? prepareMarkdownDocumentContext(currentDocument(), tree, request.tabSize, projected, latexDelimiters)).blocks();
      const value = projected?.blocks ? undefined : encodeBlockPayload(blocks);
      const transfer: Transferable[] = [];
      if (value?.literals instanceof Uint32Array) transfer.push(value.literals.buffer);
      if (value?.blocks instanceof Uint32Array) transfer.push(value.blocks.buffer);
      self.postMessage({ id: request.id, kind: 'blocks', tabSize: request.tabSize,
        ...(value ? { value } : { projectedFrom: request.base }) } satisfies MarkdownParseResponse,
        { transfer });
    }
    // Both initial packets can leave before building the worker's editable
    // Text. The next change cannot run until this synchronous handler returns.
    sourceContext = projected ?? { doc: currentDocument(), tree, tabSize: request.tabSize,
      footnotes: prepared!.footnotes, code: prepared!.code };
    sourceContext.blocks = blocks;
  } catch (error) {
    independentHosts = undefined;
    sourceContext = undefined;
    encoder.clear();
    self.postMessage({ id: request.id, error: error instanceof Error ? error.message : String(error) } satisfies MarkdownParseResponse);
  }
};
