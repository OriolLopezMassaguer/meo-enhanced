import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { launchTestBrowser } from './browser-test-helpers';
import { buildExportStyles } from '../src/export/exportStyles';
import exportRuntime from '../src/export/runtime';

const styles = buildExportStyles({
  previewFontFamily: '',
  editorBackgroundColor: '#ffffff',
  editorForegroundColor: '#1f2328',
  codeBlockBackgroundColor: '#f6f8fa',
  sideBarBackgroundColor: '#f6f8fa',
  panelBorderColor: '#d0d7de'
}, 'light');

const unbroken = '6'.repeat(160);
const temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'meo-export-table-widths-'));
const browser = await launchTestBrowser();

try {
  const page = await browser.newPage();
  await page.setViewport({ width: 794, height: 1123, deviceScaleFactor: 1 });
  await page.setContent(`<!doctype html>
    <html data-meo-export-target="pdf">
      <head><style>${styles}</style></head>
      <body data-meo-export-target="pdf">
        <div class="meo-export-page"><main class="meo-export-doc">
          <h3 class="heading">H3${unbroken}</h3>
          <p class="paragraph">P${unbroken}</p>
          <ul><li class="list-item">L${unbroken}</li></ul>
          <blockquote class="quote">Q${unbroken}</blockquote>
          <p class="link"><a href="https://example.com">A${unbroken}</a></p>
          <p class="inline-code"><code>C${unbroken}</code></p>
        </main></div>
      </body>
    </html>`);

  const layout = await page.evaluate(() => {
    const root = document.querySelector<HTMLElement>('.meo-export-doc');
    const read = (selector: string) => {
      const element = document.querySelector<HTMLElement>(selector);
      if (!element) {
        throw new Error(`Missing overflow fixture: ${selector}`);
      }
      const computed = getComputedStyle(element);
      return {
        selector,
        clientWidth: element.clientWidth,
        scrollWidth: element.scrollWidth,
        height: element.getBoundingClientRect().height,
        lineHeight: Number.parseFloat(computed.lineHeight),
        overflowWrap: computed.overflowWrap,
        wordBreak: computed.wordBreak
      };
    };

    return {
      rootClientWidth: root?.clientWidth ?? 0,
      rootScrollWidth: root?.scrollWidth ?? 0,
      blocks: ['.heading', '.paragraph', '.list-item', '.quote', '.link', '.inline-code'].map(read)
    };
  });

  const overflowing = layout.blocks.filter((block) => block.scrollWidth > block.clientWidth + 1);
  const unwrapped = layout.blocks.filter((block) => block.height <= block.lineHeight * 1.5);
  const incorrectPolicy = layout.blocks.filter(
    (block) => block.overflowWrap !== 'anywhere' || block.wordBreak !== 'normal'
  );

  if (
    layout.rootScrollWidth > layout.rootClientWidth + 1 ||
    overflowing.length > 0 ||
    unwrapped.length > 0 ||
    incorrectPolicy.length > 0
  ) {
    throw new Error(`Export content overflowed the reading surface: ${JSON.stringify(layout)}`);
  }

  console.log('Export content overflow checks passed');

  const text = [
    '| ID | Status | Description |', '| --- | --- | --- |',
    `| A01 | Ready | ${'The longer description should have room for whole words. '.repeat(7)} |`,
    '', '<table style="width:260px"><tr><td>Authored width</td><td>Keep</td></tr></table>',
    '', '[PDF geometry](https://example.test/table-fit-pending)'
  ].join('\n');
  const renderFor = (target: 'html' | 'pdf', preset: 'default' | 'github-readme' = 'default') => (
    exportRuntime.renderExportHtmlDocument({ target,
      readingSnapshot: { snapshotId: `table-${target}-${preset}`, text, preset, appearance: 'light', uiLanguage: 'en',
        environment: { previewFontFamily: '', previewSourceColoring: false } },
      title: 'Table layout', sourceDocumentPath: path.join(temporary, 'source.md'),
      outputFilePath: path.join(temporary, `table.${target}`), mermaidRuntimeSrc: '',
      baseHref: pathToFileURL(temporary + path.sep).href, shikiLanguageAssetsRoot: ''
    })
  );
  const html = (await renderFor('html')).htmlDocument;
  await page.emulateMediaType('screen');
  await page.setViewport({ width: 1060, height: 900 });
  await page.setContent(html);
  const fittedWidth = () => page.evaluate(() => {
    const table = document.querySelector<HTMLTableElement>('.meo-table-scroll > table')!;
    const authored = document.querySelector<HTMLTableElement>('.meo-export-html-block table')!;
    const tracks = Array.from(table.rows[0].cells, cell => cell.getBoundingClientRect().width);
    return { total: table.getBoundingClientRect().width, tracks,
      available: table.parentElement!.clientWidth, authoredWidth: authored.style.width,
      authoredGrid: authored.querySelector('colgroup') !== null };
  });
  const wide = await fittedWidth();
  await page.setViewport({ width: 490, height: 900 });
  await page.waitForFunction(width => document.querySelector('.meo-table-scroll > table')!.getBoundingClientRect().width < width - 20, {}, wide.total);
  const narrow = await fittedWidth();
  await page.setViewport({ width: 1060, height: 900 });
  await page.waitForFunction(width => Math.abs(document.querySelector('.meo-table-scroll > table')!.getBoundingClientRect().width - width) < 1, {}, wide.total);
  for (const sample of [wide, narrow, await fittedWidth()]) {
    assert.ok(sample.tracks[2] > Math.max(sample.tracks[0], sample.tracks[1]) * 2, JSON.stringify(sample));
    assert.ok(sample.total <= sample.available, JSON.stringify(sample));
    assert.equal(sample.authoredWidth, '260px');
    assert.equal(sample.authoredGrid, false);
  }
  assert.doesNotMatch((await renderFor('html', 'github-readme')).htmlDocument, /data-meo-export-table-runtime/,
    'The GitHub preset should retain its own layout');

  const pdf = (await renderFor('pdf')).htmlDocument.replace('</body>', `<script>
    const fit = window.__MEO_EXPORT_FIT_TABLES__;
    window.__MEO_EXPORT_FIT_TABLES__ = () => {
      fit();
      const table = document.querySelector('.meo-table-scroll > table');
      const widths = Array.from(table.rows[0].cells).map(cell => cell.getBoundingClientRect().width);
      if (!matchMedia('print').matches || window.innerWidth >= 700 || widths[2] <= widths[1] * 2
          || table.getBoundingClientRect().width > table.parentElement.clientWidth) {
        throw new Error('PDF did not fit columns against the printable width: ' + widths);
      }
      document.querySelector('a[href="https://example.test/table-fit-pending"]').href = 'https://example.test/table-fit-verified';
    };
  </script></body>`);
  const outputPdfPath = path.join(temporary, 'table.pdf');
  await exportRuntime.renderPdfFromHtmlExport({ htmlDocument: pdf, outputPdfPath,
    puppeteerRuntimeModulePath: require.resolve('puppeteer-core') });
  assert.match(fs.readFileSync(outputPdfPath).toString('latin1'), /https:\/\/example\.test\/table-fit-verified/,
    'The printed PDF must include the witness from the final width pass');
  console.log('HTML and PDF table widths passed: responsive columns, authored widths, preset isolation and printable viewport');
} finally {
  await browser.close();
  assert.equal(path.dirname(path.resolve(temporary)), path.resolve(os.tmpdir()));
  fs.rmSync(temporary, { recursive: true, force: true });
}
