import type { EditorState, Range, Text } from '@codemirror/state';
import { Decoration, type DecorationSet, type WidgetType } from '@codemirror/view';
import { IterMode, type Tree } from '@lezer/common';
import { getLivePresentationBand, createLiveViewportPlaceholder, isLiveViewportPlaceholder, restrictLiveWidgetPresentation } from './liveViewportPresentation';
import { getLiveRenderedBlocks, type LiveRenderedBlock } from './liveRenderedBlocks';
import { isLineLocalPresentation } from './livePresentationSyntax';
import { getDetailsBlocks } from './detailsBlocks';
import { getMermaidBlockMode } from './mermaidEditing';
import { isDisplayMathEditingAt } from './displayMathEditing';
import { hasRenderedBlockPreview } from './renderedBlockPreview';
import { markdownStructureIdentity } from '../editor/markdownStructure';
import { replaceLivePresentationRanges, updateLivePresentationRanges } from '../editor/liveWidgetPositions';

type Bounds = { from: number; to: number };
type Scope = Bounds & { fromLine: number; toLine: number };
type Block = Bounds & { block: LiveRenderedBlock };
const estimatedWidgets = new WeakSet<WidgetType>();
const widgetSources = new WeakMap<WidgetType, Bounds & { doc: Text; preview: boolean }>();
const blockIndexes = new WeakMap<readonly LiveRenderedBlock[], { doc: Text; roots: Block[]; index: RangeIndex<Block> }>();
const detailsIndexes = new WeakMap<readonly object[], RangeIndex<Bounds>>();
const noDetails: readonly never[] = [];
type PresentationWindow = {
  scope: Scope;
  project(ranges: readonly Range<Decoration>[], previous?: DecorationSet): Range<Decoration>[];
  projectSelection(decorations: DecorationSet, previous: PresentationWindow, previousDecorations: DecorationSet,
    changed: readonly Bounds[]): DecorationSet | undefined;
  refreshWidgets(decorations: DecorationSet, previous: EditorState,
    build: (scope: Scope) => Range<Decoration>[]): DecorationSet | undefined;
  advance(decorations: DecorationSet, previous: PresentationWindow, previousDecorations: DecorationSet): DecorationSet | undefined;
};
const windowInputs = new WeakMap<PresentationWindow, { doc: Text; tree: Tree; blocks: object; details: object }>();

/** One immutable interval index per accepted source projection. Prefix maxima
 * retain enclosing ranges while binary searches skip unrelated document roots. */
class RangeIndex<T extends Bounds> {
  private readonly ordered: readonly T[];
  private readonly ends: readonly number[];
  constructor(ordered: readonly T[]) {
    this.ordered = ordered;
    let maximum = -Infinity;
    this.ends = this.ordered.map(range => maximum = Math.max(maximum, range.to));
  }
  private first(from: number, touching = false): number {
    let low = 0, high = this.ends.length;
    while (low < high) {
      const middle = (low + high) >>> 1;
      if (touching ? this.ends[middle]! < from : this.ends[middle]! <= from) low = middle + 1;
      else high = middle;
    }
    return low;
  }
  extend(bounds: Bounds): void {
    // Expansion follows the same source-order pass as the full implementation:
    // a later crossing interval can extend the end again in this very pass.
    for (let i = this.first(bounds.from); i < this.ordered.length; i++) {
      const range = this.ordered[i]!;
      if (range.from >= bounds.to) break;
      if (range.to > bounds.from) {
        bounds.from = Math.min(bounds.from, range.from); bounds.to = Math.max(bounds.to, range.to);
      }
    }
  }
  between(from: number, to: number, visit: (range: T) => void, touching = false): void {
    for (let i = this.first(from, touching); i < this.ordered.length; i++) {
      const range = this.ordered[i]!;
      if (touching ? range.from > to : range.from >= to) break;
      if (touching ? range.to >= from : range.to > from) visit(range);
    }
  }
}

function indexRoots(doc: Text, blocks: readonly LiveRenderedBlock[]): Block[] {
  const roots: Block[] = [];
  for (const block of blocks.slice().sort((a, b) => a.startLine - b.startLine || b.endLine - a.endLine)) {
    if (roots.length && block.endLine <= roots[roots.length - 1]!.block.endLine) continue;
    roots.push({ block, from: 0, to: 0 });
  }
  // Both endpoints are monotone after removing contained blocks, even for
  // crossing ranges. Seek each leaf once, skipping untouched subtrees. Use
  // separate cursors because a block may end well after the next one starts.
  let start = 0, end = 0;
  function visit(text: Text, line: number, offset: number) {
    const limit = line + text.lines;
    if ((roots[start]?.block.startLine ?? Infinity) >= limit && (roots[end]?.block.endLine ?? Infinity) >= limit) return;
    if (text.children) {
      for (const child of text.children) {
        visit(child, line, offset);
        line += child.lines;
        offset += child.length + 1;
      }
      return;
    }
    while (start < roots.length && roots[start]!.block.startLine < limit) {
      const root = roots[start++]!;
      root.from = offset + text.line(root.block.startLine - line + 1).from;
    }
    while (end < roots.length && roots[end]!.block.endLine < limit) {
      const root = roots[end++]!;
      root.to = offset + text.line(root.block.endLine - line + 1).to;
    }
  }
  visit(doc, 1, 0);
  if (end !== roots.length) throw new RangeError('Live block outside the document');
  return roots;
}

/** Complete source context owns semantic blocks; the current window owns marks
 * and widget construction. Offscreen rich roots retain only source and height. */
export function livePresentationWindow(state: EditorState, tree: Tree): PresentationWindow | null {
  const band = getLivePresentationBand(state);
  if (!band) return null;
  const blocks = getLiveRenderedBlocks(state, { includeSelectedMath: true, tree });
  let indexed = blockIndexes.get(blocks);
  if (!indexed || indexed.doc !== state.doc) {
    const roots = indexRoots(state.doc, blocks);
    indexed = { doc: state.doc, roots, index: new RangeIndex(roots) };
    blockIndexes.set(blocks, indexed);
  }
  const { roots, index } = indexed;
  let from = band.from, to = band.to;
  const includeRoot = (position: number, side: -1 | 1) => {
    let node = tree.cursor(IterMode.IgnoreMounts).moveTo(position, side).node;
    while (node.parent && node.parent.name !== 'Document') node = node.parent;
    // A pending background parse is one anonymous, full-length placeholder.
    // Only actual Document children prove a semantic root to expand around.
    if (node.parent?.name === 'Document' && !isLineLocalPresentation(state, node)) {
      from = Math.min(from, node.from); to = Math.max(to, node.to);
    }
  };
  const availableDetails = getDetailsBlocks(state, tree);
  const details = availableDetails.length ? availableDetails : noDetails;
  let detailsIndex = detailsIndexes.get(details);
  if (!detailsIndex) {
    detailsIndex = new RangeIndex(details.map(block => ({ from: block.sectionFrom, to: block.sectionTo }))
      .sort((a, b) => a.from - b.from || b.to - a.to));
    detailsIndexes.set(details, detailsIndex);
  }
  for (let attempt = 0; attempt < 8; attempt += 1) {
    const oldFrom = from, oldTo = to;
    includeRoot(from, 1); includeRoot(to, -1);
    const expanded = { from, to };
    index.extend(expanded); detailsIndex.extend(expanded);
    from = expanded.from; to = expanded.to;
    if (from === oldFrom && to === oldTo) break;
  }
  const first = state.doc.lineAt(from), last = state.doc.lineAt(to);
  const scope: Scope = { from: first.from, to: last.to, fromLine: first.number, toLine: last.number };
  const intersects = (start: number, end: number) => start <= scope.to && end >= scope.from;
  const remember = (range: Range<Decoration>) => {
    const widget = range.value.spec.widget as WidgetType | undefined;
    if (widget && !estimatedWidgets.has(widget)) widgetSources.set(widget, { from: range.from, to: range.to, doc: state.doc,
      preview: hasRenderedBlockPreview(widget) });
  };
  // Only unmeasured placeholders are interchangeable. Mounted widgets can
  // carry a measured height which must stay attached to its own source.
  const estimates = new Map<number, Decoration>();
  const placeholder = ({ block, from, to }: Block, previousWidget?: WidgetType) => {
    let preview = block.kind === 'math' || block.kind === 'mermaid';
    let height = block.kind === 'table' ? Math.max(1, block.endLine - block.startLine) * 34 + 12
      : block.kind === 'html' ? 100 : block.kind === 'mermaid' ? 180 : 64;
    if (block.kind === 'math' && isDisplayMathEditingAt(state, from, to)) {
      preview = false; height += (block.endLine - block.startLine + 1) * 24 + 49;
    }
    if (block.kind === 'mermaid' && block.endLine > block.startLine + 1) {
      const mode = getMermaidBlockMode(state, from, to).decision.effectiveMode;
      if (mode !== 'preview') { preview = false; height = (block.endLine - block.startLine + 1) * 24 + 49; }
    }
    const source = previousWidget && widgetSources.get(previousWidget);
    const unchanged = source && source.preview === preview && (source.doc === state.doc && source.from === from && source.to === to
      || source.doc.slice(source.from, source.to).eq(state.doc.slice(from, to)));
    if (!unchanged) {
      const key = preview ? -height : height;
      let estimate = estimates.get(key);
      if (!estimate) {
        const widget = createLiveViewportPlaceholder(height, undefined, preview);
        estimatedWidgets.add(widget);
        estimate = Decoration.replace({ block: true, widget });
        estimates.set(key, estimate);
      }
      return estimate.range(from, to);
    }
    const range = Decoration.replace({ block: true,
      widget: createLiveViewportPlaceholder(height, previousWidget, preview) }).range(from, to);
    remember(range);
    return range;
  };
  const sameSource = (previous: PresentationWindow) => {
    const input = windowInputs.get(previous);
    return input && input.doc === state.doc && input.tree === markdownStructureIdentity(tree)
      && input.blocks === blocks && input.details === details;
  };
  const retire = (root: Block, previous: DecorationSet) => {
    let widget: WidgetType | undefined;
    previous.between(root.from, root.to, (from, to, value) => {
      if (from === root.from && to === root.to && value.spec.widget) widget = value.spec.widget;
    });
    return placeholder(root, widget);
  };
  const result: PresentationWindow = {
    scope,
    refreshWidgets(decorations, previous, build) {
      const oldBand = getLivePresentationBand(previous);
      if (!oldBand || previous.doc !== state.doc) return;
      const pending: Bounds[] = [];
      decorations.between(band.from, band.to, (from, to, value) => {
        if (!isLiveViewportPlaceholder(value.spec.widget)) return;
        pending.push({ from, to });
      });
      pending.sort((left, right) => left.from - right.from || right.to - left.to);
      const scopes: Scope[] = [];
      for (const range of pending) {
        const accepted = scopes.at(-1);
        if (accepted && range.from >= accepted.from && range.to <= accepted.to) continue;
        let bounds = { ...range }, closed = false;
        // A placeholder owns its source block, not the enclosing list/quote.
        // Reuse the canonical renderer on that closed block without rebuilding
        // every sibling of a retained, potentially document-sized container.
        for (let attempt = 0; attempt < 8; attempt++) {
          const prior = { ...bounds };
          let richBlock = false;
          index.between(bounds.from, bounds.to, block => {
            if (block.from <= bounds.from && block.to >= bounds.to) {
              bounds.from = block.from; bounds.to = block.to; richBlock = true;
            }
          }, true);
          if (!richBlock) for (const [position, side] of [[bounds.from, 1], [bounds.to, bounds.to === bounds.from ? 1 : -1]] as const) {
            let node = tree.cursor(IterMode.IgnoreMounts).moveTo(position, side).node;
            if (node.name === 'QuoteMark' || node.name === 'ListMark') continue;
            // HTML's balanced semantic bounds are indexed above. Its raw
            // Markdown node can also own unrelated trailing quoted source.
            while (node.parent && !/^(?:Paragraph|Task|Table|FencedCode|CodeBlock|ATXHeading[1-6]|SetextHeading[12]|HorizontalRule)$/.test(node.name)) node = node.parent;
            if (node.name !== 'Document' && !isLineLocalPresentation(state, node)) { bounds.from = Math.min(bounds.from, node.from); bounds.to = Math.max(bounds.to, node.to); }
          }
          index.extend(bounds); detailsIndex!.extend(bounds);
          decorations.between(bounds.from, bounds.to, (from, to, value) => {
            if (value.spec.widget) { bounds.from = Math.min(bounds.from, from); bounds.to = Math.max(bounds.to, to); }
          });
          bounds = { from: state.doc.lineAt(bounds.from).from, to: state.doc.lineAt(bounds.to).to };
          if (bounds.from === prior.from && bounds.to === prior.to) { closed = true; break; }
        }
        if (!closed || bounds.from < scope.from || bounds.to > scope.to) return;
        scopes.push({ ...bounds, fromLine: state.doc.lineAt(bounds.from).number, toLine: state.doc.lineAt(bounds.to).number });
      }
      scopes.sort((left, right) => left.from - right.from);
      const merged: Scope[] = [];
      for (const part of scopes) {
        const last = merged.at(-1);
        if (last && part.from <= last.to) { last.to = Math.max(last.to, part.to); last.toLine = state.doc.lineAt(last.to).number; }
        else merged.push(part);
      }
      let next = decorations;
      for (const part of merged) {
        // Ancestor marks outside this block remain accepted; the complete
        // source context still supplies references, container and list facts.
        const ranges = build(part).filter(range => range.from >= part.from && range.to <= part.to);
        next = replaceLivePresentationRanges(next, part.from, part.to, ranges);
        for (const range of ranges) remember(range);
      }
      const retired: Range<Decoration>[] = [];
      next.between(oldBand.from, oldBand.to, (from, to, value) => {
        if (value.spec.widget && !isLiveViewportPlaceholder(value.spec.widget)
          && (to < band.from || from > band.to)) retired.push(value.range(from, to));
      });
      if (retired.length) {
        const originals = new Map<Decoration, Set<string>>();
        for (const range of retired) {
          const positions = originals.get(range.value) ?? new Set<string>();
          positions.add(`${range.from}:${range.to}`); originals.set(range.value, positions);
        }
        restrictLiveWidgetPresentation(retired, state);
        for (const range of retired) remember(range);
        next = updateLivePresentationRanges(next, { filterFrom: oldBand.from, filterTo: oldBand.to,
          filter: (from, to, value) => !originals.get(value)?.has(`${from}:${to}`),
          add: retired, sort: true });
      }
      return next;
    },
    project(ranges: readonly Range<Decoration>[], previous?: DecorationSet): Range<Decoration>[] {
      const projected = ranges.filter(range => intersects(range.from, range.to));
      for (const range of projected) remember(range);
      const previousWidgets = new Map<string, WidgetType>();
      let lastWidget = -1;
      if (previous) for (const cursor = previous.iter(); cursor.value; cursor.next()) {
        const widget = cursor.value.spec.widget;
        if (widget && !estimatedWidgets.has(widget)) {
          previousWidgets.set(`${cursor.from}:${cursor.to}`, widget);
          lastWidget = cursor.from;
        }
      }
      for (const root of roots) {
        if (intersects(root.from, root.to)) continue;
        const prior = root.from <= lastWidget ? previousWidgets.get(`${root.from}:${root.to}`) : undefined;
        projected.push(placeholder(root, prior));
      }
      return projected;
    },
    // The caret can jump before the viewport follows it. Keep every unrelated
    // height point, projecting just the closed blocks rebuilt by that selection.
    projectSelection(decorations, previous, previousDecorations, changed) {
      if (!sameSource(previous) || previous.scope.from !== scope.from || previous.scope.to !== scope.to) return;
      let next = decorations;
      for (const part of changed) {
        if (intersects(part.from, part.to)) {
          if (part.from < scope.from || part.to > scope.to) return;
          next.between(part.from, part.to, (from, to, value) => remember(value.range(from, to)));
          continue;
        }
        const retired: Range<Decoration>[] = [];
        let closed = true;
        index.between(part.from, part.to, root => {
          if (root.from < part.from || root.to > part.to) closed = false;
          else retired.push(retire(root, previousDecorations));
        }, true);
        if (!closed) return;
        next = replaceLivePresentationRanges(next, part.from, part.to, retired);
      }
      return next;
    },
    advance(decorations, previous, previousDecorations) {
      if (!sameSource(previous)) return;
      if (scope.from === previous.scope.from && scope.to === previous.scope.to) return decorations;
      const retired: Range<Decoration>[] = [];
      index.between(previous.scope.from, previous.scope.to, root => {
        if (intersects(root.from, root.to)) return;
        retired.push(retire(root, previousDecorations));
      }, true);
      // Only the old reading band can contain live presentation to retire.
      // Layered updates retain all distant height points and RangeSet chunks.
      const next = updateLivePresentationRanges(decorations, {
        filterFrom: previous.scope.from, filterTo: previous.scope.to,
        filter: (from, to) => intersects(from, to), add: retired, sort: true
      });
      next.between(scope.from, scope.to, (from, to, value) => remember(value.range(from, to)));
      return next;
    }
  };
  windowInputs.set(result, { doc: state.doc, tree: markdownStructureIdentity(tree), blocks, details });
  return result;
}
