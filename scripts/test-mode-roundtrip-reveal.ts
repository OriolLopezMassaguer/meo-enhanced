import assert from 'node:assert/strict';
import { closeTestBrowser, launchTestBrowser } from './browser-test-helpers';
import exportRuntime from '../src/export/runtime';
import { createPreviewDocument } from '../src/export/previewDocument';

const tableStartLine = 1131;
const windowed = process.argv.includes('--windowed');
const largeDocument = windowed || process.argv.includes('--large');
const lines = Array.from({ length: largeDocument ? 10_005 : 2_005 }, (_, index) => `Reading line ${index + 1}`);
lines[1124] = '> A quote above the table';
lines[1125] = '> **Emphasized quote** with `inline code`';
lines[1126] = '';
lines[1127] = '## Table styles';
lines[1128] = '';
lines[1129] = '';
lines[1130] = '| Scenario | Plain content | Mixed content | Comparison |';
lines[1131] = '| --- | --- | --- | --- |';
lines[1132] = '| Basic | Updated ordinary text | **Bold**, *italic*, ~~strike~~ | `code` |';
lines[1133] = '| Bold | code `sample` | **Bold with `code`** | **Bold and *italic*** |';
lines[1134] = '| Italic | plain text | *Italic with `code`* | *Italic and **bold*** |';
lines[1135] = '| Mixed | ordinary text | ***Mixed with `code`*** | ~~old~~ new |';
lines[1136] = '| Blank | | | |';
lines[1137] = '| Link | [ordinary](https://example.com) | **[bold link](https://example.com)** | *[italic link](https://example.com)* |';
lines[1138] = '| New | `diff-row` | **New row data** | Pending |';
lines[1139] = '';
lines[1140] = '## Content after the table';
const markdown = lines.join('\n');

const build = await Bun.build({
  entrypoints: ['scripts/test-preview-reading-surface-production-entry.ts'],
  target: 'browser', format: 'iife',
  plugins: [{ name: 'mode-reveal-fixture', setup(builder) {
    builder.onLoad({ filter: /webview[\\/]src[\\/]index\.ts$/ }, async args => {
      const contents = await Bun.file(args.path).text();
      const entry = '  async applyEditorMode(mode, viewport) {';
      assert.ok(contents.includes(entry), 'fixture reaches the real mode application boundary');
      return { loader: 'ts', contents: contents.replace(entry, entry + '\n    const gate = (window as any).__modeRevealGate;\n    if (gate) await gate(mode);') };
    });
  } }]
});
if (!build.success) throw new Error(build.logs.map(String).join('\n'));
const browser = await launchTestBrowser();
let primaryError: unknown;
try {
  const page = await browser.newPage();
  await page.setViewport({ width: 1500, height: 900 });
  await page.setContent('<!doctype html><style>html,body,#app{height:100%;margin:0}</style><div id="app"></div>');
  await page.addStyleTag({ path: 'webview/src/styles.css' });
  const documents = new Map<string, ReturnType<typeof createPreviewDocument>>();
  await page.exposeFunction('__renderRoundtripPreview', async (message: any) => {
    if (message.type === 'requestPreviewDocument') {
      return { type: 'previewDocumentResult', requestId: message.requestId, documentId: message.documentId,
        result: { ok: true, value: await documents.get(message.documentId)!.run(message.operation) } };
    }
    if (message.type !== 'requestPreviewRender') return null;
    if (windowed) {
      assert.ok(message.window);
      const parsed = createPreviewDocument(message.requestId, {
        layout: message.layout, markdownText: message.text, sourceDocumentPath: 'C:/tmp/roundtrip.md',
        uiLanguage: message.uiLanguage, styleEnvironment: message.environment
      });
      documents.set(message.requestId, parsed);
      return { type: 'previewRenderResult', requestId: message.requestId,
        result: { ok: true, value: parsed.open(message.window.anchorLine) } };
    }
    return {
      type: 'previewRenderResult', requestId: message.requestId,
      result: { ok: true, value: exportRuntime.renderPreviewDocument({
        layout: message.layout, markdownText: message.text,
        sourceDocumentPath: 'C:/tmp/roundtrip.md',
        uiLanguage: message.uiLanguage,
        styleEnvironment: message.environment
      }) }
    };
  });
  await page.addScriptTag({ content: `window.acquireVsCodeApi=()=>({getState(){},setState(){},postMessage(message){window.__renderRoundtripPreview(message).then(response=>{if(response)window.dispatchEvent(new MessageEvent('message',{data:response}));});}});` });
  await page.addScriptTag({ content: await build.outputs[0]!.text() });
  await page.evaluate((text) => {
    window.dispatchEvent(new MessageEvent('message', { data: {
      type: 'init', documentId: 'file:///roundtrip.md', text, version: 1,
      savedRevision: { version: 1, text }, diagnostics: [], mode: 'live', uiLanguage: 'en',
      sourceLineNumbers: 'on', previewAppearance: 'dark', previewFontFamily: '', previewSourceColoring: true,
      editorAppearance: 'dark', editorFontSizeMode: 'auto', editorFontSize: 14,
      gitChangesGutter: false, gitDiffLineHighlights: false, gitDiffDetailsVisible: false,
      diffBaselineMode: 'current-edit', fixedBaselinePinned: false, fixedBaselineActive: false,
      contentMaxWidthEnabled: false, findOptions: { wholeWord: false, caseSensitive: false },
      outlinePosition: 'right', outlineVisible: false, outlineWidth: 260,
      restoreReadingPositionOnOpen: false, vscodeTheme: null
    } }));
  }, markdown);
  if (largeDocument) {
    await page.waitForSelector('.cm-content');
    await page.click('button[data-mode="live"]');
  }
  await page.waitForSelector('.cm-editor.meo-mode-live');
  await page.evaluate(async ({ line, lineCount }) => {
    const scroller = document.querySelector<HTMLElement>('.cm-scroller')!;
    scroller.scrollTop = scroller.scrollHeight * line / lineCount;
    await new Promise(resolve => setTimeout(resolve, 300));
    const table = document.querySelector<HTMLElement>(
      `.meo-md-html-table-shell[data-meo-rendered-block-start-line="${line}"]`
    );
    if (table) scroller.scrollTop += table.getBoundingClientRect().top - scroller.getBoundingClientRect().top - 100;
  }, { line: tableStartLine, lineCount: lines.length });
  await page.waitForFunction((line) => Boolean(document.querySelector(
    `.meo-md-html-table-shell[data-meo-rendered-block-start-line="${line}"]`
  )), {}, tableStartLine);
  // Optimized startup first opens Source, so entering Live retains a mode
  // round-trip origin. Programmatic fixture positioning does not replace that
  // origin; establish a real reading gesture before testing the later return.
  await page.waitForFunction(() => !document.querySelector<HTMLElement>('.editor-host')!.inert
    && document.querySelector<HTMLElement>('.preview-host')!.hidden);
  const readingPoint = await page.$eval('.cm-scroller', element => {
    const rect = element.getBoundingClientRect();
    (window as any).__roundtripReadingWheel = null;
    element.addEventListener('wheel', event => {
      (window as any).__roundtripReadingWheel = { trusted: event.isTrusted, delta: (event as WheelEvent).deltaY };
    }, { once: true, passive: true });
    return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2, top: element.scrollTop };
  });
  await page.mouse.move(readingPoint.x, readingPoint.y);
  await page.mouse.wheel({ deltaY: 1 });
  await page.waitForFunction(top => {
    const wheel = (window as any).__roundtripReadingWheel;
    return wheel?.trusted && wheel.delta === 1
      && document.querySelector<HTMLElement>('.cm-scroller')!.scrollTop > top + 0.5;
  }, {}, readingPoint.top);
  await page.click('button[data-mode="source"]');
  await page.waitForFunction(() => document.querySelector<HTMLElement>('.editor-root')?.dataset.mode === 'source');
  await page.click('button[data-mode="preview"]');
  await page.waitForFunction(() => document.querySelector<HTMLElement>('.preview-status')?.hidden === true);

  // The real table widget schedules row sizing on a frame. Delay that callback
  // to model a busy VS Code Webview and make premature Live reveal deterministic.
  await page.evaluate(() => {
    const original = window.requestAnimationFrame.bind(window);
    (window as any).__delayedTableLayouts = 0;
    window.requestAnimationFrame = (callback) => {
      if ((new Error().stack ?? '').includes('scheduleLayout')) {
        (window as any).__delayedTableLayouts += 1;
        return original(() => window.setTimeout(() => callback(performance.now()), 350));
      }
      return original(callback);
    };
    const samples: Array<{ height: number | null; top: number | null; revealed: boolean; content: boolean }> = [];
    (window as any).__roundtripSamples = samples;
    const sample = () => {
      const table = document.querySelector<HTMLElement>(
        '.meo-md-html-table-shell[data-meo-rendered-block-start-line="1131"]'
      );
      const scroller = document.querySelector<HTMLElement>('.cm-scroller');
      const scrollerRect = scroller?.getBoundingClientRect();
      samples.push({
        height: table?.getBoundingClientRect().height ?? null,
        top: table?.getBoundingClientRect().top ?? null,
        revealed: document.querySelector<HTMLElement>('.preview-host')?.hidden === true,
        content: Boolean(scrollerRect && Array.from(document.querySelectorAll<HTMLElement>('.cm-line'))
          .some(line => { const rect = line.getBoundingClientRect();
            return rect.height > 0 && rect.bottom >= scrollerRect.top && rect.top <= scrollerRect.bottom; }))
      });
      if (samples.length < 90) requestAnimationFrame(sample);
    };
    requestAnimationFrame(sample);
  });
  await page.click('button[data-mode="live"]');
  await new Promise(resolve => setTimeout(resolve, 1000));
  const result = await page.evaluate(() => ({
    delayed: (window as any).__delayedTableLayouts as number,
    samples: (window as any).__roundtripSamples as Array<{
      height: number | null; top: number | null; revealed: boolean; content: boolean
    }>
  }));
  assert.ok(result.delayed > 0, 'the real table layout callback must be delayed');
  const revealed = result.samples.filter(sample => sample.revealed);
  assert.ok(revealed.length >= 3 && revealed[0]!.height !== null, 'Live table must become visible');
  assert.ok(revealed.every(sample => sample.content), 'Live must not expose a blank editor frame');
  assert.ok(revealed.every(sample => sample.height === revealed[0]!.height),
    `Live table expanded after reveal: ${JSON.stringify(revealed.map(sample => sample.height))}`);
  assert.ok(revealed.every(sample => Math.abs((sample.top ?? 0) - (revealed[0]!.top ?? 0)) <= 1),
    'Live table must not jump after reveal');

  await page.click('button[data-mode="source"]');
  await page.waitForFunction(() => document.querySelector<HTMLElement>('.editor-root')?.dataset.mode === 'source'
    && !document.querySelector<HTMLElement>('.editor-host')!.inert);
  if (await page.$eval('.source-preview-button', element => element.getAttribute('aria-pressed') !== 'true')) {
    await page.click('.source-preview-button');
  }
  await page.waitForFunction(() => !document.querySelector<HTMLElement>('.preview-host')!.inert);
  const sourceButton = '.editor-host > .document-scroll-top';
  const previewButton = '.preview-host > .document-scroll-top';
  await page.waitForFunction(selector => !document.querySelector<HTMLElement>(selector)!.hidden, {}, sourceButton);
  const rendered = documents.size;
  if (windowed) {
    assert.ok(rendered > 0);
    await page.waitForFunction(() => document.querySelector<HTMLIFrameElement>('.preview-frame')
      ?.contentDocument?.documentElement.dataset.meoPreviewLayout === 'side');
    await page.evaluate(() => { (window as any).__sideMain = document.querySelector<HTMLIFrameElement>('.preview-frame')!.contentDocument!.querySelector('main'); });
  }
  await page.click('button[data-mode="preview"]');
  await page.waitForFunction(() => document.querySelector<HTMLElement>('.editor-host')!.hidden
    && !document.querySelector('.editor-host')!.hasAttribute('data-preview-cover'));
  await page.waitForFunction(selector => !document.querySelector<HTMLElement>(selector)!.hidden, {}, previewButton);
  if (windowed) {
    await page.waitForFunction(() => document.querySelector<HTMLIFrameElement>('.preview-frame')
      ?.contentDocument?.documentElement.dataset.meoPreviewLayout === 'full');
    assert.equal(documents.size, rendered, 'Full Preview should reuse the mounted document without footnotes');
  }

  // Hold the real Source preparation boundary to expose any controls painted above the full Preview cover.
  await page.evaluate(() => {
    const w = window as any;
    w.__modeRevealGate = (mode: string) => mode === 'source' ? new Promise(resolve => { w.__releaseSourceReveal = resolve; }) : undefined;
  });
  await page.click('button[data-mode="source"]');
  await page.waitForFunction(() => typeof (window as any).__releaseSourceReveal === 'function');
  assert.equal(await page.$eval('.editor-surface', element => element.hasAttribute('data-source-preview-preparing')), true,
    'Source is still preparing behind the full Preview');
  const buttonVisible = (selector: string) => page.$eval(selector, element => element.checkVisibility({ visibilityProperty: true }));
  assert.equal(await buttonVisible(sourceButton), false, 'Source back-to-top must wait for its viewport to be revealed');
  assert.equal(await buttonVisible(previewButton), true, 'the displayed Preview keeps its back-to-top control');
  await page.evaluate(() => {
    const w = window as any; w.__modeRevealGate = undefined; w.__releaseSourceReveal(); delete w.__releaseSourceReveal;
  });
  await page.waitForFunction(() => !document.querySelector<HTMLElement>('.editor-host')!.inert
    && document.querySelector('.editor-surface')!.hasAttribute('data-source-preview'));
  assert.equal(await buttonVisible(sourceButton), true, 'Source back-to-top appears with the ready viewport');
  assert.equal(await buttonVisible(previewButton), true, 'both ready panes keep their own controls');
  if (windowed) {
    assert.equal(documents.size, rendered, 'Returning to the split must not rebuild the windowed document');
    assert.equal(await page.evaluate(() => {
      const doc = document.querySelector<HTMLIFrameElement>('.preview-frame')!.contentDocument!;
      return doc.documentElement.dataset.meoPreviewLayout === 'side' && !!(window as any).__sideMain
        && doc.querySelector('main') === (window as any).__sideMain;
    }), true);
  }
  await page.click(sourceButton);
  await page.waitForFunction(selector => document.querySelector<HTMLElement>('.cm-scroller')!.scrollTop <= 0.5
    && document.querySelector<HTMLElement>(selector)!.hidden, {}, sourceButton);
  console.log('Mode roundtrip reveals settled content and back-to-top controls with their ready viewports');
} catch (error) {
  primaryError = error;
} finally {
  if (primaryError === undefined) await closeTestBrowser(browser);
  else await closeTestBrowser(browser, primaryError);
}
