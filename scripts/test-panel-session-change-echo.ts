import assert from 'node:assert/strict';
import { mock } from 'bun:test';
import { createPendingDraftRecovery } from '../src/application/pendingDraftRecovery';
import { createDocumentOffsetMapper, normalizeDocumentText } from '../src/foundation/documentText';
import { createPanelSessionControllerParams, createPanelSessionTestDocument,
  createPanelSessionTestUri, createPanelSessionVscodeMock, panelSessionDisposable } from './panel-session-test-helper';

const document = createPanelSessionTestDocument(createPanelSessionTestUri('C:/echo.md'), '');
class Range { constructor(readonly start: { offset: number }, readonly end: { offset: number }) {} }
class WorkspaceEdit {
  readonly edits: Array<{ range: Range; text: string }> = [];
  replace(_uri: unknown, range: Range, text: string) { this.edits.push({ range, text }); }
}
type Change = { rangeOffset: number; rangeLength: number; text: string };
let onChange: (event: { document: typeof document; contentChanges: Change[] }) => void = () => undefined;
let foreignDuringApply = false;
let failApply = false;
const notify = (changes: Change[]) => onChange({ document, contentChanges: changes });
mock.module('vscode', () => createPanelSessionVscodeMock(document, {
  Range, WorkspaceEdit,
  onDidChangeTextDocument: listener => { onChange = listener; return panelSessionDisposable(); },
  applyEdit: async (edit: WorkspaceEdit) => {
    const eol = document.text.includes('\r\n') ? '\r\n' : '\n';
    const changes = edit.edits.map(({ range, text }) => ({ rangeOffset: range.start.offset,
      rangeLength: range.end.offset - range.start.offset, text: text.replace(/\r?\n/g, eol) }));
    for (const change of changes) document.text = document.text.slice(0, change.rangeOffset)
      + change.text + document.text.slice(change.rangeOffset + change.rangeLength);
    document.version += 1;
    notify(changes);
    if (foreignDuringApply) {
      document.text += '\nexternal';
      document.version += 1;
      notify([{ rangeOffset: document.text.length - 9, rangeLength: 0, text: '\nexternal' }]);
    }
    return !failApply;
  }
}));
const { createPanelSessionController } = await import('../src/extension/panelSession');
const posted: Array<Record<string, unknown>> = [];
const panel = {
  active: true,
  webview: { postMessage: async (message: Record<string, unknown>) => { posted.push(message); return true; },
    onDidReceiveMessage: () => panelSessionDisposable() },
  onDidChangeViewState: () => panelSessionDisposable(), onDidDispose: () => panelSessionDisposable()
};
const settle = async () => { for (let index = 0; index < 30; index += 1) await Promise.resolve(); };
const mixedEndings = 'a\r\n\r\n🍀\r\n\rb\n';
const mixedOffset = createDocumentOffsetMapper(mixedEndings);
assert.deepEqual(Array.from({ length: 11 }, (_, offset) => mixedOffset(offset)), [0, 1, 3, 5, 6, 7, 9, 10, 11, 12, 12]);
assert.equal(mixedOffset(2), 3, 'cached mappings must also support earlier offsets in the same batch');
const crlfSource = 'paragraph\r\n'.repeat(5_000);
const indexOf = String.prototype.indexOf;
let newlineSearches = 0;
String.prototype.indexOf = function(search, from) {
  if (String(this) === crlfSource && search === '\r\n') newlineSearches++;
  return indexOf.call(this, search, from);
};
try {
  const offset = createDocumentOffsetMapper(crlfSource);
  assert.equal(offset(3), 3);
  assert.equal(offset(12), 13);
} finally { String.prototype.indexOf = indexOf; }
assert.ok(newlineSearches <= 2, 'small edits near the start must not index later line endings');
for (const eol of ['\n', '\r\n']) {
  document.text = 'paragraph 😀\n'.repeat(65_536).replaceAll('\n', eol);
  document.version = 1;
  posted.length = 0;
  let recovered = '';
  const recovery = createPendingDraftRecovery({
    readCurrentRevision: () => ({ version: document.version, text: document.text }),
    applyDraft: async (_base, text) => { recovered = text; return true; },
    preserveConflict: async () => false
  });
  const controller = createPanelSessionController(createPanelSessionControllerParams({
    panel, document, readDiskText: () => document.text,
    pendingDraftRecovery: recovery
  }) as never);
  const pageId = `change-echo-page-${eol === '\n' ? 'lf' : 'crlf'}`;
  try {
    await controller.handleMessage({ type: 'ready', pageId });
    for (let index = 0; index < 12; index += 1) {
      await controller.handleMessage({ type: 'applyChanges', baseVersion: document.version,
        changes: [{ from: 25, to: 25, insert: index % 2 ? '😁\n' : 'x' }] });
      await settle();
    }
    assert.equal(posted.filter(message => message.type === 'applied').length, 12);
    assert.equal(posted.filter(message => message.type === 'docChanged').length, 0,
      'accepted editor changes must not echo the complete document back through the workbench');
    const beforeBatch = document.text;
    const normalizedBatchSource = normalizeDocumentText(beforeBatch);
    const changes = Array.from({ length: 20 }, (_, index) => {
      const from = normalizedBatchSource.indexOf('paragraph', Math.floor(normalizedBatchSource.length * (index + 1) / 21));
      return { from, to: from + 'paragraph'.length, insert: 'reviewed' };
    });
    let expected = normalizedBatchSource;
    for (const change of [...changes].reverse()) expected = expected.slice(0, change.from) + change.insert + expected.slice(change.to);
    const charCodeAt = String.prototype.charCodeAt;
    let sourceReads = 0;
    String.prototype.charCodeAt = function(index) {
      if (String(this) === beforeBatch) sourceReads++;
      return charCodeAt.call(this, index);
    };
    try {
      await controller.handleMessage({ type: 'applyChanges', baseVersion: document.version, changes });
      await settle();
    } finally { String.prototype.charCodeAt = charCodeAt; }
    assert.equal(document.text, expected.replaceAll('\n', eol), 'distant replacements must retain the exact physical line endings');
    assert.ok(sourceReads <= beforeBatch.length * 2,
      `a Host batch must not rescan the source for each offset (${sourceReads} reads for ${beforeBatch.length} characters)`);
    assert.equal(posted.filter(message => message.type === 'applied').length, 13);
    assert.equal(posted.filter(message => message.type === 'docChanged').length, 0);
    foreignDuringApply = true;
    const base = document.version;
    await controller.handleMessage({ type: 'applyChanges', baseVersion: base,
      changes: [{ from: 0, to: 0, insert: 'local' }] });
    await settle();
    assert.ok(posted.some(message => message.type === 'applied' && message.version === base + 1),
      'the local acknowledgement must identify its own revision, not a subsequent foreign edit');
    assert.ok(posted.some(message => message.type === 'docChanged' && message.version === base + 2
      && message.text === document.text), 'external edits during apply must still broadcast');
    foreignDuringApply = false;
    posted.length = 0;
    await controller.handleMessage({ type: 'applyChanges', baseVersion: base,
      changes: [{ from: 0, to: 0, insert: 'stale' }] });
    assert.equal(posted.at(-1)?.type, 'docChanged', 'stale input must still request reconciliation');
    failApply = true;
    posted.length = 0;
    await controller.handleMessage({ type: 'applyChanges', baseVersion: document.version,
      changes: [{ from: 0, to: 0, insert: 'rejected' }] });
    await settle();
    assert.equal(posted.filter(message => message.type === 'applied').length, 0);
    assert.ok(posted.some(message => message.type === 'docChanged'), 'failed apply must restore a complete revision');
    failApply = false;
    await controller.handleMessage({ type: 'draftChanged', pageId, receiptVersion: 1, baseVersion: document.version, text: 'full checkpoint 😀' });
    await controller.handleMessage({ type: 'draftPatched', pageId, baseVersion: document.version, baseReceiptVersion: 1, receiptVersion: 2,
      change: { from: 0, to: 4, insert: 'latest' } });
    assert.equal(await recovery.recover(), true);
    assert.equal(recovered, 'latest checkpoint 😀', 'the production Host route must recover the reconstructed draft');
    await controller.handleMessage({ type: 'draftPatched', pageId, baseVersion: document.version, baseReceiptVersion: 99, receiptVersion: 100,
      change: { from: 0, to: 0, insert: 'bad' } });
    assert.equal(posted.at(-1)?.type, 'requestDraftRecoverySnapshot');
    assert.equal(posted.at(-1)?.pageId, pageId, 'recovery requests must stay bound to the ready page');
  } finally { controller.dispose(); }
}
console.log('Panel local-echo budget, foreign edit, stale apply and failure checks passed (LF/CRLF)');
