import assert from 'node:assert/strict';
import { Worker } from 'node:worker_threads';
import { once } from 'node:events';
import { Text } from '@codemirror/state';
import { createMarkdownlint } from '../webview/src/adapters/markdownlint';
import { chineseLintTooltip, groupFixes } from '../webview/src/application/markdownlintRules';
import { ruleCodes, validGlobalRules } from '../src/protocol/markdownlintRules';
import { projectLintConfig } from '../src/host/markdownlintConfig';
import { decodeLintReport, decodeMarkdownlintEvent, lintMaxCharacters, lintMaxLines, type LintReport } from '../src/protocol/markdownlint';
import { MarkdownParser } from '@lezer/markdown';
import MarkdownIt from 'markdown-it';
import { checkDocument, scanDocument } from '../src/application/documentCheck';
import { mock } from 'bun:test';
import { URI, Utils } from 'vscode-uri';
import * as os from 'node:os';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { pathToFileURL } from 'node:url';
import { documentReferences, isLocalReference } from '../src/application/documentReferences';
import { decodeEditorServiceRequest, decodeEditorServiceResponse, type AttachmentReview, type ReviewAttachments } from '../src/protocol/editorServices';
import { createEditorServicesTransport } from '../webview/src/adapters/editorServicesTransport';
let clipboard = '', disposed = 0, created = 0, uris: URI[] = [], file = '', failWrite = false;
const stats: string[] = [], root = URI.file('D:/workspace');
const dialogs: Record<string, unknown> = {};
let workspace = root;
class CancellationTokenSource {
  constructor() { created++; }
  private cancelled = false;
  get token() { const source = this; return { get isCancellationRequested() { return source.cancelled; } }; }
  cancel() { this.cancelled = true; }
  dispose() { disposed++; }
}
let globalRules: unknown;
const ruleWrites: unknown[] = [];
mock.module('vscode', () => ({ ConfigurationTarget: { Global: 1, Workspace: 2, WorkspaceFolder: 3 }, version: '1.140.0', window: dialogs, CancellationTokenSource, FileType: { File: 1, Directory: 2 },
  Uri: { file: URI.file, parse: URI.parse, joinPath: Utils.joinPath }, RelativePattern: class {},
  env: { appName: 'Visual Studio Code', remoteName: 'ssh-remote', clipboard: { readText: async () => clipboard, writeText: async (text: string) => { if (failWrite) throw new Error('Clipboard unavailable'); clipboard = text; } } },
  workspace: { getConfiguration: () => ({
      get: (_key: string, fallback: unknown) => fallback,
      inspect: () => ({ globalValue: globalRules, workspaceValue: { MD013: false } }),
      update: async (key: string, value: unknown, target: number) => {
        ruleWrites.push({ key, value, target }); globalRules = value;
      }
    }), onDidChangeConfiguration: () => ({ dispose() {} }),
    findFiles: async () => uris, getWorkspaceFolder: () => ({ uri: workspace }),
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
  const timedOrganization = timed.request({ action: 'organizeAttachments', text: '' });
  expire!(); assert.equal(await timedOrganization, null);
  assert.equal(posted.at(-1).action, 'cancelOrganizeAttachments');
  const expired = timed.request({ action: 'readClipboard' }); expire!(); assert.equal(await expired, null); timed.dispose();
} finally { globalThis.setTimeout = originalSet; globalThis.clearTimeout = originalClear; }

const { organizeDocumentAttachments } = await import('../src/host/organizeAttachments');
const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'meo-attachments-'));
try {
  const base = path.join(directory, 'workspace'), notes = path.join(base, 'notes');
  const sourcePath = path.join(notes, '方案.md'), target = path.join(notes, 'assets', '方案');
  workspace = URI.file(base);
  await fs.mkdir(notes, { recursive: true });
  await fs.writeFile(sourcePath, 'saved text');
  await fs.writeFile(path.join(base, 'a b.png'), 'image');
  await fs.writeFile(path.join(notes, 'a b.png'), 'another image');
  await fs.writeFile(path.join(notes, 'book.pdf'), 'document');
  const video = Buffer.from('video'.repeat(40_001));
  await fs.writeFile(path.join(notes, 'clip.mp4'), video);
  const outside = path.join(directory, 'outside.txt');
  await fs.writeFile(outside, 'private');
  const input = [
    '![a](../a%20b.png "title") ![b](a%20b.png) ![c](../a%20b.png?theme=a#p)',
    '[Book][ref]', '', '[ref]: book.pdf#page=3', '', '<video src="clip.mp4"></video>', '',
    '[external](' + pathToFileURL(outside).href + ')', '![missing](lost.jpg)',
    '[note](other.md) ![web](https://example.org/icon.png) ' + String.fromCharCode(96) + '![code](clip.mp4)' + String.fromCharCode(96)
  ].join('\n');
  const messages: AttachmentReview[] = [];
  let choices: ('folder' | 'confirm' | 'external')[] = [];
  let review: ReviewAttachments = async preview => {
    messages.push(preview);
    const choice = choices.shift();
    if (!choice) return undefined;
    const revision = preview.revision;
    if (choice === 'folder') return { choice, revision };
    return { choice: 'confirm', revision, selected: choice === 'external' ? [0] : [] };
  };
  let storage: import('../src/host/imageStorage').ImageStorageContext = { documentFsPath: sourcePath };
  const organize = (text: string, signal = new AbortController().signal, show = review) => organizeDocumentAttachments({
    text, signal, review: show, readImageStorage: () => storage, document: URI.file(sourcePath) as any, language: 'en', imageRoots: async () => [base],
    readReferences: async value => documentReferences(value).references.filter(ref => isLocalReference(ref.target))
  });
  const rewrite = (text: string, edits: readonly { from: number; to: number; insert: string }[]) =>
    [...edits].reverse().reduce((value, edit) => value.slice(0, edit.from) + edit.insert + value.slice(edit.to), text);
  assert.deepEqual((await organize('[link](https://example.org/guide.pdf)')).attachmentEdits, []);
  assert.equal(messages.length, 0, 'an empty scan needs no confirmation');
  assert.deepEqual((await organize(input)).attachmentEdits, []);
  await assert.rejects(fs.stat(target), { code: 'ENOENT' });
  assert.deepEqual(messages[0].missing, ['lost.jpg']);
  assert.equal(messages[0].items.filter(item => item.externalPath).length, 1);
  assert.equal(messages[0].relative, './assets/方案');
  await fs.mkdir(target, { recursive: true });
  await fs.writeFile(path.join(target, 'a b.png'), 'preserve');
  choices = ['confirm'];
  const organized = await organize(input);
  assert.equal(organized.warning, undefined);
  assert.equal(organized.attachmentEdits.length, 5);
  const output = rewrite(input, organized.attachmentEdits);
  assert.match(output, /!\[a\]\(\.\/assets\/方案\/a%20b-2.png "title"\)/);
  assert.ok(output.includes('a%20b-3.png') && output.includes('a%20b-2.png?theme=a#p'));
  assert.ok(output.includes('[ref]: ./assets/方案/book.pdf#page=3') && output.includes('src="./assets/方案/clip.mp4"'));
  assert.ok(output.endsWith(input.slice(input.indexOf('[external]'))));
  assert.equal(await fs.readFile(sourcePath, 'utf8'), 'saved text');
  assert.equal(await fs.readFile(path.join(target, 'a b.png'), 'utf8'), 'preserve');
  assert.equal(await fs.readFile(path.join(target, 'a b-2.png'), 'utf8'), 'image');
  assert.equal(await fs.readFile(path.join(target, 'a b-3.png'), 'utf8'), 'another image');
  assert.deepEqual(await fs.readFile(path.join(target, 'clip.mp4')), video);
  assert.equal(await fs.readFile(path.join(base, 'a b.png'), 'utf8'), 'image');
  choices = ['confirm'];
  assert.deepEqual((await organize(output)).attachmentEdits, []);
  assert.equal(messages.at(-1)!.items.filter(item => item.inPlace).length, 4, 'unique files already at the destination are counted once');
  assert.equal((await fs.readdir(target)).length, 5);
  const alias = path.join(notes, 'alias');
  await fs.symlink(target, alias, process.platform === 'win32' ? 'junction' : 'dir');
  storage = { documentFsPath: sourcePath, imageStorage: { mode: 'default', folder: 'alias', rule: 'unused' } };
  const aliasRevisions: number[] = [];
  const aliasReview = await organize(output, undefined, async preview => {
    aliasRevisions.push(preview.revision);
    assert.equal(preview.items.filter(item => item.inPlace).length, 4, 'compare real directories even when their spellings differ');
    assert.equal(preview.relative, './alias', 'preserve the chosen spelling for links');
    if (preview.revision === 1) return { choice: 'confirm', revision: 1, selected: [] };
    assert.match(preview.folderError ?? '', /symbolic links and junctions/);
    return undefined;
  });
  assert.deepEqual(aliasRevisions, [1, 2], 'reject the linked folder before writing');
  assert.deepEqual(aliasReview.attachmentEdits, [], 'canonical comparison must not bypass folder validation');
  storage = { documentFsPath: sourcePath };
  choices = ['confirm'];
  assert.equal(rewrite(input, (await organize(input)).attachmentEdits), output, 'retry after undo reuses identical files');
  assert.equal((await fs.readdir(target)).length, 5);
  uris = [Utils.joinPath(URI.file(sourcePath), '..', 'a b.png')];
  choices = ['confirm'];
  const wiki = '![[./a b.png|250]]';
  assert.equal(rewrite(wiki, (await organize(wiki)).attachmentEdits), '![[./assets/方案/a b-3.png|250]]');
  const chosen = path.join(notes, 'user folder');
  await fs.mkdir(chosen);
  dialogs.showOpenDialog = () => [URI.file(chosen)];
  choices = ['folder', 'external'];
  const ext = '[external](' + pathToFileURL(outside).href + ')';
  assert.equal(rewrite(ext, (await organize(ext)).attachmentEdits), '[external](./user%20folder/outside.txt)');
  assert.equal(messages.at(-1)!.items[0].externalPath, await fs.realpath(outside));
  assert.equal(messages.at(-1)!.relative, './user folder');
  assert.equal(await fs.readFile(path.join(chosen, 'outside.txt'), 'utf8'), 'private');
  assert.equal(await fs.readFile(outside, 'utf8'), 'private');
  const wire = (value: unknown) => decodeEditorServiceResponse({ type: 'editorServiceResult', requestId: 'x', result: { ok: true, value } });
  assert.equal(wire({ attachmentReview: { ...messages[0], items: [{ ...messages[0].items[0], inPlace: 1 }] } }), null);
  assert.ok(wire(organized));
  assert.ok(wire({ attachmentReview: messages[0] }));
  assert.equal(wire({ attachmentReview: { ...messages[0], items: [{ kind: 'image', bytes: -1 }] } }), null);
  const decision = (selected: number[]) => decodeEditorServiceRequest(request({
    action: 'reviewAttachments', decision: { revision: 1, choice: 'confirm', selected }
  }));
  assert.ok(decision([0]));
  assert.equal(decision([0, 0]), null);
  assert.equal(decision([-1]), null);
  assert.equal(decision([512]), null);
  const typed = (destination: unknown) => decodeEditorServiceRequest(request({
    action: 'reviewAttachments', decision: { revision: 1, choice: 'confirm', selected: [], destination }
  }));
  assert.ok(typed('./整理 资料'));
  for (const invalid of [true, '', 'a\0b', 'a\nb', 'x'.repeat(32769)]) assert.equal(typed(invalid), null);
  const book = '[book](book.pdf#page=2)';
  const manual = (destination: string) => organize(book, undefined, async ({ revision }) =>
    ({ choice: 'confirm', revision, selected: [], destination }));
  assert.equal(rewrite(book, (await manual('./整理 资料')).attachmentEdits), '[book](./整理%20资料/book.pdf#page=2)');
  assert.equal(await fs.readFile(path.join(notes, '整理 资料', 'book.pdf'), 'utf8'), 'document');
  assert.equal(rewrite(book, (await manual(chosen)).attachmentEdits), '[book](./user%20folder/book.pdf#page=2)');
  const otherDrivePath = /^z:/i.test(notes) ? 'Y:/newFolder' : 'Z:/newFolder';
  const invalidPaths = ['//server/folder', 'file:///notes', 'book.pdf', '  '];
  if (process.platform === 'win32') invalidPaths.push(otherDrivePath, 'images/CON', 'C:relative', 'images/bad*name');
  const retried = await organize(book, undefined, async ({ revision, keepInput, folderError }) => {
    if (revision > 1) { assert.equal(keepInput, true); assert.ok(folderError); }
    return { choice: 'confirm', revision, selected: [], destination: invalidPaths[revision - 1] ?? '../公共附件' };
  });
  assert.equal(rewrite(book, retried.attachmentEdits), '[book](../公共附件/book.pdf#page=2)');
  assert.equal(wire({ attachmentEdits: [organized.attachmentEdits[0], organized.attachmentEdits[0]] }), null);
  assert.equal(wire({ attachmentEdits: [{ from: 0, to: 2, insert: 'bad\nline' }] }), null);
  assert.equal(decodeEditorServiceRequest(request({ action: 'organizeAttachments', text: 5 })), null);
  for (const [config, expected] of [
    [{ imageStorage: { mode: 'default', folder: 'images', rule: 'unused' } }, './images'],
    [{ imageStorage: { mode: 'perDocument', folder: 'files', rule: 'unused' } }, './files/方案'],
    [{ imageStorage: { mode: 'advanced', folder: 'unused', rule: '../shared/${fileBasenameNoExtension}' } }, '../shared/方案'],
    [{ configuredFolder: 'old', workspaceFsPath: base }, '../old']
  ] as const) {
    storage = { documentFsPath: sourcePath, ...config };
    const result = await organize(book, undefined, async ({ revision, relative }) => {
      assert.equal(relative, expected);
      return { choice: 'confirm', revision, selected: [] };
    });
    assert.equal(rewrite(book, result.attachmentEdits), '[book](' + expected + '/book.pdf#page=2)');
    assert.equal(await fs.readFile(path.resolve(notes, expected, 'book.pdf'), 'utf8'), 'document');
    await manual('./整理 资料');
    await organize(book, undefined, async preview => { assert.equal(preview.relative, expected); return undefined; });
  }
  if (process.platform === 'win32') {
    storage = { documentFsPath: sourcePath, imageStorage: { mode: 'advanced', folder: 'unused', rule: otherDrivePath } };
    const otherDrive = await organize(book, undefined, async preview => {
      assert.equal(preview.relative, null); assert.match(preview.folderError ?? '', /same drive/);
      return { choice: 'confirm', revision: preview.revision, selected: [], destination: './same-drive' };
    });
    assert.equal(rewrite(book, otherDrive.attachmentEdits), '[book](./same-drive/book.pdf#page=2)');
  }
  storage = { documentFsPath: sourcePath };
  const session = createEditorServiceSession(doc, undefined, organize);
  const command = request({ action: 'organizeAttachments', text: input });
  const work = session.handle(command, async () => true);
  assert.equal(await session.handle(command, async () => true), null);
  session.close();
  assert.equal(await work, null, 'retired requests cannot write or post a stale response');
  const previews: number[] = [];
  const bridge = createEditorServicesTransport(message => {
    const decoded = decodeEditorServiceRequest(message);
    assert.ok(decoded);
    void host.handle(decoded, async () => true).then(result => {
      if (result) bridge.accept(decodeEditorServiceResponse(result)!);
    });
  });
  const host = createEditorServiceSession(doc, undefined, organize, async message =>
    bridge.accept(decodeEditorServiceResponse(message)!));
  const roundTrip = await bridge.request({ action: 'organizeAttachments', text: ext }, undefined, (preview, send) => {
    previews.push(preview.revision);
    if (preview.revision === 1) send({ choice: 'folder', revision: 1 });
    else {
      send({ choice: 'confirm', revision: 1, selected: [] });
      send({ choice: 'confirm', revision: preview.revision, selected: [0] });
    }
  });
  assert.deepEqual(previews, [1, 2]);
  assert.ok(roundTrip && 'attachmentEdits' in roundTrip);
  assert.equal(rewrite(ext, roundTrip.attachmentEdits), '[external](./user%20folder/outside.txt)');
  const cancel = new AbortController();
  assert.equal(await bridge.request({ action: 'organizeAttachments', text: input }, cancel.signal, () => cancel.abort()), null);
  bridge.dispose();
  host.close();
  const changedFile = path.join(notes, 'changed.pdf');
  await fs.writeFile(changedFile, 'before');
  review = async ({ revision }) => {
    await fs.writeFile(changedFile, 'changed after preview');
    return { choice: 'confirm', revision, selected: [] };
  };
  const partial = await organize('[a](changed.pdf) [b](book.pdf)');
  assert.match(partial.warning ?? '', /changed.pdf/);
  assert.equal(rewrite('[a](changed.pdf) [b](book.pdf)', partial.attachmentEdits), '[a](changed.pdf) [b](./assets/方案/book.pdf)');
  await assert.rejects(fs.stat(path.join(target, 'changed.pdf')), { code: 'ENOENT' });
  const controller = new AbortController();
  review = async ({ revision }) => { controller.abort(); return { choice: 'confirm', revision, selected: [] }; };
  await assert.rejects(organize(input, controller.signal), /abort/i);
  assert.equal((await fs.readdir(target)).length, 5);
  console.log('Attachment preview, external opt-in, copy, collisions, reference syntax, reuse, cancellation and protocol checks passed');
} finally {
  workspace = root;
  await fs.rm(directory, { recursive: true, force: true });
}

{
  const folder = await fs.mkdtemp(path.join(os.tmpdir(), 'meo-lint-'));
  const worker = new Worker(path.resolve('src/host/markdownlintWorker.mjs'));
  const filename = path.join(folder, 'draft [1].md');
  const original = '#  Title\n\n### Jump\n\nBody   \n';
  async function lint(text: string, fix?: unknown, page = 0, rules?: unknown) {
    const result = once(worker, 'message', { signal: AbortSignal.timeout(8000) });
    worker.postMessage({ text, fix, page, rules, directory: folder, file: filename });
    return decodeLintReport((await result)[0]);
  }
  try {
    await fs.writeFile(filename, 'Unrelated disk version');
    const global = { mode: 'custom', base: 'recommended', overrides: { MD019: false, MD013: { line_length: 12, strict: true } } };
    const changeRules = (value: unknown) => request({ action: 'configureDocumentCheck', change: { key: 'rules', base: {}, value } });
    assert.ok(decodeEditorServiceRequest(changeRules(global)));
    assert.equal(ruleCodes.length, new Set(ruleCodes).size);
    const { createMarkdownlintSession } = await import('../src/host/markdownlint');
    const responses: any[] = [];
    const session = createMarkdownlintSession(URI.file(filename) as any, folder, {} as any,
      async message => { responses.push(message); return true; }, () => {});
    await Promise.all([session.handle(changeRules(global)), session.handle(changeRules({ ...global, overrides: { MD003: false } }))]);
    assert.deepEqual(ruleWrites, [{ key: 'rules', value: global, target: 1 }], 'global write only, reject concurrent stale changes');
    assert.deepEqual(responses.map(response => response.result.ok), [true, false]);
    await session.handle(request({ action: 'configureDocumentCheck', change: { key: 'rules', base: global, value: {} } }));
    assert.equal(globalRules, undefined, 'reset removes the user override');
    session.dispose();
    for (const invalid of [{ extends: 'script' }, { MD002: false }, { MD013: { strict: 1 } }, { MD013: { line_length: -1 } },
      { MD003: { style: 'unknown' } }, { MD012: { constructor: false } }, { MD019: [] }]) {
      assert.equal(validGlobalRules(invalid), false);
      assert.equal(decodeEditorServiceRequest(changeRules(invalid)), null);
      assert.equal(decodeEditorServiceRequest(changeRules({ ...global, overrides: invalid })), null);
    }
    for (const invalid of [{ ...global, mode: 'other' }, { ...global, base: 'custom' }, { ...global, extends: 'script' },
      { ...global, overrides: null }, { ...global, overrides: { MD024: { siblings_only: 'true' } } }]) {
      assert.equal(decodeEditorServiceRequest(changeRules(invalid)), null);
    }
    assert.equal(await projectLintConfig(folder, filename), undefined);
    const official = { ...global, mode: 'official' };
    const writing = ['随手记', '中'.repeat(90) + ' Markdown', '**重点**', '<u>下划线</u>', 'https://example.org',
      '~~~\n日志\n~~~', '# 单元：', '## A', '### 说明', '## B', '### 说明', '### 说明'].join('\n\n') + '\n';
    const codes = async (rules?: unknown) => (await lint(writing, undefined, 0, rules))!.lint.map(item => item.code).sort();
    const officialCodes = ['MD013', 'MD024', 'MD024', 'MD026', 'MD033', 'MD034', 'MD036', 'MD040', 'MD041'];
    assert.deepEqual(await codes(), ['MD024'], 'only sibling headings are duplicates by default');
    assert.deepEqual(await codes({ ...global, mode: 'recommended' }), ['MD024'], 'preset ignores remembered overrides');
    assert.deepEqual(await codes(official), officialCodes);
    assert.deepEqual(await codes({ ...global, overrides: { MD033: {}, MD024: { siblings_only: false } } }), ['MD024','MD024','MD033']);
    assert.deepEqual(await codes({ ...global, base: 'official', overrides: { MD013: false } }), officialCodes.slice(1));
    const sample = '#  Title\n\nLong line of words here\n';
    assert.deepEqual((await lint(sample, undefined, 0, global))?.lint.map(item => item.code), ['MD013']);
    assert.equal((await lint(sample, 'onSave', 0, global))?.fixed, undefined);
    assert.deepEqual((await lint(sample + '\n<!-- markdownlint-disable-file MD013 -->\n', undefined, 0, global))?.lint, []);
    assert.deepEqual((await lint(sample))?.lint.map(item => item.code), ['MD019']);
    await fs.writeFile(path.join(folder, '.markdownlint-cli2.jsonc'), '{"fix":true,"globs":["**/*.md"]}');
    assert.deepEqual(await codes(), officialCodes, 'project configuration entirely replaces recommendations');
    assert.equal(await projectLintConfig(folder, filename), path.join(folder, '.markdownlint-cli2.jsonc'));
    assert.deepEqual((await lint(sample, undefined, 0, global))?.lint.map(item => item.code), ['MD019']);
    const report = await lint(original);
    assert.deepEqual(report?.lint.map(item => item.code), ['MD019', 'MD001', 'MD009']);
    assert.deepEqual(report!.lint.map(chineseLintTooltip), [
      '标题标记后有多余空格（MD019）\n在 # 和标题文字之间只留一个空格。',
      '标题层级跳跃（MD001）\n这里应使用 2 级标题（##），当前是 3 级。',
      '行尾有多余空格（MD009）\n应保留 0 或 2 个空格，当前有 3 个。'
    ]);
    const external = { source: 'markdownlint', code: 'MD013/line-length', message: 'Line length [Expected: 120; Actual: 132]' };
    assert.match(chineseLintTooltip(external)!, /132 个字符.+120 个字符/);
    assert.equal(chineseLintTooltip({ ...external, source: 'other' }), undefined);
    assert.equal(chineseLintTooltip({ ...external, code: 'MD999' }), undefined);
    const ruleHint = (code: string, detail: string) => chineseLintTooltip({ source: 'markdownlint', code, message: code + ': rule · ' + detail })!;
    assert.match(ruleHint('MD004', 'Expected: dash; Actual: plus'), /应使用“-”，当前是“\+”/);
    assert.match(ruleHint('MD050', 'Expected: asterisk; Actual: underscore'), /应使用“\*\*”，当前是“__”/);
    assert.match(ruleHint('MD055', 'Expected: leading_and_trailing; Actual: leading_only; Missing trailing pipe'), /行尾补上竖线/);
    assert.match(ruleHint('MD060', 'Table pipe is missing space to the left for style "compact"'), /竖线左侧应留一个空格/);
    assert.match(ruleHint('MD053', 'Unused link or image reference definition: "Actual: dash"'), /没有引用“Actual: dash”/);
    assert.equal((await lint(original, [report!.lint[0]]))?.fixed, '# Title\n\n### Jump\n\nBody   \n');
    assert.equal((await lint(original, 'onSave'))?.fixed, '# Title\n\n### Jump\n\nBody   \n');
    const sensitive = '#  Demo\n\n\tconst answer = 42;\n\nFirst   \nSecond\n\n\nLast';
    assert.equal((await lint(sensitive, 'onSave'))?.fixed, '# Demo\n\n\tconst answer = 42;\n\nFirst   \nSecond\n\nLast\n');
    const manualOnly = (await lint(sensitive))!.lint.filter(hit => hit.code === 'MD009' || hit.code === 'MD010');
    assert.equal(manualOnly.length, 2);
    assert.equal((await lint(sensitive, manualOnly))?.fixed, sensitive.replace('\t', ' ').replace('First   ', 'First'));
    // A single heading can require two separate fixes at the same diagnostic range.
    const heading = '# Doc\n\nbefore\n## Heading\nafter\n';
    const pair = (await lint(heading))!.lint;
    assert.deepEqual(pair.map(({ code, from, to }) => [code, from, to]), [['MD022', 14, 24], ['MD022', 14, 24]]);
    assert.match(chineseLintTooltip(pair[0])!, /标题上方缺少空行.*\n需要 1 个空行，当前有 0 个/);
    assert.match(chineseLintTooltip(pair[1])!, /标题下方缺少空行/);
    const both = groupFixes(pair, 'en').get('MD022')!.targets;
    assert.deepEqual(both.map(item => item.fixSide), ['above', 'below']);
    assert.equal(await lint(heading, [{ ...both[0], fixSide: 'below' }]), null, 'do not switch sides when rules change');
    assert.ok(decodeEditorServiceRequest(request({ action: 'markdownlint', text: heading, fix: both })), 'allow both sides of one heading');
    assert.equal((await lint(heading, [both[0]]))?.fixed, '# Doc\n\nbefore\n\n## Heading\nafter\n');
    assert.equal((await lint(heading, [both[1]]))?.fixed, '# Doc\n\nbefore\n## Heading\n\nafter\n');
    assert.equal((await lint(heading, both))?.fixed, '# Doc\n\nbefore\n\n## Heading\n\nafter\n');
    assert.equal((await lint(heading, 'onSave'))?.fixed, undefined, 'structural blank line insertions require manual confirmation');
    assert.equal(await lint(heading, [both[0], both[0]]), null, 'reject duplicate edits in the worker too');
    assert.equal(await lint(heading, [{ ...both[0], resultIndex: 2 }]), null);
    assert.equal(await lint(heading, [{ ...both[0], code: 'MD032' }]), null);
    assert.equal(decodeLintReport({ lint: pair.slice().reverse(), partial: false }), null);
    for (const resultIndex of [undefined, -1, 0.5, 200]) {
      const fix = [{ ...both[0], resultIndex }];
      assert.equal(decodeEditorServiceRequest(request({ action: 'markdownlint', text: heading, fix })), null);
    }
    const lists = '- a\n1. b\n- c\n';
    const listFixes = groupFixes((await lint(lists))!.lint, 'en').get('MD032')!.targets;
    assert.ok(listFixes.some(item => item.fixSide === 'above') && listFixes.some(item => item.fixSide === 'below'));
    assert.equal((await lint(lists, listFixes))?.fixed, '- a\n\n1. b\n\n- c\n');
    const dense = '#  Title\n\n' + 'item   \n'.repeat(205) + 'end\n';
    const limited = await lint(dense);
    assert.equal(limited?.partial, true);
    assert.deepEqual(limited?.page, { index: 0, total: 206, headingLines: [], counts: { MD009: 205, MD019: 1 } });
    const last = (await lint(dense, undefined, 1))!;
    assert.deepEqual(last.page, { ...limited!.page, index: 1 });
    assert.equal(last.lint.length, 6);
    assert.equal((await lint(dense, last.lint, 1))?.fixed, '#  Title\n\n' + 'item   \n'.repeat(199) + 'item\n'.repeat(6) + 'end\n');
    assert.equal(await lint(dense, last.lint, 0), null, 'page changes cannot retarget a fix');
    assert.equal((await lint(original, undefined, 1))?.page, undefined, 'a shrinking report returns the last valid page');
    assert.equal(decodeLintReport({ ...last, page: { ...last.page, total: 207, counts: { MD009: 207 } } }), null);
    assert.equal(decodeLintReport({ ...last, page: { ...last.page, headingLines: [-1] } }), null);
    for (const page of [-1, 0.5, '1', Number.MAX_SAFE_INTEGER]) {
      assert.equal(decodeEditorServiceRequest(request({ action: 'markdownlint', text: dense, page })), null);
    }
    assert.equal(decodeEditorServiceRequest(request({ action: 'markdownlint', text: dense, page: 1, fix: 'onSave' })), null);
    const targets = limited!.lint.filter(item => item.code === 'MD009');
    assert.equal(targets.length, 199);
    assert.equal((await lint(dense, targets))?.fixed, '#  Title\n\n' + 'item\n'.repeat(199) + 'item   \n'.repeat(6) + 'end\n');
    assert.equal(await lint(dense, 'onSave'), null, 'do not silently expand a truncated report on save');
    assert.equal(await lint(original, [{ ...report!.lint[0], from: 0 }]), null, 'reject stale targets');
    for (const fix of ['all', [], [targets[0], targets[0]], Array(201).fill(targets[0]), [{ code: 'MD009', from: 3, to: 2 }]]) {
      assert.equal(decodeEditorServiceRequest(request({ action: 'markdownlint', text: dense, fix })), null);
    }
    assert.ok(decodeEditorServiceRequest(request({ action: 'markdownlint', text: dense, fix: targets })));
    assert.equal(await fs.readFile(filename, 'utf8'), 'Unrelated disk version');
    await fs.writeFile(path.join(folder, '.markdownlint.cjs'), 'throw Error("never execute this")');
    assert.equal((await lint(original))?.lint.length, 3);
    await fs.writeFile(path.join(folder, 'base.json'), '{"MD019":false}');
    await fs.writeFile(path.join(folder, '.markdownlint.yaml'), 'extends: ./base.json\nMD009: false\n');
    assert.deepEqual((await lint(original))?.lint.map(item => item.code), ['MD001']);
    assert.equal((await lint('# Top\n\n' + '### Title\n\n'.repeat(210)))?.partial, true);
    assert.equal(await lint('\n'.repeat(lintMaxLines)), null);
    assert.equal(decodeEditorServiceRequest(request({ action: 'markdownlint', text: 'x'.repeat(lintMaxCharacters + 1) })), null);
    assert.equal(decodeEditorServiceRequest(request({ action: 'markdownlint', text: '', fix: { code: 'MD009', from: 3, to: 2 } })), null);
    assert.equal(decodeMarkdownlintEvent({ type: 'markdownlintChanged', reason: 'save', run: 'auto', writing: false, fixOnSave: 1 }), null);
    assert.equal(decodeLintReport({ ...report, fixed: 1 }), null);
    assert.equal(decodeLintReport({ ...report, lint: [{ ...report!.lint[0], code: '../unsafe' }] }), null);
  } finally {
    await worker.terminate();
    await fs.rm(folder, { recursive: true, force: true });
  }

  // A failed or superseded operation must never report a successful no-op or write a stale draft.
  {
    let doc = Text.of(['#  Title']), writable = true, writes = 0, calls = 0;
    const finding = { resultIndex: 0, source: 'markdownlint' as const, code: 'MD019', from: 1, to: 3,
      fixable: true, severity: 1 as const, message: 'heading' };
    const report = { lint: [finding], partial: false };
    let finish!: (value: LintReport | null) => void;
    const controller = createMarkdownlint({
      document: () => doc, bounded: () => false, changed() {}, configure: async () => true,
      prepare: () => writable ? { text: doc.toString(), applyText: () => { writes++; return true; } } : null,
      request: async (_, signal, fix) => {
        if (!fix) return report;
        calls++;
        return new Promise(resolve => {
          finish = resolve;
          signal.addEventListener('abort', () => resolve(null), { once: true });
        });
      }
    });
    const preferences = { type: 'markdownlintChanged' as const, run: 'manual' as const, writing: false, fixOnSave: true };
    controller.accept({ ...preferences, reason: 'settings' });
    await controller.check(true);
    writable = false;
    assert.equal(await controller.fix([finding]), 'blocked');
    writable = true;
    assert.equal(await controller.fix([finding, finding]), 'stale');
    assert.equal(calls, 0);
    const failed = controller.fix([finding]);
    assert.equal(controller.fix([finding]), failed);
    assert.equal(controller.beforeSave(), undefined, 'a pending interactive repair must not block a native save');
    assert.equal(calls, 1);
    finish(null);
    assert.equal(await failed, 'failed');
    const retry = controller.fix([finding]);
    finish({ ...report, fixed: doc.toString() });
    assert.equal(await retry, 'unchanged');
    const rules = controller.fix([finding]);
    controller.accept({ ...preferences, reason: 'rules' });
    assert.equal(await rules, 'stale');
    await controller.check(true);
    const saving = controller.beforeSave();
    controller.accept({ ...preferences, reason: 'settings', fixOnSave: false });
    finish({ ...report, fixed: 'late save fix' });
    await saving;
    assert.equal(writes, 0, 'disabling fix on save cancels its in-flight write');
    controller.accept({ ...preferences, reason: 'settings' });
    const editing = controller.fix([finding]);
    doc = Text.of(['new draft']);
    controller.edited();
    finish({ ...report, fixed: '# Title' });
    assert.equal(await editing, 'stale');
    await controller.beforeSave();
    assert.equal(controller.state, 'skipped');
    assert.equal(writes, 0);
    controller.dispose();
  }

  for (const bounded of [false, true]) {
    const draft = Text.of(['#  Title']);
    const event = { type: 'markdownlintChanged' as const, run: 'onSave' as const, fixOnSave: true, writing: false };
    const calls: string[] = [];
    const checks = createMarkdownlint({
      document: () => draft, bounded: () => bounded, changed() {}, configure: async () => true,
      prepare: () => ({ text: draft.toString(), applyText: () => true }),
      request: async (_, __, fix) => { calls.push(fix ? 'fix' : 'check'); return { lint: [], partial: false }; }
    });
    checks.accept({ ...event, reason: 'settings' });
    checks.mounted();
    checks.accept({ ...event, reason: 'rules' });
    checks.accept({ ...event, reason: 'settings', rules: { mode: 'custom', base: 'official', overrides: { MD013: false } } });
    await Bun.sleep(350);
    assert.deepEqual(calls, [], 'on save waits for a save, including after rule changes');
    checks.accept({ ...event, reason: 'save' });
    await checks.check(true);
    assert.deepEqual(calls, ['check']);
    await checks.beforeSave();
    assert.deepEqual(calls, bounded ? ['check'] : ['check', 'fix']);
    checks.dispose();
  }

  let doc = Text.of(original.split('\n')), writes = 0, requests = 0;
  let reply!: (report: LintReport) => void;
  const controller = createMarkdownlint({
    document: () => doc, bounded: () => false, changed() {}, configure: async () => true,
    prepare: () => ({ text: doc.toString(), applyText: () => { writes++; return true; } }),
    request: async () => { requests++; return new Promise(resolve => { reply = resolve; }); }
  });
  await controller.check(true);
  assert.equal(requests, 0);
  controller.accept({ type: 'markdownlintChanged', reason: 'settings', run: 'manual', writing: false, fixOnSave: false });
  const other = { source: 'other', from: 0, to: 1, severity: 1 as const, message: 'keep' };
  assert.deepEqual(controller.merge([other, { ...other, source: 'markdownlint' }]), [other]);
  const first = controller.check(true);
  assert.equal(first, controller.check(true));
  reply({ lint: [], partial: false });
  await first;
  await controller.check(true);
  assert.equal(requests, 1);
  assert.equal(controller.beforeSave(), undefined);
  controller.accept({ type: 'markdownlintChanged', reason: 'settings', run: 'manual', writing: false, fixOnSave: true });
  const pendingFix = controller.beforeSave();
  doc = Text.of(['Newer draft']);
  controller.edited();
  reply({ lint: [], partial: false, fixed: 'stale' });
  await pendingFix;
  assert.equal(writes, 0);
  const clean = controller.beforeSave();
  reply({ lint: [], partial: false, fixed: 'updated' });
  await clean;
  assert.equal(writes, 1);
  doc = Text.of(Array(lintMaxLines + 1).fill('dense'));
  controller.edited();
  await controller.check(true);
  await controller.beforeSave();
  assert.equal(requests, 3);
  assert.equal(controller.state, 'limited');
  controller.dispose();
  console.log('markdownlint: draft-only worker, project rules, fixes, stale replies, disabled and large-document budgets passed');
}
