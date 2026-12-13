import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import type { Browser, Page } from 'puppeteer-core';
import sharp from 'sharp';
import exportRuntime from '../src/export/runtime';

// Native pseudo-element computed styles do not expose the actual painted
// width. Sample the thumb and the track on both sides across the entire hit area.
async function checkScrollbarInteraction(page: Page) {
  await page.evaluate(() => {
    const surface = document.createElement('div');
    surface.id = 'scrollbar-fixture';
    surface.style.cssText = 'position:fixed;inset:80px auto auto 80px;z-index:99999;display:flex;gap:20px';
    surface.innerHTML = '<section data-meo-scrollbar="document"><div></div></section>'
      + '<section data-meo-scrollbar="document"><div></div></section>'
      + '<section data-meo-scrollbar="document"><div role="menu"></div></section><section><div></div></section>';
    document.body.append(surface);
    for (const [index, item] of Array.from(surface.querySelectorAll('section > div')).entries()) {
      const scroll = item as HTMLElement;
      scroll.style.cssText = 'width:160px;height:160px;overflow:auto';
      scroll.style.background = index < 2 ? 'var(--meo-background)' : 'var(--meo-ui-surface)';
      const content = document.createElement('div');
      content.style.cssText = index === 0 ? 'width:480px;height:10px' : 'height:480px';
      scroll.append(content);
    }
  });
  const bars = await page.$$eval('#scrollbar-fixture section > div', elements => elements.map((element, i) => {
    const el = element as HTMLElement;
    const { x, y } = el.getBoundingClientRect();
    const gutter = i === 0 ? el.offsetHeight - el.clientHeight : el.offsetWidth - el.clientWidth;
    return { x, y, gutter };
  }));
  assert.deepEqual(bars.map(bar => bar.gutter), [14, 18, 10, 10], 'horizontal and vertical document, nested menu and default UI');
  for (const [i, { x, y, gutter }] of bars.entries()) {
    const horizontal = i === 0;
    const sample = async () => {
      // Clipped DevTools captures can omit composited native scrollbars.
      const clip = horizontal
        ? { left: x, top: y + 160 - gutter, width: 160, height: gutter }
        : { left: x + 160 - gutter, top: y, width: gutter, height: 160 };
      const pixels = await sharp(await page.screenshot()).extract(clip).removeAlpha().raw().toBuffer();
      return (offset: number) => Array.from({ length: gutter }, (_, n) =>
        pixels[(horizontal ? n * 160 + offset : offset * gutter + n) * 3]!);
    };
    await page.mouse.move(0, 0);
    const idle = (await sample())(20);
    const checkWidth = (pixels: number[], width: number, state: string) => {
      const edge = i === 1 ? (state === 'idle' ? 6 : 3) : 0;
      const trim = gutter - width - edge;
      const ink = pixels[trim]!;
      if (trim) {
        assert.notEqual(pixels[0], ink, state + ' thumb differs from the track');
        assert.deepEqual(pixels.slice(0, trim), Array(trim).fill(pixels[0]), state + ' inner margin');
      }
      assert.deepEqual(pixels.slice(trim, trim + width), Array(width).fill(ink), state + ' painted width');
      assert.deepEqual(pixels.slice(trim + width), Array(edge).fill(pixels[0]), state + ' outer margin');
      return Math.abs(ink - idle[0]!);
    };
    const restingContrast = checkWidth(idle, i < 2 ? 5 : 3, 'idle');
    assert.ok(restingContrast > 20, `idle thumb ${i} at ${x},${y} is visible: ${idle}`);
    const hitX = x + (horizontal ? 20 : 160 - gutter + 1);
    const hitY = y + (horizontal ? 160 - gutter + 1 : 20);
    await page.mouse.move(hitX, hitY);
    const expanded = i < 2 ? 12 : 8;
    const hovered = await sample();
    const hoverContrast = checkWidth(hovered(20), expanded, 'hover');
    assert.ok(hoverContrast > restingContrast);
    if (i === 1) {
      await page.mouse.move(x + 159, hitY);
      assert.deepEqual((await sample())(20), hovered(20), 'both edges keep the vertical thumb expanded');
    }
    const track = hovered(120);
    checkWidth(track, expanded, 'track');
    await page.mouse.down();
    const pressed = await sample();
    assert.ok(checkWidth(pressed(20), expanded, 'pressed') > hoverContrast, 'grabbed thumb has stronger contrast');
    assert.deepEqual(pressed(120), track, 'pressing the thumb leaves the track unchanged');
    await page.mouse.move(i === 1 ? x + 159 : hitX + (horizontal ? 32 : 0), hitY + (horizontal ? 0 : 32), { steps: 4 });
    const dragged = await sample();
    checkWidth(dragged(52), expanded, 'dragging');
    assert.deepEqual(dragged(12), track, 'track before the dragged thumb');
    assert.deepEqual(dragged(120), track, 'track after the dragged thumb');
    await page.mouse.up();
    const moved = await page.$$eval('#scrollbar-fixture section > div', (els, i) => {
      const el = els[i] as HTMLElement;
      return i === 0 ? [el.scrollLeft, el.clientHeight] : [el.scrollTop, el.clientWidth];
    }, i);
    assert.ok(moved[0]! > 0 && moved[1] === 160 - gutter, 'native drag scrolls without changing available space');
  }
  await page.evaluate(() => document.getElementById('scrollbar-fixture')!.remove());
}

async function checkSearchScrollbar(page: Page, appearance: string) {
  await page.click('[data-action="find"]');
  await page.waitForSelector('.find-panel.is-visible');
  await page.type('.find-input', 'Reading');
  await page.waitForFunction(() => document.querySelectorAll('.meo-search-overview-ruler-marker').length > 20);
  const { x, y, gap } = await page.evaluate(() => {
    const scroll = document.querySelector<HTMLElement>('.editor-host .cm-scroller')!;
    const rect = scroll.getBoundingClientRect();
    const ruler = document.querySelector('.meo-search-overview-ruler')!.getBoundingClientRect();
    const panel = document.querySelector('.find-panel')!.getBoundingClientRect();
    const modes = document.querySelector('.mode-toolbar .mode-group')!.getBoundingClientRect();
    if (Math.abs(panel.right - modes.right) > 1) {
      throw new Error('Find must stay aligned with the toolbar when the right outline is open');
    }
    // Find can cover the top of the track. Drag the exposed part of the thumb.
    const y = panel.bottom + 10;
    if (y >= rect.top + scroll.clientHeight ** 2 / scroll.scrollHeight) {
      throw new Error('Drag fixture must hit the thumb below Find, not the track');
    }
    return { x: rect.right - 1, y, gap: rect.left + scroll.clientWidth - ruler.right };
  });
  assert.ok(gap >= 1, 'dense search markers stay outside the native scrollbar gutter');
  await page.mouse.move(x, y);
  if (process.env.MEO_TEST_SCREENSHOTS) {
    await page.screenshot({ path: path.join(process.env.MEO_TEST_SCREENSHOTS, appearance + '-search.png') });
  }
  await page.mouse.down();
  await page.mouse.move(x, y + 40, { steps: 4 });
  await page.mouse.up();
  await page.waitForFunction(() => document.querySelector('.editor-host .cm-scroller')!.scrollTop > 50);
  await page.focus('.find-input');
  await page.keyboard.press('Escape');
  await page.evaluate(() => document.querySelector('.editor-host .cm-scroller')!.scrollTop = 0);
}

// Sample the compositor: computed scrollbar-track colors do not describe the
// reserved gutter when overflow is absent.
async function checkPaint(page: Page, label: string, overflow: boolean) {
  const probes = await page.evaluate(() => {
    const result: { name: string; x: number; y: number; expected: number[]; overflow: boolean; gutter: number }[] = [];
    const context = document.createElement('canvas').getContext('2d')!;
    const probe = (name: string, element: HTMLElement, background: string) => {
      const rect = element.getBoundingClientRect();
      const gutter = element.offsetWidth - element.clientWidth;
      context.fillStyle = background; context.fillRect(0, 0, 1, 1);
      result.push({ name, x: Math.floor(rect.right - Math.max(2, gutter / 2)),
        y: Math.floor(rect.top + rect.height - 18),
        expected: Array.from(context.getImageData(0, 0, 1, 1).data).slice(0, 3),
        overflow: element.scrollHeight > element.clientHeight, gutter });
    };
    const editor = document.querySelector<HTMLElement>('.editor-host')!;
    if (!editor.hidden && !editor.inert) {
      const scroll = editor.querySelector<HTMLElement>('.cm-scroller')!;
      probe('editor', scroll, getComputedStyle(scroll).backgroundColor);
    }
    const host = document.querySelector<HTMLElement>('.preview-host')!;
    if (!host.hidden && !host.inert && getComputedStyle(host).visibility !== 'hidden') {
      const frame = host.querySelector<HTMLIFrameElement>('.preview-frame')!;
      const doc = frame.contentDocument!;
      const rect = frame.getBoundingClientRect();
      // A root clientWidth can include a stable gutter without overflow.
      const root = doc.documentElement;
      const gutter = frame.clientWidth - root.getBoundingClientRect().width;
      context.fillStyle = doc.defaultView!.getComputedStyle(doc.body).backgroundColor;
      context.fillRect(0, 0, 1, 1);
      result.push({ name: 'preview', x: Math.floor(rect.right - Math.max(2, gutter / 2)),
        y: Math.floor(rect.bottom - 18), expected: Array.from(context.getImageData(0, 0, 1, 1).data).slice(0, 3),
        overflow: root.scrollHeight > root.clientHeight, gutter });
    }
    const sidebar = document.querySelector<HTMLElement>('.outline-sidebar')!;
    const layout = document.querySelector<HTMLElement>('.editor-wrapper')!.dataset;
    if (layout.outlineMode === 'floating' && layout.outlinePosition === 'right'
      && sidebar.getBoundingClientRect().right > window.innerWidth - 28) {
      throw new Error('Floating outline covers the search markers or scrollbar');
    }
    const outline = sidebar.querySelector<HTMLElement>('.outline-content')!;
    const handle = sidebar.querySelector('.outline-resizer')!.getBoundingClientRect();
    const edge = outline.getBoundingClientRect().right;
    if (handle.left < edge && handle.right > edge - (outline.offsetWidth - outline.clientWidth)) {
      throw new Error('Outline resize handle overlaps the native scrollbar');
    }
    probe('outline', outline, getComputedStyle(sidebar).backgroundColor);
    // Floating-panel shadows legitimately cover the adjacent document edge.
    return layout.outlineMode === 'floating'
      ? result.filter(probe => probe.name === 'outline') : result;
  });
  const screenshot = await page.screenshot();
  const actual = await page.evaluate(async ({ data, probes }) => {
    const image = new Image(); image.src = `data:image/png;base64,${data}`; await image.decode();
    const canvas = document.createElement('canvas'); canvas.width = image.width; canvas.height = image.height;
    const context = canvas.getContext('2d')!; context.drawImage(image, 0, 0);
    return probes.map(probe => Array.from(context.getImageData(probe.x, probe.y, 1, 1).data).slice(0, 3));
  }, { data: Buffer.from(screenshot).toString('base64'), probes });
  if (process.env.MEO_TEST_SCREENSHOTS) {
    mkdirSync(process.env.MEO_TEST_SCREENSHOTS, { recursive: true });
    await Bun.write(path.join(process.env.MEO_TEST_SCREENSHOTS, `${label.replaceAll('/', '-')}.png`), screenshot);
  }
  for (let i = 0; i < probes.length; i++) {
    const probe = probes[i]!;
    assert.equal(probe.overflow, overflow, `${label}/${probe.name}: fixture overflow state`);
    assert.ok(probe.gutter > 0, `${label}/${probe.name}: native gutter is reserved`);
    assert.ok(actual[i]!.every((channel, j) => Math.abs(channel - probe.expected[j]!) <= 1),
      `${label}/${probe.name}: gutter paint ${actual[i]} must match content ${probe.expected}; overflow=${probe.overflow}`);
  }
}

export async function checkScrollbarSurfaces(browser: Browser, bundle: string) {
  for (const appearance of ['dark', 'light'] as const) {
    for (const overflow of [false, true]) {
      const page = await browser.newPage();
      const errors: string[] = [];
      page.on('pageerror', error => errors.push(String(error)));
      try {
        await page.setViewport({ width: 1200, height: 720 });
        await page.setContent(`<!doctype html><style>html,body,#app{height:100%;margin:0}</style><body class="vscode-${appearance}"><div id="app"></div></body>`);
        // VS Code prepends this layer to the Webview. In Chromium an inherited
        // non-auto scrollbar-color takes precedence over the native pseudo-elements.
        await page.addStyleTag({ content: `
          @layer vscode-default {
            html { scrollbar-color: var(--vscode-scrollbarSlider-background) var(--vscode-editor-background); }
            ::-webkit-scrollbar { width: 10px; height: 10px; }
            ::-webkit-scrollbar-thumb { background-color: var(--vscode-scrollbarSlider-background); }
          }
          :root { --vscode-scrollbarSlider-background: rgba(121, 121, 121, .4); }
        ` });
        await page.addStyleTag({ path: 'webview/src/styles.css' });
        await page.addStyleTag({ content: ':root{--vscode-editor-background:#282828;--vscode-editorWidget-background:#282828;--vscode-editor-foreground:#dddddd;--vscode-foreground:#dddddd;--vscode-button-background:#2472c8;--vscode-textLink-foreground:#2472c8;--vscode-font-family:Arial;--vscode-editor-font-family:monospace;--vscode-editor-font-size:14px}' });
        await page.exposeFunction('__renderScrollbar', (message: any) => message.type === 'requestPreviewRender' ? {
          type: 'previewRenderResult', requestId: message.requestId, result: { ok: true, value: exportRuntime.renderPreviewDocument({
            markdownText: message.text, sourceDocumentPath: '/fixture/scrollbars.md', uiLanguage: appearance === 'dark' ? 'zh-CN' : 'en',
            styleEnvironment: message.environment, preset: message.preset, contentWidth: message.contentWidth
          }) }
        } : null);
        await page.addScriptTag({ content: `window.acquireVsCodeApi=()=>({getState(){return {}},setState(){},postMessage(message){window.__renderScrollbar(message).then(response=>{if(response)window.dispatchEvent(new MessageEvent('message',{data:response}));});}});` });
        await page.addScriptTag({ content: bundle });
        const text = Array.from({ length: overflow ? 45 : 1 }, (_, i) => `## Section ${i}\n\nReading content.\n`).join('\n');
        await page.evaluate(({ text, appearance }) => window.dispatchEvent(new MessageEvent('message', { data: {
          type: 'init', documentId: 'file:///scrollbars.md', text, version: 1, savedRevision: { version: 1, text }, diagnostics: [],
          mode: 'live', uiLanguage: appearance === 'dark' ? 'zh-CN' : 'en', sourceLineNumbers: 'on', previewAppearance: appearance,
          previewFontFamily: '', previewSourceColoring: false, editorAppearance: appearance,
          uiColors: { dark: { documentBackground: '#19302c' }, light: { documentBackground: '#edf4f0' } },
          gitChangesGutter: false, gitDiffLineHighlights: false, gitDiffDetailsVisible: false, diffBaselineMode: 'current-edit',
          fixedBaselinePinned: false, fixedBaselineActive: false, contentMaxWidthEnabled: false,
          findOptions: { wholeWord: false, caseSensitive: false }, outlinePosition: 'right', outlineVisible: true, outlineWidth: 260,
          vscodeTheme: { name: 'fixture', type: appearance, colors: {}, tokenColors: [] }
        } })), { text, appearance });
        await page.waitForFunction(count => document.querySelectorAll('.outline-item').length === count, {}, overflow ? 45 : 1);
        if (overflow) {
          await checkScrollbarInteraction(page);
          await checkSearchScrollbar(page, appearance);
        }
        for (const view of ['live', 'source', 'source+preview', 'preview'] as const) {
          const mode = view === 'source+preview' ? 'source' : view;
          await page.click(`button[data-mode="${mode}"]`);
          if (view === 'source+preview') await page.click('.source-preview-button');
          await page.waitForFunction(({ mode, preview }) => {
            const editor = document.querySelector<HTMLElement>('.editor-host')!;
            const host = document.querySelector<HTMLElement>('.preview-host')!;
            return document.querySelector<HTMLElement>('.editor-root')?.dataset.mode === mode
              && !document.querySelector('.editor-surface')!.hasAttribute('data-source-preview-preparing')
              && (mode === 'preview' ? editor.hidden && !editor.hasAttribute('data-preview-cover') : !editor.hidden && !editor.inert)
              && (!preview || !host.hidden && !host.inert && getComputedStyle(host).visibility !== 'hidden'
                && host.querySelector<HTMLIFrameElement>('.preview-frame')?.contentDocument?.documentElement.inert === false);
          }, {}, { mode, preview: view === 'preview' || view === 'source+preview' });
          if (view === 'source+preview') {
            await page.select('.preview-preset-control select', 'github-readme');
            await page.waitForFunction(() => document.querySelector<HTMLIFrameElement>('.preview-frame')?.contentDocument?.documentElement.dataset.meoPreviewPreset === 'github-readme');
          }
          for (const position of ['left', 'right'] as const) {
            await page.evaluate(position => {
              window.dispatchEvent(new MessageEvent('message', { data: { type: 'outlinePositionChanged', position } }));
              window.dispatchEvent(new MessageEvent('message', { data: { type: 'outlineVisibilityChanged', visible: true } }));
            }, position);
            for (const outline of ['fixed', 'floating'] as const) {
              if (await page.$eval('.editor-wrapper', e => (e as HTMLElement).dataset.outlineMode) !== outline) {
                await page.click('.outline-header-button[data-action="toggle-mode"]');
              }
              await page.mouse.move(0, 0);
              await checkPaint(page, `${appearance}/${overflow ? 'overflow' : 'short'}/${view}/${position}/${outline}`, overflow);
            }
          }
        }
        // Every built-in preset and an opposite Preview appearance use the
        // same resolved carrier surface, including an already-open iframe.
        await page.evaluate(() => window.dispatchEvent(new MessageEvent('message', { data: { type: 'outlineVisibilityChanged', visible: true } })));
        await page.click('.outline-header-button[data-action="toggle-mode"]');
        for (const preset of ['default', 'newsprint', 'whitey', 'obsidian-minimal', 'github-readme']) {
          await page.select('.preview-preset-control select', preset);
          await page.waitForFunction(preset => document.querySelector<HTMLIFrameElement>('.preview-frame')?.contentDocument?.documentElement.dataset.meoPreviewPreset === preset, {}, preset);
          await checkPaint(page, `${appearance}/${overflow ? 'overflow' : 'short'}/${preset}`, overflow);
        }
        await page.select('.preview-appearance-select', appearance === 'dark' ? 'light' : 'dark');
        await page.waitForFunction(appearance => document.querySelector<HTMLElement>('.preview-host')!.style.colorScheme !== appearance, {}, appearance);
        await checkPaint(page, `${appearance}/${overflow ? 'overflow' : 'short'}/opposite-preview`, overflow);
        if (overflow) {
          await page.click('button[data-mode="live"]');
          await page.locator('.more-tools-wrapper > .format-button').click();
          await page.locator('.more-tools-settings-button').click();
          await page.waitForSelector('.settings-window[open]');
          const pane = await page.$eval('.settings-content', element => {
            const el = element as HTMLElement;
            return { overflow: el.scrollHeight > el.clientHeight, gutter: el.offsetWidth - el.clientWidth };
          });
          assert.deepEqual(pane, { overflow: true, gutter: 10 }, 'settings use the UI scrollbar');
          if (process.env.MEO_TEST_SCREENSHOTS) {
            await page.mouse.move(0, 0);
            await page.screenshot({ path: path.join(process.env.MEO_TEST_SCREENSHOTS, appearance + '-settings.png') });
          }
        }
        assert.deepEqual(errors, [], 'scrollbar fixture Webview errors');
      } finally { await page.close(); }
    }
  }
  console.log('Scrollbar gutter paint passed across short/overflow documents, modes and outline placements.');
}
