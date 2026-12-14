import assert from 'node:assert/strict';
import { mock } from 'bun:test';
import { ChangeSet, Text } from '@codemirror/state';
import { documentEdit } from '../webview/src/adapters/documentSnapshot';
import { createDocumentSessionWebviewAdapter } from '../webview/src/adapters/documentSessionWebviewAdapter';
import { decodeHostToWebviewMessage, decodeWebviewToHostMessage } from '../src/protocol/messages';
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
let failApply: 'reject' | 'throw' | null = null;
const notify = (changes: Change[]) => onChange({ document, contentChanges: changes });
mock.module('vscode', () => createPanelSessionVscodeMock(document, {
  Range, WorkspaceEdit,
  onDidChangeTextDocument: listener => { onChange = listener; return panelSessionDisposable(); },
  applyEdit: async (edit: WorkspaceEdit) => {
    if (failApply === 'reject') return false;
    if (failApply === 'throw') throw new Error('Simulated workspace edit failure');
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
    return true;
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
    assert.equal(posted.find(message => message.type === 'init')?.initialDraftCheckpoint, true);
    await controller.handleMessage({ type: 'draftPatched', pageId, baseVersion: document.version, baseReceiptVersion: 0,
      receiptVersion: 1, change: { from: 25, to: 25, insert: 'first' } });
    assert.equal(await recovery.recover(), true);
    const initial = normalizeDocumentText(document.text);
    assert.equal(recovered, initial.slice(0, 25) + 'first' + initial.slice(25), 'Init patches use LF offsets for either disk EOL');
    for (let index = 0; index < 12; index += 1) {
      await controller.handleMessage({ type: 'applyChanges', requestId: `${pageId}:${document.version}`, baseVersion: document.version,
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
      await controller.handleMessage({ type: 'applyChanges', requestId: `${pageId}:${document.version}`, baseVersion: document.version, changes });
      await settle();
    } finally { String.prototype.charCodeAt = charCodeAt; }
    assert.equal(document.text, expected.replaceAll('\n', eol), 'distant replacements must retain the exact physical line endings');
    assert.ok(sourceReads <= beforeBatch.length * 2,
      `a Host batch must not rescan the source for each offset (${sourceReads} reads for ${beforeBatch.length} characters)`);
    assert.equal(posted.filter(message => message.type === 'applied').length, 13);
    assert.equal(posted.filter(message => message.type === 'docChanged').length, 0);
    foreignDuringApply = true;
    const base = document.version;
    await controller.handleMessage({ type: 'applyChanges', requestId: `${pageId}:${document.version}`, baseVersion: base,
      changes: [{ from: 0, to: 0, insert: 'local' }] });
    await settle();
    assert.ok(posted.some(message => message.type === 'applied' && message.version === base + 1),
      'the local acknowledgement must identify its own revision, not a subsequent foreign edit');
    assert.ok(posted.some(message => message.type === 'docChanged' && message.version === base + 2
      && message.text === document.text), 'external edits during apply must still broadcast');
    foreignDuringApply = false;
    posted.length = 0;
    await controller.handleMessage({ type: 'applyChanges', requestId: `${pageId}:${document.version}`, baseVersion: base,
      changes: [{ from: 0, to: 0, insert: 'stale' }] });
    assert.equal(posted.at(-1)?.type, 'docChanged', 'stale input must still request reconciliation');
    for (const failure of ['reject', 'throw'] as const) {
      failApply = failure;
      posted.length = 0;
      const requestId = pageId + (failure === 'reject' ? ':101' : ':102');
      const { version, text } = document;
      const report = console.error;
      const logged: unknown[][] = [];
      try {
        console.error = (...args) => { logged.push(args); };
        await controller.handleMessage({ type: 'applyChanges', requestId, baseVersion: version,
          changes: [{ from: 0, to: 0, insert: 'rejected' }] });
        await settle();
      } finally { console.error = report; }
      assert.deepEqual(logged.map(([message, error]) => [message, (error as Error).message]),
        failure === 'throw' ? [['Workspace edit failed', 'Simulated workspace edit failure']] : []);
      assert.deepEqual(posted, [{ type: 'docChanged', rejectedRequestId: requestId, version, text }],
        'a refusal without a version increment returns a correlated authoritative revision');
      failApply = null;
    }
    await controller.handleMessage({ type: 'draftChanged', pageId, receiptVersion: 2, baseVersion: document.version, text: 'full checkpoint 😀' });
    await controller.handleMessage({ type: 'draftPatched', pageId, baseVersion: document.version, baseReceiptVersion: 2, receiptVersion: 3,
      change: { from: 0, to: 4, insert: 'latest' } });
    assert.equal(await recovery.recover(), true);
    assert.equal(recovered, 'latest checkpoint 😀', 'the production Host route must recover the reconstructed draft');
    await controller.handleMessage({ type: 'draftPatched', pageId, baseVersion: document.version, baseReceiptVersion: 99, receiptVersion: 100,
      change: { from: 0, to: 0, insert: 'bad' } });
    assert.equal(posted.at(-1)?.type, 'requestDraftRecoverySnapshot');
    assert.equal(posted.at(-1)?.pageId, pageId, 'recovery requests must stay bound to the ready page');
    const preceding = document.text;
    const enqueue = (id: number) => controller.handleMessage({ type: 'applyChanges', requestId: pageId + ':' + id,
      baseVersion: document.version, changes: [{ from: 0, to: 0, insert: 'accepted before refresh' }] });
    const queued = enqueue(103);
    const replacement = controller.handleMessage({ type: 'ready', pageId: pageId + '-new' });
    await Promise.all([queued, replacement]);
    assert.equal(document.text.length, preceding.length + 'accepted before refresh'.length,
      'a page refresh must not silently drop an edit already admitted by the Host');
    assert.equal(document.text, 'accepted before refresh' + preceding);
    await enqueue(104);
    assert.equal(document.text, 'accepted before refresh' + preceding, 'late messages from the retired page are ignored');
  } finally { controller.dispose(); }
}
// Drive startup and the first edit through both production message decoders.
// A preference read is deliberately asynchronous, even with no user presets.
for (const source of ['one', 'first\r\nsecond\r\n中文😀', '中😀文\r\n'.repeat(180_000) + 'last']) {
  for (const duringPreferences of [true, false]) {
    document.text = source;
    document.version = 1;
    let disk = source;
    const pageId = 'page_startup_change';
    const notices: string[] = [];
    const recovery = createPendingDraftRecovery({
      readCurrentRevision: () => ({ version: document.version, text: document.text }),
      applyDraft: async () => true, preserveConflict: async () => false
    });
    const report = (error: unknown) => { throw error; };
    const viewer = createDocumentSessionWebviewAdapter({
      pageId, showNotice: notice => notices.push(notice),
      reportUnexpectedError: (_context, error) => report(error),
      presentText() {}, restoreReloadedView() {},
      postMessage(message) {
        const command = decodeWebviewToHostMessage(message);
        assert.ok(command);
        void linked.handleMessage(command).catch(report);
      }
    });
    const externalEdit = () => {
      document.text = disk = 'EXT-' + source;
      document.version++;
      notify([{ rangeOffset: 0, rangeLength: 0, text: 'EXT-' }]);
    };
    const linked = createPanelSessionController(createPanelSessionControllerParams({
      panel: { ...panel, webview: { ...panel.webview, postMessage: async (raw: unknown) => {
        const message = decodeHostToWebviewMessage(raw);
        assert.ok(message);
        if (message.type === 'init') viewer.start(message);
        else viewer.accept(message);
        return true;
      } } },
      document, pendingDraftRecovery: recovery, readDiskText: () => disk,
      overrides: {
        getPreviewPresetPreferences: async () => {
          await Promise.resolve();
          if (duringPreferences) externalEdit();
          return undefined;
        },
        saveDocument: async () => { disk = document.text; return true; }
      }
    }) as never);
    const drain = async () => { await settle(); await viewer.whenIdle(); await settle(); await viewer.whenIdle(); };
    try {
      await linked.handleMessage({ type: 'ready', pageId });
      if (!duringPreferences) externalEdit();
      await drain();
      const before = Text.of(viewer.readCurrentText()!.toString().split('\n'));
      const changes = ChangeSet.of({ from: before.length, insert: '!' }, before.length);
      viewer.localDraftChanged(documentEdit(changes, before, changes.apply(before)));
      await drain();
      viewer.requestSave();
      await drain();
      assert.equal(document.text, 'EXT-' + source + '!', 'the first edit must use the text for the accepted version');
      assert.equal(viewer.readCurrentText()!.toString(), normalizeDocumentText(document.text));
      assert.equal(disk, document.text, 'the exact first edit must survive save and readback');
      assert.equal(recovery.hasPending(), false);
      assert.deepEqual(notices, []);
    } finally { viewer.dispose(); linked.dispose(); }
  }
}
console.log('Panel local-echo budget, foreign edit, stale apply and failure checks passed (LF/CRLF)');
