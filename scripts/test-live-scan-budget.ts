import assert from 'node:assert/strict';
import { EditorState, Prec, RangeSet, StateEffect, Text, Transaction } from '@codemirror/state';
import { editorMarkdownLanguage, getLivePresentationDecorations, liveModeExtensions, refreshLiveDecorationsAfterSearchEffect, setLiveDocumentIdleEffect } from '../webview/src/liveMode';
import { setLivePointerSelectionActiveEffect } from '../webview/src/editor/livePointerSelection';
import { ensureSyntaxTree, syntaxTree, syntaxTreeAvailable } from '@codemirror/language';
import { parseFootnotes } from '../webview/src/helpers/footnotes';
import { parseFrontmatter } from '../webview/src/helpers/frontmatter';
import { documentLines } from '../webview/src/helpers/documentLines';
import { Decoration, EditorView, WidgetType, type DecorationSet } from '@codemirror/view';
import { liveWidgetPositionsIndependent, liveWidgetPresentationLayers, mapLiveWidgetPositions, mapStableLiveDecorations, prepareLiveWidgetPositions } from '../webview/src/editor/liveWidgetPositions';
import { hasSameLiveMarkdownSyntax, hasSameLiveMarkdownOutsideBlock } from '../webview/src/helpers/livePresentationSyntax';
import { markdown, markdownLanguage } from '@codemirror/lang-markdown';
import { IterMode, NodeType, parseMixed, Tree } from '@lezer/common';
import { javascriptLanguage } from '@codemirror/lang-javascript';
import { imagePresentationFactoryFacet, type ImagePresentationFactory } from '../webview/src/editor/imagePresentation';
import { longCodeBlockSessionUiExtension } from '../webview/src/helpers/longCodeBlocks';
import { hasMappedLiveInputPresentation, supersedeLiveInputDerivedWork, liveInputDerivedWorkExtensions, mapLiveInputDerivedDecorations } from '../webview/src/editor/liveInputDerivedWork';
import { getLiveRenderedBlocks } from '../webview/src/helpers/liveRenderedBlocks';
import { setLatexMathBlockModeEffect } from '../webview/src/helpers/latexMathEditing';
import { setHtmlEditingRangeEffect } from '../webview/src/helpers/htmlContent';
import { mergeConflictSourceExtensions, parseMergeConflicts } from '../webview/src/helpers/mergeConflicts';
import { rememberDocumentTextProjection } from '../webview/src/application/documentTextProjection';
import { markdownTagField } from '../webview/src/helpers/tags';
import { getLivePresentationBand, liveViewportPresentationExtensions } from '../webview/src/helpers/liveViewportPresentation';
import { livePresentationWindow } from '../webview/src/helpers/livePresentationWindow';
import { isDisplayMathEditing } from '../webview/src/helpers/displayMathEditing';
import { renderedBlockPreview } from '../webview/src/helpers/renderedBlockPreview';
import { collectRenderableHtmlBlocks } from '../webview/src/helpers/htmlContent';
import { resolvedSyntaxTree } from '../webview/src/helpers/markdownSyntax';
import { detailsBlockStateExtensions } from '../webview/src/helpers/detailsBlocks';

{
  let state = EditorState.create({ doc: Array.from({ length: 2_000 }, (_, index) => `<div>HTML block ${index}</div>\n\n`).join(''),
    extensions: [editorMarkdownLanguage, detailsBlockStateExtensions()] });
  ensureSyntaxTree(state, state.doc.length, 2_000);
  state = state.update({}).state;
  const tree = resolvedSyntaxTree(state), blocks = collectRenderableHtmlBlocks(state, tree);
  assert.equal(blocks.length, 2_000);
  const target = blocks[1_000], scope = { from: target.from, to: target.to };
  let reads = 0;
  const restore: Array<() => void> = [];
  for (const block of blocks) for (const key of ['from', 'to'] as const) {
    const value = block[key];
    Object.defineProperty(block, key, { configurable: true, get() { reads++; return value; } });
    restore.push(() => Object.defineProperty(block, key, { configurable: true, writable: true, value }));
  }
  try {
    const scoped = collectRenderableHtmlBlocks(state, tree, scope);
    assert.equal(scoped.length, 1);
    assert.equal(scoped[0], target, 'A reading window reuses its complete accepted HTML block');
    assert.ok(reads < 100, `one scoped HTML read must skip distant accepted blocks (${reads} bound reads)`);
  } finally { restore.forEach(operation => operation()); }
}

{
  class AcceptedBlock extends WidgetType {
    readonly [liveWidgetPositionsIndependent] = true;
    [mapLiveWidgetPositions]() { return this; }
    get estimatedHeight() { return 500; }
  }
  const state = EditorState.create({ doc: 'x'.repeat(600) + '\n\nTarget paragraph.\n\n' + 'x'.repeat(100_010),
    extensions: liveInputDerivedWorkExtensions({ largeDocument: true }) });
  const mark = Decoration.mark({ class: 'unchanged-distant-mark' });
  const firstBlock = new AcceptedBlock();
  const ranges = Array.from({ length: 20_000 }, (_, index) => mark.range(620 + index * 5, 622 + index * 5));
  ranges.push(Decoration.replace({ widget: firstBlock, block: true }).range(102, 500));
  ranges.push(Decoration.replace({ widget: new AcceptedBlock(), block: true }).range(1000, 1100));
  const before = prepareLiveWidgetPositions(Decoration.set(ranges, true));
  let reads = 0;
  Object.defineProperty(mark, 'point', { get() { reads++; return false; } });
  const change = state.update({ changes: { from: 602, insert: '- ' }, userEvent: 'input.toolbar.block' });
  const after = mapLiveInputDerivedDecorations(before, change);
  reads = 0;
  RangeSet.compare(liveWidgetPresentationLayers(before), liveWidgetPresentationLayers(after), change.changes,
    { compareRange() {}, comparePoint(from, to) { assert.fail(`deferred input must retain unchanged height points at ${from}..${to}`); } }, 0);
  assert.ok(reads < 1_000, `fallback height comparison must skip unchanged marks (${reads} reads)`);
  const inside = state.update({ changes: { from: 200, insert: 'x' }, userEvent: 'input.type' });
  const filtered = mapLiveInputDerivedDecorations(before, inside);
  const removed = new Set<WidgetType>();
  RangeSet.compare(liveWidgetPresentationLayers(before), liveWidgetPresentationLayers(filtered), inside.changes,
    { compareRange() {}, comparePoint(_from, _to, left, right) { if (left?.spec.widget && !right) removed.add(left.spec.widget); } }, 0);
  assert.ok(removed.size === 1 && removed.has(firstBlock), 'only the widget covering edited source may be dropped');
  console.log(`Deferred input retains unrelated block heights and 20,000 mark chunks (${reads} point reads)`);
}

{
  const prefix = 'Start\n\n', formula = '$$\nx=1\n$$';
  const text = prefix + (formula + '\n\n').repeat(8) + 'Paragraph\n\n'.repeat(100);
  const from = prefix.length, to = from + formula.length;
  const state = EditorState.create({ doc: text, extensions: [editorMarkdownLanguage, liveViewportPresentationExtensions()] });
  for (const [anchor, head, editing] of [[0, from, false], [from, from, true], [from, 0, false],
    [0, from + 1, true], [to, to, true], [to + 1, to + 1, false], [to + 1, to, true]] as const) {
    assert.equal(isDisplayMathEditing(state.update({ selection: { anchor, head } }).state, 3, 5), editing);
  }
  const tree = ensureSyntaxTree(state, text.length, 2000)!;
  const measured = new class extends WidgetType {
    readonly [renderedBlockPreview] = true;
    get estimatedHeight() { return 213; }
    toDOM(): HTMLElement { throw new Error('No mounting in state tests'); }
  }();
  const first = livePresentationWindow(state, tree)!.project([
    Decoration.replace({ block: true, widget: measured }).range(from, to)
  ]);
  const tail = EditorState.create({ doc: state.doc, selection: { anchor: text.length },
    extensions: [editorMarkdownLanguage, liveViewportPresentationExtensions()] });
  const projected = livePresentationWindow(tail, tree)!.project([], Decoration.set(first, true));
  assert.equal(projected.length, 8);
  assert.equal(projected[0].value.spec.widget.estimatedHeight, 213, 'only the measured block keeps its own height');
  assert.equal(new Set(projected.slice(1).map(range => range.value)).size, 1, 'identical estimates share immutable geometry');
  assert.equal(projected[1].value.spec.widget.estimatedHeight, 64);
  assert.equal(new Set(projected.map(range => range.from)).size, 8, 'each block retains its own position');
}

{
  const text = '# Pending Live\n\n' + 'Ordinary **formatted** paragraph.\n\n'.repeat(8_000);
  const state = EditorState.create({ doc: text, extensions: liveViewportPresentationExtensions() });
  const placeholder = new Tree(NodeType.none, [], [], text.length);
  const window = livePresentationWindow(state, placeholder)!;
  assert.ok(window.scope.toLine <= 100,
    `A full-length anonymous parser placeholder expanded the first presentation to the whole document: ${window.scope.toLine}`);
}

{
  const row = 'const value = 1;\n';
  const text = '~~~js\n' + row.repeat(12_000) + '~~~';
  const anchor = 6 + 7_000 * row.length + 2;
  const base = EditorState.create({ doc: text, selection: { anchor }, extensions: editorMarkdownLanguage });
  const tree = ensureSyntaxTree(base, text.length, 10_000)!;
  const state = base.update({}).state.update({ effects: StateEffect.appendConfig.of(liveModeExtensions({ largeDocument: true })) }).state;
  const band = getLivePresentationBand(state)!;
  const window = livePresentationWindow(state, tree)!;
  assert.deepEqual([window.scope.from, window.scope.to], [band.from, band.to],
    'A top-level source fence must not pull twelve thousand code rows into the reading window');
  function checkRows(source: EditorState) {
    const current = getLivePresentationBand(source)!;
    const first = source.doc.lineAt(current.from).number, last = source.doc.lineAt(current.to).number;
    const rows: number[] = [];
    const marks = getLivePresentationDecorations(source);
    assert.ok(marks.size <= 5 * (last - first + 1), 'visible lines bound all code presentation, including provisional input');
    for (const cursor = marks.iter(); cursor.value; cursor.next()) {
      const attrs = cursor.value.spec.attributes;
      if (attrs?.['data-meo-code-line-number']) {
        assert.equal(Number(attrs['data-meo-code-line-number']), source.doc.lineAt(cursor.from).number - 1);
        assert.equal(attrs.style, '--meo-code-line-number-width:5ch');
        rows.push(cursor.from);
      }
    }
    assert.deepEqual(rows, Array.from({ length: last - first + 1 }, (_, i) => source.doc.line(first + i).from));
  }
  checkRows(state);
  const moved = state.update({ selection: { anchor: anchor + 2 * row.length } }).state;
  checkRows(moved);
  const at = moved.selection.main.head;
  const split = moved.update({ changes: { from: at, insert: '\n' }, selection: { anchor: at + 1 }, userEvent: 'input.type' }).state;
  checkRows(split);
}

{
  const prose = 'A long unbroken paragraph with #ab12cd and ordinary words.\n';
  const text = prose.repeat(12_000);
  const anchor = prose.length * 7_000 + 2;
  const base = EditorState.create({ doc: text, selection: { anchor }, extensions: editorMarkdownLanguage });
  const tree = ensureSyntaxTree(base, text.length, 10_000)!;
  const ready = base.update({}).state;
  const slice = ready.doc.sliceString;
  let longest = 0;
  ready.doc.sliceString = function (from, to = this.length, separator) {
    longest = Math.max(longest, to - from);
    return slice.call(this, from, to, separator);
  };
  try { assert.deepEqual(collectRenderableHtmlBlocks(ready, tree, { from: anchor, to: anchor + 120 }), []); }
  finally { ready.doc.sliceString = slice; }
  assert.ok(longest <= 120, 'checking a visible span for HTML must not copy its entire paragraph: ' + longest);
  const state = ready.update({ effects: StateEffect.appendConfig.of(liveModeExtensions({ largeDocument: true })) }).state;
  const band = getLivePresentationBand(state)!;
  const window = livePresentationWindow(state, tree)!;
  assert.equal(window.scope.from, band.from, 'a leaf paragraph must not expand the window to line one');
  assert.equal(window.scope.to, band.to, 'a leaf paragraph must not expand the window to the final line');
  const swatches = (source: EditorState) => {
    const positions: number[] = [];
    const decorations = getLivePresentationDecorations(source);
    decorations.between(band.from, band.to, (from, _to, value) => {
      if (value.spec.widget) positions.push(from);
    });
    return positions.sort((a, b) => a - b);
  };
  const expected = swatches(state);
  assert.ok(expected.length > 100, 'line-local presentation survives clipping');
  const iterLines = Text.prototype.iterLines;
  let widest = 0;
  Text.prototype.iterLines = function (from = 1, to = this.lines + 1) {
    widest = Math.max(widest, to - from);
    return iterLines.call(this, from, to);
  };
  try {
    const moved = state.update({ selection: { anchor: anchor + 2 * prose.length } }).state;
    assert.deepEqual(swatches(moved), expected);
  } finally { Text.prototype.iterLines = iterLines; }
  assert.ok(widest < 200, 'moving the caret must not read the entire paragraph: ' + widest);
  for (const [open, close] of [['**', '**'], ['- ', ''], ['$$\n', '\n$$'], ['<span>', '</span>']]) {
    const source = open + 'Words in a retained root.\n'.repeat(400).trimEnd() + close;
    const sample = EditorState.create({ doc: source, selection: { anchor: Math.floor(source.length / 2) },
      extensions: [editorMarkdownLanguage, liveViewportPresentationExtensions()] });
    const scope = livePresentationWindow(sample, ensureSyntaxTree(sample, source.length, 10_000)!)!.scope;
    assert.equal(scope.fromLine, 1, open + ' keeps the opening boundary');
    assert.equal(scope.toLine, sample.doc.lines, open + ' keeps the closing boundary');
  }
}

{
  const text = 'Ordinary #sample words.\n'.repeat(9_000);
  let state = EditorState.create({ doc: text, selection: { anchor: text.indexOf('Ordinary', text.length / 2) }, extensions: editorMarkdownLanguage });
  ensureSyntaxTree(state, state.doc.length, 10_000);
  const iterLines = Text.prototype.iterLines;
  let requestedLines = 0;
  Text.prototype.iterLines = function (from = 1, to = this.lines + 1) {
    requestedLines += to - from;
    return iterLines.call(this, from, to);
  };
  try {
    state = state.update({ effects: StateEffect.appendConfig.of([liveViewportPresentationExtensions(), markdownTagField]) }).state;
  } finally { Text.prototype.iterLines = iterLines; }
  assert.ok(requestedLines <= 200, `windowed tags must not read every document row: ${requestedLines}`);
  const band = getLivePresentationBand(state)!;
  let tags = 0;
  for (let cursor = state.field(markdownTagField).iter(); cursor.value; cursor.next()) {
    assert.ok(cursor.from >= band.from && cursor.to <= band.to); tags++;
  }
  assert.ok(tags > 100, 'the presentation band retains its visible tag styles');
}

{
  const left = markdownLanguage.parser.parse('edit\n\n' + '**Shared content** and _style_.\n'.repeat(6_000));
  const same = new Tree(left.type, left.children, left.positions, left.length);
  const changes = (await import('@codemirror/state')).ChangeSet.of({ from: 2, insert: 'x' }, left.length);
  const first = left.children[0] as Tree;
  const changedFirst = new Tree(first.type, first.children, first.positions, first.length + 1);
  const changed = new Tree(left.type, [changedFirst, ...left.children.slice(1)], left.positions.map((position, i) => position + (i ? 1 : 0)), left.length + 1);
  const factory = Tree.prototype.cursor;
  let steps = 0;
  Tree.prototype.cursor = function(...args) {
    const cursor = factory.apply(this, args), next = cursor.next;
    cursor.next = function(...parameters) { steps++; return next.apply(this, parameters); };
    return cursor;
  };
  try {
    assert.ok(hasSameLiveMarkdownSyntax(left, same));
    assert.ok(hasSameLiveMarkdownOutsideBlock(left, changed, changes,
      { from: 0, to: first.length }, { from: 0, to: first.length + 1 }));
    assert.ok(steps < 200, `immutable shared Markdown subtrees must not be rescanned: ${steps} cursor steps`);
    const secondFrom = left.positions[1]!;
    const multiChange = (await import('@codemirror/state')).ChangeSet.of([
      { from: 2, insert: 'x' }, { from: secondFrom + 4, insert: 'y' },
      { from: secondFrom + 30, to: secondFrom + 31, insert: '' }
    ], left.length);
    assert.equal(hasSameLiveMarkdownOutsideBlock(left, changed, multiChange,
      { from: 0, to: first.length }, { from: 0, to: first.length + 1 }), false,
    'shared identity and matching endpoints cannot hide compensating changes inside a different source subtree');
  } finally { Tree.prototype.cursor = factory; }
}

{
  const prefix = 'Ordinary text.\n'.repeat(30_000);
  const conflict = '<<<<<<< current\nOne\n=======\nTwo\n>>>>>>> incoming\n';
  const text = conflict + prefix + 'inline <<<<<<< example\n' + prefix + conflict + prefix;
  const expected = parseMergeConflicts(EditorState.create({ doc: text }));
  assert.equal(expected.length, 2);
  const plain = EditorState.create({ doc: prefix }), marked = EditorState.create({ doc: text });
  rememberDocumentTextProjection(plain.doc, prefix);
  rememberDocumentTextProjection(marked.doc, text);
  const iterLines = Text.prototype.iterLines;
  let lines = 0;
  Text.prototype.iterLines = function (from = 1, to = this.lines + 1) {
    lines += to - from;
    return iterLines.call(this, from, to);
  };
  try {
    assert.deepEqual(parseMergeConflicts(plain), []);
    assert.equal(lines, 0, 'marker-free opening should reuse the exact session string');
    assert.deepEqual(parseMergeConflicts(marked), expected, 'inline marker text must not hide a real later conflict');
    assert.equal(lines, 0, 'opening analysis should skip ordinary lines between and after conflicts');
  } finally { Text.prototype.iterLines = iterLines; }
  for (const tail of ['', '=======\nno end']) {
    const incomplete = EditorState.create({ doc: '<<<<<<< start\n'.repeat(500) + tail });
    let seeks = 0;
    const line = incomplete.doc.line;
    incomplete.doc.line = function (number) { seeks++; return line.call(this, number); };
    try {
      assert.deepEqual(parseMergeConflicts(incomplete), []);
      assert.ok(seeks <= incomplete.doc.lines, 'an incomplete conflict should scan the remaining lines only once');
    } finally { incomplete.doc.line = line; }
  }
}

{
  const text = 'Ordinary line\n'.repeat(1000) + '<<<<<<< current\nOne\n=======\nTwo\n>>>>>>> incoming\n';
  const state = EditorState.create({ doc: text });
  const parsed = parseMergeConflicts(state);
  assert.equal(parsed.length, 1); assert.equal(parsed[0]!.currentText, 'One\n');
  assert.equal(parseMergeConflicts(state.update({ selection: { anchor: 5 } }).state), parsed,
    'Source/Live readers of an immutable revision must share conflict analysis');
  const changed = state.update({ changes: { from: text.indexOf('One'), to: text.indexOf('One') + 3, insert: 'Updated' } }).state;
  assert.equal(parseMergeConflicts(changed)[0]!.currentText, 'Updated\n', 'a new revision must invalidate the shared conflict result');
}

{
  let state = EditorState.create({ doc: 'Ordinary line.\n'.repeat(30_000), extensions: mergeConflictSourceExtensions() });
  const empty = parseMergeConflicts(state), iterLines = Text.prototype.iterLines, lineAt = Text.prototype.lineAt;
  let requestedLines = 0;
  Text.prototype.lineAt = function(position) {
    requestedLines++;
    return lineAt.call(this, position);
  };
  Text.prototype.iterLines = function(from = 1, to = this.lines + 1) {
    requestedLines += to - from;
    return iterLines.call(this, from, to);
  };
  try {
    for (let index = 0; index < 24; index++) {
      state = state.update({ changes: [{ from: 5, insert: 'x' }, { from: state.doc.length - 5, insert: 'y' }] }).state;
      assert.equal(parseMergeConflicts(state), empty, 'ordinary disjoint edits must reuse proven empty conflict analysis');
    }
  } finally {
    Text.prototype.iterLines = iterLines;
    Text.prototype.lineAt = lineAt;
  }
  assert.ok(requestedLines <= 100, `conflict analysis must inspect changed lines rather than the span between edits (${requestedLines} lines)`);

  let live = EditorState.create({ doc: 'Ordinary paragraph.\n\n'.repeat(1_000), extensions: liveModeExtensions({ largeDocument: true }) });
  const liveEmpty = parseMergeConflicts(live);
  for (let index = 0; index < 4; index++) {
    live = live.update({ changes: { from: 5, insert: 'x' }, annotations: Transaction.userEvent.of('input.type') }).state;
    assert.equal(parseMergeConflicts(live), liveEmpty, 'Live readers must see the proof before building or deferring presentation');
  }
  console.log(`Conflict analysis: 24 disjoint edits in 30,001 lines request ${requestedLines} changed lines`);
}

{
  const line = 'needle '.repeat(500);
  const state = EditorState.create({ doc: line + '\n' + line, extensions: mergeConflictSourceExtensions() });
  const empty = parseMergeConflicts(state), lineAt = Text.prototype.lineAt;
  let seeks = 0;
  Text.prototype.lineAt = function(position) {
    seeks++;
    return lineAt.call(this, position);
  };
  try {
    const changes = [0, line.length + 1].flatMap(start => Array.from({ length: 500 }, (_, index) => {
      const from = start + index * 7;
      return { from, to: from + 6, insert: 'other' };
    }));
    assert.equal(parseMergeConflicts(state.update({ changes }).state), empty);
  } finally { Text.prototype.lineAt = lineAt; }
  assert.ok(seeks < 40, `bulk edits must check each touched line once (${seeks} line seeks)`);
  console.log(`Conflict analysis: 1,000 edits on two lines need ${seeks} line seeks`);
}

{
  // Editing any of the four marker kinds, or joining fragments into a marker,
  // can complete an old conflict even if there were no complete conflicts yet.
  const samples = ['', 'ordinary\ntext\n', '<<<<<<< current\none\n=======\ntwo\n>>>>>>> incoming\n',
    '<<<<<<< current\none\n======\ntwo\n>>>>>>> incoming\n',
    '<<<<<<< current\none\n||||||| base\nold\n=======\ntwo\n>>>>>> incoming\n',
    '<<<<\n<<< current\none\n=======\ntwo\n>>>>>>> incoming\n',
    '<<<<<<< outer\n<<<<<<< inner\none\n=======\ntwo\n>>>>>>> incoming\n'];
  const inserts = ['', 'x', '\n', '<<<<<<< new\n', '||||||| base\n', '=======\n', '>>>>>>> end\n', '>>>', '==='];
  let comparisons = 0;
  for (const text of samples) {
    const base = EditorState.create({ doc: text, extensions: mergeConflictSourceExtensions() });
    for (let from = 0; from <= text.length; from += 1) {
      for (const insert of inserts) {
        const next = base.update({ changes: { from, to: Math.min(text.length, from + 1), insert } }).state;
        assert.deepEqual(parseMergeConflicts(next), parseMergeConflicts(EditorState.create({ doc: next.doc.toString() })),
          `incremental conflict analysis must match a fresh scan at ${from}, ${JSON.stringify(insert)}`);
        comparisons++;
      }
    }
  }
  console.log(`Conflict analysis: ${comparisons} fresh-scan comparisons cover incomplete/nested markers, joins and every marker kind`);
}

{
  const text = 'Selected words\n\nReference[^note].\n\n[^note]: Definition.\n\n' + '**Distant paragraph**.\n\n'.repeat(4_100);
  const state = EditorState.create({ doc: text, selection: { anchor: 0, head: 8 },
    extensions: liveModeExtensions({ largeDocument: true }) });
  const before = getLivePresentationDecorations(state);
  assert.ok(syntaxTree(state).length < state.doc.length && syntaxTreeAvailable(state, state.doc.length),
    'the selected-range fixture must have completed but unpublished Markdown');
  const published = state.update({}).state;
  assert.equal(syntaxTree(published).length, published.doc.length);
  assert.equal(getLivePresentationDecorations(published), before,
    'publishing unchanged Markdown with a selected range must retain the canonical presentation and its widget identities');
  assert.ok(published.selection.eq(state.selection), 'syntax publication must preserve the active search selection');
  const unknown = state.update({ effects: StateEffect.define<boolean>().of(true) }).state;
  assert.notEqual(getLivePresentationDecorations(unknown), before,
    'an unknown effect must still invalidate presentation even when syntax publishes in the same transaction');
}

{
  let state = EditorState.create({ doc: 'EDIT\n\n' + '**Distant paragraph**.\n\n'.repeat(4_100),
    selection: { anchor: 4 }, extensions: liveModeExtensions({ largeDocument: true }) });
  // Model the ready editing surface. Startup is no longer allowed to finish
  // the whole grammar accidentally while expanding an anonymous placeholder.
  ensureSyntaxTree(state, state.doc.length, 10_000);
  state = state.update({ effects: refreshLiveDecorationsAfterSearchEffect.of(true) }).state;
  const input = state.update({ changes: { from: 4, insert: 'x' }, selection: { anchor: 5 },
    annotations: Transaction.userEvent.of('input.type') }).state;
  assert.ok(hasMappedLiveInputPresentation(input), 'accepted prose input must carry a complete mapped presentation');
  const unchanged = input.update({}).state;
  assert.equal(getLivePresentationDecorations(unchanged), getLivePresentationDecorations(input),
    'an empty publication must not rebuild already mapped presentation');
  assert.ok(hasMappedLiveInputPresentation(unchanged), 'publication must retain the mapping proof needed by deferred structure consumers');
  const unknown = unchanged.update({ effects: StateEffect.define<boolean>().of(true) }).state;
  assert.equal(hasMappedLiveInputPresentation(unknown), false, 'unknown resource choices must retire the mapped-input proof');
}

{
  const text = 'EDIT\n\n```js\nlet value = 1;\n```\n\n' + '**Distant paragraph**.\n\n'.repeat(500);
  const from = text.indexOf('value') + 5;
  let state = EditorState.create({ doc: text, selection: { anchor: from }, extensions: liveModeExtensions({ largeDocument: true }) });
  state = state.update({ changes: { from, insert: 'x' }, selection: { anchor: from + 1 },
    annotations: Transaction.userEvent.of('input.type') }).state;
  assert.equal(hasMappedLiveInputPresentation(state), false,
    'a locally rebuilt code block still requires its other content consumers to refresh');
  state = state.update({ selection: { anchor: 4 } }).state;
  state = state.update({ changes: { from: 4, insert: 'x' }, selection: { anchor: 5 },
    annotations: Transaction.userEvent.of('input.type') }).state;
  assert.equal(hasMappedLiveInputPresentation(state), false,
    'a later plain key must not certify earlier unrefreshed structural edits');
}

{
  const text = 'Reference[^].\n\n[^note]: Known definition.\n\n' + 'Ordinary paragraph.\n\n'.repeat(500);
  const from = text.indexOf('[^') + 2;
  const state = EditorState.create({ doc: text, selection: { anchor: from }, extensions: liveModeExtensions({ largeDocument: true }) });
  assert.equal(parseFootnotes(state).references.length, 0);
  const next = state.update({ changes: { from, insert: 'note' }, selection: { anchor: from + 4 },
    annotations: Transaction.userEvent.of('input.type') }).state;
  const fresh = EditorState.create({ doc: next.doc.toString(), extensions: editorMarkdownLanguage });
  assert.deepEqual(parseFootnotes(next).references.map(reference => [reference.label, reference.number]),
    parseFootnotes(fresh).references.map(reference => [reference.label, reference.number]),
    'filling an empty footnote marker must not preserve a cache that had no reference');
  assert.equal(parseFootnotes(next).references[0]?.number, 1);
  const listText = '- [^note]\n\n[^note]: Definition.\n\n' + 'Ordinary paragraph.\n\n'.repeat(500);
  const list = EditorState.create({ doc: listText, selection: { anchor: 2 }, extensions: liveModeExtensions({ largeDocument: true }) });
  const indented = list.update({ changes: { from: 2, insert: '    ' }, selection: { anchor: 6 },
    annotations: Transaction.userEvent.of('input.type') }).state;
  const freshIndented = EditorState.create({ doc: indented.doc.toString(), extensions: editorMarkdownLanguage });
  assert.equal(parseFootnotes(freshIndented).references.length, 0, 'the changed list padding must turn the marker into literal code');
  assert.deepEqual(parseFootnotes(indented).references.map(reference => [reference.label, reference.number]),
    parseFootnotes(freshIndented).references.map(reference => [reference.label, reference.number]),
    'moving a marker into code must retire its old global numbering');
}

{
  const embeddedMarkdown = markdown({ base: markdownLanguage, extensions: [{ wrap: parseMixed(node =>
    node.name === 'CodeText' ? { parser: markdownLanguage.parser } : null) }] });
  const text = '```markdown\nPlain code body\n```\n\n' + 'Ordinary paragraph.\n\n'.repeat(500);
  const from = text.indexOf('body') + 4;
  let state = EditorState.create({ doc: text, selection: { anchor: from },
    extensions: [Prec.high(embeddedMarkdown), liveModeExtensions({ largeDocument: true })] });
  ensureSyntaxTree(state, state.doc.length, 2_000);
  state = state.update({ effects: refreshLiveDecorationsAfterSearchEffect.of(true) }).state;
  const tree = ensureSyntaxTree(state, state.doc.length, 2_000)!;
  assert.equal(tree.resolveInner(from, -1).name, 'Paragraph', 'the fixture must enter an embedded Markdown paragraph');
  assert.equal(tree.cursor(IterMode.IgnoreMounts).moveTo(from, -1).name, 'CodeText', 'the outer Markdown must still own a literal code body');
  const next = state.update({ changes: { from, insert: 'x' }, selection: { anchor: from + 1 },
    annotations: Transaction.userEvent.of('input.type') }).state;
  assert.equal(hasMappedLiveInputPresentation(next), false, 'embedded Markdown code must never provide ordinary-prose structure proof');
  const retired = next.update({ effects: supersedeLiveInputDerivedWork() }).state;
  assert.equal(getLivePresentationDecorations(retired), getLivePresentationDecorations(next),
    'an embedded Markdown code edit must rebuild its closed outer fence without leaving a whole-document repair for settlement');
  const literal = EditorState.create({ doc: '````markdown\n```mermaid\ngraph TD; A-->B\n```\n\n| A | B |\n| --- | --- |\n| 1 | 2 |\n````\n',
    extensions: embeddedMarkdown });
  const literalTree = ensureSyntaxTree(literal, literal.doc.length, 2_000)!;
  assert.deepEqual(getLiveRenderedBlocks(literal, { tree: literalTree }), [],
    'Markdown embedded in a literal code fence must not contribute rendered Mermaid or fallback table blocks');
}

{
  const text = 'EDIT\n\n' + '```json\n{ "value": 1 }\n```\n\n'.repeat(600);
  let state = EditorState.create({ doc: text, extensions: [editorMarkdownLanguage, longCodeBlockSessionUiExtension()] });
  ensureSyntaxTree(state, state.doc.length, 2_000);
  state = state.update({}).state;
  const read = Text.prototype.line;
  let calls = 0;
  Text.prototype.line = function(number: number) { calls++; return read.call(this, number); };
  try {
    state = state.update({ selection: { anchor: 2 } }).state;
    state = state.update({ effects: StateEffect.define<boolean>().of(true) }).state;
  } finally { Text.prototype.line = read; }
  assert.ok(calls < 50, `unchanged code block session UI must not rediscover all fences on caret/effect transactions (${calls} reads)`);
}

{
  const text = '```js\nlet value = 1;\n```\n\n**Paragraph** and reference[^note].\n\n[^note]: Definition.\n';
  const plain = markdownLanguage.parser.parse(text);
  const mixed = markdownLanguage.parser.configure({ wrap: parseMixed(node => node.name === 'CodeText'
    ? { parser: javascriptLanguage.parser } : null) }).parse(text);
  assert.notEqual(plain.toString(), mixed.toString(), 'the fixture must include completed embedded language syntax');
  assert.ok(hasSameLiveMarkdownSyntax(plain, mixed), 'embedded code parsing must not invalidate identical outer Markdown presentation');
  assert.equal(hasSameLiveMarkdownSyntax(plain, markdownLanguage.parser.parse(text.replace('**Paragraph**', 'Plain content'))), false,
    'actual Markdown structure changes must not be certified by embedded-language equivalence');
  assert.equal(hasSameLiveMarkdownSyntax(plain, markdownLanguage.parser.parse(text.slice(0, 24))), false,
    'an unfinished outer Markdown tree must not certify complete presentation');
  const missingTail = new Tree(plain.type, plain.children.slice(0, 1), plain.positions.slice(0, 1), plain.length);
  assert.equal(hasSameLiveMarkdownSyntax(missingTail, mixed), false,
    'matching document length must not hide unparsed paragraphs or late references outside embedded code');
  const edit = EditorState.create({ doc: text }).update({ changes: { from: text.indexOf('value'), insert: 'x' } });
  const changed = markdownLanguage.parser.parse(edit.newDoc.toString());
  const code = plain.topNode.firstChild!, changedCode = changed.topNode.firstChild!;
  assert.ok(hasSameLiveMarkdownOutsideBlock(plain, changed, edit.changes, code, changedCode));
  const changedMissingTail = new Tree(changed.type, changed.children.slice(0, 1), changed.positions.slice(0, 1), changed.length);
  assert.equal(hasSameLiveMarkdownOutsideBlock(plain, changedMissingTail, edit.changes, code, changedCode), false,
    'an inline edit must not certify missing Markdown outside its block even when document lengths match');
}

{
  const text = '**Filler**\n\n'.repeat(80_000) + 'Late reference[^late].\n\n[^late]: Definition.';
  const state = EditorState.create({ doc: text, extensions: editorMarkdownLanguage });
  parseFootnotes(state);
  assert.ok(ensureSyntaxTree(state, state.doc.length, 2_000), 'the late-footnote fixture must finish parsing');
  const complete = parseFootnotes(state);
  assert.equal(complete.references.length, 1, 'publishing the complete tree must invalidate a partial footnote cache for the same text');
  assert.equal(complete.references[0].definition?.label, 'late');
}

// Cover empty/final lines, text-tree branch boundaries and UTF-16 positions.
for (const text of ['', '\n', 'a\n', '\n\n', '汉字\n😀\nlast',
  Array.from({ length: 4_097 }, (_, index) => index % 7 ? `line ${index} 😀` : '').join('\n')]) {
  const document = EditorState.create({ doc: text }).doc;
  const actual = [...documentLines(document)];
  assert.equal(actual.length, document.lines);
  for (const line of actual) {
    const expected = document.line(line.number);
    assert.deepEqual(line, { from: expected.from, to: expected.to, number: expected.number,
      text: expected.text, length: expected.length });
  }
}

{
  const state = EditorState.create({ doc: 'No table here.\n'.repeat(12_000), extensions: editorMarkdownLanguage });
  const tree = ensureSyntaxTree(state, state.doc.length, 2_000)!;
  const iterLines = Text.prototype.iterLines;
  let walked = 0;
  Text.prototype.iterLines = function (from = 1, to = this.lines + 1) {
    if (this === state.doc) walked += to - from;
    return iterLines.call(this, from, to);
  };
  try {
    assert.deepEqual(getLiveRenderedBlocks(state, { tree }), []);
  } finally { Text.prototype.iterLines = iterLines; }
  assert.equal(walked, 0, 'block discovery must skip the table walk when the text contains no pipes');
}

// A plain document still exercises Live's HTML, list, table, tag and conflict
// fallbacks. Count random line lookups rather than imposing machine-speed limits.
const original = 'Plain paragraph with ordinary words.\n\n'.repeat(2_500) + 'EDIT';
const readLine = Text.prototype.line;
let lookups = 0;
Text.prototype.line = function(number: number) {
  lookups += 1;
  return readLine.call(this, number);
};
try {
  let state = EditorState.create({
    doc: original,
    extensions: liveModeExtensions({ largeDocument: true })
  });
  state = state.update({
    changes: { from: original.length, insert: 'x' },
    annotations: Transaction.userEvent.of('input.type')
  }).state;
  lookups = 0;
  state = state.update({
    changes: { from: original.length, to: original.length + 1 },
    annotations: Transaction.userEvent.of('undo')
  }).state;
  assert.equal(state.doc.toString(), original, 'history must restore the exact text');
  console.log(`Live plain-text undo: ${lookups} random line lookups for ${state.doc.lines} lines`);
  assert.ok(lookups < state.doc.lines * 2,
    'whole-document fallbacks must traverse text sequentially instead of repeatedly seeking every line');
} finally {
  Text.prototype.line = readLine;
}

const checkpointText = 'EDIT\n\n' + '**Formatted paragraph**\n\n'.repeat(500);
const mainDecorations = getLivePresentationDecorations;
let checkpointState = EditorState.create({ doc: checkpointText, selection: { anchor: 4 },
  extensions: liveModeExtensions({ largeDocument: true }) });
const beforeInput = mainDecorations(checkpointState);
for (let index = 0; index < 5; index += 1) {
  checkpointState = checkpointState.update({ changes: { from: 4 + index, insert: 'x' },
    selection: { anchor: 5 + index }, annotations: Transaction.userEvent.of('input.type') }).state;
}
checkpointState = checkpointState.update({ changes: { from: 4, to: 9 }, selection: { anchor: 4 },
  annotations: Transaction.userEvent.of('undo') }).state;
assert.equal(checkpointState.doc.toString(), checkpointText);
assert.equal(mainDecorations(checkpointState), beforeInput,
  'undoing plain prose to the exact text and selection must reuse its complete Live presentation');

const unrelatedEffect = StateEffect.define<boolean>();
for (const invalidation of ['selection', 'effect', 'presentation', 'reconfigure', 'syntax', 'external', 'small'] as const) {
  let state = EditorState.create({ doc: checkpointText, selection: { anchor: 4 },
    extensions: liveModeExtensions({ largeDocument: invalidation !== 'small' }) });
  const initial = mainDecorations(state);
  const inserted = invalidation === 'syntax' ? '*' : 'x';
  state = state.update({ changes: { from: 4, insert: inserted }, selection: { anchor: 5 },
    annotations: invalidation === 'external' ? [] : Transaction.userEvent.of('input.type') }).state;
  if (invalidation === 'selection') {
    state = state.update({ selection: { anchor: 0 } }).state;
    state = state.update({ selection: { anchor: 5 } }).state;
  } else if (invalidation === 'effect') {
    state = state.update({ effects: unrelatedEffect.of(true) }).state;
  } else if (invalidation === 'presentation') {
    state = state.update({ effects: setLiveDocumentIdleEffect.of(true) }).state;
  } else if (invalidation === 'reconfigure') {
    state = state.update({ effects: StateEffect.appendConfig.of(EditorState.tabSize.of(8)) }).state;
  }
  state = state.update({ changes: { from: 4, to: 5 }, selection: { anchor: 4 },
    annotations: Transaction.userEvent.of('undo') }).state;
  assert.equal(state.doc.toString(), checkpointText);
  assert.notEqual(mainDecorations(state), initial, `${invalidation}: rebuild instead of restoring an inapplicable checkpoint`);
}
console.log('Live history checkpoints preserve exact text/selection and reject changed presentation contexts');

const decorationShape = (set: DecorationSet) => {
  const ranges: unknown[] = [];
  for (const cursor = set.iter(); cursor.value; cursor.next()) {
    const spec = cursor.value.spec;
    ranges.push([cursor.from, cursor.to, spec.class, spec.attributes, spec.block, spec.widget?.constructor.name]);
  }
  return ranges;
};
const prosePrefix = '**Prefix formatting**\n\n' + 'Ordinary filler.\n\n'.repeat(100);
for (const paragraph of ['Plain prose', '中文正文', 'NATIVE_EDIT_TARGET', 'Sentence with punctuation.', 'Two lines\nPlain second line']) {
  const text = prosePrefix + paragraph;
  for (const operation of ['insert', 'delete', 'space'] as const) {
    const from = operation === 'delete'
      ? prosePrefix.length + paragraph.search(/[\p{L}\p{N}][^\p{L}\p{N}]*$/u) : text.length;
    const to = operation === 'delete' ? from + 1 : from;
    const insert = operation === 'delete' ? '' : operation === 'space' ? ' ' : 'x';
    const state = EditorState.create({ doc: text, selection: { anchor: to }, extensions: liveModeExtensions({ largeDocument: true }) });
    const next = state.update({ changes: { from, to, insert }, selection: { anchor: from + insert.length },
      annotations: Transaction.userEvent.of('input.type') }).state;
    const fresh = EditorState.create({ doc: next.doc, selection: next.selection, extensions: liveModeExtensions({ largeDocument: true }) });
    assert.deepEqual(decorationShape(mainDecorations(next)), decorationShape(mainDecorations(fresh)),
      `${paragraph}/${operation}: the input frame must match a fresh authoritative presentation`);
    const positioned = next.update({ selection: { anchor: next.selection.main.head - 1 } }).state;
    assert.equal(mainDecorations(positioned), mainDecorations(next), 'same-line plain caret navigation must reuse the full presentation');
  }
}
for (const paragraph of ['plain $raw', 'plain #tag', 'plain file:///tmp/example', 'plain | table', '[^unclosed', 'x'.repeat(4_100)]) {
  const text = prosePrefix + paragraph;
  const state = EditorState.create({ doc: text, selection: { anchor: text.length }, extensions: liveModeExtensions({ largeDocument: true }) });
  const next = state.update({ changes: { from: text.length, insert: 'x' }, selection: { anchor: text.length + 1 },
    annotations: Transaction.userEvent.of('input.type') }).state;
  const full = next.update({ effects: refreshLiveDecorationsAfterSearchEffect.of(true) }).state;
  assert.deepEqual(decorationShape(mainDecorations(next)), decorationShape(mainDecorations(full)),
    'local inline input must rebuild raw helper presentation from the complete Markdown context');
}
for (const paragraph of ['<div>unclosed', 'x'.repeat(32_769)]) {
  const text = prosePrefix + paragraph;
  const state = EditorState.create({ doc: text, selection: { anchor: text.length }, extensions: liveModeExtensions({ largeDocument: true }) });
  const next = state.update({ changes: { from: text.length, insert: 'x' }, selection: { anchor: text.length + 1 },
    annotations: Transaction.userEvent.of('input.type') }).state;
  assert.ok(mainDecorations(next).size <= mainDecorations(state).size,
    'raw helper syntax and oversized paragraphs must keep the bounded fallback path');
}
{
  const text = prosePrefix + 'Plain middle paragraph.\n\n**Later formatting**\n\n[local](sample.md)\n\n$$\nx^2\n$$';
  const state = EditorState.create({ doc: text, selection: { anchor: prosePrefix.length + 2 },
    extensions: liveModeExtensions({ largeDocument: true }) });
  const next = state.update({ selection: { anchor: prosePrefix.length + 3 } }).state;
  const fresh = EditorState.create({ doc: next.doc, selection: next.selection,
    extensions: liveModeExtensions({ largeDocument: true }) });
  assert.equal(mainDecorations(next), mainDecorations(state), 'plain caret navigation must preserve later rich blocks');
  assert.deepEqual(decorationShape(mainDecorations(next)), decorationShape(mainDecorations(fresh)),
    'middle paragraph caret navigation must match a fresh authoritative presentation');
}
console.log('Inline input matches full builds; definitions, HTML and oversized blocks retain conservative refresh');

{
  const text = '# Heading **bold**\n\nBody *italic* with a [**link**](sample.md).\n\nSecond heading\n---\n\n'
    + 'More ~~strike~~ ==highlight== `literal # $ []` and H~2~ x^2^.\n\n<https://example.com>\n\n'
    + '- List **item**\n- [ ] Checklist\n\n> Quoted **body**\n> second line\n\n1. Ordered *item*\n2. next\n\n'
    + ('## Distant **heading**\n\nParagraph *with* `code`.\n\n').repeat(600)
    + '[Distant link](far.md)';
  let state = EditorState.create({ doc: text, selection: { anchor: text.indexOf('Body') + 2 },
    extensions: liveModeExtensions({ largeDocument: true }) });
  ensureSyntaxTree(state, state.doc.length, 2_000);
  state = state.update({}).state;
  for (const position of [2, text.indexOf('Body') + 5, text.indexOf('Second heading') + 2, text.indexOf('More') + 2,
    text.indexOf('https') + 4, text.indexOf('List') + 2, text.indexOf('Checklist') + 2, text.indexOf('Quoted') + 2,
    text.indexOf('Ordered') + 2, text.indexOf('\n\n') + 1]) {
    const read = Text.prototype.line;
    let calls = 0;
    Text.prototype.line = function(number: number) { calls++; return read.call(this, number); };
    try {
      state = state.update({ effects: setLivePointerSelectionActiveEffect.of({ active: true, preservedLine: null }) }).state;
      state = state.update({ selection: { anchor: position } }).state;
      state = state.update({ effects: setLivePointerSelectionActiveEffect.of({ active: false, preservedLine: null }) }).state;
    } finally { Text.prototype.line = read; }
    assert.ok(calls < 200, `collapsed pointer selection must update nearby presentation instead of the whole document (${calls} line reads)`);
    const fresh = state.update({ effects: unrelatedEffect.of(true) }).state;
    assert.deepEqual(decorationShape(mainDecorations(state)), decorationShape(mainDecorations(fresh)),
      'pointer selection must retain authoritative formatting and distant widgets');
  }
}
console.log('Live pointer selection keeps local work bounded and matches complete presentation');

{
  const text = 'Body **formatted text** and prose.\n\n' + '## Distant heading\n\nParagraph *with* formatting.\n\n'.repeat(600);
  let state = EditorState.create({ doc: text, selection: { anchor: 2 }, extensions: liveModeExtensions({ largeDocument: true }) });
  ensureSyntaxTree(state, state.doc.length, 2_000);
  state = state.update({}).state;
  for (const selection of [{ anchor: 7, head: 16 }, { anchor: 25 }, { anchor: 3, head: 30 }]) {
    const read = Text.prototype.line;
    let calls = 0;
    Text.prototype.line = function(number: number) { calls++; return read.call(this, number); };
    try { state = state.update({ selection }).state; }
    finally { Text.prototype.line = read; }
    assert.ok(calls < 200, `entering/leaving a word selection must not rebuild distant blocks (${calls} line reads)`);
    const fresh = state.update({ effects: unrelatedEffect.of(true) }).state;
    assert.deepEqual(decorationShape(mainDecorations(state)), decorationShape(mainDecorations(fresh)));
  }
}

{
  const text = '$$\nx^2 + 1\n$$\n\nBody **formatted text** and prose.\n\n<div>HTML body</div>\n\n'
    + '## Distant heading\n\nParagraph *with* formatting.\n\n'.repeat(600);
  let state = EditorState.create({ doc: text, selection: { anchor: text.indexOf('Body') },
    extensions: liveModeExtensions({ largeDocument: true }) });
  ensureSyntaxTree(state, state.doc.length, 2_000); state = state.update({}).state;
  for (const effect of [setLatexMathBlockModeEffect.of({ anchor: 0, mode: 'source' }),
    setHtmlEditingRangeEffect.of({ from: text.indexOf('<div>'), to: text.indexOf('</div>') + 6 }),
    setHtmlEditingRangeEffect.of(null), setLatexMathBlockModeEffect.of({ anchor: 0, mode: 'preview' })]) {
    const read = Text.prototype.line;
    let calls = 0;
    Text.prototype.line = function(number: number) { calls++; return read.call(this, number); };
    try {
      state = state.update({ effects: effect }).state;
      state = state.update({ selection: { anchor: text.indexOf('Body') + 6, head: text.indexOf('Body') + 12 } }).state;
    } finally { Text.prototype.line = read; }
    assert.ok(calls < 250, `local block mode and text selection must keep distant work bounded (${calls} line reads)`);
    const authoritative = state.update({ effects: StateEffect.define<boolean>().of(true) }).state;
    assert.deepEqual(decorationShape(mainDecorations(state)), decorationShape(mainDecorations(authoritative)),
      'local invalidation must match a full build with the same manual block modes');
  }
}

{
  const text = '---\ntitle: Example\naliases: [one, two]\ndraft: false\nhomepage: https://example.com\nvalue: "`code`"\n---\n\n# Body\n\n'
    + '## Distant **heading**\n\n'.repeat(600);
  let state = EditorState.create({ doc: text, selection: { anchor: text.indexOf('title:') + 2 },
    extensions: liveModeExtensions({ largeDocument: true }) });
  ensureSyntaxTree(state, state.doc.length, 2_000);
  state = state.update({}).state;
  assert.ok(parseFrontmatter(state), 'the frontmatter projection fixture must contain valid YAML');
  for (const position of [text.indexOf('draft:') + 2, text.indexOf('aliases:') + 2, 1,
    text.indexOf('value:') + 2, text.indexOf('# Body') + 2, text.lastIndexOf('---') + 1]) {
    for (const spec of [
      { effects: setLivePointerSelectionActiveEffect.of({ active: true, preservedLine: null }) },
      { selection: { anchor: position } },
      { effects: setLivePointerSelectionActiveEffect.of({ active: false, preservedLine: null }) }
    ]) {
      const read = Text.prototype.line;
      let calls = 0;
      Text.prototype.line = function(number: number) { calls++; return read.call(this, number); };
      try { state = state.update(spec).state; } finally { Text.prototype.line = read; }
      assert.ok(calls < 300, `frontmatter caret work must stay local (${calls} line reads)`);
      const authoritative = state.update({ effects: refreshLiveDecorationsAfterSearchEffect.of(true) }).state;
      assert.deepEqual(decorationShape(mainDecorations(state)), decorationShape(mainDecorations(authoritative)),
        'frontmatter pointer phases must preserve array pills, boundary labels, URLs and inline style ordering');
    }
  }
}
console.log('Frontmatter pointer phases match authoritative presentation with bounded local work');

{
  const block = '## Section\n\nParagraph with an image ![shape](shape.svg), $x^2$, <kbd>Ctrl</kbd>, #aabbcc and a footnote[^n].\n\n'
    + '1. Parent\n   - Child **bold**\n\n   ```json\n   { "value": 1 }\n   ```\n\n> [!NOTE]\n> Quoted *text*.\n\n'
    + '```math\nx^2 + y^2\n```\n\nAfter formula.\n\n';
  const text = block.repeat(200) + '\n[^n]: Definition with **formatting**.\n\n    Continued paragraph.\n';
  const images: ImagePresentationFactory = { acquire: () => () => {}, preload: async () => {}, getIntrinsicSize: () => null,
    create() { throw new Error('State-only presentation checks must not mount image DOM'); },
    whenVisiblePresentationsSettle: async () => {}, externalDocumentPresented() {}, dispose() {} };
  let state = EditorState.create({ doc: text, extensions: [liveModeExtensions({ largeDocument: true }), imagePresentationFactoryFacet.of(images)] });
  ensureSyntaxTree(state, state.doc.length, 2_000);
  state = state.update({ effects: refreshLiveDecorationsAfterSearchEffect.of(true) }).state;
  let placeholders = 0, controls = 0;
  for (const cursor = mainDecorations(state).iter(); cursor.value; cursor.next()) {
    const widget = cursor.value.spec.widget;
    if (!widget) continue;
    if (widget.constructor.name === 'ViewportWidgetPlaceholder') placeholders++;
    else controls++;
  }
  assert.ok(placeholders >= 190 && controls < 100,
    `large documents must retain offscreen source/height without thousands of UI instances (${placeholders}/${controls})`);
  const distantWidgets = (source: EditorState) => {
    const widgets: WidgetType[] = [];
    mainDecorations(source).between(block.length * 30, block.length * 60, (_from, _to, value) => {
      if (value.spec.widget) widgets.push(value.spec.widget);
    });
    return widgets;
  };
  const untouched = distantWidgets(state);
  assert.ok(untouched.length >= 30);
  const distant = getLiveRenderedBlocks(state, { includeSelectedMath: true }).filter(block => block.kind === 'math')[80]!;
  const originalLine = Object.getOwnPropertyDescriptor(distant, 'startLine')!;
  let distantReads = 0;
  Object.defineProperty(distant, 'startLine', { configurable: true, get() { distantReads++; return originalLine.value; } });
  try {
    const start = text.indexOf('Paragraph');
    state.update({ selection: { anchor: start, head: start + block.length * 4 } }).state;
  } finally { Object.defineProperty(distant, 'startLine', originalLine); }
  assert.ok(distantReads < 8, `a multiline selection must not rescan every display per row (${distantReads} distant reads)`);
  for (const anchor of [text.length, text.indexOf('x^2 +', block.length * 140), 0]) {
    state = state.update({ selection: { anchor } }).state;
    const after = distantWidgets(state);
    assert.ok(after.length === untouched.length && after.every((widget, i) => widget === untouched[i]),
      'A caret jump must retain the identities of unrelated offscreen widgets');
    const full = state.update({ effects: refreshLiveDecorationsAfterSearchEffect.of(true) }).state;
    assert.deepEqual(decorationShape(mainDecorations(state)), decorationShape(mainDecorations(full)));
  }
  for (const target of ['Child', '"value"', 'image', 'Quoted', 'x^2 +', 'After formula', 'Definition', 'Continued', '\n\n']) {
    const position = text.indexOf(target, target === 'Definition' || target === 'Continued' ? 0 : block.length * 99)
      + (target === '\n\n' ? 1 : 2);
    for (const spec of [
      { effects: setLivePointerSelectionActiveEffect.of({ active: true, preservedLine: null }) },
      { selection: { anchor: position } },
      { effects: setLivePointerSelectionActiveEffect.of({ active: false, preservedLine: null }) }
    ]) {
      const read = Text.prototype.line;
      let calls = 0;
      Text.prototype.line = function(number: number) { calls++; return read.call(this, number); };
      try { state = state.update(spec).state; } finally { Text.prototype.line = read; }
      assert.ok(calls < 1_000, `${target}: rich pointer work must not traverse distant document lines (${calls} reads)`);
      const authoritative = state.update({ effects: refreshLiveDecorationsAfterSearchEffect.of(true) }).state;
      assert.deepEqual(decorationShape(mainDecorations(state)), decorationShape(mainDecorations(authoritative)),
        `${target}: local rich presentation must match a complete rebuild in every pointer phase`);
    }
  }
}
console.log('Rich Live caret invalidation preserves complete presentation with local work');

{
  const text = 'First[^a][^b] and repeated[^a].\n\nOrdinary **body**.\n\n'
    + '[^a]: Definition paragraph.\n\n    Continued paragraph.\n\n    - Nested item.\n\n'
    + '[^b]: Other definition.\n';
  for (const position of [text.indexOf('Definition') + 3, text.indexOf('paragraph.') + 'paragraph.'.length,
    text.indexOf('Continued') + 3, text.indexOf('Nested') + 3, text.indexOf('][^b]') + 1,
    text.indexOf('body') + 2, text.indexOf('[^a]') + 2]) {
    let state = EditorState.create({ doc: text, selection: { anchor: position }, extensions: liveModeExtensions({ largeDocument: true }) });
    ensureSyntaxTree(state, state.doc.length, 2_000);
    state = state.update({ effects: refreshLiveDecorationsAfterSearchEffect.of(true) }).state;
    const next = state.update({ changes: { from: position, insert: 'x' }, selection: { anchor: position + 1 },
      annotations: Transaction.userEvent.of('input.type') }).state;
    // A new Text identity prevents an incorrect projected cache from becoming
    // its own reference result during a forced presentation refresh.
    const fresh = EditorState.create({ doc: next.doc.toString(), extensions: editorMarkdownLanguage });
    ensureSyntaxTree(fresh, fresh.doc.length, 2_000);
    assert.deepEqual(parseFootnotes(next), parseFootnotes(fresh), 'inline footnote projection must match independent source parsing');
  }
}

{
  const prefix = '**Prefix formatting**\n\nPlain middle paragraph';
  const text = prefix + '\n\n' + 'Ordinary filler.\n\n'.repeat(2_500) + '**Later formatting**\n\n[local](sample.md)';
  const state = EditorState.create({ doc: text, selection: { anchor: prefix.length },
    extensions: liveModeExtensions({ largeDocument: true }) }).update({}).state;
  const next = state.update({ changes: { from: prefix.length, insert: 'x' },
    selection: { anchor: prefix.length + 1 }, annotations: Transaction.userEvent.of('input.type') }).state;
  const fresh = EditorState.create({ doc: next.doc, selection: next.selection,
    extensions: liveModeExtensions({ largeDocument: true }) });
  assert.deepEqual(decorationShape(mainDecorations(next)), decorationShape(mainDecorations(fresh)),
    'plain middle input must retain the authoritative presentation and positions of later rich blocks');
}
for (const suffix of ['**Formatted paragraph**\n\n'.repeat(1_500), '$x$\n\n'.repeat(550)]) {
  const state = EditorState.create({ doc: 'EDIT\n\n' + suffix, selection: { anchor: 4 },
    extensions: liveModeExtensions({ largeDocument: true }) }).update({}).state;
  const next = state.update({ changes: { from: 4, insert: 'x' }, selection: { anchor: 5 },
    annotations: Transaction.userEvent.of('input.type') }).state;
  assert.equal(mainDecorations(next).size, mainDecorations(state).size,
    'dense ordinary marks and supported widgets must preserve complete geometry without a full rebuild');
  const fresh = EditorState.create({ doc: next.doc, selection: next.selection, extensions: liveModeExtensions({ largeDocument: true }) });
  assert.deepEqual(decorationShape(mainDecorations(next)), decorationShape(mainDecorations(fresh)));
}
{
  const state = EditorState.create({ doc: 'x'.repeat(140_000) });
  const change = state.update({ changes: { from: 0, insert: 'a' } });
  const unknown = Decoration.set([Decoration.widget({ widget: new class extends WidgetType {}(), side: 1 }).range(1)]);
  assert.equal(mapStableLiveDecorations(unknown, change.changes, change.state), undefined,
    'unknown widget position semantics must retain the authoritative fallback');
  const mark = Decoration.mark({ class: 'budget' });
  const excessive = Decoration.set(Array.from({ length: 131_073 }, (_, index) => mark.range(index, index + 1)));
  assert.equal(mapStableLiveDecorations(excessive, change.changes, change.state), undefined,
    'the initial partition must remain bounded for extreme decoration counts');
}
{
  const state = EditorState.create({ doc: 'x'.repeat(100_010) });
  const mark = Decoration.mark({ class: 'shared-input-presentation' });
  let sideReads = 0;
  const endSide = mark.endSide;
  Object.defineProperty(mark, 'endSide', { get() { sideReads++; return endSide; } });
  class PositionedWidget extends WidgetType {
    constructor(readonly from: number) { super(); }
    [mapLiveWidgetPositions](changes: import('@codemirror/state').ChangeDesc) { return new PositionedWidget(changes.mapPos(this.from)); }
  }
  const original = Decoration.set([...Array.from({ length: 20_000 }, (_, index) => mark.range(10 + index * 5, 12 + index * 5)),
    Decoration.widget({ widget: new PositionedWidget(100_009), side: 1 }).range(100_009)]);
  const prepared = prepareLiveWidgetPositions(original);
  const change = state.update({ changes: { from: 0, insert: 'a' } });
  const mapped = mapStableLiveDecorations(prepared, change.changes, change.state)!;
  sideReads = 0;
  RangeSet.compare([prepared], [mapped.decorations], change.changes, {
    compareRange() { assert.fail('unchanged distant marks must compare equal'); },
    comparePoint() { /* The positioned control changes; distant marks do not. */ }
  });
  assert.ok(sideReads < 1_000, `the first input must share accepted chunks, rather than compare every distant mark (${sideReads} reads)`);
  console.log(`First mapped input shares distant mark chunks: ${sideReads} boundary reads for 20,000 marks`);
}
{
  class IndependentBlock extends WidgetType {
    readonly [liveWidgetPositionsIndependent] = true;
    [mapLiveWidgetPositions]() { return this; }
  }
  const mark = Decoration.mark({ class: 'shared-offscreen-presentation' });
  const nestedMark = Decoration.mark({ class: 'nested-offscreen-presentation' });
  let pointReads = 0;
  const point = mark.point;
  Object.defineProperty(mark, 'point', { get() { pointReads++; return point; } });
  Object.defineProperty(nestedMark, 'point', { get() { pointReads++; return point; } });
  const ranges = Array.from({ length: 20_000 }, (_, index) => [mark.range(10 + index * 5, 12 + index * 5), nestedMark.range(10 + index * 5, 12 + index * 5)]).flat();
  for (let index = 0; index < 200; index++) ranges.push(Decoration.replace({ block: true, widget: new IndependentBlock() }).range(13 + index * 500, 14 + index * 500));
  const state = EditorState.create({ doc: 'x'.repeat(100_010) });
  const before = prepareLiveWidgetPositions(Decoration.set(ranges, true));
  const change = state.update({ changes: { from: 0, insert: 'a' } });
  const after = mapStableLiveDecorations(before, change.changes, change.state)!;
  pointReads = 0;
  RangeSet.compare([before], [after.decorations], change.changes, {
    compareRange() {}, comparePoint(from, to, left, right) { assert.fail(`mapped independent blocks must remain equal: ${from}..${to} ${left?.spec.widget?.constructor.name}/${right?.spec.widget?.constructor.name} same=${left === right}`); }
  }, 0);
  assert.ok(pointReads < 1_000, `height comparison must skip unchanged marks beside offscreen blocks (${pointReads} reads)`);
  console.log(`Height comparison with offscreen blocks: ${pointReads} mark reads for 20,000 marks`);
}
console.log('Middle prose preserves supported widgets; partitioned dense presentation keeps bounded work and conservative fallbacks');
{
  const text = 'EDIT\n\n' + '> ## **Nested heading** and *emphasis* with [link](sample.md).\n\n'.repeat(600);
  let state = EditorState.create({ doc: text, selection: { anchor: 4 }, extensions: liveModeExtensions({ largeDocument: true }) });
  ensureSyntaxTree(state, state.doc.length, 2_000);
  state = state.update({}).state;
  let pointReads = 0;
  const values = new Set<Decoration>();
  for (const it = mainDecorations(state).iter(); it.value; it.next()) if (!it.value.point) values.add(it.value);
  for (const value of values) Object.defineProperty(value, 'point', { get() { pointReads++; return false; } });
  const change = state.update({ changes: { from: 4, insert: 'x' }, selection: { anchor: 5 }, annotations: Transaction.userEvent.of('input.type') });
  const sets = (state: EditorState) => state.facet(EditorView.decorations).filter((set): set is DecorationSet => typeof set !== 'function');
  pointReads = 0;
  RangeSet.compare(sets(state), sets(change.state), change.changes, { compareRange() {}, comparePoint() {} }, 0);
  assert.ok(pointReads < 1_000, `real nested Live presentation must exclude ordinary marks from height comparison (${pointReads} reads)`);
  console.log(`Nested production Live height comparison: ${pointReads} ordinary mark reads`);
}
{
  class PositionedControl extends WidgetType {
    constructor(readonly from: number) { super(); }
    [mapLiveWidgetPositions](changes: import('@codemirror/state').ChangeDesc) { return new PositionedControl(changes.mapPos(this.from)); }
  }
  const state = EditorState.create({ doc: 'x\n'.repeat(40_010) });
  const line = Decoration.line({ class: 'shared-height-line' });
  const endSide = line.endSide;
  let reads = 0;
  Object.defineProperty(line, 'endSide', { get() { reads++; return endSide; } });
  const ranges = Array.from({ length: 20_000 }, (_, index) => line.range(10 + index * 4));
  const position = 80_006;
  ranges.push(Decoration.widget({ widget: new PositionedControl(position), side: 1 }).range(position));
  const before = prepareLiveWidgetPositions(Decoration.set(ranges, true));
  const spec = line.spec;
  let specReads = 0;
  Object.defineProperty(line, 'spec', { get() { specReads++; return spec; } });
  const change = state.update({ changes: { from: 0, insert: 'a' } });
  const after = mapStableLiveDecorations(before, change.changes, change.state)!;
  assert.ok(specReads < 1_000, `widget rebasing must use its sparse index rather than inspect every line decoration (${specReads} reads)`);
  reads = 0;
  RangeSet.compare(liveWidgetPresentationLayers(before), liveWidgetPresentationLayers(after.decorations), change.changes,
    { compareRange() {}, comparePoint() {} }, 0);
  assert.ok(reads < 1_000, `one shifted control must not rebuild every unchanged line-point chunk (${reads} reads)`);
  console.log(`One shifted control retains 20,000 line points: ${reads} boundary reads`);
}
