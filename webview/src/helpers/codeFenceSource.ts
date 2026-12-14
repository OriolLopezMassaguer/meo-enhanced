import type { EditorState, Text } from '@codemirror/state';
import { IterMode, type Tree } from '@lezer/common';
import type { MarkdownCodeFence } from '../../../src/foundation/markdownDocumentContext';
import { markdownStructureIdentity } from '../editor/markdownStructure';
import { currentSyntaxTree, getFencedCodeLines, getFencedCodeInfo, markdownBlockLeaf, withMarkdownSyntaxSnapshot, visitMarkdownBlocks } from './markdownSyntax';
import { getLiveBlockIndent } from './blockIndent';

const cache = new WeakMap<Text, { tree: Tree; tabSize: number; fences: readonly MarkdownCodeFence[] }>();

export function adoptCodeFenceSource(doc: Text, tree: Tree, tabSize: number, fences: readonly MarkdownCodeFence[]): void {
  cache.set(doc, { tree: markdownStructureIdentity(tree), tabSize, fences });
}

/** Read one published outer structure; never advance an embedded parser. The
 * worker seeds this index before publishing large-document syntax to the UI. */
export function readCodeFenceSource(state: EditorState, tree = currentSyntaxTree(state)): readonly MarkdownCodeFence[] {
  const cached = cache.get(state.doc);
  if (cached?.tree === markdownStructureIdentity(tree) && cached.tabSize === state.tabSize) return cached.fences;
  const fences = discoverCodeFences(state, tree);
  adoptCodeFenceSource(state.doc, tree, state.tabSize, fences);
  return fences;
}

function discoverCodeFences(state: EditorState, tree: Tree): MarkdownCodeFence[] {
  const fences: MarkdownCodeFence[] = [];
  // Indentation and footnote readers must see this same completed structure.
  withMarkdownSyntaxSnapshot(state, tree, () => visitMarkdownBlocks(state, tree, 'blocks', {
    mode: IterMode.IgnoreMounts,
    enter(node) {
      if (node.name !== 'FencedCode') return markdownBlockLeaf(node.name) ? false : undefined;
      const lines = getFencedCodeLines(state, node.node);
      if (!lines) return false;
      const { opening, last, first, final } = lines;
      fences.push({
        anchor: node.from, start: opening.from, end: last.to, endLineFrom: last.from,
        indentColumns: getLiveBlockIndent(state, node.from, node.node, opening), language: getFencedCodeInfo(state, node) || '',
        contentFrom: first.from, contentTo: final.to, contentStartLine: first.number,
        lineCount: final.number - first.number + 1
      });
      return false;
    }
  }));
  return fences;
}
