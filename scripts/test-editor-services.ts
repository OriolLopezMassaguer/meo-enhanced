import assert from 'node:assert/strict';
import { MarkdownParser } from '@lezer/markdown';
import MarkdownIt from 'markdown-it';
import { checkDocument, scanDocument } from '../src/application/documentCheck';
import { mock } from 'bun:test';
import { URI, Utils } from 'vscode-uri';
import * as os from 'node:os';
import { decodeEditorServiceRequest, decodeEditorServiceResponse } from '../src/protocol/editorServices';
import { createEditorServicesTransport } from '../webview/src/adapters/editorServicesTransport';
let clipboard = '', disposed = 0, created = 0, uris: URI[] = [], file = '', failWrite = false;
const stats: string[] = [], root = URI.file('D:/workspace');
class CancellationTokenSource {
  constructor() { created++; }
  private cancelled = false;
  get token() { const source = this; return { get isCancellationRequested() { return source.cancelled; } }; }
  cancel() { this.cancelled = true; }
  dispose() { disposed++; }
}
mock.module('vscode', () => ({ version: '1.140.0', CancellationTokenSource, FileType: { File: 1, Directory: 2 },
  Uri: { file: URI.file, parse: URI.parse, joinPath: Utils.joinPath }, RelativePattern: class {},
  env: { appName: 'Visual Studio Code', remoteName: 'ssh-remote', clipboard: { readText: async () => clipboard, writeText: async (text: string) => { if (failWrite) throw new Error('Clipboard unavailable'); clipboard = text; } } },
  workspace: { getConfiguration: () => ({ get: (_key: string, fallback: unknown) => fallback }),
    findFiles: async () => uris, getWorkspaceFolder: () => ({ uri: root }),
    createFileSystemWatcher: () => ({ onDidCreate() {}, onDidDelete() {}, onDidChange() {}, dispose() {} }),
    fs: { readFile: async () => new TextEncoder().encode(file), stat: async (uri: URI) => {
      stats.push(uri.path); if (!uris.some(value => value.toString() === uri.toString())) throw new Error('not found'); return { type: 1, size: file.length };
    }, readDirectory: async () => uris.map(uri => [uri.path.split('/').at(-1), 1]) },
    asRelativePath: (uri: URI) => uri.path } }));
const { createEditorServiceSession, runEditorService } = await import('../src/host/editorServices');
const doc = URI.file('D:/workspace/main.md') as any;
const request = (change: object) => ({ type: 'editorService', requestId: 'request', ...change } as any);
const checkText = ['---', 'title: TODO', '---', '# Title', '', '### Sub', '', '[ok](#title) [broken](#gone) [^yes] [^missing]',
  '', '[^yes]: present', '', '![one](x.png) ![two](x.png) ![web](https://example.invalid/x.png)',
  '', 'TODO 中文A 甲,乙', '', '`TODO 中文A` $中文A$ https://example.invalid/中文A', '', '~~~', '![ignored](z.png)', 'TODO', '~~~'].join('\n');
const checkRequest = request({ action: 'checkDocument', text: checkText, writing: false });
assert.deepEqual(decodeEditorServiceRequest(checkRequest), checkRequest);
assert.equal(decodeEditorServiceRequest({ ...checkRequest, writing: 1 }), null);
assert.equal(decodeEditorServiceRequest({ ...checkRequest, text: 'x'.repeat(2_000_001) }), null);
const probes: string[] = [];
const checked = await runEditorService(checkRequest, doc, async target => { probes.push(target); return false; });
assert.ok(decodeEditorServiceResponse(checked));
if (!checked.result.ok || !('issues' in checked.result.value)) throw new Error('Expected document issues');
assert.deepEqual(probes, ['x.png'], 'local probes are deduplicated and remote, example and code references are skipped');
assert.deepEqual(checked.result.value.issues.map(item => item.kind).sort(), ['footnote', 'fragment', 'headingLevel', 'missingImage', 'missingImage']);
for (const prefix of ['  ', '> ', '- ', '  > 1. ']) {
  const sample = '# Top\r\n\r\n' + prefix + '#### Sub';
  const [issue] = await checkDocument(sample, false, async () => true);
  assert.equal(issue.kind, 'headingLevel');
  assert.equal(sample.slice(issue.from, issue.to), '####', 'editing the marker must preserve ' + prefix);
}
const htmlAnchors = ['[code](#one) [pre](#two) [kbd](#three) [text](#four) [escaped](#a&b)', '',
  '<code id="one">[example](#ignore)</code>', '', '<pre id="two"><img src="ignored.png"></pre>', '',
  '<kbd id="three">Key</kbd>', '', '<textarea id="four">text</textarea>', '', '<a id="a&amp;b"></a>'].join('\n');
assert.deepEqual(await checkDocument(htmlAnchors, false, async () => false), []);
const withWriting = await checkDocument(checkText, true, async () => true);
assert.deepEqual(withWriting.filter(item => ['todo', 'spacing', 'punctuation'].includes(item.kind))
  .map(item => checkText.slice(item.from, item.to)), ['TODO', '文A', ',']);
const prose = '1𠀀 𠀀A 待确认 \\[ TODO 公式A \\] \\( FIXME \\) 甲,乙';
assert.deepEqual((await checkDocument(prose, true, async () => true)).map(({ kind, from, to }) =>
  [kind, prose.slice(from, to)]), [['spacing', '1𠀀'], ['spacing', '𠀀A'], ['todo', '待确认'], ['punctuation', ',']]);
assert.deepEqual((await checkDocument('![a](x.png)', false, async () => undefined)).map(item => item.kind), ['partial']);
{
  const parseHeadings = MarkdownIt.prototype.parse;
  const parseMarkdown = MarkdownParser.prototype.parse;
  let parses = 0;
  MarkdownIt.prototype.parse = function (...args: Parameters<typeof parseHeadings>) { parses++; return parseHeadings.apply(this, args); };
  MarkdownParser.prototype.parse = function (...args: Parameters<typeof parseMarkdown>) { parses++; return parseMarkdown.apply(this, args); };
  try {
    for (const length of [32, 8_000]) {
      const text = '普通段落。 Plain text with no embedded markup.\n\n'.repeat(length);
      for (const writing of [false, true]) {
        assert.deepEqual(scanDocument(text, writing), { issues: [], writingStart: 0, local: [], limited: false });
      }
    }
    assert.equal(parses, 0, 'unmarked prose requires no reference or heading parser');
  } finally {
    MarkdownIt.prototype.parse = parseHeadings;
    MarkdownParser.prototype.parse = parseMarkdown;
  }
  const masked = ['---', 'title: TODO', '---', '', '    TODO', '', '\tTODO', '', '~~~', 'TODO', '~~~', '',
    '正文 `TODO` $FIXME$ [title](assets/TODO.md) https://example.org/TODO', '待确认 𠀀A'].join('\r\n');
  assert.deepEqual(scanDocument(masked, true).issues.map(issue => [issue.kind, masked.slice(issue.from, issue.to)]),
    [['todo', '待确认'], ['spacing', '𠀀A']], 'masking keeps original CRLF and UTF-16 coordinates');
  for (const underline of ['-', '=']) {
    const source = 'Title\n' + underline + '\n\n[see](#title)\n\n#### Skipped';
    assert.deepEqual(scanDocument(source, false).issues.map(issue => issue.kind), ['headingLevel']);
  }
  assert.equal(scanDocument('> # Header\n\n> ### Skipped', false).issues[0]?.kind, 'headingLevel');
  const plainCode = '    TODO\n\n\tTODO\n\n`FIXME`\n\n~~~\nTODO\n~~~';
  assert.deepEqual(scanDocument(plainCode, true).issues, []);
  assert.deepEqual(scanDocument('   \rTODO', true).issues, [], 'a bare CR can complete code indentation');
}
const tooMany = await checkDocument('[a](#missing) '.repeat(250), false, async () => true);
assert.equal(tooMany.length, 200);
assert.equal(tooMany.at(-1)?.kind, 'partial');
const repeated = '![image](a.png) '.repeat(400);
assert.equal((await checkDocument(repeated, false, async () => false)).at(-1)?.kind, 'partial');
assert.deepEqual(await checkDocument(repeated, false, async () => true), []);
for (const stop of ['cancel', 'close']) {
  let suspend!: () => void, resume!: () => void;
  const started = new Promise<void>(resolve => { suspend = resolve; });
  const gate = new Promise<void>(resolve => { resume = resolve; });
  let reads = 0, scans = 0;
  const session = createEditorServiceSession(doc, async (text, writing) => {
    scans++; return scanDocument(text, writing);
  });
  const text = Array.from({ length: 28 }, (_, index) => '![file](' + index + '.png)').join(' ');
  const pending = session.handle(request({ action: 'checkDocument', text, writing: false }), async () => {
    if (++reads === 8) suspend();
    await gate; return true;
  });
  await started;
  if (stop === 'close') session.close();
  else await session.handle(request({ action: 'cancelDocumentCheck' }), async () => false);
  resume();
  assert.equal(await pending, null, 'a retired document check cannot post a late report');
  assert.deepEqual([scans, reads], [1, 8], 'a retired check starts no further file queries');
}
for (const issues of [[{kind: 'bad', from: 0, to: 1, detail: ''}], [{kind: 'todo', from: 9, to: 3, detail: ''}], [...tooMany, tooMany[0]]]) {
  assert.equal(decodeEditorServiceResponse({ ...checked, result: {ok: true, value: { issues }} }), null);
}
console.log('Document check passed: bounded local probes, anchors, heading levels, footnotes, writing suggestions and partial results');
assert.equal(decodeEditorServiceRequest(request({ action: 'environment' }))?.action, 'environment');
const environmentResponse = await runEditorService(request({ action: 'environment' }), doc);
assert.ok(decodeEditorServiceResponse(environmentResponse));
assert.ok(environmentResponse.result.ok && 'environment' in environmentResponse.result.value);
if (!environmentResponse.result.ok || !('environment' in environmentResponse.result.value)) throw new Error('Expected environment');
const environment = environmentResponse.result.value.environment;
assert.equal(environment.appName, 'Visual Studio Code'); assert.equal(environment.appVersion, '1.140.0');
assert.equal(environment.architecture, os.arch()); assert.ok(environment.system.includes(os.release()));
assert.equal(environment.remoteName, 'ssh-remote');
for (const malformed of [{ ...environment, system: 42 }, { ...environment, appVersion: '' }, { ...environment, remoteName: 'x'.repeat(201) }, { ...environment, architecture: undefined }]) {
  assert.equal(decodeEditorServiceResponse({ type: 'editorServiceResult', requestId: 'x', result: { ok: true, value: { environment: malformed, text: 'must not bypass validation' } } }), null);
}
failWrite = true;
assert.equal((await runEditorService(request({ action: 'writeClipboard', text: 'version info' }), doc)).result.ok, false);
failWrite = false;
assert.equal(decodeEditorServiceRequest(request({ action: 'writeClipboard', text: 'x'.repeat(5_000_001) })), null);
assert.equal(decodeEditorServiceRequest(request({ action: 'links', kind: 'bad', query: '', target: '' })), null);
assert.equal(decodeEditorServiceResponse({ type: 'editorServiceResult', requestId: 'x', result: { ok: true, value: { candidates: Array(51).fill({ label: '', insert: '', detail: '' }) } } }), null);
assert.equal((await runEditorService(request({ action: 'writeClipboard', text: 'A\tB' }), doc)).result.ok, true);
const read = await runEditorService(request({ action: 'readClipboard' }), doc); assert.deepEqual(read.result, { ok: true, value: { text: 'A\tB' } });
clipboard = 'x'.repeat(5_000_001); assert.equal((await runEditorService(request({ action: 'readClipboard' }), doc)).result.ok, false);
uris = [URI.file('D:/workspace/notes/target.md')];
file = '# Visible\n```\n# Hidden\n```\n## Other ###\n';
const headings = await runEditorService(request({ action: 'links', kind: 'headings', query: '', target: 'notes/target' }), doc);
assert.deepEqual(headings.result.ok && 'candidates' in headings.result.value ? headings.result.value.candidates.map(value => value.label) : null, ['Visible', 'Other']);
assert.ok(stats.some(value => value.endsWith('/notes/target.md')));
file = '# Hello **world**\n\n# Hello **world**\n\nSetext\n======';
const formatted = await runEditorService(request({ action: 'links', kind: 'headings', query: '', target: 'notes/target' }), doc);
assert.deepEqual(formatted.result.ok && 'candidates' in formatted.result.value ? formatted.result.value.candidates.map(value => [value.label, value.anchor]) : null, [['Hello world', 'hello-world'], ['Hello world', 'hello-world-2'], ['Setext', 'setext']]);
assert.equal(decodeEditorServiceResponse({ type: 'editorServiceResult', requestId: 'x', result: { ok: true, value: { candidates: [{ label: 'x', insert: 'x', detail: '', anchor: 42 }] } } }), null);

uris.push(URI.file('D:/workspace/another/target.md'));
const ambiguous = await runEditorService(request({ action: 'links', kind: 'headings', query: '', target: 'target', wiki: true }), doc);
assert.deepEqual(ambiguous.result, { ok: true, value: { candidates: [] } });
const paths = await runEditorService(request({ action: 'links', kind: 'paths', query: 'notes/', target: '' }), doc);
assert.equal(paths.result.ok && 'candidates' in paths.result.value ? paths.result.value.candidates[0].insert : null, 'target.md');
uris = [URI.file('D:/workspace/notes/中文 note.md')];
const encodedTarget = await runEditorService(request({ action: 'links', kind: 'headings', query: 'Setext', target: 'notes/%E4%B8%AD%E6%96%87%20note.md' }), doc);
assert.deepEqual(encodedTarget.result.ok && 'candidates' in encodedTarget.result.value ? encodedTarget.result.value.candidates.map(value => value.anchor) : null, ['setext']);
assert.ok(stats.some(value => value.includes('中文 note')), 'encoded Markdown paths resolve to workspace filenames');
const malformedTarget = await runEditorService(request({ action: 'links', kind: 'headings', query: '', target: '%E4' }), doc);
assert.deepEqual(malformedTarget.result, { ok: true, value: { candidates: [] } });
assert.equal(disposed, created, 'completed lookup disposes its cancellation source');
const posted: any[] = [];
const transport = createEditorServicesTransport(value => posted.push(value));
const pending = transport.request({ action: 'readClipboard' });
assert.equal(transport.accept({ type: 'editorServiceResult', requestId: 'old', result: { ok: true, value: { text: 'old' } } }), false);
assert.equal(transport.accept({ type: 'editorServiceResult', requestId: posted[0].requestId, result: { ok: true, value: { text: 'fresh' } } }), true);
assert.deepEqual(await pending, { text: 'fresh' });
const environmentPending = transport.request({ action: 'environment' });
assert.equal(transport.accept({ ...environmentResponse, requestId: posted.at(-1).requestId }), true);
assert.deepEqual(await environmentPending, { environment });
const stopCheck = new AbortController();
const inFlight = transport.request({ action: 'checkDocument', text: 'draft', writing: false }, stopCheck.signal);
const activeId = posted.at(-1).requestId;
stopCheck.abort();
assert.equal(await inFlight, null);
assert.deepEqual(decodeEditorServiceRequest(posted.at(-1)), { type: 'editorService', action: 'cancelDocumentCheck', requestId: activeId });
assert.equal(transport.accept({ ...checked, requestId: activeId }), false, 'ignore a response delivered after cancellation');
const cancelled = transport.request({ action: 'links', kind: 'documents', query: '', target: '' }); transport.dispose(); assert.equal(await cancelled, null);
assert.equal(await transport.request({ action: 'readClipboard' }), null);
const failing = createEditorServicesTransport(() => { throw new Error('offline'); }); assert.equal(await failing.request({ action: 'readClipboard' }), null); failing.dispose();
console.log('Editor services: bounded codecs, clipboard failures, targeted file lookup, headings/fences/ambiguity, request correlation and disposal passed');

const originalSet = globalThis.setTimeout, originalClear = globalThis.clearTimeout;
let expire: (() => void) | undefined;
try {
  globalThis.setTimeout = ((callback: () => void) => { expire = callback; return 1; }) as any;
  globalThis.clearTimeout = (() => {}) as any;
  const timed = createEditorServicesTransport(message => posted.push(message));
  const timedCheck = timed.request({ action: 'checkDocument', text: '', writing: false });
  expire!(); assert.equal(await timedCheck, null);
  assert.equal(posted.at(-1).action, 'cancelDocumentCheck');
  const expired = timed.request({ action: 'readClipboard' }); expire!(); assert.equal(await expired, null); timed.dispose();
} finally { globalThis.setTimeout = originalSet; globalThis.clearTimeout = originalClear; }
