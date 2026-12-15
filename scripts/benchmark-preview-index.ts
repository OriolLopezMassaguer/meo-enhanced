import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { Worker } from 'node:worker_threads';
import type { PreviewWorkerRequest, PreviewWorkerResponse } from '../src/host/previewRenderWorker';
import { decodePreviewRenderResponse } from '../src/protocol/previewRender';

// Build for Node and run in a fresh process for each measurement. Use the
// production render worker, including its startup and structured clone costs.
const input = process.argv[2];
if (!input) throw new Error('Expected a Markdown path and optionally the built preview worker path');
const workerPath = resolve(process.argv[3] ?? 'dist/preview-render-worker.js');
const digest = (value: string | Buffer) => createHash('sha256').update(value).digest('hex');
const markdownText = readFileSync(input, 'utf8').replace(/\r\n?/g, '\n');
const fixture = digest(markdownText), build = digest(readFileSync(workerPath));
const start = performance.now(), worker = new Worker(workerPath);
async function request(message: PreviewWorkerRequest) {
  const response = await new Promise<PreviewWorkerResponse>((accept, reject) => {
    const timer = setTimeout(() => fail(new Error('Preview worker timed out')), 90_000);
    function cleanup() {
      clearTimeout(timer);
      worker.off('message', receive).off('error', fail).off('exit', exit);
    }
    function receive(value: PreviewWorkerResponse) { cleanup(); accept(value); }
    function fail(error: Error) { cleanup(); reject(error); }
    function exit(code: number) { fail(new Error('Unexpected preview worker exit ' + code)); }
    worker.once('message', receive).once('error', fail).once('exit', exit);
    worker.postMessage(message);
  });
  assert.equal(response.id, message.id);
  if (response.error !== undefined) throw new Error(response.error);
  return response.value;
}

try {
  const identity = { owner: 'benchmark', documentId: 'benchmark-document' };
  const value = await request({ id: 1, kind: 'open', ...identity, anchorLine: 1,
    options: { markdownText, sourceDocumentPath: 'sample.md', uiLanguage: 'en', layout: 'full', preset: 'default' } });
  const received = performance.now();
  // Estimate the two parts of the VS Code message independently. This local
  // round trip excludes real Webview scheduling, layout, and IPC latency.
  assert.ok(value && 'document' in value && value.document);
  const rows = 'rows' in value.document.blocks ? value.document.blocks.rows : null;
  const json = JSON.stringify(value);
  const payload = JSON.parse(json);
  if (rows) payload.document.blocks.rows = rows.slice(0);
  const response = decodePreviewRenderResponse({ type: 'previewRenderResult', requestId: 'sample',
    result: { ok: true, value: payload } });
  assert.ok(response?.result.ok && response.result.value.document);
  const document = response.result.value.document;
  const decoded = performance.now();
  const count = document.blocks.length;
  assert.ok(count > 1, 'Expected a multi-block document');
  const mid = Math.floor((count - 1) / 2);
  const chunks = await request({ id: 2, kind: 'document', ...identity,
    operation: { kind: 'blocks', indices: [...new Set([0, mid, count - 1])] } });
  const copy = await request({ id: 3, kind: 'document', ...identity, operation: { kind: 'copy',
    from: { block: mid, offset: 0 }, to: { block: mid + 1, offset: 1 } } });
  const heading = document.headings.at(-1);
  const location = await request({ id: 4, kind: 'document', ...identity, operation: heading
    ? { kind: 'locate', anchor: heading.id } : { kind: 'locate', sourceLine: document.blocks[mid]!.sourceLine } });
  console.log(JSON.stringify({ fixture, build, blocks: count, headings: document.headings.length,
    prepareMs: Math.round(received - start), localRoundTripMs: Math.round(decoded - received),
    payloadBytes: Buffer.byteLength(json) + (rows?.byteLength ?? 0),
    peakKiB: process.resourceUsage().maxRSS, manifest: digest(JSON.stringify(response.result.value)),
    operations: digest(JSON.stringify([chunks, copy, location])) }));
} finally { await worker.terminate(); }
