import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import exportRuntime from '../src/export/runtime';
import { assessLargeDocument } from '../src/foundation/largeDocument';
import { createPreviewDocument } from '../src/export/previewDocument';
import type { PreviewDocumentOperation } from '../src/foundation/previewDocument';
import { closeTestBrowser, launchTestBrowser } from './browser-test-helpers';

const build = await Bun.build({ entrypoints: ['scripts/test-preview-code-update-entry.ts'], target: 'browser', format: 'iife' });
assert.ok(build.success, build.logs.map(String).join('\n'));
const script = await build.outputs[0]!.text();
const styles = fs.readFileSync('webview/src/styles.css', 'utf8');
const katex = fs.readFileSync('webview/dist/katex/katex-embedded.css', 'utf8');
const output = '.local/probes/preview-rendered-actions';
fs.mkdirSync(output, { recursive: true });
const server = Bun.serve({ hostname: '127.0.0.1', port: 0, fetch: request => {
  if (new URL(request.url).pathname === '/katex-embedded.css') return new Response(katex, { headers: { 'Content-Type': 'text/css' } });
  return new Response('<!doctype html><style>' + styles + '</style><style>html,body{height:100%;margin:0}body{background:#121314;color:#c5cbd3}.preview-host:not([hidden]){height:100%;display:flex;flex-direction:column}.preview-frame{width:100%;height:100%;flex:1}</style><body></body>',
    { headers: { 'Content-Type': 'text/html; charset=utf-8' } });
} });
const origin = `http://127.0.0.1:${server.port}`;
const browser = await launchTestBrowser();
const documents = new Map<string, ReturnType<typeof createPreviewDocument>>();
let primaryError: unknown;
try {
  await browser.defaultBrowserContext().overridePermissions(origin, ['clipboard-read', 'clipboard-write', 'clipboard-sanitized-write']);
  const page = await browser.newPage();
  page.on('console', message => { if (message.type() === 'error') console.error(message.text()); });
  await page.setViewport({ width: 960, height: 800 });
  await page.goto(origin);
  await page.bringToFront();
  await page.addStyleTag({ url: origin + '/katex-embedded.css' });
  await page.evaluate(href => { document.body.dataset.meoKatexSrc = href; }, origin + '/katex-embedded.css');
  await page.addScriptTag({ path: 'node_modules/mermaid/dist/mermaid.min.js' });
  await page.addScriptTag({ content: script });
  await page.exposeFunction('__runActionPreviewDocument', async (message: {
    requestId: string; documentId: string; operation: PreviewDocumentOperation;
  }) => ({ type: 'previewDocumentResult', requestId: message.requestId, documentId: message.documentId,
    result: { ok: true, value: await documents.get(message.documentId)!.run(message.operation) } }));
  await page.evaluate(() => {
    const scope = window as any;
    scope.__previewHostMessage = (message: any) => {
      if (message.type === 'requestPreviewDocument') void scope.__runActionPreviewDocument(message)
        .then((response: any) => scope.__previewController.acceptDocumentResponse(response));
    };
    const write = navigator.clipboard.write.bind(navigator.clipboard);
    (window as any).__imageClipboardWrites = 0;
    Object.defineProperty(navigator.clipboard, 'write', { configurable: true, value: (...args: Parameters<typeof write>) => {
      (window as any).__imageClipboardWrites++;
      return write(...args);
    } });
  });
  const diagram = 'flowchart LR\nA[中文节点] --> B[Complete diagram]';
  const formula = String.raw`\begin{pmatrix} a & b \\ c & d \end{pmatrix} + \frac{x^2}{\sqrt{y}} + \text{中文}`;
  const aliases = ['math', 'latex', 'tex', 'katex'];
  const markdown = ['# Rendered actions', 'Inline $a^2$ stays unchanged.', '```mermaid\n' + diagram + '\n```',
    '$$\n' + formula + '\n$$', ...aliases.map(alias => '```' + alias + '\nx^2 + \\frac{1}{y}\n```'),
    '```latex\n\\invalidcommand{\n```', '```ts\nconst x = 1;\n```', ...Array.from({ length: 12 }, (_, index) => `Paragraph ${index}.`)].join('\n\n');
  const render = async (text: string, language: 'en' | 'zh-CN', appearance: 'light' | 'dark', preserveFrame = false) => {
    const options = { markdownText: text, latexDelimiters: true, sourceDocumentPath: 'C:/rendered-actions.md', uiLanguage: language };
    const id = `actions-${documents.size}`;
    const parsed = assessLargeDocument(text).windowedPreview ? createPreviewDocument(id, options) : undefined;
    if (parsed) documents.set(id, parsed);
    const value = parsed ? parsed.open(1) : exportRuntime.renderPreviewDocument(options);
    await page.evaluate(({ text, language, appearance, value, preserveFrame }) => {
      const scope = window as any;
      const controller = scope.__previewController;
      controller.setUiLanguage(language); controller.setAppearance(appearance); controller.setVisible(true);
      scope.__previewRenderedAt = 0;
      void controller.requestRender(text, { force: true, preserveViewport: true, preserveFrame });
      const message = scope.__previewMessages.filter((item: any) => item.type === 'requestPreviewRender').at(-1);
      controller.acceptRenderResponse({ type: 'previewRenderResult', requestId: message.requestId, result: { ok: true, value } });
    }, { text, language, appearance, value, preserveFrame });
    await page.waitForFunction(() => {
      const doc = document.querySelector<HTMLIFrameElement>('iframe')?.contentDocument;
      return (window as any).__previewRenderedAt && doc?.querySelector('.meo-export-mermaid.is-rendered svg')
        && doc.querySelector('.meo-preview-fullscreen-btn[aria-disabled="false"]');
    });
  };
  const frame = () => page.frames().find(frame => frame.parentFrame() === page.mainFrame())!;
  const click = async (selector: string) => {
    const trigger = await frame().$eval(selector, node => node.closest('.meo-block-menu') ? true : false);
    if (trigger) {
      await frame().$eval(selector, node => {
        const more = node.closest('.meo-preview-code-actions')!.querySelector<HTMLElement>('.meo-block-more')!;
        more.scrollIntoView({ block: 'center' });
      });
      await page.evaluate(() => new Promise(requestAnimationFrame));
      const more = await frame().$eval(selector, node => {
        const rect = node.closest('.meo-preview-code-actions')!.querySelector('.meo-block-more')!.getBoundingClientRect();
        return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
      });
      const offset = (await (await page.$('iframe'))!.boundingBox())!;
      await page.mouse.move(more.x + offset.x, more.y + offset.y);
      await page.mouse.click(more.x + offset.x, more.y + offset.y);
    }
    const point = await page.evaluate(selector => {
      const iframe = document.querySelector<HTMLIFrameElement>('iframe')!;
      const button = iframe.contentDocument!.querySelector<HTMLElement>(selector)!;
      if (!button.closest('.meo-block-menu')) button.scrollIntoView({ block: 'center' });
      const rect = button.getBoundingClientRect(), bounds = iframe.getBoundingClientRect();
      return { x: bounds.x + rect.x + rect.width / 2, y: bounds.y + rect.y + rect.height / 2 };
    }, selector);
    await page.mouse.move(point.x - 12, point.y + 25);
    await page.mouse.move(point.x, point.y);
    await page.mouse.click(point.x, point.y);
  };
  const copyImage = async (selector: string, filename: string) => {
    await click(selector + ' .meo-copy-image-btn');
    await page.waitForFunction(selector => document.querySelector<HTMLIFrameElement>('iframe')!.contentDocument!
      .querySelector(selector + ' .meo-copy-image-btn')?.classList.contains('copied'), { timeout: 15000 }, selector);
    const result = await page.evaluate(async () => {
      const items = await navigator.clipboard.read();
      const item = items.find(item => item.types.includes('image/png'));
      if (!item) throw new Error('The native clipboard contains no PNG');
      const blob = await item.getType('image/png');
      const image = await createImageBitmap(blob);
      const canvas = document.createElement('canvas'); canvas.width = image.width; canvas.height = image.height;
      const context = canvas.getContext('2d')!; context.drawImage(image, 0, 0);
      const pixels = context.getImageData(0, 0, canvas.width, canvas.height).data;
      let opaque = true, ink = 0;
      for (let index = 0; index < pixels.length; index += 4) {
        if (pixels[index + 3] !== 255) opaque = false;
        if (Math.abs(pixels[index]! - pixels[0]!) + Math.abs(pixels[index + 1]! - pixels[1]!) + Math.abs(pixels[index + 2]! - pixels[2]!) > 40) ink++;
      }
      return { width: canvas.width, height: canvas.height, opaque, ink, background: Array.from(pixels.slice(0, 3)), data: canvas.toDataURL('image/png').split(',')[1]! };
    });
    assert.ok(result.width > 64 && result.height > 64);
    assert.ok(result.opaque, 'PNG background must remain opaque');
    assert.ok(result.ink > 250, 'PNG must contain rendered content rather than an empty background');
    fs.writeFileSync(path.join(output, filename + '.png'), Buffer.from(result.data, 'base64'));
    return result;
  };
  for (const large of [false, true]) {
    const suffix = '\n\n```mermaid\n' + diagram + '\n```\n\n'
      + (large ? 'Ordinary paragraph.\n\n'.repeat(4_100) : 'After the block.');
    const cases = [
      { fence: 'mermaid', source: 'flowchart LR; A[First] --> B[Second]', labels: ['View fullscreen', 'More actions'] },
      { fence: 'math', source: 'x^2+1', labels: ['Copy source', 'More actions'] },
      { fence: 'typescript', source: 'const value = 1;', labels: ['Copy source', 'More actions'] },
      { fence: 'mermaid', source: 'flowchart LR; A[Third] --> B[Fourth]', labels: ['View fullscreen', 'More actions'] }
    ];
    for (const item of cases) {
      const text = '# Control ownership\n\n```' + item.fence + '\n' + item.source + '\n```' + suffix;
      await render(text, 'en', 'light', true);
      const kind = item.fence === 'mermaid' ? 'meo-export-mermaid'
        : item.fence === 'math' ? 'meo-export-math-display' : 'meo-export-code-block-wrap';
      await frame().waitForSelector(`[data-source-line="3"].${kind} > .meo-preview-code-actions`);
      const labels = await frame().$eval('[data-source-line="3"] > .meo-preview-code-actions', node =>
        Array.from(node.children).filter(child => child.getAttribute('role') === 'button').map(child => child.getAttribute('aria-label')));
      assert.deepEqual(labels, item.labels, `Changing to ${item.fence} (${large ? 'windowed' : 'ordinary'}) must retire controls from the previous block kind`);
      await click('[data-source-line="3"] .meo-copy-code-btn');
      await frame().waitForSelector('[data-source-line="3"] .meo-copy-code-btn.copied');
      assert.equal(await page.evaluate(() => navigator.clipboard.readText()), item.source,
        'A replacement control must copy its current source with the correct listener');
      await click('[data-source-line="3"] .meo-copy-markdown-btn');
      assert.equal(await page.evaluate(async () => (await navigator.clipboard.readText()).replace(/\r\n/g, '\n')),
        text.slice('# Control ownership\n\n'.length, -suffix.length), 'Copy Markdown retains the current fence');
    }
  }
  for (const large of [false, true]) for (const appearance of ['light', 'dark'] as const) {
    const language = appearance === 'light' ? 'en' : 'zh-CN';
    const initial = '# Formula update\n\n\\[\n\\int \\!\\!\\! \\int \\!\\!\\! \\int_V46666\n\\]\n\n'
      + '```mermaid\n' + diagram + '\n```\n\n'
      + (large ? 'Ordinary paragraph.\n\n'.repeat(4_100) : 'After the formula.');
    assert.equal(assessLargeDocument(initial).windowedPreview, large);
    await render(initial, language, appearance);
    await page.evaluate(() => {
      const scope = window as any;
      const doc = document.querySelector<HTMLIFrameElement>('iframe')!.contentDocument!;
      scope.__formulaRoot = doc.querySelector('.meo-export-math-display');
    });
    await render(initial.replace('46666', '46667'), language, appearance, true);
    await frame().waitForSelector('.meo-export-math-display > .meo-preview-code-actions .meo-copy-image-btn[aria-disabled="false"]');
    const before = await page.evaluate(() => {
      const scope = window as any;
      const doc = document.querySelector<HTMLIFrameElement>('iframe')!.contentDocument!;
      const root = doc.querySelector('.meo-export-math-display')!;
      return { html: root.querySelector('.katex-display')!.innerHTML, writes: scope.__imageClipboardWrites,
        retainedRoot: root === scope.__formulaRoot,
        large: doc.documentElement.dataset.meoPreviewLargeDocument === 'true',
        windowed: doc.documentElement.dataset.meoPreviewWindowed === 'true',
        requestedWindow: !!scope.__previewMessages.filter((message: any) => message.type === 'requestPreviewRender').at(-1).window,
        mounted: doc.querySelectorAll('[data-meo-preview-block]').length };
    });
    assert.equal(before.retainedRoot, true, 'The regression must exercise an incrementally updated formula root');
    assert.equal(before.large, large);
    assert.equal(before.windowed, large, 'The large fixture must use the actual windowed Preview path');
    assert.equal(before.requestedWindow, large, 'The controller must request its production size policy');
    if (large) assert.ok(before.mounted > 0 && before.mounted < 100, 'Windowed formulas keep mounted work bounded');
    await frame().click('.meo-export-math-display .katex-html');
    const after = await page.evaluate(() => {
      const doc = document.querySelector<HTMLIFrameElement>('iframe')!.contentDocument!;
      const root = doc.querySelector('.meo-export-math-display')!;
      return { html: root.querySelector('.katex-display')!.innerHTML, writes: (window as any).__imageClipboardWrites,
        statusInFormula: !!root.querySelector('.katex-display .meo-preview-action-status') };
    });
    assert.equal(after.html, before.html, 'Clicking an updated formula must preserve its rendered content');
    assert.equal(after.writes, before.writes, 'Formula text must never inherit a copy button listener');
    assert.equal(after.statusInFormula, false);
    await copyImage('.meo-export-math-display', `${appearance}-${large ? 'windowed' : 'ordinary'}-updated-math`);
    await page.screenshot({ path: path.join(output, `${appearance}-${large ? 'windowed' : 'ordinary'}-updated-formula.png`) });
  }
  for (const appearance of ['light', 'dark'] as const) {
    for (const language of ['en', 'zh-CN'] as const) {
      await render(markdown, language, appearance);
      await page.waitForFunction(() => !document.querySelector<HTMLIFrameElement>('iframe')!.contentDocument!.querySelector('.meo-copy-image-btn.copied'));
      const labels = await frame().$eval('.meo-export-mermaid > .meo-preview-code-actions', node =>
        Array.from(node.querySelectorAll(':scope > [role=button]')).map(button => button.getAttribute('aria-label')));
      assert.deepEqual(labels, language === 'en' ? ['View fullscreen', 'More actions'] : ['全屏查看', '更多操作']);
      assert.equal(await frame().$$eval('.meo-export-math-inline [role="button"]', nodes => nodes.length), 0);
      assert.equal(await frame().$$eval('.meo-export-math-display .meo-preview-fullscreen-btn', nodes => nodes.length), 0);
      assert.equal(await frame().$$eval('.meo-export-code-block-wrap .meo-copy-image-btn', nodes => nodes.length), 0);
      assert.equal(await frame().$$eval('.meo-export-math-display .meo-copy-image-btn', nodes => nodes.length), 6);
      assert.equal(await frame().$eval('.katex-error', node => node.closest('.meo-export-math-display')!
        .querySelector('.meo-copy-image-btn')!.getAttribute('aria-disabled')), 'true');
      await copyImage('.meo-export-mermaid', `${appearance}-${language}-mermaid`);
      const math = await copyImage('.meo-export-math-display', `${appearance}-${language}-math`);
      assert.equal(math.background.every(channel => channel < 80), appearance === 'dark', 'PNG background must follow the content appearance');
      await (await frame().$('.meo-export-math-display'))!.screenshot({ path: path.join(output, `${appearance}-${language}-math-reference.png`) });
      assert.ok(math.width < 1500, 'Formula PNG must crop document-width whitespace');
      await click('.meo-preview-fullscreen-btn');
      await page.waitForSelector('.meo-mermaid-fullscreen');
      const fullscreen = await page.$eval('.meo-mermaid-fullscreen', node => ({ width: node.clientWidth, height: node.clientHeight }));
      assert.ok(fullscreen.width >= 950 && fullscreen.height >= 790, 'The viewer must cover the outer Webview');
      const camera = () => page.$eval('.meo-mermaid-fullscreen .meo-mermaid-svg-wrapper', node => (node as HTMLElement).style.transform);
      const initial = await camera();
      await page.click('.meo-mermaid-fullscreen-controls button');
      assert.notEqual(await camera(), initial, 'Zoom must change the fullscreen camera');
      assert.equal(await page.$$eval('.meo-mermaid-fullscreen .meo-copy-image-btn, .meo-mermaid-fullscreen .meo-copy-code-btn', nodes => nodes.length), 0,
        'Fullscreen only contains viewing controls');
      assert.equal(await page.$$eval('.meo-mermaid-fullscreen-controls button', nodes => nodes.length), 4);
      await page.keyboard.press('Escape');
      await page.waitForSelector('.meo-mermaid-fullscreen', { hidden: true });
      assert.equal(await frame().evaluate(() => document.activeElement?.className), 'meo-preview-fullscreen-btn');
      await page.screenshot({ path: path.join(output, `${appearance}-${language}-controls.png`) });
    }
  }
  await page.evaluate(() => {
    Object.defineProperty(navigator.clipboard, 'write', { configurable: true, value: async () => { throw new Error('Clipboard denied'); } });
  });
  await click('.meo-export-math-display .meo-copy-image-btn');
  await page.waitForFunction(() => document.querySelector<HTMLIFrameElement>('iframe')!.contentDocument!
    .querySelector('.meo-preview-action-status')?.textContent?.includes('无法复制图片'));
  assert.equal(await frame().$eval('.meo-export-math-display .meo-copy-image-btn', node => node.classList.contains('copied')), false);
  await click('.meo-preview-fullscreen-btn');
  await page.waitForSelector('.meo-mermaid-fullscreen');
  await render(markdown.replace(diagram, diagram.replace('Complete diagram', 'Updated diagram')), 'zh-CN', 'dark');
  await page.waitForSelector('.meo-mermaid-fullscreen', { hidden: true });
  assert.equal(await frame().$$eval('.meo-export-mermaid .meo-preview-code-actions > [role="button"]', nodes => nodes.length), 2);
  await click('.meo-preview-fullscreen-btn');
  await page.evaluate(() => (window as any).__previewController.setVisible(false));
  assert.equal(await page.$('.meo-mermaid-fullscreen'), null);
  await page.evaluate(() => (window as any).__previewController.dispose());
  console.log('Preview rendered actions: native PNG clipboard, formulas, ordering, fullscreen lifecycle and bilingual light/dark checks passed');
} catch (error) { primaryError = error; }
finally {
  for (const parsed of documents.values()) parsed.dispose();
  server.stop(true);
  if (primaryError === undefined) await closeTestBrowser(browser);
  else await closeTestBrowser(browser, primaryError);
}
