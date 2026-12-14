import assert from 'node:assert/strict';
import { EditorState } from '@codemirror/state';
import { diagnosticDataField, setDiagnosticsEffect } from '../webview/src/helpers/diagnostics';
import { liveInputDerivedWorkExtensions } from '../webview/src/editor/liveInputDerivedWork';
import { editorSearch } from '../webview/src/editor/searchPresentation';

// Time lazy state-field updates only. Text changes, rendering and the worker
// are measured together in benchmark-editor-interactions.ts.
for (const count of [80, 30_000]) {
  const paragraph = 'needle ordinary text with **bold**.\n\n';
  const initial = EditorState.create({ doc: paragraph.repeat(count), extensions: [
    ...liveInputDerivedWorkExtensions({ largeDocument: count > 80 }),
    editorSearch.extension, editorSearch.highlightExtension
  ] });
  const search = initial.update({ effects: editorSearch.queryEffect(editorSearch.normalizeQuery('needle')) }).state;
  const changes = editorSearch.matches(search).map(hit => ({ from: hit.start, to: hit.end, insert: 'done' }));
  const transaction = search.update({ changes, userEvent: 'input.type' });
  void transaction.newDoc;
  const start = performance.now();
  const hits = editorSearch.matches(transaction.state);
  const searchMs = performance.now() - start;
  assert.equal(hits.length, count);
  const last = (paragraph.length - 2) * (count - 1);
  assert.deepEqual(hits.at(-1), { start: last, end: last + 4 });

  const line = 'needle and more\n';
  const diagnostics = Array.from({ length: count }, (_, i) => ({
    from: i * line.length + 8, to: i * line.length + 12, severity: 1 as const, message: 'warning'
  }));
  const checked = EditorState.create({ doc: line.repeat(count), extensions: diagnosticDataField })
    .update({ effects: setDiagnosticsEffect.of(diagnostics) }).state;
  const edited = checked.update({ changes: diagnostics.map(d => ({ from: d.from - 8, to: d.from - 2, insert: 'done' })) });
  void edited.newDoc;
  const before = performance.now();
  const mapped = edited.state.field(diagnosticDataField);
  const diagnosticsMs = performance.now() - before;
  assert.equal(mapped.length, count);
  assert.equal(mapped.at(-1)!.to, diagnostics.at(-1)!.to - 2 * count);
  console.log({ count, searchMs, diagnosticsMs });
}
