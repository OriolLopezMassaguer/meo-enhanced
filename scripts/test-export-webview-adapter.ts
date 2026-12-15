import assert from 'node:assert/strict';
import type { HostToWebviewMessage, WebviewToHostMessage } from '../src/protocol/messages';
import { createExportWebviewAdapter } from '../webview/src/adapters/exportWebviewAdapter';

type Deferred = {
  promise: Promise<void>;
  resolve: () => void;
  reject: (error: unknown) => void;
};

const createDeferred = (): Deferred => {
  let resolve!: () => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<void>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { promise, resolve, reject };
};

const posted: WebviewToHostMessage[] = [];
let currentText = '# first';
let currentTextError: Error | null = null;
let currentAppearance: 'light' | 'dark' = 'light';
let currentLatexDelimiters = false;
let currentEnvironment = { previewFontFamily: '', editorBackgroundColor: '#fff' };
let idle = createDeferred();
const adapter = createExportWebviewAdapter({
  postMessage(message) {
    posted.push(message);
  },
  getCurrentText() {
    if (currentTextError) throw currentTextError;
    return currentText;
  },
  whenDocumentIdle: () => idle.promise,
  getPreviewAppearance: () => currentAppearance,
  getLatexDelimiters: () => currentLatexDelimiters,
  getUiLanguage: () => 'en',
  getStyleEnvironment: () => currentEnvironment,
  getCodeTheme: () => ({ name: 'light test', type: 'light', colors: {}, tokenColors: [] })
});

adapter.requestExport('html', { includeTableOfContents: false });
assert.deepEqual(posted.shift(), {
  type: 'exportDocument',
  format: 'html',
  includeTableOfContents: false
});
adapter.requestExport('pdf', { includeTableOfContents: true });
assert.deepEqual(posted.shift(), {
  type: 'exportDocument',
  format: 'pdf',
  includeTableOfContents: true
});
adapter.requestExport('docx', { includeTableOfContents: true });
assert.deepEqual(posted.shift(), {
  type: 'exportDocument',
  format: 'docx',
  includeTableOfContents: true
});
assert.equal(adapter.accept({ type: 'focusEditor' } as HostToWebviewMessage), false);

assert.equal(adapter.accept({ type: 'requestExportSnapshot', requestId: 'snapshot-1' }), true);
currentText = '# second';
currentLatexDelimiters = true;
currentAppearance = 'dark';
currentEnvironment = { previewFontFamily: '', editorBackgroundColor: '#111' };
assert.equal(adapter.accept({ type: 'requestExportSnapshot', requestId: 'snapshot-2' }), true);
assert.equal(adapter.accept({ type: 'requestExportSnapshot', requestId: 'snapshot-2' }), true);
assert.equal(posted.length, 0);

idle.resolve();
await Promise.resolve();
await Promise.resolve();
currentText = '# changed after capture';
currentLatexDelimiters = false;
currentAppearance = 'light';
currentEnvironment.editorBackgroundColor = '#eeeeee';
assert.deepEqual(posted.splice(0), [
  {
    type: 'exportSnapshotResult',
    requestId: 'snapshot-1',
    result: {
      ok: true,
      value: {
        snapshotId: 'snapshot-1',
        latexDelimiters: true,
        text: '# second',
        appearance: 'dark',
        uiLanguage: 'en',
        environment: { previewFontFamily: '', editorBackgroundColor: '#111' },
        codeTheme: { name: 'light test', type: 'light', colors: {}, tokenColors: [] }
      }
    }
  },
  {
    type: 'exportSnapshotResult',
    requestId: 'snapshot-2',
    result: {
      ok: true,
      value: {
        snapshotId: 'snapshot-2',
        latexDelimiters: true,
        text: '# second',
        appearance: 'dark',
        uiLanguage: 'en',
        environment: { previewFontFamily: '', editorBackgroundColor: '#111' },
        codeTheme: { name: 'light test', type: 'light', colors: {}, tokenColors: [] }
      }
    }
  }
]);

idle = createDeferred();
assert.equal(adapter.accept({ type: 'requestExportSnapshot', requestId: 'snapshot-capture-failed' }), true);
currentTextError = new Error('Current Revision unavailable');
idle.resolve();
await Promise.resolve();
await Promise.resolve();
assert.deepEqual(posted.shift(), {
  type: 'exportSnapshotResult',
  requestId: 'snapshot-capture-failed',
  result: {
    ok: false,
    error: { code: 'operation-failed', message: 'Current Revision unavailable' }
  }
});
currentTextError = null;

const olderIdle = createDeferred();
idle = olderIdle;
assert.equal(adapter.accept({ type: 'requestExportSnapshot', requestId: 'snapshot-before-edit' }), true);
const newerIdle = createDeferred();
idle = newerIdle;
currentText = '# after edit';
assert.equal(adapter.accept({ type: 'requestExportSnapshot', requestId: 'snapshot-after-edit' }), true);
olderIdle.resolve();
await Promise.resolve();
await Promise.resolve();
assert.equal(posted.at(0)?.type, 'exportSnapshotResult');
assert.equal((posted.at(0) as { requestId?: string } | undefined)?.requestId, 'snapshot-before-edit');
assert.equal(posted.some((message) => (
  message.type === 'exportSnapshotResult' && message.requestId === 'snapshot-after-edit'
)), false, 'a later snapshot must not reuse a barrier captured before a newer edit');
newerIdle.resolve();
await Promise.resolve();
await Promise.resolve();
assert.deepEqual(posted.map((message) => (
  message.type === 'exportSnapshotResult' ? message.requestId : null
)), ['snapshot-before-edit', 'snapshot-after-edit']);
posted.length = 0;

idle = createDeferred();
currentText = '# next request';
currentAppearance = 'light';
currentEnvironment = { previewFontFamily: '', editorBackgroundColor: '#fafafa' };
assert.equal(adapter.accept({ type: 'requestExportSnapshot', requestId: 'snapshot-next-request' }), true);
idle.resolve();
await Promise.resolve();
await Promise.resolve();
assert.deepEqual(posted.shift(), {
  type: 'exportSnapshotResult',
  requestId: 'snapshot-next-request',
  result: {
    ok: true,
    value: {
      snapshotId: 'snapshot-next-request',
      latexDelimiters: false,
      text: '# next request',
      appearance: 'light',
      uiLanguage: 'en',
      environment: { previewFontFamily: '', editorBackgroundColor: '#fafafa' },
      codeTheme: { name: 'light test', type: 'light', colors: {}, tokenColors: [] }
    }
  }
});

idle = createDeferred();
assert.equal(adapter.accept({ type: 'requestExportSnapshot', requestId: 'snapshot-failed' }), true);
idle.reject(new Error('Document Session failed'));
await Promise.resolve();
await Promise.resolve();
assert.deepEqual(posted.shift(), {
  type: 'exportSnapshotResult',
  requestId: 'snapshot-failed',
  result: {
    ok: false,
    error: { code: 'operation-failed', message: 'Document Session failed' }
  }
});

idle = createDeferred();
assert.equal(adapter.accept({ type: 'requestExportSnapshot', requestId: 'snapshot-closed' }), true);
adapter.dispose();
adapter.dispose();
assert.deepEqual(posted.shift(), {
  type: 'exportSnapshotResult',
  requestId: 'snapshot-closed',
  result: {
    ok: false,
    error: { code: 'operation-failed', message: 'The editor was closed before export completed.' }
  }
});
idle.resolve();
await Promise.resolve();
await Promise.resolve();
assert.equal(posted.length, 0, 'late idle completion must not emit a second response');
adapter.requestExport('pdf', { includeTableOfContents: true });
assert.equal(posted.length, 0, 'disposed adapter must reject new user actions');

const fontMessages: WebviewToHostMessage[] = [];
let presetFontFamily = 'Arial';
const fontAdapter = createExportWebviewAdapter({
  postMessage: message => { fontMessages.push(message); },
  getCurrentText: () => '# Font isolation', whenDocumentIdle: async () => {},
  getPreviewAppearance: () => 'light', getUiLanguage: () => 'en',
  getStyleEnvironment: () => ({ previewFontFamily: 'Georgia' }),
  getCodeTheme: () => ({ name: 'test', type: 'light', colors: {}, tokenColors: [] }),
  getPreset: () => 'newsprint', getPresetFontFamily: () => presetFontFamily
});
for (const value of ['Arial', '']) {
  presetFontFamily = value;
  fontAdapter.accept({ type: 'requestExportSnapshot', requestId: `font-${value}` });
  await Promise.resolve();
  const response = fontMessages.shift();
  assert.ok(response?.type === 'exportSnapshotResult' && response.result.ok);
  assert.equal(response.result.value.presetFontFamily, value, 'An empty selection explicitly restores the preset font');
  assert.equal(response.result.value.environment.previewFontFamily, 'Georgia', 'Word retains Default font settings');
}
fontAdapter.dispose();
const reviewMessages: WebviewToHostMessage[] = [];
const reviewBarrier = createDeferred();
let draft = '# At check time';
let reviews = 0;
const reviewAdapter = createExportWebviewAdapter({
  postMessage: message => { reviewMessages.push(message); },
  getCurrentText: () => draft, whenDocumentIdle: async () => {},
  getPreviewAppearance: () => 'light', getUiLanguage: () => 'en',
  getStyleEnvironment: () => ({ previewFontFamily: 'Georgia' }),
  getCodeTheme: () => ({ name: 'test', type: 'light', colors: {}, tokenColors: [] }),
  reviewExport: async (text, format, waiting) => {
    reviews++;
    assert.equal(text, draft);
    waiting();
    await reviewBarrier.promise;
    return format === 'pdf';
  }
});
const reviewRequest = { type: 'requestExportSnapshot', requestId: 'review-1', format: 'pdf' } as const;
reviewAdapter.accept(reviewRequest);
reviewAdapter.accept(reviewRequest);
await Promise.resolve();
assert.deepEqual(reviewMessages.shift(), { type: 'exportSnapshotReview', requestId: 'review-1', state: 'pending' });
draft = '# Later edit';
reviewBarrier.resolve();
await new Promise(resolve => setTimeout(resolve, 0));
const verified = reviewMessages.shift();
assert.ok(verified?.type === 'exportSnapshotResult' && verified.result.ok);
assert.equal(verified.result.value.text, '# At check time', 'export exactly the checked document');
assert.equal(reviews, 1);
reviewAdapter.accept({ ...reviewRequest, format: 'zip', requestId: 'review-2' });
await new Promise(resolve => setTimeout(resolve, 0));
assert.deepEqual(reviewMessages, [
  { type: 'exportSnapshotReview', requestId: 'review-2', state: 'pending' },
  { type: 'exportSnapshotReview', requestId: 'review-2', state: 'cancelled' }
]);
reviewAdapter.dispose();
console.log('Export Webview Adapter checks passed');
