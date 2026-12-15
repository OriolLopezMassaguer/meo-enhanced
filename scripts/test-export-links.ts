import * as fs from 'node:fs/promises';
import { appendFileSync, truncateSync, utimesSync, writeFileSync } from 'node:fs';
import * as os from 'node:os';
import JSZip from 'jszip';
import { documentReferences } from '../src/application/documentReferences';
import assert from 'node:assert/strict';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { DomUtils, parseDocument } from 'htmlparser2';
import exportRuntime from '../src/export/runtime';
import { rewriteExportLinkHref } from '../src/export/assetPaths';
import { createCustomPreviewPreset, parseCustomPreviewPresetManifest } from '../src/foundation/customPreviewPreset';
import { previewPresets } from '../src/foundation/previewPresets';

const custom = createCustomPreviewPreset(parseCustomPreviewPresetManifest({
  schemaVersion: 1, id: 'export-links', name: 'Export links', description: 'Link contract', base: 'github-readme',
  themes: { light: { css: 'light.css' }, dark: { css: 'dark.css' } }
}), { light: '', dark: '' }, 'a'.repeat(64));
const markdown = [
  '# Link audit', '[Slash](<D:/notes/local target 中文.md#part%2Fid>)',
  '[Backslash](<D:\\notes\\local target 中文.md#part%2Fid>)',
  '[Encoded separators](<D:%5Cnotes%5Clocal%20target%20中文.md#part%2Fid>)',
  '[File URI](file:///D:/notes/local%20target%20%E4%B8%AD%E6%96%87.md#part%2Fid)',
  '<a href="D:/notes/local%20target%20%E4%B8%AD%E6%96%87.md#part%2Fid">Raw local</a>',
  '[Workspace root](</docs/local target 中文.md?view=full#part%2Fid>)',
  '<a href="/docs/local target 中文.md?view=full#part%2Fid">Raw workspace root</a>',
  '[Web](https://example.com/path?q=a%20b#part%2Fid)', '[Mail](mailto:reader@example.com)',
  '[Section](#target)', '[Chinese](#中文标题)',
  '<span id="raw-id">Raw target</span> <a href="#raw-id">Raw section</a>',
  '[Footnote][^note]', '## Target', '## 中文标题', '[^note]: Footnote body',
  '<a href="javascript:alert(1)">Unsafe JS</a> <a href="vbscript:msgbox(1)">Unsafe VB</a>'
].join('\n\n');
const errors: string[] = [];
const workspaceRootPath = path.resolve('tmp/export-links/workspace');
assert.equal(rewriteExportLinkHref('/docs/local%20target.md#part', { markdownFilePath: path.resolve('tmp/export-links/source.md') }),
  `${pathToFileURL(path.resolve('tmp/export-links/docs/local target.md')).href}#part`, 'No workspace falls back to the document directory');
assert.equal(rewriteExportLinkHref('//example.com/docs', { markdownFilePath: 'source.md' }), '//example.com/docs', 'Protocol-relative links retain their authority');
for (const definition of [...previewPresets, custom]) {
  for (const target of ['html', 'pdf'] as const) {
    const output = path.resolve(`tmp/export-links/报告 %23 #1.${target}`);
    const rendered = await exportRuntime.renderExportHtmlDocument({
      readingSnapshot: { snapshotId: 'link-contract', text: markdown, appearance: 'light', uiLanguage: 'en', preset: definition.id,
        environment: { previewFontFamily: '', previewSourceColoring: false, previewShowComments: false } },
      presetDefinition: definition, sourceDocumentPath: path.resolve('tmp/export-links/source.md'), outputFilePath: output,
      workspaceRootPath,
      target, mermaidRuntimeSrc: '', baseHref: 'file:///export/', title: 'Link contract',
      shikiLanguageAssetsRoot: path.resolve('webview/dist'), includeTableOfContents: true
    });
    const doc = parseDocument(rendered.htmlDocument);
    const anchors = DomUtils.findAll(node => node.type === 'tag' && node.name === 'a', doc.children);
    const href = (label: string) => anchors.find(node => DomUtils.textContent(node) === label)?.attribs.href;
    const check = (label: string, verify: () => void) => {
      try { verify(); } catch (error) { errors.push(`${definition.id}/${target}/${label}: ${(error as Error).message.split('\n')[0]}`); }
    };
    for (const label of ['Slash', 'Backslash', 'Encoded separators', 'File URI', 'Raw local']) {
      check(label, () => assert.equal(href(label), 'file:///D:/notes/local%20target%20%E4%B8%AD%E6%96%87.md#part%2Fid'));
    }
    for (const label of ['Workspace root', 'Raw workspace root']) {
      check(label, () => assert.equal(href(label), `${pathToFileURL(path.join(workspaceRootPath, 'docs/local target 中文.md')).href}?view=full#part%2Fid`));
    }
    check('web', () => assert.equal(href('Web'), 'https://example.com/path?q=a%20b#part%2Fid'));
    check('mail', () => assert.equal(href('Mail'), 'mailto:reader@example.com'));
    check('resource base', () => assert.equal(
      DomUtils.findOne(node => node.type === 'tag' && node.name === 'base', doc.children)?.attribs.href,
      target === 'pdf' ? 'file:///export/' : undefined
    ));
    const github = definition.renderer === 'github-readme';
    for (const [label, id] of [['Section', 'target'], ['Chinese', '中文标题'], ['Raw section', github ? 'user-content-raw-id' : 'raw-id']]) {
      check(label, () => {
        const link = href(label);
        assert.ok(link?.startsWith('#'), `${link} must stay in its exported document`);
        assert.equal(decodeURIComponent(link!.slice(link!.indexOf('#') + 1)), id);
        assert.ok(DomUtils.findOne(node => node.type === 'tag' && node.attribs.id === id, doc.children));
      });
    }
    for (const anchor of anchors.filter(node => /(?:footnote|meo-export-toc)/.test(node.attribs.class ?? '') || node.attribs.id?.startsWith('fnref-'))) {
      check('generated anchor', () => {
        const link = anchor.attribs.href;
        assert.ok(link.startsWith('#'), `${link} must stay in its exported document`);
        const id = decodeURIComponent(link.slice(link.indexOf('#') + 1));
        assert.ok(DomUtils.findOne(node => node.type === 'tag' && node.attribs.id === id, doc.children));
      });
    }
    check('unsafe schemes', () => assert.ok(!anchors.some(node => /^(?:javascript|vbscript):/i.test(node.attribs.href ?? ''))));
  }
  const preview = exportRuntime.renderPreviewDocument({
    markdownText: markdown, sourceDocumentPath: path.resolve('tmp/export-links/source.md'), preset: definition.id, uiLanguage: 'en',
    presetDefinition: definition, styleEnvironment: { previewFontFamily: '' }
  });
  const previewDoc = parseDocument(preview.html);
  const rootLink = DomUtils.findOne(node => node.type === 'tag' && node.name === 'a' && DomUtils.textContent(node) === 'Workspace root', previewDoc.children);
  assert.equal(rootLink?.attribs.href, '/docs/local%20target%20%E4%B8%AD%E6%96%87.md?view=full#part%2Fid', 'Preview keeps workspace paths for Host resolution');
}
assert.equal(errors.length, 0, `Export link contract failed:\n${errors.slice(0, 12).join('\n')}\n(${errors.length} failures)`);
console.log('Export links: all built-in/custom presets, local destinations, safe schemes and document anchors passed.');

const archiveRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'meo-archive-'));
try {
  const docFolder = path.join(archiveRoot, 'notes');
  await fs.mkdir(path.join(docFolder, 'extra'), { recursive: true });
  const documentPath = path.join(docFolder, '笔记.md');
  const outputPath = path.join(docFolder, 'notes.zip');
  await fs.writeFile(documentPath, 'original on disk');
  await fs.writeFile(path.join(docFolder, '图 片.png'), 'first');
  await fs.writeFile(path.join(docFolder, 'extra', '图 片.png'), 'second');
  await fs.writeFile(path.join(docFolder, 'guide.pdf'), 'pdf');
  await fs.writeFile(path.join(docFolder, 'orphan.png'), 'unused');
  await fs.writeFile(path.join(archiveRoot, 'outside.txt'), 'private');
  const text = [
    '---', 'banner: ![ignore](orphan.png)', '---', '',
    '![one](<图 片.png> "caption") ![two](extra/图%20片.png#icon) ![[图 片.png|300]]', '',
    '[manual][guide]', '', '[guide]: guide.pdf?view=full#page=3', '', '[unused]: orphan.png', '',
    '<img title="src=orphan.png" src="图 片.png">', '', '[external](https://example.org/demo.pdf) [outside](../outside.txt) ![bad](bad.png)',
    '', '!!!', '', '~~~md', '![ignored](orphan.png)', '~~~', '', 'inline ' + String.fromCharCode(96) + '[ignored](unused.pdf)' + String.fromCharCode(96)
  ].join('\r\n');
  const options = { documentPath, outputPath, text, imageRoots: [], wikiResources: {} };
  const result = await exportRuntime.writeMarkdownArchive(options);
  assert.deepEqual(result, { included: 3, skipped: 2 });
  const zip = await JSZip.loadAsync(await fs.readFile(outputPath), { checkCRC32: true });
  assert.deepEqual(Object.keys(zip.files).sort(), ['assets/', 'assets/guide.pdf', 'assets/图 片-2.png', 'assets/图 片.png', '笔记.md'].sort());
  assert.equal(await zip.file('assets/图 片.png')!.async('string'), 'first');
  assert.equal(await zip.file('assets/图 片-2.png')!.async('string'), 'second');
  assert.equal(await zip.file('笔记.md')!.async('string'), text
    .replace('<图 片.png>', '<assets/图%20片.png>').replace('extra/图%20片.png', 'assets/图%20片-2.png')
    .replace('![[图 片.png|', '![[assets/图 片.png|').replace('guide.pdf?', 'assets/guide.pdf?')
    .replace('src="图 片.png"', 'src="assets/图%20片.png"'));
  assert.equal(await fs.readFile(documentPath, 'utf8'), 'original on disk');
  await assert.rejects(exportRuntime.writeMarkdownArchive({ ...options, outputPath: documentPath }));
  const before = await fs.readFile(outputPath);
  const alias = path.join(archiveRoot, 'linked-notes');
  await fs.symlink(docFolder, alias, process.platform === 'win32' ? 'junction' : 'dir');
  const self = { ...options, text: '[self](notes.zip)' };
  for (const destination of [outputPath, path.join(alias, 'notes.zip')]) {
    await assert.rejects(exportRuntime.writeMarkdownArchive({ ...self, outputPath: destination }),
      /destination is a referenced attachment/, 'a directory alias must not hide a referenced ZIP');
    assert.deepEqual(await fs.readFile(outputPath), before, 'a failed export leaves the original archive intact');
  }
  const separate = path.join(alias, 'separate.zip');
  await exportRuntime.writeMarkdownArchive({ ...self, outputPath: separate });
  const exported = await JSZip.loadAsync(await fs.readFile(separate), { checkCRC32: true });
  assert.deepEqual(await exported.file('assets/notes.zip')!.async('nodebuffer'), before);
  // Change the attachment at a deterministic read boundary, without racing a timer or the filesystem.
  const attachment = path.join(docFolder, 'stream.txt');
  const handle = await fs.open(attachment, 'w');
  const prototype: fs.FileHandle = Object.getPrototypeOf(handle);
  await handle.close();
  const createReadStream = prototype.createReadStream;
  const size = 256 * 1024;
  try {
    for (const change of [
      () => truncateSync(attachment, 16 * 1024),
      () => appendFileSync(attachment, 'more'),
      () => { writeFileSync(attachment, 'b'.repeat(size)); utimesSync(attachment, 1, 1); }
    ]) {
      await fs.writeFile(attachment, 'a'.repeat(size));
      prototype.createReadStream = function (...args) {
        const stream = createReadStream.apply(this, args);
        stream.once('data', change);
        return stream;
      };
      await assert.rejects(exportRuntime.writeMarkdownArchive({ ...options, text: '[attachment](stream.txt)' }), /attachment changed/);
      assert.deepEqual(await fs.readFile(outputPath), before, 'changing a streaming attachment must not publish the new ZIP');
      assert.ok(!(await fs.readdir(docFolder)).some(name => name.startsWith('.meo-export-')));
    }
  } finally { prototype.createReadStream = createReadStream; }
  assert.equal(documentReferences('a [^missing] and [^ok]\n\n[^ok]: yes').footnotes.has('ok'), true);
  console.log('Markdown archive round trip, safe paths, deduplication, literal syntax and original preservation passed');
} finally {
  await fs.rm(archiveRoot, { recursive: true, force: true });
}
