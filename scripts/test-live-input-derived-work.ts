import assert from 'node:assert/strict';
import { EditorState, Transaction } from '@codemirror/state';
import { markdown } from '@codemirror/lang-markdown';
import { Decoration, WidgetType } from '@codemirror/view';
import { mapStableLiveDecorations, prepareLiveWidgetPositions, replaceLivePresentationRanges,
  hasLiveWidgetEditingPreview, refreshLiveWidgetPreviews, liveWidgetEditingPreview, mapLiveWidgetPositions } from '../webview/src/editor/liveWidgetPositions';
import { editorSearch } from '../webview/src/editor/searchPresentation';
import { displayMathResultField } from '../webview/src/helpers/displayMathEditing';
import { diagnosticDataField, setDiagnosticsEffect } from '../webview/src/helpers/diagnostics';
import { batchPositionMapper } from '../webview/src/editor/changePositions';
import {
  createLiveInputDerivedWorkScheduler,
  isLiveInputNestedProjection,
  liveInputDerivedWorkExtensions,
  mapLiveInputDerivedDecorations,
  refreshLiveInputEditingPreviewEffect,
  markLiveInputDerivedWorkFollowUp,
  markLiveInputNestedProjection,
  shouldDeferLiveInputDerivedWork,
  supersedeLiveInputDerivedWork
} from '../webview/src/editor/liveInputDerivedWork';

class UnknownPositionWidget extends WidgetType {
  toDOM(): HTMLElement { throw new Error('This projection contract does not mount DOM'); }
}
class OversizedPreviewWidget extends WidgetType {
  readonly [liveWidgetEditingPreview] = true;
  [mapLiveWidgetPositions](): WidgetType { return this; }
  toDOM(): HTMLElement { throw new Error('This budget contract does not mount DOM'); }
}
const budgetMark = Decoration.mark({ class: 'oversized-presentation' });
const oversizedPresentation = Decoration.set([
  Decoration.widget({ widget: new OversizedPreviewWidget(), side: 1 }).range(0),
  ...Array.from({ length: 131_073 }, (_, position) => budgetMark.range(position, position + 1))
], true);
assert.equal(hasLiveWidgetEditingPreview(oversizedPresentation), false,
  'an unprepared oversized presentation must keep the existing background budget');
assert.equal(refreshLiveWidgetPreviews(oversizedPresentation, EditorState.create({ doc: 'source' })), oversizedPresentation,
  'an editing checkpoint must not build an unbounded widget index');
const widgetState = EditorState.create({ doc: 'unchanged' });
const preparedMarks = prepareLiveWidgetPositions(Decoration.set([Decoration.mark({ class: 'stable' }).range(0, 1)]));
const withUnknownControl = replaceLivePresentationRanges(preparedMarks, 2, 3,
  [Decoration.widget({ widget: new UnknownPositionWidget(), side: 1 }).range(2)]);
const controlInput = widgetState.update({ changes: { from: 0, insert: 'X' } });
assert.equal(mapStableLiveDecorations(withUnknownControl, controlInput.changes, controlInput.state), undefined,
  'a locally added unmappable control must use the existing rebuild path, not enter a certified widget cache');

const unrelatedState = EditorState.create({ doc: 'source-mode' });
assert.equal(
  shouldDeferLiveInputDerivedWork(unrelatedState.update({ changes: { from: 0, insert: '!' } })),
  false,
  'states without the Live phase extension must remain outside the deferred path'
);

// Pending typing retains the accepted literal hits until the scheduled rescan.
// Compare with CodeMirror's per-boundary semantics, including multi-caret edits.
for (const largeDocument of [false, true]) {
  const source = 'hit and hit, '.repeat(largeDocument ? 12_000 : 32);
  const setup = EditorState.create({ doc: source, extensions: [
    ...liveInputDerivedWorkExtensions({ largeDocument }), editorSearch.extension, editorSearch.highlightExtension
  ] });
  const state = setup.update({ effects: editorSearch.queryEffect(editorSearch.normalizeQuery('hit')) }).state;
  const hits = editorSearch.matches(state);
  assert.equal(hits.length, largeDocument ? 24_000 : 64);
  for (const changes of [
    [{ from: source.length, insert: 'z' }],
    [{ from: 0, insert: 'prefix' }],
    [{ from: 3, insert: 'end' }],
    [{ from: 0, to: 1, insert: 'aa' }, { from: 1, to: 3, insert: 'b' }, { from: 3, insert: '!' }],
    [{ from: 1, insert: 'xx' }, { from: 2, insert: 'yy' }, { from: 8, to: 12, insert: 'replaced' }],
    [{ from: 1, to: 5, insert: '' }, { from: 11, insert: 'xy' }],
    [{ from: 0, to: 16, insert: 'z' }, { from: 22, to: 23, insert: 'zz' }],
    [{ from: 5, to: 10, insert: 'hi' }, { from: 15, to: source.length - 1, insert: '' }]
  ]) {
    const transaction = state.update({ changes, userEvent: 'input.type' });
    const map = batchPositionMapper(transaction.changes, hits.length);
    for (const pos of [source.length, 0, 3, 1, 2, 5, 15, 22, 23, 16, source.length - 1]) {
      for (const assoc of [-1, 1] as const) assert.equal(map(pos, assoc), transaction.changes.mapPos(pos, assoc));
    }
    assert.ok(shouldDeferLiveInputDerivedWork(transaction));
    const actual = editorSearch.matches(transaction.state);
    if (changes[0]!.from === source.length) {
      assert.ok(actual === hits, 'appending after all matches should retain the active search projection');
    } else {
      const expected = hits.map(hit => ({ start: transaction.changes.mapPos(hit.start, 1), end: transaction.changes.mapPos(hit.end, -1) }))
        .filter(hit => hit.end > hit.start);
      assert.deepEqual(actual, expected);
    }
  }

  const changes = state.changes(hits.map(hit => ({ from: hit.start, to: hit.end, insert: 'new!' })));
  let positionLookups = 0;
  const mapPos = changes.mapPos.bind(changes);
  changes.mapPos = ((...args: Parameters<typeof mapPos>) => {
    positionLookups++;
    return mapPos(...args);
  }) as typeof changes.mapPos;
  const bulk = state.update({ changes, userEvent: 'input.type' });
  assert.ok(shouldDeferLiveInputDerivedWork(bulk));
  assert.deepEqual(editorSearch.matches(bulk.state), hits.map((hit, index) =>
    ({ start: hit.start + index, end: hit.end + index + 1 })));
  assert.ok(positionLookups < 10, 'bulk search projection must not rescan changes for each match: ' + positionLookups);

  const widget = Decoration.widget({ widget: new OversizedPreviewWidget(), side: 1 });
  const widgets = prepareLiveWidgetPositions(Decoration.set([widget.range(1), widget.range(5)]));
  let lineReads = 0;
  const doc = bulk.newDoc, lineAt = doc.lineAt.bind(doc);
  doc.lineAt = position => { lineReads++; return lineAt(position); };
  const projected = mapLiveInputDerivedDecorations(widgets, bulk);
  assert.ok(lineReads < 10, 'bulk widget filtering must not read each changed line: ' + lineReads);
  assert.equal(projected.size, 1);
  assert.equal(projected.iter().from, 6);

  // Diagnostics can overlap and need not arrive in document order.
  const data = hits.map((hit, index) => ({ from: hit.start, to: hit.end + 1,
    message: String(index), severity: 1 as const })).reverse();
  const checked = EditorState.create({ doc: source, extensions: diagnosticDataField })
    .update({ effects: setDiagnosticsEffect.of(data) }).state;
  positionLookups = 0;
  const next = checked.update({ changes }).state.field(diagnosticDataField);
  assert.ok(positionLookups < 10, 'diagnostics must not restart a change scan for each endpoint: ' + positionLookups);
  assert.deepEqual(next, data.map((item, i) => {
    const offset = hits.length - i - 1;
    return { ...item, from: item.from + offset, to: item.to + offset + 1 };
  }));
}

const productionState = EditorState.create({
  doc: 'before',
  extensions: liveInputDerivedWorkExtensions()
});
const productionInput = productionState.update({
  changes: { from: productionState.doc.length, insert: '!' },
  annotations: Transaction.userEvent.of('input.type')
});
assert.equal(
  productionInput.effects.length,
  1,
  'a real input transaction must carry the production phase effect'
);
assert.equal(
  shouldDeferLiveInputDerivedWork(productionInput),
  true,
  'a real input transaction must enter the deferred production path'
);
assert.equal(shouldDeferLiveInputDerivedWork(productionInput.state.update({
  effects: refreshLiveInputEditingPreviewEffect.of(true)
})), true, 'a local editing preview must not release unrelated pending document work');
const automaticFollowUp = productionInput.state.update({
  changes: { from: 0, to: 1, insert: 'B' },
  annotations: [
    Transaction.addToHistory.of(false),
    markLiveInputDerivedWorkFollowUp()
  ]
});
assert.equal(
  shouldDeferLiveInputDerivedWork(automaticFollowUp),
  true,
  'input-owned normalization must remain inside the pending input phase'
);
const externalPresentation = automaticFollowUp.state.update({
  changes: { from: 0, to: 1, insert: 'E' },
  effects: supersedeLiveInputDerivedWork(),
  annotations: Transaction.addToHistory.of(false)
});
assert.equal(
  shouldDeferLiveInputDerivedWork(externalPresentation),
  false,
  'external presentation must supersede pending input and rebuild current state'
);
const nestedInputProjection = externalPresentation.state.update({
  changes: { from: externalPresentation.state.doc.length, insert: ' nested' },
  annotations: [
    Transaction.userEvent.of('input.type'),
    markLiveInputNestedProjection()
  ]
});
assert.equal(isLiveInputNestedProjection(nestedInputProjection), true);
assert.equal(
  shouldDeferLiveInputDerivedWork(nestedInputProjection),
  true,
  'a nested rich-block Editor projection must enter the input phase without unloading its widget'
);
const nextInput = nestedInputProjection.state.update({
  changes: { from: nestedInputProjection.state.doc.length, insert: '?' },
  annotations: Transaction.userEvent.of('input.type')
});
const historyReplay = nextInput.state.update({
  changes: { from: nextInput.state.doc.length - 1, to: nextInput.state.doc.length },
  annotations: Transaction.userEvent.of('undo')
});
assert.equal(
  shouldDeferLiveInputDerivedWork(historyReplay),
  false,
  'History must supersede pending input and rebuild its current document'
);
const budgetedHistory = EditorState.create({ doc: 'large input', extensions: liveInputDerivedWorkExtensions({ largeDocument: true }) });
for (const userEvent of ['undo', 'redo']) {
  const replay = budgetedHistory.update({ changes: { from: 0, insert: 'restored ' }, annotations: Transaction.userEvent.of(userEvent) });
  assert.equal(shouldDeferLiveInputDerivedWork(replay), true,
    'large-document history accepts text while waiting for the matching presentation revision');
}
for (const userEvent of ['delete.backward', 'delete.forward', 'delete.cut']) {
  const deletion = budgetedHistory.update({ changes: { from: 2, to: 4 }, annotations: Transaction.userEvent.of(userEvent) });
  assert.equal(shouldDeferLiveInputDerivedWork(deletion), true,
    `${userEvent}: deletion must wait for its matching background presentation`);
}
const inputBeforeEqualReload = historyReplay.state.update({
  changes: { from: historyReplay.state.doc.length, insert: '#' },
  annotations: Transaction.userEvent.of('input.type')
});
const equalReload = inputBeforeEqualReload.state.update({
  effects: supersedeLiveInputDerivedWork(),
  annotations: Transaction.addToHistory.of(false)
});
assert.equal(
  shouldDeferLiveInputDerivedWork(equalReload),
  false,
  'an equal-text external reload must supersede pending derived work without a document change'
);

type FrameCallback = () => void;

function createFrameHarness() {
  let nextId = 1;
  const frames = new Map<number, FrameCallback>();
  return {
    requestFrame(callback: FrameCallback): number {
      const id = nextId++;
      frames.set(id, callback);
      return id;
    },
    cancelFrame(id: number): void {
      frames.delete(id);
    },
    flushFrame(): void {
      const pending = [...frames.entries()];
      frames.clear();
      for (const [, callback] of pending) callback();
    },
    get pendingCount(): number {
      return frames.size;
    }
  };
}

const frames = createFrameHarness();
let applies = 0;
const errors: unknown[] = [];
let failNextApply = false;
const scheduler = createLiveInputDerivedWorkScheduler({
  requestFrame: (callback) => frames.requestFrame(callback),
  cancelFrame: (id) => frames.cancelFrame(id),
  apply() {
    applies += 1;
    if (failNextApply) {
      failNextApply = false;
      throw new Error('controlled derived failure');
    }
  },
  reportError: (error) => errors.push(error)
});

assert.equal(frames.pendingCount, 0, 'zero input must schedule zero derived work');
scheduler.documentChanged();
assert.equal(frames.pendingCount, 1, 'one input must reserve one primary-frame observation');
frames.flushFrame();
assert.equal(applies, 0, 'the first observable frame must not run derived work');
assert.equal(frames.pendingCount, 1, 'current work may schedule after the primary frame');
frames.flushFrame();
assert.equal(applies, 1, 'current derived work must apply after the primary frame');

scheduler.documentChanged();
frames.flushFrame();
scheduler.cancelPending();
frames.flushFrame();
assert.equal(applies, 1, 'a newer non-input document must supersede pending input work');

scheduler.documentChanged();
scheduler.documentChanged();
scheduler.documentChanged();
assert.equal(frames.pendingCount, 1, 'held-key input must coalesce to one latest frame');
frames.flushFrame();
scheduler.documentChanged();
assert.equal(frames.pendingCount, 1, 'new input must invalidate an older post-frame completion');
frames.flushFrame();
assert.equal(applies, 1, 'stale derived work must not apply');
frames.flushFrame();
assert.equal(applies, 2, 'only the latest held-key generation may apply');

failNextApply = true;
scheduler.documentChanged();
frames.flushFrame();
frames.flushFrame();
assert.equal(applies, 3, 'a current derived attempt must run exactly once');
assert.equal(errors.length, 1, 'a derived failure must be reported exactly once');
scheduler.documentChanged();
frames.flushFrame();
frames.flushFrame();
assert.equal(applies, 4, 'a later input must recover after a derived failure');

scheduler.documentChanged();
scheduler.dispose();
assert.equal(frames.pendingCount, 0, 'dispose must cancel pending frames');
frames.flushFrame();
assert.equal(applies, 4, 'dispose must reject late completion');
scheduler.documentChanged();
assert.equal(frames.pendingCount, 0, 'disposed schedulers must ignore new input');

const budgetFrames = createFrameHarness();
const presentationFrames = createFrameHarness();
let presentationPending = true;
let presentationApplies = 0;
const presentationScheduler = createLiveInputDerivedWorkScheduler({
  requestFrame: callback => presentationFrames.requestFrame(callback),
  cancelFrame: id => presentationFrames.cancelFrame(id),
  shouldWaitForPresentation: () => presentationPending,
  apply: () => { presentationApplies += 1; },
  reportError: error => { throw error; }
});
presentationScheduler.documentChanged();
for (let frame = 0; frame < 5; frame += 1) presentationFrames.flushFrame();
assert.equal(presentationApplies, 0, 'Full-document work must not interrupt pending foreground presentation');
assert.equal(presentationFrames.pendingCount, 1, 'Waiting presentation must retain only one current frame');
presentationPending = false;
presentationFrames.flushFrame();
assert.equal(presentationApplies, 1, 'Settled foreground presentation must release derived work once');
presentationPending = true;
presentationScheduler.documentChanged();
presentationFrames.flushFrame();
presentationFrames.flushFrame();
presentationScheduler.cancelPending();
presentationPending = false;
presentationFrames.flushFrame();
assert.equal(presentationApplies, 1, 'Cancelled presentation waits must never apply stale derived work');
presentationScheduler.dispose();

const deferred = createFrameHarness();
const deferredDeadlines: Array<number | undefined> = [];
let budgetedApplies = 0;
const budgetedScheduler = createLiveInputDerivedWorkScheduler({
  requestFrame: (callback) => budgetFrames.requestFrame(callback),
  cancelFrame: (id) => budgetFrames.cancelFrame(id),
  requestDeferred: (callback, timeoutMs) => {
    deferredDeadlines.push(timeoutMs);
    return deferred.requestFrame(callback);
  },
  cancelDeferred: (id) => deferred.cancelFrame(id),
  apply: () => { budgetedApplies += 1; },
  reportError: (error) => { throw error; }
});
budgetedScheduler.documentChanged();
budgetFrames.flushFrame();
budgetFrames.flushFrame();
assert.equal(budgetedApplies, 0, 'budgeted work must preserve two primary text frames');
assert.equal(deferred.pendingCount, 0, 'derived work must not enter idle before the painted text settles');
budgetFrames.flushFrame();
assert.equal(deferred.pendingCount, 1, 'full derived refresh must wait for the deferred budget');
assert.ok(
  typeof deferredDeadlines[0] === 'number' && Number.isFinite(deferredDeadlines[0]) && deferredDeadlines[0]! > 0,
  'large-document deferred work must carry a finite delivery deadline'
);
budgetedScheduler.documentChanged();
assert.equal(deferred.pendingCount, 0, 'new input must cancel an accepted deferred refresh');
budgetFrames.flushFrame();
budgetFrames.flushFrame();
budgetFrames.flushFrame();
deferred.flushFrame();
assert.equal(budgetedApplies, 1, 'only the latest quiet generation may consume the deferred budget');
budgetedScheduler.documentChanged();
budgetFrames.flushFrame();
budgetFrames.flushFrame();
budgetFrames.flushFrame();
budgetedScheduler.dispose();
assert.equal(deferred.pendingCount, 0, 'dispose must cancel deferred large-document work');
deferred.flushFrame();
assert.equal(budgetedApplies, 1, 'disposed deferred work must have no late effect');

const firstFrames = createFrameHarness();
const secondFrames = createFrameHarness();
let firstApplies = 0;
let secondApplies = 0;
const first = createLiveInputDerivedWorkScheduler({
  requestFrame: (callback) => firstFrames.requestFrame(callback),
  cancelFrame: (id) => firstFrames.cancelFrame(id),
  apply: () => { firstApplies += 1; },
  reportError: (error) => { throw error; }
});
const second = createLiveInputDerivedWorkScheduler({
  requestFrame: (callback) => secondFrames.requestFrame(callback),
  cancelFrame: (id) => secondFrames.cancelFrame(id),
  apply: () => { secondApplies += 1; },
  reportError: (error) => { throw error; }
});
first.documentChanged();
second.documentChanged();
firstFrames.flushFrame();
first.dispose();
secondFrames.flushFrame();
secondFrames.flushFrame();
assert.deepEqual(
  { firstApplies, secondApplies },
  { firstApplies: 0, secondApplies: 1 },
  'multiple Editors must keep frame generations and disposal isolated'
);
second.dispose();

const mathState = EditorState.create({
  doc: 'prose\n\n$$\nx^2\n$$',
  extensions: [markdown(), ...liveInputDerivedWorkExtensions({ largeDocument: true }), displayMathResultField]
});
const firstResult = mathState.field(displayMathResultField)[0]!;
assert.ok(firstResult.html.includes('katex'), 'the formula starts with a valid rendered result');
const proseInput = mathState.update({ changes: { from: 0, insert: 'Z' }, annotations: Transaction.userEvent.of('input.type') });
const mappedResult = proseInput.state.field(displayMathResultField)[0]!;
assert.deepEqual(mappedResult, { ...firstResult, from: firstResult.from + 1, to: firstResult.to + 1 },
  'deferred prose input must preserve the formula and map both source boundaries');
const invalidFormula = proseInput.state.update({
  changes: { from: mappedResult.to - 3, insert: '\\frac{' },
  annotations: Transaction.userEvent.of('input.type')
});
assert.equal(invalidFormula.state.field(displayMathResultField)[0]?.html, firstResult.html,
  'input within a known formula retains its last valid result when TeX becomes incomplete');
const previousFormula = invalidFormula.state.field(displayMathResultField)[0]!;
const replacement = invalidFormula.state.update({
  changes: { from: previousFormula.from, to: previousFormula.to, insert: '$$\n\\frac{\n$$' },
  annotations: Transaction.userEvent.of('input.paste')
});
assert.equal(replacement.state.field(displayMathResultField).length, 0,
  'replacing the entire formula must not reuse a previous block result');

console.log('Live input derived-work scheduler and large-document formula budget tests passed');
