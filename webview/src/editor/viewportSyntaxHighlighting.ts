import { type HighlightStyle, language, syntaxTree } from '@codemirror/language';
import { RangeSetBuilder, type Extension, type StateField, type Text } from '@codemirror/state';
import { Decoration, EditorView, ViewPlugin, type DecorationSet, type ViewUpdate } from '@codemirror/view';
import { MountedTree, NodeProp, Tree } from '@lezer/common';
import { highlightTree } from '@lezer/highlight';
import { isLiveInputDerivedWorkPending } from './liveInputDerivedWork';
import { usesBackgroundMarkdownStructure } from './backgroundMarkdownStructure';

// Source ink and code row backgrounds can share a small mixed parse while
// the worker owns the full document. This tree is for paint only. Never feed
// a prefix to editing commands, the syntax scheduler or the document index.
const openingInk = new WeakMap<Text, { parser: import('@lezer/common').Parser; tree: Tree }>();
export function sourcePaintTree(view: EditorView, mounting = false): Tree {
  const { state } = view;
  const published = syntaxTree(state);
  if (!published.type.isAnonymous || published.type.isTop) {
    openingInk.delete(state.doc);
    return published;
  }
  const parser = state.facet(language)?.parser;
  if (!parser) return published;
  const cached = openingInk.get(state.doc);
  if (cached?.parser === parser) return cached.tree;
  if (!mounting || view.viewport.from !== 0 || !usesBackgroundMarkdownStructure(state)) return published;
  const end = Math.min(16_384, state.doc.line(Math.min(128, state.doc.lines)).to);
  const tree = parser.parse(state.doc.sliceString(0, end));
  openingInk.set(state.doc, { parser, tree });
  return tree;
}

/** Keep the original root, ancestors, mounts and absolute offsets while dropping
 * siblings outside this highlight range. Anonymous balancing nodes are normally
 * transparent to highlightTree, so its cursor still visits their preceding
 * descendants even when given a small range near EOF. */
export function syntaxHighlightWindow(tree: Tree, from: number, to: number): Tree {
  if (from <= 0 && to >= tree.length) return tree;
  const { children, positions } = tree;
  const mounted = tree.prop(NodeProp.mounted);
  const offset = mounted?.overlay?.[0]?.from ?? 0;
  const inner = mounted ? syntaxHighlightWindow(mounted.tree, from - offset, to - offset) : undefined;
  const mountChanged = mounted && inner !== mounted.tree;
  if (!children.length && !mountChanged) return tree;
  let low = 0, high = children.length;
  while (low < high) {
    const middle = (low + high) >>> 1;
    if (positions[middle]! + children[middle]!.length <= from) low = middle + 1;
    else high = middle;
  }
  const first = low;
  high = children.length;
  while (low < high) {
    const middle = (low + high) >>> 1;
    if (positions[middle]! < to) low = middle + 1;
    else high = middle;
  }
  let changed = !!mountChanged || first !== 0 || low !== children.length;
  const selected = children.slice(first, low);
  for (let index = 0; index < selected.length; index++) {
    const child = selected[index]!;
    if (!(child instanceof Tree)) continue;
    const offset = positions[first + index]!;
    const window = syntaxHighlightWindow(child, from - offset, to - offset);
    if (window !== child) { selected[index] = window; changed = true; }
  }
  if (!changed) return tree;
  const props: ConstructorParameters<typeof Tree>[4] = mountChanged
    ? [...tree.propValues, [NodeProp.mounted, new MountedTree(inner!, mounted.overlay, mounted.parser, mounted.bracketed)]]
    : tree.propValues;
  return new Tree(tree.type, selected, positions.slice(first, low), tree.length, props);
}

/** A palette owned by this surface, using the public Lezer highlighter and
 * CodeMirror's actual visible ranges. Small documents keep the stock extension.
 * An accepted presentation field can already own or hide token ink; exclude
 * those named marks using the current state, including source-reveal changes. */
export function viewportSyntaxHighlighting(style: HighlightStyle, unhighlighted?: {
  readonly field: StateField<DecorationSet>;
  readonly classes: readonly string[];
}): Extension {
  const excludedClasses = new Set(unhighlighted?.classes);
  return [style.module ? EditorView.styleModule.of(style.module) : [], ViewPlugin.fromClass(class {
    decorations: DecorationSet;
    private tree: Tree;
    private decoratedTo: number;
    private readonly marks = new Map<string, Decoration>();
    private band: { doc: Text; from: number; to: number } | null = null;
    private bandDirty = false;
    private deferred = false;
    private destroyed = false;
    private repaintQueued = false;
    private excluded: DecorationSet | undefined;
    private publishedEmpty = false;
    private palette: { doc: Text; tree: Tree; excluded: DecorationSet | undefined;
      ranges: Array<{ from: number; to: number }> } | null = null;

    constructor(view: EditorView) {
      this.tree = unhighlighted ? syntaxTree(view.state) : sourcePaintTree(view, true);
      this.excluded = unhighlighted && view.state.field(unhighlighted.field, false);
      this.decorations = this.build(view);
      this.decoratedTo = view.viewport.to;
      this.measureBand(view);
    }

    update(update: ViewUpdate) {
      const tree = unhighlighted ? syntaxTree(update.state) : sourcePaintTree(update.view);
      const excluded = unhighlighted && update.state.field(unhighlighted.field, false);
      const exclusionsChanged = excluded !== this.excluded;
      this.excluded = excluded;
      const to = update.changes.mapPos(this.decoratedTo, 1);
      const placeholder = tree.type.isAnonymous && !tree.type.isTop;
      if (this.band && update.docChanged) this.band = { doc: update.state.doc,
        from: update.changes.mapPos(this.band.from, -1), to: update.changes.mapPos(this.band.to, 1) };
      if (isLiveInputDerivedWorkPending(update.state) || update.view.composing) {
        this.deferred = true;
        this.decorations = this.decorations.map(update.changes);
        this.decoratedTo = to;
      } else if (placeholder && (update.docChanged || !update.viewportChanged)
        || tree.length < update.view.viewport.to && tree.type === this.tree.type && to >= update.view.viewport.to) {
        this.decorations = this.decorations.map(update.changes);
        this.decoratedTo = to;
      } else if (tree !== this.tree || update.viewportChanged || this.deferred || this.bandDirty || exclusionsChanged) {
        this.tree = tree;
        this.decorations = this.build(update.view);
        this.decoratedTo = update.view.viewport.to;
        this.deferred = this.bandDirty = false;
      }
      if (update.docChanged || update.viewportChanged || update.geometryChanged) this.measureBand(update.view);
    }

    private measureBand(view: EditorView) {
      if (this.destroyed) return;
      view.requestMeasure({ key: this,
        read: () => {
          if (this.destroyed) return null;
          const bounds = view.scrollDOM.getBoundingClientRect();
          if (bounds.height <= 0) return null;
          const top = view.documentTop, scale = view.scaleY;
          const first = (bounds.top - top) / scale - 80, last = (bounds.bottom - top) / scale + 80;
          const blocks = view.viewportLineBlocks.filter(block => block.bottom >= first && block.top <= last);
          return blocks.length ? { doc: view.state.doc, from: blocks[0]!.from, to: blocks.at(-1)!.to } : null;
        },
        write: band => {
          if (this.destroyed || !band || band.doc !== view.state.doc
            || this.band?.doc === band.doc && this.band.from === band.from && this.band.to === band.to) return;
          this.band = band; this.bandDirty = true;
          if (this.repaintQueued) return;
          this.repaintQueued = true;
          // requestMeasure writes run inside a view update. Repaint after that
          // update, without a state transaction or another consumer refresh.
          queueMicrotask(() => {
            this.repaintQueued = false;
            if (this.destroyed || this.band?.doc !== view.state.doc || !this.bandDirty) return;
            if (isLiveInputDerivedWorkPending(view.state) || view.composing) { this.deferred = true; return; }
            this.tree = unhighlighted ? syntaxTree(view.state) : sourcePaintTree(view);
            const decorations = this.build(view);
            this.decoratedTo = view.viewport.to;
            this.deferred = this.bandDirty = false;
            // With all token ink owned by Live, moving this reading band has
            // no palette to publish. Keep nonempty palettes on the normal
            // CodeMirror update path, including their layout/viewport handoff.
            const unchanged = unhighlighted && this.publishedEmpty && decorations.size === 0;
            this.decorations = decorations;
            if (unchanged) return;
            view.update([]);
          });
        }
      });
    }

    onScroll(_event: Event, view: EditorView) { this.measureBand(view); }
    readDecorations() { this.publishedEmpty = this.decorations.size === 0; return this.decorations; }
    destroy() { this.destroyed = true; this.palette = null; }

    private build(view: EditorView): DecorationSet {
      const ranges = view.visibleRanges.map(range => ({
        from: Math.max(range.from, this.band?.from ?? range.from),
        to: Math.min(range.to, this.band?.to ?? range.to)
      })).filter(range => range.from < range.to);
      // A scroll changes coverage, not syntax. Reuse only the overlap proven by
      // the exact document, accepted tree and Live exclusions of the last build.
      // Keep just this reading band; edits and syntax/reveal changes invalidate it.
      const previous = this.palette;
      const reusable = previous?.doc === view.state.doc && previous.tree === this.tree
        && previous.excluded === this.excluded ? previous.ranges : [];
      if (previous && reusable === previous.ranges && ranges.length === reusable.length
        && ranges.every((range, index) => range.from === reusable[index]!.from && range.to === reusable[index]!.to)) {
        return this.decorations;
      }
      const builder = new RangeSetBuilder<Decoration>();
      let pendingSpan: { from: number; to: number; mark: Decoration } | undefined;
      // Join tokens split by the old band edge, keeping the same ordered
      // decoration shape and DOM as a full highlight of the new reading band.
      const append = (from: number, to: number, mark: Decoration) => {
        if (pendingSpan && pendingSpan.to === from && pendingSpan.mark === mark) pendingSpan.to = to;
        else {
          if (pendingSpan) builder.add(pendingSpan.from, pendingSpan.to, pendingSpan.mark);
          pendingSpan = { from, to, mark };
        }
      };
      const highlight = (from: number, to: number) => {
        const excluded: Array<{ from: number; to: number }> = [];
        this.excluded?.between(from, to, (start, end, decoration) => {
          if (start < end && decoration.spec.class?.split(/\s+/).some((name: string) => excludedClasses.has(name))) {
            excluded.push({ from: Math.max(from, start), to: Math.min(to, end) });
          }
        });
        excluded.sort((a, b) => a.from - b.from || a.to - b.to);
        let cursor = 0;
        const add = (start: number, end: number, classes: string) => {
          if (start >= end) return;
          let mark = this.marks.get(classes);
          if (!mark) { mark = Decoration.mark({ class: classes }); this.marks.set(classes, mark); }
          append(start, end, mark);
        };
        highlightTree(syntaxHighlightWindow(this.tree, from, to), style, (start, end, classes) => {
          while (cursor < excluded.length && excluded[cursor]!.to <= start) cursor++;
          let position = start;
          for (let index = cursor; index < excluded.length && excluded[index]!.from < end; index++) {
            const hidden = excluded[index]!;
            add(position, Math.min(end, hidden.from), classes);
            position = Math.max(position, hidden.to);
            if (position >= end) break;
          }
          add(position, end, classes);
        }, from, to);
      };
      for (const range of ranges) {
        let cursor = range.from;
        for (const cached of reusable) {
          const from = Math.max(cursor, cached.from), to = Math.min(range.to, cached.to);
          if (from >= to) continue;
          if (cursor < from) highlight(cursor, from);
          this.decorations.between(from, to, (start, end, mark) => {
            if (start < to && end > from) append(Math.max(from, start), Math.min(to, end), mark);
          });
          cursor = to;
        }
        if (cursor < range.to) highlight(cursor, range.to);
      }
      if (pendingSpan) builder.add(pendingSpan.from, pendingSpan.to, pendingSpan.mark);
      this.palette = { doc: view.state.doc, tree: this.tree, excluded: this.excluded, ranges };
      return builder.finish();
    }
  }, { decorations: plugin => plugin.readDecorations(),
    eventObservers: { scroll(event, view) { this.onScroll(event, view); } } })];
}
