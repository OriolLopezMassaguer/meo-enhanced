import { installPackagedMermaid } from './mermaid-runtime-test-helpers';
import assert from 'node:assert/strict';
import { launchTestBrowser } from './browser-test-helpers';
import exportRuntime from '../src/export/runtime';
import fs from 'node:fs/promises';
import path from 'node:path';

// Fixed pre-migration Live colors (04a97074), including the computed header
// fill. Compare distinction rather than copying those RGB values into themes.
const legacySurfaces = {
  light: { document: 'rgb(255, 255, 255)', inline: 'rgb(230, 232, 235)', table: 'rgb(248, 249, 250)' },
  dark: { document: 'rgb(31, 31, 31)', inline: 'rgb(68, 72, 77)', table: 'rgb(37, 38, 40)' }
};
const contrastRatio = (first: string, second: string): number => {
  const luminance = (value: string) => value.match(/[\d.]+/g)!.slice(0, 3).map(Number).map(channel => {
    const c = channel / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  }).reduce((sum, channel, index) => sum + channel * [0.2126, 0.7152, 0.0722][index]!, 0);
  const a = luminance(first), b = luminance(second);
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
};

const build = await Bun.build({ entrypoints: ['scripts/test-preview-reading-surface-production-entry.ts'], target: 'browser', format: 'iife' });
if (!build.success) throw new Error(build.logs.map(String).join('\n'));
const bundle = await build.outputs[0]!.text();
const browser = await launchTestBrowser();
try {
  const page = await browser.newPage();
  const errors: string[] = [];
  let renderRequests = 0;
  page.on('pageerror', error => errors.push(String(error)));
  await page.setViewport({ width: 1200, height: 760 });
  await page.setContent('<!doctype html><style id="host-theme">:root{--vscode-editor-font-family:monospace;--vscode-editor-font-size:14px}html,body,#app{height:100%;margin:0}</style><body class="vscode-dark"><div id="app"></div></body>');
  // Real VS Code injects theme variables inline; stylesheet-only fixtures miss
  // accidental removal of the native background during appearance setup.
  await page.evaluate(() => document.documentElement.style.setProperty('--vscode-editor-background', '#1b2430'));
  await page.addStyleTag({ path: 'webview/src/styles.css' });
  await page.exposeFunction('__renderBackgroundPreview', (message: any) => {
    if (message.type !== 'requestPreviewRender') return null;
    renderRequests++;
    return { type: 'previewRenderResult', requestId: message.requestId, result: { ok: true, value: exportRuntime.renderPreviewDocument({
      markdownText: message.text, sourceDocumentPath: 'C:/tmp/background.md', uiLanguage: message.uiLanguage,
      styleEnvironment: message.environment, preset: message.preset, contentWidth: message.contentWidth
    }) } };
  });
  await page.addScriptTag({ content: 'window.acquireVsCodeApi=()=>({getState(){return {}},setState(){},postMessage(message){window.__renderBackgroundPreview(message).then(response=>{if(response)window.dispatchEvent(new MessageEvent("message",{data:response}));});}});' });
  await installPackagedMermaid(page);
  await page.addScriptTag({ content: bundle });
  const tintMismatch = await page.evaluate(() => {
    const probe = document.body.appendChild(document.createElement('span'));
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 1;
    const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
    try {
      for (let i = 0; i < 256; i++) {
        const link = [i, 255 - i, (i * 73) % 256];
        probe.style.color = `color-mix(in srgb, rgb(${link.join(' ')}) 12%, transparent)`;
        ctx.clearRect(0, 0, 1, 1);
        ctx.fillStyle = getComputedStyle(probe).color;
        ctx.fillRect(0, 0, 1, 1);
        const pixel = ctx.getImageData(0, 0, 1, 1).data, alpha = pixel[3]! / 255;
        for (const background of [[0, 0, 0], [31, 45, 70], [255, 255, 255]]) {
          const actual = (window as any).__footnoteLinkSurface(link, background);
          const expected = background.map((c, j) => Math.round(pixel[j]! * alpha + c * (1 - alpha)));
          if (expected.some((c, j) => c !== actual[j])) return { link, background, expected, actual };
        }
      }
      return null;
    } finally { probe.remove(); }
  });
  assert.equal(tintMismatch, null, 'Footnote link contrast must retain the browser canvas colors');
  const text = [
    '---', 'title: Document surfaces', 'tags: [theme, color]', 'summary: |', '  A continuation line.',
    'checks:', '  - primary', '  - secondary', 'version: 1', 'source: https://example.com', '---', '',
    '# 文档表面配色', '', '代码、表格与边线从同一文档背景派生。`inline code` 使用独立底色，<kbd>Ctrl</kbd> 保持轮廓。', '',
    '> 引用边线与下方表格网格、分割线共用正文边线。', '',
    '```typescript', 'const background = "document";', 'const shared = ["code", "formula", "frontmatter"];', 'console.log(shared);', '```', '',
    '| 项目 `header code` | 背景来源 |', '| --- | --- |', '| 代码块 | 块表面 |', '| 隔行 `stripe code` | 表格表面派生 |', '| 分割线 | 文档边线 |', '',
    '---', '', '```mermaid', 'flowchart LR', 'A[文档背景] -->|派生| B[块表面]', '```', '',
    '行内公式 $a^2+b^2=c^2$ 的阅读状态保持透明。', '', '$$', 'E = mc^2', '$$', '',
    '- 列表强调保留内容强调色', '- 脚注淡底也保留内容强调来源[^note]', '', '[^note]: 这是脚注内容。', '',
    ...Array.from({ length: 35 }, () => 'Reading paragraph.\n')].join('\n');
  await page.evaluate(init => window.dispatchEvent(new MessageEvent('message', { data: init })), {
    type: 'init', documentId: 'file:///background.md', text, version: 1, savedRevision: { version: 1, text },
    diagnostics: [], mode: 'preview', uiLanguage: 'en', sourceLineNumbers: 'on', previewAppearance: 'auto',
    previewFontFamily: '', previewSourceColoring: false, previewShowComments: false, editorAppearance: 'auto',
    gitChangesGutter: false, gitDiffLineHighlights: false, gitDiffDetailsVisible: false, diffBaselineMode: 'current-edit',
    fixedBaselinePinned: false, fixedBaselineActive: false, contentMaxWidthEnabled: false,
    findOptions: { wholeWord: false, caseSensitive: false }, outlinePosition: 'right', outlineVisible: false, outlineWidth: 260,
    vscodeTheme: { name: 'Native dark', type: 'dark', colors: {}, tokenColors: [] }
  });
  const waitBackground = async (expected: string) => {
    await page.waitForFunction(expected => {
      const doc = document.querySelector<HTMLIFrameElement>('.preview-frame')?.contentDocument;
      return getComputedStyle(document.body).backgroundColor === expected
        && doc?.body && doc.defaultView!.getComputedStyle(doc.body).backgroundColor === expected;
    }, { timeout: 4000 }, expected);
  };
  const readChrome = async () => {
    const indicator = await page.$eval('.segmented-control-button.is-active .segmented-control-button-indicator', element => {
      const context = document.createElement('canvas').getContext('2d')!;
      context.fillStyle = getComputedStyle(element).backgroundColor;
      context.fillRect(0, 0, 1, 1);
      return Array.from(context.getImageData(0, 0, 1, 1).data).slice(0, 3);
    });
    return {indicator, toolbar: await page.$eval('.mode-toolbar', element => getComputedStyle(element).backgroundColor)};
  };
  const checkPreviewStripe = async () => {
    const colors = await page.$eval('.preview-frame', frame => {
      const doc = (frame as HTMLIFrameElement).contentDocument!;
      const canvas = doc.createElement('canvas');
      canvas.width = canvas.height = 1;
      const context = canvas.getContext('2d')!;
      const background = (selector: string) => doc.defaultView!.getComputedStyle(doc.querySelector(selector)!).backgroundColor;
      const sample = (selector: string) => {
        context.clearRect(0, 0, 1, 1);
        context.fillStyle = background(selector);
        context.fillRect(0, 0, 1, 1);
        return Array.from(context.getImageData(0, 0, 1, 1).data);
      };
      return { page: sample('body'), header: sample('th'), stripe: sample('tbody tr:nth-child(2) td'),
        odd: background('tbody tr:first-child td') };
    });
    const rgb = (color: number[]) => color.slice(0, 3).join(', ');
    const headerContrast = contrastRatio(rgb(colors.header), rgb(colors.page));
    const stripeContrast = contrastRatio(rgb(colors.stripe), rgb(colors.page));
    assert.equal(colors.stripe[3], 255, 'Even rows keep their fill');
    assert.ok(stripeContrast > 1 && stripeContrast < headerContrast, 'Preview stripes are visible and softer than the header');
    assert.equal(colors.odd, 'rgba(0, 0, 0, 0)', 'Odd rows show the document background');
  };
  const checkPreviewProperties = async () => {
    const colors = await page.$eval('.preview-frame', frame => {
      const doc = (frame as HTMLIFrameElement).contentDocument!;
      const style = (selector: string) => doc.defaultView!.getComputedStyle(doc.querySelector(selector)!);
      const panel = style('.meo-export-frontmatter');
      const block = panel.backgroundColor;
      const keyColumn = style('.meo-export-frontmatter-key-cell');
      const pill = style('.meo-export-frontmatter-pill');
      const key = style('.meo-export-frontmatter-key').color;
      const value = style('.meo-export-frontmatter-value').color;
      const canvas = doc.createElement('canvas');
      canvas.width = canvas.height = 1;
      const context = canvas.getContext('2d')!;
      const pixel = (...layers: string[]) => {
        context.clearRect(0, 0, 1, 1);
        for (const layer of layers) {
          context.fillStyle = layer;
          context.fillRect(0, 0, 1, 1);
        }
        return Array.from(context.getImageData(0, 0, 1, 1).data).slice(0, 3).join(', ');
      };
      const pageFill = style('body').backgroundColor;
      const blockFill = panel.getPropertyValue('--meo-frontmatter-bg').trim();
      const rightColumn = '.meo-export-frontmatter-value-group';
      const textColors = Object.fromEntries([
        ['text', '.meo-export-frontmatter-value.is-string'],
        ['number', '.meo-export-frontmatter-value.is-number'],
        ['url', '.meo-export-frontmatter-value.is-link'],
        ['multiline', '.meo-export-frontmatter-value-line.is-raw'],
        ['list marker', '.meo-export-frontmatter-list-prefix'],
        ['list item', '.is-list-item .meo-export-frontmatter-value'],
        ['tag', '.meo-export-frontmatter-pill']
      ].map(([kind, selector]) => [kind, style(`${rightColumn} ${selector}`).color]));
      return {
        textColors, foreground: style('main > p').color,
        page: pixel(pageFill), blockFill: blockFill ? pixel(pageFill, blockFill) : null,
        tableGrid: style('tbody td').borderLeftColor,
        borders: [panel.borderTopColor, panel.borderRightColor, panel.borderBottomColor, panel.borderLeftColor,
          style('.meo-export-frontmatter-line').borderTopColor, keyColumn.borderRightColor],
        tagReference: pixel(pageFill, block, style('th code').backgroundColor),
        keyColumn: pixel(pageFill, block, keyColumn.backgroundColor), valueColumn: pixel(pageFill, block),
        tagBackground: pixel(pageFill, block, pill.backgroundColor),
        keyInk: pixel(key), valueInk: pixel(value), tagInk: pixel(pill.color)
      };
    });
    for (const [kind, color] of Object.entries(colors.textColors)) {
      assert.equal(color, colors.foreground, `The Frontmatter ${kind} uses the reading foreground`);
    }
    const panelContrast = contrastRatio(colors.valueColumn, colors.page);
    assert.ok(panelContrast > 1 && (!colors.blockFill || panelContrast < contrastRatio(colors.blockFill, colors.page)),
      `Properties fill is visible and quieter than the block surface: ${JSON.stringify(colors)}`);
    assert.ok(colors.borders.every(color => color === colors.tableGrid),
      `All Properties borders use the table grid color: ${JSON.stringify(colors)}`);
    const tagContrast = contrastRatio(colors.tagBackground, colors.valueColumn);
    assert.ok(tagContrast > 1 && tagContrast < contrastRatio(colors.tagReference, colors.valueColumn),
      `Tag fill is visible and softer than the inline surface: ${JSON.stringify(colors)}`);
    const columnContrast = contrastRatio(colors.keyColumn, colors.valueColumn);
    assert.ok((!colors.blockFill || columnContrast > 1) && columnContrast < 1.10,
      `Key column uses at most a subtle tint: ${JSON.stringify(colors)}`);
    const keyContrast = contrastRatio(colors.keyInk, colors.keyColumn);
    assert.ok(keyContrast < contrastRatio(colors.valueInk, colors.keyColumn), 'Keys are quieter than the regular reading foreground');
    assert.ok(keyContrast >= 4.5
      && contrastRatio(colors.valueInk, colors.valueColumn) >= 4.5
      && contrastRatio(colors.tagInk, colors.tagBackground) >= 4.5, `Properties text stays readable: ${JSON.stringify(colors)}`);
  };
  const checkModes = async (expected: string, chrome: Awaited<ReturnType<typeof readChrome>>) => {
    await waitBackground(expected);
    for (const mode of ['live', 'source', 'preview']) {
      await page.click(`button[data-mode="${mode}"]`);
      await page.waitForFunction(mode => document.querySelector<HTMLElement>('.editor-root')?.dataset.mode === mode, {}, mode);
      assert.equal(await page.$eval('body', element => getComputedStyle(element).backgroundColor), expected);
      if (mode !== 'preview') assert.equal(await page.$eval('.cm-editor', element => getComputedStyle(element).backgroundColor), expected);
      if (mode === 'live') {
        await page.waitForSelector('.meo-md-html-table th code');
        assert.equal(await page.$eval('.cm-content kbd', element => getComputedStyle(element).backgroundColor), 'rgba(0, 0, 0, 0)', 'Live keyboard labels have no fill');
        const table = await page.evaluate(() => {
          const header = document.querySelector('.meo-md-html-table th')!;
          const stripe = document.querySelector('.meo-md-html-table tbody tr:nth-child(2) td')!;
          const value = (element: Element) => getComputedStyle(element).backgroundColor;
          const probe = document.createElement('span'); probe.style.color = 'var(--meo-document-inline)'; document.body.append(probe);
          const inline = getComputedStyle(probe).color; probe.remove();
          return { header: value(header), stripe: value(stripe), headerCode: value(header.querySelector('code')!), stripeCode: value(stripe.querySelector('code')!), inline,
            appearance: document.documentElement.dataset.editorAppearance, document: value(document.body) };
        });
        assert.equal(table.header, table.stripe, 'Live table headers and alternate rows share one fill');
        assert.equal(table.headerCode, table.inline, 'inline code keeps its own surface inside a filled header');
        assert.equal(table.stripeCode, table.inline, 'inline code keeps its own surface inside a filled alternate row');
        assert.notEqual(table.inline, table.header, 'a subtle table fill must not erase inline code');
        const previous = legacySurfaces[table.appearance as 'light' | 'dark'];
        for (const [label, current, reference, tolerance] of [
          ['inline/document', contrastRatio(table.inline, table.document), contrastRatio(previous.inline, previous.document), 0.04],
          ['table/document', contrastRatio(table.header, table.document), contrastRatio(previous.table, previous.document), 0.02],
          ['inline/filled row', contrastRatio(table.inline, table.header), contrastRatio(previous.inline, previous.table), 0.05]
        ] as const) {
          assert.ok(Math.abs(current - reference) < tolerance, `${table.appearance} ${label} distinction changed from ${reference.toFixed(3)} to ${current.toFixed(3)}`);
        }
      }
    }
    await waitBackground(expected);
    try {
      await page.waitForFunction(() => {
        const doc = document.querySelector<HTMLIFrameElement>('.preview-frame')?.contentDocument;
        const label = doc?.querySelector('.meo-export-mermaid svg .edgeLabel');
        const code = doc?.querySelector('pre');
        return label && code && doc!.defaultView!.getComputedStyle(label).backgroundColor === doc!.defaultView!.getComputedStyle(code).backgroundColor;
      }, { timeout: 8000 });
    } catch (error) {
      const actual = await page.evaluate(() => {
        const doc = document.querySelector<HTMLIFrameElement>('.preview-frame')?.contentDocument;
        const background = (selector: string) => {
          const element = doc?.querySelector(selector);
          return element ? doc!.defaultView!.getComputedStyle(element).backgroundColor : 'missing';
        };
        return { code: background('pre'), label: background('.meo-export-mermaid svg .edgeLabel'),
          block: doc?.querySelector('.meo-export-mermaid')?.outerHTML.slice(0, 400) };
      });
      throw new Error(`Mermaid surfaces for ${expected}: ${JSON.stringify(actual)}`, { cause: error });
    }
    assert.deepEqual(await readChrome(), chrome, 'Toolbar and selected segment colors remain independent of the document background');
    const previewSurfaces = await page.evaluate(() => {
      const doc = document.querySelector<HTMLIFrameElement>('.preview-frame')!.contentDocument!;
      const role = (name: string) => {
        const probe = document.createElement('span'); probe.style.color = `var(--meo-document-${name})`; document.body.append(probe);
        const value = getComputedStyle(probe).color; probe.remove(); return value;
      };
      const read = (selector: string, property: 'backgroundColor' | 'borderLeftColor' | 'boxShadow') => doc.defaultView!.getComputedStyle(doc.querySelector(selector)!)[property];
      return { block: read('pre', 'backgroundColor'), code: role('block'),
        header: read('th', 'backgroundColor'),
        table: role('table'), border: read('td', 'borderLeftColor'), line: role('separator'),
        inline: role('inline'), inlineCode: read('th code', 'backgroundColor'),
        inlineBorder: role('inline-border'), inlineCodeShadow: read('th code', 'boxShadow'),
        kbd: read('kbd', 'backgroundColor') };
    });
    assert.equal(previewSurfaces.block, previewSurfaces.code, 'Default Preview shares Live block surfaces');
    assert.equal(previewSurfaces.header, previewSurfaces.table);
    await checkPreviewStripe();
    await checkPreviewProperties();
    assert.equal(previewSurfaces.border, previewSurfaces.line, 'table grid uses the opaque document separator');
    assert.equal(previewSurfaces.inlineCode, previewSurfaces.inline, 'Preview header code shares the independent inline surface');
    assert.ok(previewSurfaces.inlineCodeShadow.includes(previewSurfaces.inlineBorder), 'Preview inherits the matching editor inline code outline');
    assert.equal(previewSurfaces.kbd, 'rgba(0, 0, 0, 0)', 'Preview keyboard labels have no fill');
  };
  const checkOppositePreview = async (appearance: 'light' | 'dark', editorBackground: string) => {
    const setPreviewAppearance = (value: 'auto' | 'light' | 'dark') => page.click(`[data-preview-appearance-choice="${value}"]`);
    await setPreviewAppearance(appearance);
    await page.waitForFunction(appearance => {
      const doc = document.querySelector<HTMLIFrameElement>('.preview-frame')?.contentDocument;
      return doc?.defaultView?.getComputedStyle(doc.documentElement).colorScheme === appearance;
    }, {}, appearance);
    const surfaces = await page.$eval('.preview-frame', frame => {
      const doc = (frame as HTMLIFrameElement).contentDocument!;
      const style = (selector: string) => doc.defaultView!.getComputedStyle(doc.querySelector(selector)!);
      return {
        document: style('body').backgroundColor,
        header: style('th').backgroundColor,
        codeOutline: style('tbody tr:nth-child(2) code').boxShadow
      };
    });
    const transparent = 'rgba(0, 0, 0, 0)';
    assert.notEqual(surfaces.document, editorBackground, 'Opposite Preview uses its own document palette');
    assert.ok(surfaces.header !== transparent && surfaces.header !== surfaces.document, 'Table fill stands out against the document');
    await checkPreviewStripe();
    await checkPreviewProperties();
    assert.ok(surfaces.codeOutline.includes('inset') && !surfaces.codeOutline.startsWith(transparent), 'Inline code keeps a visible outline on filled rows');
    await setPreviewAppearance('auto');
    await waitBackground(editorBackground);
  };
  const changeHost = async (appearance: 'light' | 'dark', background: string) => {
    await page.evaluate(({ appearance, background }) => {
      document.body.className = `vscode-${appearance}`;
      document.documentElement.style.setProperty('--vscode-editor-background', background);
      document.getElementById('host-theme')!.textContent = `:root{--vscode-editor-font-family:monospace;--vscode-editor-font-size:14px}html,body,#app{height:100%;margin:0}`;
      window.dispatchEvent(new MessageEvent('message', { data: { type: 'vscodeCodeThemeChanged', appearance, vscodeTheme: { name: 'Native ' + background, type: appearance, colors: {}, tokenColors: [] } } }));
    }, { appearance, background });
  };
  assert.equal(await page.evaluate(() => document.documentElement.style.getPropertyValue('--vscode-editor-background')), '#1b2430', 'Theme initialization must preserve the native inline background variable');
  await page.evaluate(() => {
    document.body.className = 'vscode-light';
    const style = document.documentElement.style;
    style.setProperty('--vscode-editor-background', '#29F803');
    style.setProperty('--vscode-editor-foreground', '#59245D');
    window.dispatchEvent(new MessageEvent('message', { data: {
      type: 'vscodeCodeThemeChanged', appearance: 'light', vscodeTheme: {
        name: 'Code contrast threshold', type: 'light',
        colors: { 'editor.background': '#29F803', 'editor.foreground': '#59245D' },
        tokenColors: [{ scope: 'comment', settings: { foreground: '#5A6500' } }]
      }
    } }));
  });
  const setLightDocumentColor = (documentBackground: string) => page.evaluate(documentBackground => {
    window.dispatchEvent(new MessageEvent('message', { data: {
      type: 'uiColorsChanged', colors: { light: { documentBackground }, dark: {} }
    } }));
  }, documentBackground);
  const readCodeSurface = () => page.evaluate(() => ({
    mode: document.documentElement.dataset.meoDocumentCodeSurface,
    fill: document.documentElement.style.getPropertyValue('--meo-document-block').trim()
  }));
  // The code comment barely clears 3:1 on the document carrier. Repeated
  // mixing can round to the same unreadable shade just short of that carrier.
  await setLightDocumentColor('#78C71B');
  await waitBackground('rgb(120, 199, 27)');
  const readableSurface = await readCodeSurface();
  assert.equal(readableSurface.mode, 'derived', `Keep a readable document-derived code surface (${readableSurface.fill})`);
  assert.ok(contrastRatio('rgb(90, 101, 0)', readableSurface.fill) >= 3, 'Code comments remain readable');
  assert.ok(contrastRatio('rgb(89, 36, 93)', readableSurface.fill) >= 4.5, 'Code text remains readable');
  await setLightDocumentColor('#5A6500');
  await waitBackground('rgb(90, 101, 0)');
  assert.deepEqual(await readCodeSurface(), { mode: 'paired', fill: 'rgb(41 248 3)' },
    'Fall back to the theme carrier when the document carrier cannot keep code comments readable');
  await page.evaluate(() => {
    const style = document.documentElement.style;
    style.removeProperty('--vscode-editor-foreground');
    style.setProperty('--vscode-editorWidget-background', '#737373');
    style.setProperty('--vscode-testing-iconPassed', '#FF00FF');
    window.dispatchEvent(new MessageEvent('message', { data: { type: 'uiColorsChanged', colors: { light: {}, dark: {} } } }));
  });
  await changeHost('dark', '#1b2430');
  const statusColors = await page.evaluate(() => {
    const color = (role: string) => document.documentElement.style.getPropertyValue('--meo-ui-' + role).trim();
    return { success: color('success'), carriers: ['surface', 'surface-raised', 'surface-field', 'surface-hover'].map(color) };
  });
  assert.ok(statusColors.carriers.every(carrier => contrastRatio(statusColors.success, carrier) >= 4.5),
    `A saturated status color must stay readable when lightness alone cannot reach the contrast target (${statusColors.success})`);
  await page.evaluate(() => {
    const style = document.documentElement.style;
    style.removeProperty('--vscode-editorWidget-background');
    style.removeProperty('--vscode-testing-iconPassed');
  });
  await changeHost('dark', '#1b2430');
  await waitBackground('rgb(27, 36, 48)');
  const darkChrome = await readChrome();
  await checkModes('rgb(27, 36, 48)', darkChrome);
  await checkOppositePreview('light', 'rgb(27, 36, 48)');
  const requestsBeforeColor = renderRequests;
  await page.evaluate(() => window.dispatchEvent(new MessageEvent('message', {data: {type: 'uiColorsChanged', colors: {light: {}, dark: {documentBackground: '#182C38'}}}})));
  await checkModes('rgb(24, 44, 56)', darkChrome);
  assert.equal(renderRequests, requestsBeforeColor, 'changing the document carrier updates Default Preview without rendering Markdown');
  await page.evaluate(() => window.dispatchEvent(new MessageEvent('message', {data: {type: 'uiColorsChanged', colors: {light: {}, dark: {}}}})));
  await waitBackground('rgb(27, 36, 48)');
  await changeHost('dark', '#242138');
  await checkModes('rgb(36, 33, 56)', darkChrome);
  await changeHost('light', '#f8f1e5');
  await waitBackground('rgb(248, 241, 229)');
  const lightChrome = await readChrome();
  await checkModes('rgb(248, 241, 229)', lightChrome);
  await checkOppositePreview('dark', 'rgb(248, 241, 229)');
  await page.click('.more-tools-wrapper > .format-button');
  await page.click('.editor-appearance-button[data-editor-appearance="dark"]');
  await waitBackground('rgb(18, 19, 20)');
  assert.equal(await page.evaluate(() => document.documentElement.style.getPropertyValue('--vscode-editor-background')), '#f8f1e5', 'Manual appearance must leave the native root color intact');
  assert.equal(await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--meo-content-editor-background').trim()), '#24292e', 'Manual appearance retains its own fallback without overwriting native variables');
  await page.click('.editor-appearance-button[data-editor-appearance="auto"]');
  await waitBackground('rgb(248, 241, 229)');
  await page.click('.more-tools-wrapper > .format-button');
  await page.click('.preview-preset-dropdown');
  await page.click('.preview-preset-dropdown-panel [data-value="github-readme"]');
  await page.waitForFunction(() => {
    const doc = document.querySelector<HTMLIFrameElement>('.preview-frame')?.contentDocument;
    return doc?.documentElement.dataset.meoPreviewPreset === 'github-readme'
      && doc.defaultView!.getComputedStyle(doc.body).backgroundColor === 'rgb(255, 255, 255)';
  });
  assert.equal(await page.$eval('body', element => getComputedStyle(element).backgroundColor), 'rgb(248, 241, 229)');
  await page.evaluate(() => window.dispatchEvent(new MessageEvent('message', {data: {type: 'uiColorsChanged', colors: {light: {documentBackground: '#FFFAEE'}, dark: {}}}})));
  assert.equal(await page.$eval('body', element => getComputedStyle(element).backgroundColor), 'rgb(255, 250, 238)');
  assert.equal(await page.$eval('.preview-frame', element => {
    const doc = (element as HTMLIFrameElement).contentDocument!;
    return doc.defaultView!.getComputedStyle(doc.body).backgroundColor;
  }), 'rgb(255, 255, 255)', 'independent Preview presets retain their paired background');
  if (process.env.MEO_DOCUMENT_SURFACE_SCREENSHOT_DIR) {
    const directory = path.resolve(process.env.MEO_DOCUMENT_SURFACE_SCREENSHOT_DIR);
    await fs.mkdir(directory, { recursive: true });
    await page.click('.preview-preset-dropdown');
    await page.click('.preview-preset-dropdown-panel [data-value="default"]');
    await page.setViewport({ width: 1280, height: 1180 });
    let number = 1;
    for (const [scheme, color, label] of [['light', '#FFFFFF', 'light'], ['dark', '#121314', 'dark'],
      ['light', '#F8F1E5', 'warm'], ['dark', '#182C38', 'cool']] as const) {
      await changeHost(scheme, color);
      await page.evaluate(({ scheme, color }) => window.dispatchEvent(new MessageEvent('message', {data: {type: 'uiColorsChanged', colors: {light: {}, dark: {}, [scheme]: {documentBackground: color}}}})), {scheme, color});
      for (const mode of ['live', 'preview']) {
        await page.click(`button[data-mode="${mode}"]`);
        await page.waitForFunction(mode => document.querySelector<HTMLElement>('.editor-root')?.dataset.mode === mode, {}, mode);
        await page.waitForFunction(mode => {
          const editor = document.querySelector<HTMLElement>('.editor-host');
          const preview = document.querySelector<HTMLElement>('.preview-host');
          return mode === 'live' ? editor && !editor.hidden && !editor.inert && preview?.hidden
            : editor?.hidden && preview && !preview.hidden;
        }, {}, mode);
        if (mode === 'live') await page.waitForSelector('.cm-editor.meo-mode-live', { visible: true });
        await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
        if (mode === 'live') {
          await page.$eval('.cm-scroller', element => { element.scrollTop = 0; });
          await page.waitForSelector('.meo-mermaid-block svg');
        }
        else await page.waitForFunction(() => {
          const frame = document.querySelector<HTMLIFrameElement>('.preview-frame');
          const doc = frame?.contentDocument;
          const label = doc?.querySelector('.meo-export-mermaid svg .edgeLabel');
          const code = doc?.querySelector('pre');
          return frame && frame.getBoundingClientRect().height > 500 && doc?.querySelector('th')
            && label && code && doc.defaultView!.getComputedStyle(label).backgroundColor === doc.defaultView!.getComputedStyle(code).backgroundColor;
        });
        await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
        await page.screenshot({ path: path.join(directory, `${String(number++).padStart(3, '0')}-${label}-${mode}.png`) });
      }
    }
  }
  assert.deepEqual(errors, []);
  console.log('Editor background theme checks passed: native inline variables, selected segments, Live/Source/Default Preview, theme transitions and manual appearance.');
} finally {
  await browser.close();
}
