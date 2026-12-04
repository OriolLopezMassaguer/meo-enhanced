import assert from 'node:assert/strict';
import path from 'node:path';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { PDFArray, PDFDict, PDFHexString, PDFName, PDFParser, PDFRef } from 'pdf-lib/es/core';
import { encodeMarkdownPath } from '../src/foundation/linkDestination';
import { previewPresets } from '../src/foundation/previewPresets';
import { createCustomPreviewPreset, parseCustomPreviewPresetManifest } from '../src/foundation/customPreviewPreset';
import { launchTestBrowser } from './browser-test-helpers';

const { default: exportRuntime } = require('../dist/export-runtime.js') as typeof import('../src/export/runtime');
const root = path.resolve('tmp/export-links-browser');
await mkdir(root, { recursive: true });
const local = path.join(root, 'local target 中文.html');
const localUri = pathToFileURL(local).href;
await writeFile(local, '<!doctype html><title>Local target</title><h1 id="local-target">Local target</h1>');
const custom = createCustomPreviewPreset(parseCustomPreviewPresetManifest({
  schemaVersion: 1, id: 'export-links', name: 'Export links', description: 'Link contract', base: 'github-readme',
  themes: { light: { css: 'light.css' }, dark: { css: 'dark.css' } }
}), { light: '', dark: '' }, 'a'.repeat(64));
const text = [
  '# Export links', `[Absolute](<${encodeMarkdownPath(local.replace(/\\/g, '/'))}>)`,
  `[Encoded absolute](<${encodeMarkdownPath(local)}>)`, `[File URI](<${localUri}>)`,
  `<a href="${encodeMarkdownPath(local.replace(/\\/g, '/'))}">Raw absolute</a>`,
  `[Relative](<${encodeMarkdownPath(path.basename(local))}>)`, `[Local fragment](<${localUri}#local-target>)`,
  '[Web](https://example.com/path?q=a%20b#part%2Fid)', '[Mail](mailto:reader@example.com)',
  '[Section](#target)', '[Chinese](#中文标题)',
  '<span id="raw-id">Raw target</span> <a href="#raw-id">Raw section</a>',
  'Footnote[^note]', '## Target', '#### 安装 (A)',
  'Cross-page body paragraph. '.repeat(128), '#### 安装 (A)', '## 中文标题', '### Release :rocket:',
  '<h2 id="raw-heading">Authored heading</h2>', '[^note]: Footnote body\n\n    ### Footnote subheading'
].join('\n\n');
const sameFile = (first: string, second: string) => decodeURIComponent(new URL(first).pathname) === decodeURIComponent(new URL(second).pathname);
const quotePdfString = (value: string) => value.replace(/[\\()]/g, character => `\\${character}`);
type Bookmark = { title: string; children: Bookmark[] };

async function checkBookmarks(bytes: Uint8Array, expected: Bookmark[], contentsLinkCount: number): Promise<void> {
  const context = await PDFParser.forBytesWithOptions(bytes).parseDocument();
  const catalog = context.lookup(context.trailerInfo.Root, PDFDict);
  const root = catalog.get(PDFName.of('Outlines'));
  if (!expected.length) {
    assert.equal(root, undefined, 'a plain PDF must have no outline');
    return;
  }
  assert.ok(root instanceof PDFRef);
  assert.equal(catalog.get(PDFName.of('PageMode'))?.toString(), '/UseOutlines');
  assert.ok(catalog.has(PDFName.of('StructTreeRoot')), 'tagged PDF structure is preserved');
  const destinations = catalog.lookup(PDFName.of('Dests'), PDFDict);
  const pages = catalog.lookup(PDFName.of('Pages'), PDFDict).lookup(PDFName.of('Kids'), PDFArray);
  const annotations = context.lookup(pages.get(0), PDFDict).lookup(PDFName.of('Annots'), PDFArray);
  const links = annotations.asArray().map(ref => context.lookup(ref, PDFDict).get(PDFName.of('Dest')));
  const visited = new Set<PDFRef>();
  const duplicatePages: string[] = [];
  let linkIndex = 0;
  function children(parentRef: PDFRef): Bookmark[] {
    const parent = context.lookup(parentRef, PDFDict);
    const items: Bookmark[] = [];
    let previous: PDFRef | undefined;
    for (let ref = parent.get(PDFName.of('First')); ref !== undefined;) {
      assert.ok(ref instanceof PDFRef && !visited.has(ref));
      visited.add(ref);
      const item = context.lookup(ref, PDFDict);
      assert.equal(item.get(PDFName.of('Parent')), parentRef);
      assert.equal(item.get(PDFName.of('Prev')), previous);
      const title = item.lookup(PDFName.of('Title'), PDFHexString).decodeText();
      const destination = item.lookup(PDFName.of('Dest'), PDFArray);
      const link = links[linkIndex++];
      assert.ok(link instanceof PDFName, 'the printed contents link must be an internal destination');
      assert.equal(destination.toString(), destinations.lookup(link, PDFArray).toString(), `${title} matches the printed link including its coordinates`);
      if (title === '安装 (A)') duplicatePages.push(destination.get(0).toString());
      items.push({ title, children: children(ref) });
      previous = ref;
      ref = item.get(PDFName.of('Next'));
    }
    assert.equal(parent.get(PDFName.of('Last')), previous);
    return items;
  }
  assert.deepEqual(children(root), expected);
  assert.equal(linkIndex, contentsLinkCount, 'each printed contents link has a bookmark');
  assert.equal(new Set(duplicatePages).size, 2, 'both same-name chapters can be reached on different pages');
}
const browser = await launchTestBrowser();
try {
  for (const definition of [...previewPresets, custom]) {
    const name = definition.id.replace(':', '-');
    const htmlPath = path.join(root, `${name} 报告 %23 #1.html`);
    const pdfPath = path.join(root, `${name}.pdf`);
    const base = {
      readingSnapshot: { snapshotId: 'export-link-browser', text, appearance: 'light' as const, uiLanguage: 'en' as const, preset: definition.id,
        environment: { previewFontFamily: '', previewSourceColoring: false, previewShowComments: false } },
      presetDefinition: definition, sourceDocumentPath: path.join(root, 'source.md'),
      mermaidRuntimeSrc: '', baseHref: pathToFileURL(root + path.sep).href, title: 'Export links',
      shikiLanguageAssetsRoot: path.resolve('webview/dist'), includeTableOfContents: true
    };
    const html = await exportRuntime.renderExportHtmlDocument({ ...base, target: 'html', outputFilePath: htmlPath });
    await writeFile(htmlPath, html.htmlDocument);
    const page = await browser.newPage();
    let links: Array<{ text: string; href: string }> = [];
    try {
      const original = pathToFileURL(htmlPath).href;
      const open = async () => {
        await page.goto(original);
        await page.waitForFunction(() => (window as any).__MEO_EXPORT_READY__ === true);
      };
      await open();
      links = await page.$$eval('.meo-export-doc a', anchors => anchors.map(anchor => ({ text: anchor.textContent ?? '', href: (anchor as HTMLAnchorElement).href })));
      for (const label of ['Absolute', 'Encoded absolute', 'File URI', 'Raw absolute', 'Relative', 'Local fragment']) {
        const link = links.find(link => link.text === label);
        assert.ok(link && sameFile(link.href, localUri), `${definition.id}/${label}: exported links identify the authored file`);
        assert.equal(new URL(link.href).hash, label === 'Local fragment' ? '#local-target' : '');
      }
      // Trusted pointer clicks must remain inside this HTML file, including
      // Unicode IDs, raw HTML IDs, generated contents and both footnote directions.
      const selectors = ['a[href$="#target"]:not(.meo-export-toc-link)', 'a[href$="#%E4%B8%AD%E6%96%87%E6%A0%87%E9%A2%98"]:not(.meo-export-toc-link)',
        `a[href$="#${definition.renderer === 'github-readme' ? 'user-content-' : ''}raw-id"]`,
        '.meo-export-toc-link[href$="#target"]', 'a#fnref-1', '.footnote-backref'];
      for (const selector of selectors) {
        await open();
        await Promise.all([page.waitForNavigation(), page.click(selector)]);
        assert.ok(sameFile(page.url(), original), `${definition.id}/${selector}: internal links must not navigate to the resource directory`);
        const id = decodeURIComponent(new URL(page.url()).hash.slice(1));
        assert.ok(await page.evaluate(id => !!document.getElementById(id), id), `${id} must identify a real destination`);
      }
      await open();
      await Promise.all([page.waitForNavigation(), page.click(`a[href="${localUri}"]`)]);
      assert.equal(await page.title(), 'Local target');
      assert.ok(sameFile(page.url(), localUri));
    } finally { await page.close(); }
    const pdf = await exportRuntime.renderExportHtmlDocument({ ...base, target: 'pdf', outputFilePath: pdfPath });
    await exportRuntime.renderPdfFromHtmlExport({ ...pdf, outputPdfPath: pdfPath,
      puppeteerRuntimeModulePath: path.resolve('dist/puppeteer-runtime.js') });
    const pdfBytes = await readFile(pdfPath);
    const bytes = pdfBytes.toString('latin1');
    // Chromium emits link annotations as ordinary PDF dictionaries. Inspect
    // their URI/destination actions rather than accepting a PDF header alone.
    const annotations = [...bytes.matchAll(/\d+\s+\d+\s+obj\b([\s\S]*?)endobj/g)]
      .map(match => match[1]).filter(object => /\/Subtype\s*\/Link\b/.test(object));
    for (const link of links.filter(link => ['Absolute', 'Encoded absolute', 'File URI', 'Raw absolute', 'Relative', 'Local fragment', 'Web', 'Mail'].includes(link.text))) {
      assert.ok(annotations.some(object => object.includes(`/URI (${quotePdfString(link.href)})`)), `${definition.id}/${link.text}: PDF must contain the same destination as HTML`);
    }
    for (const id of ['target', definition.renderer === 'github-readme' ? 'user-content-raw-id' : 'raw-id', 'fn-1', 'fnref-1']) {
      assert.ok(annotations.some(object => new RegExp(`/Dest /${id}(?:\\s|>)`).test(object)), `${definition.id}/${id}: PDF anchors must be document destinations`);
    }
    await checkBookmarks(pdfBytes, [{ title: 'Export links', children: [
      { title: 'Target', children: [
        { title: '安装 (A)', children: [] }, { title: '安装 (A)', children: [] }
      ] },
      { title: '中文标题', children: [
        { title: definition.renderer === 'github-readme' ? 'Release 🚀' : 'Release :rocket:', children: [] }
      ] },
      ...(definition.renderer === 'github-readme' ? [{ title: 'Authored heading', children: [] }] : [])
    ] }], [...pdf.htmlDocument.matchAll(/<a class="meo-export-toc-link"/g)].length);
    if (definition.id === 'default') {
      const plain = await exportRuntime.renderExportHtmlDocument({ ...base, target: 'pdf', includeTableOfContents: false });
      const outputPdfPath = path.join(root, 'plain.pdf');
      await exportRuntime.renderPdfFromHtmlExport({ ...plain, outputPdfPath,
        puppeteerRuntimeModulePath: path.resolve('dist/puppeteer-runtime.js') });
      await checkBookmarks(await readFile(outputPdfPath), [], 0);
    }
    console.log(`${definition.id}: HTML navigation, PDF links and PDF bookmarks passed`);
  }
} finally { await browser.close(); }
