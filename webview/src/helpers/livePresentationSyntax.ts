import { IterMode, type SyntaxNode, type Tree } from '@lezer/common';
import type { ChangeDesc, EditorState, Text } from '@codemirror/state';
import { isMathFenceLanguage } from '../../../src/shared/mathFence';
import { isGraphBlockLanguage } from '../editor/documentBlocks';
import { getFencedCodeInfo, isUnindentedTopLevelFence } from './markdownSyntax';
import { markdownStructureIdentity } from '../editor/markdownStructure';

// A leaf paragraph may still contain raw TeX, HTML, footnotes or table
// delimiters. Cache this negative proof on immutable text chunks, so an edit
// rechecks only the changed branches. Colors and raw URLs are line-local.
const independentText = new WeakMap<Text, boolean>();
function isLineLocalText(text: Text): boolean {
  const known = independentText.get(text);
  if (known !== undefined) return known;
  const local = text.children ? text.children.every(isLineLocalText) : !/[$<>\[\]\\|]/.test(text.sliceString(0));
  independentText.set(text, local);
  return local;
}

/** A source-only fence decorates physical rows independently. Preview widgets,
 * lists, quotes and indent-sensitive containers still own their whole block. */
export function isLineLocalFence(state: EditorState, node: SyntaxNode): boolean {
  if (!isUnindentedTopLevelFence(state, node)) return false;
  const info = getFencedCodeInfo(state, node);
  return !isMathFenceLanguage(info) && !isGraphBlockLanguage(state, info);
}

export function isLineLocalPresentation(state: EditorState, node: SyntaxNode): boolean {
  const doc = state.doc;
  if (node.name === 'FencedCode') return isLineLocalFence(state, node);
  return node.name === 'Paragraph' && node.parent?.name === 'Document' && !node.firstChild
    && doc.lineAt(node.from).number !== doc.lineAt(node.to).number
    && isLineLocalText(doc.slice(node.from, node.to));
}

/** Compare trees for the same immutable Markdown text. Embedded language parsing
 * does not change Live's Markdown presentation. False also means inconclusive. */
export function hasSameLiveMarkdownSyntax(left: Tree, right: Tree): boolean {
  if (markdownStructureIdentity(left) === markdownStructureIdentity(right)) return true;
  if (left.length !== right.length) return false;
  const first = left.cursor(IterMode.IgnoreMounts), second = right.cursor(IterMode.IgnoreMounts);
  // A cold completeness check must not become another unbounded input scan.
  for (let nodes = 0; nodes < 131_072; nodes++) {
    if (first.type !== second.type || first.from !== second.from || first.to !== second.to) return false;
    // Incremental parsing preserves immutable outer subtrees even when a
    // mounted language republishes its parent. Matching node identity and
    // bounds already prove every descendant, without flattening it again.
    const enter = !first.tree || first.tree !== second.tree;
    const moreFirst = first.next(enter), moreSecond = second.next(enter);
    if (!moreFirst || !moreSecond) return moreFirst === moreSecond;
  }
  return false;
}

/** Certify the unchanged outer Markdown when a language mounted inside code is
 * still parsing. A same-length partial tree is insufficient: every node outside
 * the edited source block must match at its mapped position. */
export function hasSameLiveMarkdownOutsideBlock(left: Tree, right: Tree, changes: ChangeDesc,
  before: { from: number; to: number }, after: { from: number; to: number }): boolean {
  if (changes.newLength !== right.length || changes.length !== left.length) return false;
  const mode = IterMode.IgnoreMounts | IterMode.IncludeAnonymous;
  const first = left.cursor(mode), second = right.cursor(mode);
  const advance = (cursor: typeof first, scope: { from: number; to: number }, enter: boolean) => {
    while (cursor.next(enter)) {
      if (cursor.from >= scope.from && cursor.to <= scope.to) { enter = false; continue; }
      return true;
    }
    return false;
  };
  let enter = true;
  for (let nodes = 0; nodes < 131_072; nodes++) {
    let moreFirst = advance(first, before, enter), moreSecond = advance(second, after, enter);
    // Shared balancing groups prove whole runs of unchanged blocks. When
    // grouping differs, compare the original named nodes in document order.
    while (moreFirst || moreSecond) {
      const groupA = moreFirst && first.type.isAnonymous, groupB = moreSecond && second.type.isAnonymous;
      if (!groupA && !groupB || groupA && groupB && first.tree && first.tree === second.tree) break;
      if (groupA) moreFirst = advance(first, before, true);
      if (groupB) moreSecond = advance(second, after, true);
    }
    if (!moreFirst || !moreSecond) return moreFirst === moreSecond;
    // An enclosing list/quote owns text inserted at the paragraph's boundary.
    // Unrelated siblings instead keep their outside-edge association.
    const ancestor = first.from <= before.from && first.to >= before.to;
    if (ancestor !== (second.from <= after.from && second.to >= after.to)
      || first.type !== second.type || changes.mapPos(first.from, ancestor ? -1 : 1) !== second.from
      || changes.mapPos(first.to, ancestor ? 1 : -1) !== second.to) return false;
    // A shared tree outside the edit maps by one constant displacement. Do not
    // skip a tree that spans another change, even if its endpoints still match.
    enter = !first.tree || first.tree !== second.tree || !!changes.touchesRange(first.from, first.to);
  }
  return false;
}
