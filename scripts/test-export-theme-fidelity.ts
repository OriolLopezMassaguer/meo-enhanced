import lightPlus from '@shikijs/themes/light-plus';
import assert from 'node:assert/strict';
import { codeToTokens } from 'shiki';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import type { Page } from 'puppeteer-core';
import exportRuntime from '../src/export/runtime';
import type { CodeThemeDto } from '../src/protocol/hostConfigurationEvents';
import { getBuiltInVisuals } from '../src/shared/builtInVisualBaseline';
import { resolveFinalCodePalette, type RawCodeTheme } from '../webview/src/application/finalCodePalette';
import { launchTestBrowser } from './browser-test-helpers';

const code = [
  'type User = {',
  '  id: string;',
  '};',
  'function hello(user: User) {',
  '  return `Hello, ${user.id}`;',
  '}'
].join('\n');
const codeTheme = lightPlus as CodeThemeDto;
const palette = resolveFinalCodePalette(
  codeTheme as RawCodeTheme,
  codeTheme as RawCodeTheme,
  'light'
).preview;
const capturedFrontmatterColors = {
  key: '#e5c07b',
  value: '#d4d4d4',
  pillBackground: '#474b50'
};
const rendered = await exportRuntime.renderExportHtmlDocument({
  readingSnapshot: {
    snapshotId: 'export-theme-fidelity',
    text: [
      '---',
      'title: Demo',
      'tags: [one, two]',
      '---',
      '',
      '```ts',
      code,
      '```'
    ].join('\n'),
    appearance: 'light',
    uiLanguage: 'en',
    codeTheme,
    environment: {
      previewFontFamily: '',
      editorBackgroundColor: '#1e1e1e',
      editorForegroundColor: '#d4d4d4',
      codeBlockBackgroundColor: '#1e1e1e',
      sideBarBackgroundColor: '#252526',
      panelBorderColor: '#454545',
      previewSourceColoring: true,
      previewCodePalettes: { light: palette, dark: palette },
      frontmatterKeyColor: capturedFrontmatterColors.key,
      frontmatterValueColor: capturedFrontmatterColors.value,
      frontmatterPillBackgroundColor: capturedFrontmatterColors.pillBackground
    }
  },
  sourceDocumentPath: 'C:/tmp/source.md',
  outputFilePath: 'C:/tmp/export.html',
  target: 'html',
  mermaidRuntimeSrc: '',
  baseHref: 'file:///C:/tmp/',
  title: 'Export theme fidelity'
});
const lightRenderedSnapshot = {
  snapshotId: 'export-theme-fidelity-light',
  text: [
    '---',
    'title: Demo',
    'tags: [one, two]',
    '---',
    '',
    '```ts',
    code,
    '```'
  ].join('\n'),
  appearance: 'light' as const,
  uiLanguage: 'en' as const,
  codeTheme,
  environment: {
    previewFontFamily: '',
    editorBackgroundColor: '#1e1e1e',
    editorForegroundColor: '#d4d4d4',
    codeBlockBackgroundColor: '#1e1e1e',
    sideBarBackgroundColor: '#252526',
    panelBorderColor: '#454545',
    meoThemeColors: getBuiltInVisuals('dark').colors,
    previewSourceColoring: true,
    previewCodePalettes: { light: palette, dark: palette },
    frontmatterKeyColor: capturedFrontmatterColors.key,
    frontmatterValueColor: capturedFrontmatterColors.value,
    frontmatterPillBackgroundColor: capturedFrontmatterColors.pillBackground
  }
};
const lightRendered = await exportRuntime.renderExportHtmlDocument({
  readingSnapshot: lightRenderedSnapshot,
  sourceDocumentPath: 'C:/tmp/source.md',
  outputFilePath: 'C:/tmp/export-light.html',
  target: 'html',
  mermaidRuntimeSrc: '',
  baseHref: 'file:///C:/tmp/',
  title: 'Light export theme fidelity'
});

const toRgb = (value: string | undefined): string => {
  if (!value) return '';
  const match = /^#([0-9a-f]{6})(?:ff)?$/i.exec(value);
  if (!match) return value.toLowerCase();
  const hex = match[1]!;
  return `rgb(${Number.parseInt(hex.slice(0, 2), 16)}, ${Number.parseInt(hex.slice(2, 4), 16)}, ${Number.parseInt(hex.slice(4, 6), 16)})`;
};

async function checkContentsContrast(page: Page, appearance: 'light' | 'dark'): Promise<void> {
  await page.waitForSelector('.meo-export-toc-link[aria-current="location"]');
  const palette = await page.evaluate(() => {
    const context = document.createElement('canvas').getContext('2d')!;
    const luminance = (color: string) => {
      context.clearRect(0, 0, 1, 1);
      context.fillStyle = color;
      context.fillRect(0, 0, 1, 1);
      const [r, g, b] = Array.from(context.getImageData(0, 0, 1, 1).data, value => {
        const channel = value / 255;
        return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
      });
      return r! * 0.2126 + g! * 0.7152 + b! * 0.0722;
    };
    const nav = document.querySelector('.meo-export-toc')!;
    const surface = luminance(getComputedStyle(nav).backgroundColor);
    const ratio = (selector: string, background = surface) => {
      const foreground = luminance(getComputedStyle(document.querySelector(selector)!).color);
      return (Math.max(foreground, background) + 0.05) / (Math.min(foreground, background) + 0.05);
    };
    const button = '.meo-export-contents-toggle';
    return {
      surface,
      normal: ratio('.meo-export-toc-link:not([aria-current])'),
      current: ratio('.meo-export-toc-link[aria-current]'),
      toggle: ratio(button, luminance(getComputedStyle(document.querySelector(button)!).backgroundColor))
    };
  });
  assert.equal(palette.surface < 0.5, appearance === 'dark');
  for (const ratio of [palette.normal, palette.current, palette.toggle]) assert.ok(ratio >= 4.5, JSON.stringify(palette));
  console.log(`HTML contents ${appearance} contrast (normal, current, button): ${[palette.normal, palette.current, palette.toggle].map(ratio => ratio.toFixed(2)).join(', ')}`);
}

async function assertNativeDocumentScrollbar(page: Page): Promise<void> {
  const scrollbars = await page.evaluate(() => [document.documentElement, document.body].map(element => {
    const style = getComputedStyle(element);
    return [style.scrollbarColor, style.scrollbarWidth, getComputedStyle(element, '::-webkit-scrollbar-track').backgroundColor];
  }));
  for (const style of scrollbars) assert.deepEqual(style, ['auto', 'auto', 'rgba(0, 0, 0, 0)']);
}

const expectedTokens = await codeToTokens(code, { lang: 'ts', theme: lightPlus });
const expectedLines = expectedTokens.tokens.map((line) => line.flatMap((token) => (
  [...token.content].map((char) => ({ char, color: toRgb(token.color) }))
)));

const browser = await launchTestBrowser();
const tableOfContentsTempDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'meo-export-toc-'));
try {
  const page = await browser.newPage();
  await page.setContent(rendered.htmlDocument, { waitUntil: 'domcontentloaded' });
  await page.evaluate(() => {
    document.documentElement.setAttribute('data-meo-export-target', 'pdf');
    document.body.setAttribute('data-meo-export-target', 'pdf');
  });
  const actual = await page.evaluate(() => {
    const lines = Array.from(document.querySelectorAll<HTMLElement>('.meo-export-code-line-source')).map((line) => {
      const chars: Array<{ char: string; color: string }> = [];
      const walker = document.createTreeWalker(line, NodeFilter.SHOW_TEXT);
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        const color = getComputedStyle(node.parentElement ?? line).color;
        for (const char of [...(node.textContent ?? '')]) chars.push({ char, color });
      }
      return chars;
    });
    const color = (selector: string) => {
      const element = document.querySelector<HTMLElement>(selector);
      return element ? getComputedStyle(element).color : `missing:${selector}`;
    };
    return {
      lines,
      readingColor: color('.meo-export-doc'),
      frontmatter: {
        key: color('.meo-export-frontmatter-key'),
        value: color('.meo-export-frontmatter-value'),
        pillText: color('.meo-export-frontmatter-pill'),
        containerPaddingLeft: getComputedStyle(
          document.querySelector<HTMLElement>('.meo-export-frontmatter')!
        ).paddingLeft,
        rowBorderTopWidth: getComputedStyle(
          document.querySelector<HTMLElement>('.meo-export-frontmatter-line')!
        ).borderTopWidth,
        keyBorderRightWidth: getComputedStyle(
          document.querySelector<HTMLElement>('.meo-export-frontmatter-key-cell')!
        ).borderRightWidth,
        keyColumnWidth: document.querySelector<HTMLElement>('.meo-export-frontmatter-key-cell')!
          .getBoundingClientRect().width
      }
    };
  });

  const mismatches: Array<{ line: number; column: number; char: string; expected: string; actual: string }> = [];
  const ignoredCharacters = new Set([' ', '\t', '(', ')', '[', ']', '{', '}']);
  for (let lineIndex = 0; lineIndex < expectedLines.length; lineIndex += 1) {
    const expectedLine = expectedLines[lineIndex] ?? [];
    const actualLine = actual.lines[lineIndex] ?? [];
    for (let column = 0; column < expectedLine.length; column += 1) {
      const expectedChar = expectedLine[column]!;
      const actualChar = actualLine[column];
      if (ignoredCharacters.has(expectedChar.char)) continue;
      if (actualChar?.char !== expectedChar.char || actualChar.color !== expectedChar.color) {
        mismatches.push({
          line: lineIndex + 1,
          column: column + 1,
          char: expectedChar.char,
          expected: expectedChar.color,
          actual: actualChar?.color ?? '<missing>'
        });
      }
    }
  }

  const { key, value, pillText, ...frontmatterGeometry } = actual.frontmatter;
  assert.equal(value, actual.readingColor, 'Frontmatter values follow the export reading foreground');
  assert.equal(pillText, actual.readingColor, 'Tag text follows the export reading foreground');
  assert.notEqual(key, actual.readingColor, 'Frontmatter keys use a quieter foreground');
  assert.notEqual(key, toRgb(capturedFrontmatterColors.key), 'Frontmatter keys use the reading palette under a dark editor theme');
  assert.deepEqual(frontmatterGeometry, {
    containerPaddingLeft: '0px',
    rowBorderTopWidth: '1px',
    keyBorderRightWidth: '1px',
    keyColumnWidth: 124
  });
  if (mismatches.length > 0) {
    throw new Error(`Light export theme differs from its code and reading palette: ${JSON.stringify({
      mismatchCount: mismatches.length,
      firstMismatches: mismatches.slice(0, 12)
    })}`);
  }

  await page.setContent(lightRendered.htmlDocument, { waitUntil: 'domcontentloaded' });
  const lightFrontmatterContrast = await page.evaluate(() => {
    const rgb = (value: string): [number, number, number] => {
      const components = value.match(/[\d.]+/g)?.slice(0, 3).map(Number) ?? [];
      const scale = value.startsWith('color(srgb ') ? 255 : 1;
      return [
        (components[0] ?? 0) * scale,
        (components[1] ?? 0) * scale,
        (components[2] ?? 0) * scale
      ];
    };
    const luminance = (value: string): number => {
      const channels = rgb(value).map((channel) => {
        const normalized = channel / 255;
        return normalized <= 0.04045
          ? normalized / 12.92
          : ((normalized + 0.055) / 1.055) ** 2.4;
      });
      return channels[0]! * 0.2126 + channels[1]! * 0.7152 + channels[2]! * 0.0722;
    };
    const ratio = (foreground: string, background: string): number => {
      const brighter = Math.max(luminance(foreground), luminance(background));
      const darker = Math.min(luminance(foreground), luminance(background));
      return (brighter + 0.05) / (darker + 0.05);
    };
    const background = getComputedStyle(document.body).backgroundColor;
    const key = getComputedStyle(document.querySelector<HTMLElement>('.meo-export-frontmatter-key')!).color;
    const value = getComputedStyle(document.querySelector<HTMLElement>('.meo-export-frontmatter-value')!).color;
    return {
      key,
      value,
      background,
      keyRatio: ratio(key, background),
      valueRatio: ratio(value, background)
    };
  });
  if (lightFrontmatterContrast.keyRatio < 4.5 || lightFrontmatterContrast.valueRatio < 4.5) {
    throw new Error(`Light Front Matter colors are unreadable: ${JSON.stringify(lightFrontmatterContrast)}`);
  }

  const exportDirectory = path.join(tableOfContentsTempDir, 'author');
  const recipientDirectory = path.join(tableOfContentsTempDir, 'recipient');
  await fs.promises.mkdir(exportDirectory);
  await fs.promises.mkdir(recipientDirectory);
  const tableOfContentsPath = path.join(exportDirectory, 'with contents.html');
  const recipientPath = path.join(recipientDirectory, '收到的报告 % #1.html');
  const sections = Array.from({ length: 60 }, (_, index) => [
    `## Section ${index + 1}`,
    ...Array.from({ length: 8 }, () => 'This long paragraph wraps as the reading area changes. '.repeat(6).trim())
  ].join('\n\n'));
  await fs.promises.writeFile(path.join(exportDirectory, 'image.svg'),
    '<svg xmlns="http://www.w3.org/2000/svg" width="80" height="32"><rect width="80" height="32" fill="teal"/></svg>');
  const tableOfContentsRendered = await exportRuntime.renderExportHtmlDocument({
    readingSnapshot: {
      ...lightRenderedSnapshot,
      snapshotId: 'export-table-of-contents-navigation',
      uiLanguage: 'zh-CN',
      latexDelimiters: true,
      text: [
        '# Intro', '![Local diagram](image.svg)', '[正文跳转](#目标标题)', 'Footnote[^note]',
        ...sections.slice(0, 40),
        '## 目标标题', '| Header | Content |\n| --- | --- |\n| Wide | `' + 'wide-cell-'.repeat(90) + '` |',
        '```text\n' + 'long-line-'.repeat(150) + '\n```',
        '$$\n\\frac{1}{2}\n$$',
        '```mermaid\nflowchart LR\n  A --> B\n```',
        ...sections.slice(40), '## Closing notes', '## Last section', '[^note]: Note contents.'
      ].join('\n\n')
    },
    sourceDocumentPath: path.join(exportDirectory, 'source.md'),
    outputFilePath: tableOfContentsPath,
    target: 'html',
    mermaidRuntimeSrc: '',
    mermaidRuntimeDirectory: path.resolve('webview/dist/mermaid'),
    embeddedKatexStylesPath: path.resolve('webview/dist/katex/katex-embedded.css'),
    baseHref: pathToFileURL(`${exportDirectory}${path.sep}`).href,
    title: 'Table of contents navigation',
    includeTableOfContents: true
  });
  const runtimeStart = tableOfContentsRendered.htmlDocument.indexOf('<script data-meo-export-contents-runtime>');
  assert.ok(runtimeStart > 0);
  const beforeContentsRuntime = tableOfContentsRendered.htmlDocument.slice(0, runtimeStart);
  const initialReadingLayout = () => page.evaluate(() => {
    const article = document.querySelector('main')!.getBoundingClientRect();
    const heading = document.querySelector('main h1')!.getBoundingClientRect();
    const directory = document.querySelector('.meo-export-toc')!;
    return {
      articleCenter: (article.left + article.right) / 2,
      headingTop: heading.top,
      viewport: document.documentElement.clientWidth,
      directoryPosition: getComputedStyle(directory).position,
      directoryDisplay: getComputedStyle(directory).display
    };
  });
  await page.setViewport({ width: 1500, height: 720 });
  await page.setContent(beforeContentsRuntime);
  const initialWide = await initialReadingLayout();
  assert.equal(initialWide.directoryPosition, 'fixed', 'the first paint puts the directory beside the article before its script arrives');
  assert.ok(Math.abs(initialWide.articleCenter - initialWide.viewport / 2) <= 1);
  assert.ok(initialWide.headingTop < 100, 'the article heading starts in the first viewport');
  await page.setViewport({ width: 414, height: 740 });
  await page.setContent(beforeContentsRuntime);
  const initialCompact = await initialReadingLayout();
  assert.equal(initialCompact.directoryDisplay, 'none', 'on a narrow screen the directory starts collapsed');
  assert.ok(initialCompact.headingTop < 130, 'the narrow article heading starts in the first viewport');
  await fs.promises.writeFile(tableOfContentsPath, tableOfContentsRendered.htmlDocument, 'utf8');
  await fs.promises.rename(tableOfContentsPath, recipientPath);
  assert.deepEqual(await fs.promises.readdir(recipientDirectory), [path.basename(recipientPath)]);
  const recipientUrl = pathToFileURL(recipientPath).href;
  const blocked: string[] = [];
  await page.setRequestInterception(true);
  page.on('request', request => {
    if (request.url() === recipientUrl || /^(?:data|blob):/.test(request.url())) void request.continue();
    else { blocked.push(request.url()); void request.abort(); }
  });
  await page.setViewport({ width: 1500, height: 720 });
  await page.goto(recipientUrl);
  await page.waitForSelector('.meo-export-mermaid.is-rendered svg');
  assert.ok(await page.$eval('img[alt="Local diagram"]', img => (img as HTMLImageElement).naturalWidth));
  assert.ok(await page.$('.meo-export-math-display .katex-html'));
  assert.deepEqual(blocked, [], 'the recipient needs only the exported HTML');

  const toggle = '.meo-export-contents-toggle';
  const toc = '.meo-export-toc';
  const contentsScrollport = `${toc} > .meo-export-toc-list`;
  const grip = '.meo-export-contents-resizer';
  const scrollTop = '.meo-export-scroll-top';
  const contentsPosition = (readingPage: Page, y = 0) => readingPage.evaluate(async top => {
    window.scrollTo({ top, behavior: 'instant' });
    await new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
    const first = document.querySelector('.meo-export-contents-resizer')!.nextElementSibling!;
    const range = document.createRange();
    range.selectNodeContents(first);
    const line = range.getClientRects()[0]!;
    const button = document.querySelector('.meo-export-contents-toggle')!.getBoundingClientRect();
    const list = document.querySelector('.meo-export-toc > .meo-export-toc-list')!.getBoundingClientRect();
    return { y: window.scrollY, line: line.top + line.height / 2, button: button.top, list: list.top, bottom: list.bottom };
  }, y);
  const assertFirstLine = async (readingPage: Page) => {
    const start = await contentsPosition(readingPage);
    assert.ok(Math.abs(start.button + 12 - start.line) <= 1, `directory toggle aligns with the first line: ${JSON.stringify(start)}`);
    assert.equal(start.list - start.button, 37, 'the list follows the toggle with its original spacing');
    return start;
  };
  const assertScrollTopPosition = async (readingPage: Page) => {
    const position = await readingPage.$eval(scrollTop, button => {
      const bounds = button.getBoundingClientRect();
      const icon = button.querySelector('svg')!.getBoundingClientRect();
      return {
        right: document.documentElement.clientWidth - bounds.right,
        size: [bounds.width, bounds.height],
        icon: [icon.width, icon.height],
        bottom: window.innerHeight - bounds.bottom
      };
    });
    assert.deepEqual(position, { right: 16, bottom: 18, size: [40, 40], icon: [20, 20] },
      'the back-to-top button stays at the viewport edge independently of the article and directory widths');
  };
  const targetLink = `.meo-export-toc-link[href="#${encodeURIComponent('目标标题')}"]`;
  const readingLayout = () => page.evaluate(() => {
    const article = document.getElementById('meo-export-root')!.getBoundingClientRect();
    const resizer = document.querySelector('.meo-export-contents-resizer')!.getBoundingClientRect();
    return { left: article.left, width: article.width, right: article.right,
      viewport: document.documentElement.clientWidth, resizerRight: resizer.right };
  });
  const wideLayout = await readingLayout();
  assert.ok(wideLayout.left > wideLayout.resizerRight, 'the wide fixture has room for the directory in the left gutter');
  assert.ok(Math.abs(wideLayout.left + wideLayout.right - wideLayout.viewport) <= 1,
    `the open directory keeps the document centered across the viewport: ${JSON.stringify(wideLayout)}`);
  const assertCurrent = async (selector: string) => {
    await page.waitForSelector(`${selector}[aria-current="location"]`);
    assert.equal(await page.$$eval('[aria-current="location"]', nodes => nodes.length), 1);
  };
  assert.equal(await page.$eval(toggle, node => node.getAttribute('aria-label')), '收起目录');
  assert.equal(await page.$eval(toc, node => getComputedStyle(node).position), 'fixed');
  assert.equal(await page.$eval('.meo-export-toc-title', node => getComputedStyle(node).display), 'none');
  assert.deepEqual(await page.$eval(toggle, node => {
    const button = node.getBoundingClientRect();
    const icon = node.querySelector('.meo-export-contents-close-icon')!.getBoundingClientRect();
    const hiddenIcon = node.querySelector('.meo-export-contents-open-icon')!.getBoundingClientRect();
    return [button.width, button.height, icon.width, icon.height, hiddenIcon.width];
  }), [24, 24, 24, 24, 0]);
  const collapseStroke = await page.$eval(`${toggle} .meo-export-contents-close-icon path`, path => getComputedStyle(path).strokeWidth);
  const start = await assertFirstLine(page);
  const travel = start.button - 15;
  assert.ok(travel > 20);
  for (const y of [Math.floor(travel / 2), Math.ceil(travel), 480, Math.floor(travel / 3), 0]) {
    const position = await contentsPosition(page, y);
    assert.equal(position.y, y);
    assert.ok(Math.abs(position.button - Math.max(15, start.button - y)) <= 1,
      `directory moves with the article until pinned, in both directions: ${JSON.stringify(position)}`);
    assert.equal(position.list - position.button, 37);
    assert.equal(position.bottom, 720, 'the long directory uses the remaining viewport');
  }
  await page.click(toggle);
  assert.equal(await page.$eval(toggle, node => node.getBoundingClientRect().top), start.button);
  await page.click(toggle);
  await assertFirstLine(page);
  await page.mouse.move(900, 200);
  await checkContentsContrast(page, 'light');
  const divider = () => page.$eval(toc, node => {
    const line = getComputedStyle(node, '::after');
    return [line.backgroundColor, line.width];
  });
  const idleDivider = await divider();
  assert.equal(idleDivider[1], '1px');
  assert.notEqual(idleDivider[0], 'rgb(49, 109, 202)');
  const resizeOpacity = () => Promise.all([
    page.$eval(grip, node => getComputedStyle(node).opacity),
    page.$eval(toc, node => getComputedStyle(node, '::after').opacity)
  ]);
  const scrollbarThumb = () => page.$eval(contentsScrollport, node => getComputedStyle(node, '::-webkit-scrollbar-thumb').backgroundColor);
  assert.deepEqual(await resizeOpacity(), ['0', '0'], 'hovering the article hides the grip and divider');
  assert.equal(await scrollbarThumb(), 'rgba(0, 0, 0, 0)');
  await page.hover(toggle);
  assert.deepEqual(await resizeOpacity(), ['1', '1'], 'the close button is also inside the open directory');
  await page.mouse.move(90, 200);
  assert.deepEqual(await resizeOpacity(), ['1', '1'], 'hovering the directory reveals the grip and divider together');
  assert.deepEqual(await divider(), idleDivider, 'the divider stays subdued over the directory rows');
  assert.notEqual(await scrollbarThumb(), 'rgba(0, 0, 0, 0)');
  assert.equal(await page.$eval(contentsScrollport, node => getComputedStyle(node, '::-webkit-scrollbar').width), '5px');
  assert.equal(await page.$eval(contentsScrollport, node => getComputedStyle(node, '::-webkit-scrollbar-button').display), 'none');
  await page.mouse.move(900, 200);
  assert.equal(await scrollbarThumb(), 'rgba(0, 0, 0, 0)');
  const beforeWidth = await page.$eval(toc, node => node.getBoundingClientRect().width);
  const scrollportRight = await page.$eval(contentsScrollport, node => node.getBoundingClientRect().right);
  const handle = (await page.$(grip))!;
  const box = (await handle.boundingBox())!;
  const gripX = box.x + box.width / 2;
  const gripY = box.y + box.height / 2;
  assert.ok(Math.abs(gripY - 360) < 1 && box.height < 48, 'the grip is a small target at the middle of the directory edge');
  assert.ok(box.x >= scrollportRight, 'the entire resize target is outside the directory scrollbar');
  // Drag along the old full-height hitbox, away from the actual grip.
  await page.mouse.move(scrollportRight - 2, gripY - 65);
  assert.deepEqual(await divider(), idleDivider, 'hovering the edge away from the grip keeps the divider subdued');
  await page.mouse.down();
  await page.mouse.move(gripX + 60, gripY - 65, { steps: 4 });
  await page.mouse.up();
  assert.equal(await page.$eval(toc, node => node.getBoundingClientRect().width), beforeWidth);
  assert.deepEqual(await resizeOpacity(), ['0', '0'], 'leaving the directory hides the grip and divider');
  await page.click(targetLink);
  await assertCurrent(targetLink);
  assert.equal(page.url(), `${recipientUrl}#${encodeURIComponent('目标标题')}`);
  await page.waitForSelector(scrollTop, { visible: true });
  await assertScrollTopPosition(page);
  const targetTop = () => page.$eval('#目标标题', node => node.getBoundingClientRect().top);
  const beforeResizeTop = await targetTop();
  await page.mouse.move(scrollportRight - 2, gripY);
  assert.deepEqual(await divider(), idleDivider, 'hovering the scrollbar beside the grip keeps the divider subdued');
  await page.mouse.move(gripX, gripY, { steps: 4 });
  assert.deepEqual(await divider(), ['rgb(49, 109, 202)', '4px']);
  await page.mouse.down();
  await page.mouse.move(gripX + 110, gripY - 60, { steps: 5 });
  assert.deepEqual(await divider(), ['rgb(49, 109, 202)', '4px']);
  await page.mouse.up();
  await page.waitForFunction((selector, width) => document.querySelector(selector)!.getBoundingClientRect().width > width, {}, toc, beforeWidth + 100);
  assert.ok(Math.abs(await targetTop() - beforeResizeTop) <= 2, 'resizing keeps the reading position');
  const pushedLayout = await readingLayout();
  assert.equal(pushedLayout.width, wideLayout.width, 'the column retains its preset width when the sidebar and article both fit');
  assert.ok(pushedLayout.resizerRight > wideLayout.left && Math.abs(pushedLayout.left - pushedLayout.resizerRight) <= 1,
    `the wider directory pushes the article just far enough: ${JSON.stringify(pushedLayout)}`);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), pushedLayout.viewport, 'wide content fits the reading column');
  await assertScrollTopPosition(page);
  await page.focus(grip);
  await page.keyboard.press('Home');
  assert.equal(await page.$eval(grip, node => node.getAttribute('aria-valuenow')), '192');
  assert.deepEqual(await resizeOpacity(), ['1', '1'], 'keyboard focus reveals the resize controls');
  await page.click(toggle);
  await page.waitForSelector(toc, { hidden: true });
  await page.hover(toggle);
  assert.equal(await page.$eval(grip, node => getComputedStyle(node).display), 'none', 'hovering the collapsed directory toggle cannot show the grip');
  assert.deepEqual(await resizeOpacity(), ['0', '0']);
  assert.equal(await page.$eval(toggle, node => node.getAttribute('aria-expanded')), 'false');
  assert.equal(await page.$eval(toggle, node => node.getAttribute('aria-label')), '展开目录');
  assert.equal(await page.$eval(`${toggle} .meo-export-contents-open-icon`, node => node.getBoundingClientRect().width), 24);
  assert.equal(await page.$eval(`${toggle} .meo-export-contents-open-icon path`, path => getComputedStyle(path).strokeWidth),
    collapseStroke, 'both directory toggle states use the same stroke width');
  assert.equal(await page.$eval(`${toggle} .meo-export-contents-close-icon`, node => node.getBoundingClientRect().width), 0);
  const closedLayout = await readingLayout();
  assert.equal(closedLayout.width, wideLayout.width);
  assert.ok(Math.abs(closedLayout.left + closedLayout.right - closedLayout.viewport) <= 1, 'closing the directory restores page centering');
  await assertScrollTopPosition(page);
  await page.click(toggle);
  assert.deepEqual(await resizeOpacity(), ['1', '1'], 'reopening the directory restores resize controls while hovered');
  await assertCurrent(targetLink);
  await page.evaluate(() => document.querySelector('#section-45')!.scrollIntoView());
  await assertCurrent('.meo-export-toc-link[href="#section-45"]');
  assert.equal(page.url(), `${recipientUrl}#${encodeURIComponent('目标标题')}`, 'reading does not write browser history');
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  await assertCurrent('.meo-export-toc-link[href="#last-section"]');
  assert.ok(await page.$eval('.meo-export-toc-link[aria-current]', node => {
    const item = node.getBoundingClientRect();
    const scrollport = node.closest('nav')!.querySelector(':scope > .meo-export-toc-list')!.getBoundingClientRect();
    return item.top >= scrollport.top && item.bottom <= scrollport.bottom + 1;
  }), 'the new active item is revealed in the directory scrollport');
  await page.click('.meo-export-toc-link[href="#closing-notes"]');
  await assertCurrent('.meo-export-toc-link[href="#closing-notes"]');
  await page.waitForSelector(scrollTop, { visible: true });
  assert.equal(await page.$eval(scrollTop, node => node.getAttribute('aria-label')), '回到顶部');
  const readingUrl = page.url();
  await page.click(scrollTop);
  await page.waitForSelector(scrollTop, { hidden: true });
  assert.equal(await page.evaluate(() => window.scrollY), 0);
  assert.equal(page.url(), readingUrl, 'returning to the top preserves the URL');
  await assertCurrent('.meo-export-toc-link[href="#intro"]');
  await assertFirstLine(page);

  await page.setViewport({ width: 1200, height: 720 });
  await page.focus(grip);
  await page.keyboard.press('End');
  const constrainedLayout = await readingLayout();
  assert.ok(constrainedLayout.width < wideLayout.width, 'the column narrows when the full article and directory cannot both fit');
  assert.ok(Math.abs(constrainedLayout.left - constrainedLayout.resizerRight) <= 1
    && Math.abs(constrainedLayout.right - constrainedLayout.viewport) <= 1,
    `the constrained article fits beside the directory without overflow: ${JSON.stringify(constrainedLayout)}`);

  await page.setViewport({ width: 414, height: 740 });
  await page.waitForSelector(toc, { hidden: true });
  const compactLayout = await readingLayout();
  assert.equal(await page.$eval(toggle, node => node.getBoundingClientRect().top), 15, 'the compact toggle keeps its own header');
  await page.click(toggle);
  await page.waitForSelector(toc, { visible: true });
  const overlayLayout = await readingLayout();
  assert.deepEqual([overlayLayout.left, overlayLayout.width], [compactLayout.left, compactLayout.width],
    'the narrow directory overlays the reading area without moving it');
  assert.equal(await page.$eval(toc, node => getComputedStyle(node).borderRightWidth), '0px');
  assert.equal(await page.$eval(toc, node => getComputedStyle(node, '::after').display), 'none');
  assert.notEqual(await page.$eval(toc, node => getComputedStyle(node).boxShadow), 'none');
  await page.mouse.click(360, 190);
  await page.waitForSelector(toc, { hidden: true });
  await page.click(toggle);
  await page.click('.meo-export-toc-link[href="#section-2"]');
  await page.waitForSelector(toc, { hidden: true });
  assert.equal(page.url(), `${recipientUrl}#section-2`);
  await assertCurrent('.meo-export-toc-link[href="#section-2"]');
  await page.click(toggle);
  await page.keyboard.press('Escape');
  await page.waitForSelector(toc, { hidden: true });
  await page.waitForSelector(scrollTop, { visible: true });
  await assertScrollTopPosition(page);
  await page.emulateMediaType('print');
  assert.equal(await page.$eval(toc, node => getComputedStyle(node).position), 'static');
  assert.equal(await page.$eval(toggle, node => getComputedStyle(node).display), 'none');
  assert.equal(await page.$eval(scrollTop, node => getComputedStyle(node).display), 'none');
  assert.notEqual(await page.$eval('.meo-export-toc-title', node => getComputedStyle(node).display), 'none');

  const staticPage = await browser.newPage();
  await staticPage.setJavaScriptEnabled(false);
  await staticPage.goto(recipientUrl);
  assert.equal(await staticPage.$eval(toc, node => getComputedStyle(node).position), 'static');
  assert.equal(await staticPage.$(toggle), null);
  assert.equal(await staticPage.$eval(scrollTop, node => getComputedStyle(node).display), 'none');
  for (const [selector, id] of [
    [targetLink, '目标标题'], [`a:not(.meo-export-toc-link)[href="#${encodeURIComponent('目标标题')}"]`, '目标标题'],
    ['a#fnref-1', 'fn-1'], ['.footnote-backref', 'fnref-1']
  ] as const) {
    await staticPage.goto(recipientUrl);
    await Promise.all([staticPage.waitForNavigation(), staticPage.click(selector)]);
    assert.equal(staticPage.url(), `${recipientUrl}#${encodeURIComponent(id)}`);
  }
  await staticPage.close();

  for (const includeTableOfContents of [false, true]) {
    const scrollbarPage = await browser.newPage();
    await scrollbarPage.setViewport({ width: 1000, height: 640 });
    const reading = await exportRuntime.renderExportHtmlDocument({
      readingSnapshot: {
        ...lightRenderedSnapshot,
        preset: 'whitey',
        text: ['# Intro', ...sections.slice(0, 4)].join('\n\n'),
        environment: { ...lightRenderedSnapshot.environment, previewSourceColoring: false }
      },
      sourceDocumentPath: path.join(exportDirectory, 'reading.md'),
      outputFilePath: path.join(exportDirectory, 'reading.html'),
      target: 'html',
      mermaidRuntimeSrc: '',
      baseHref: pathToFileURL(`${exportDirectory}${path.sep}`).href,
      title: 'Native document scrollbar',
      includeTableOfContents
    });
    await scrollbarPage.setContent(reading.htmlDocument);
    await assertNativeDocumentScrollbar(scrollbarPage);
    assert.equal(Boolean(await scrollbarPage.$(toc)), includeTableOfContents);
    if (includeTableOfContents) await assertFirstLine(scrollbarPage);
    assert.equal(await scrollbarPage.$eval(scrollTop, node => getComputedStyle(node).display), 'none');
    await scrollbarPage.mouse.move(650, 300);
    await scrollbarPage.mouse.wheel({ deltaY: 360 });
    await scrollbarPage.waitForFunction(() => document.scrollingElement === document.documentElement && window.scrollY > 0);
    await scrollbarPage.waitForSelector(scrollTop, { visible: true });
    assert.equal(await scrollbarPage.$eval(scrollTop, node => node.getAttribute('aria-label')), 'Back to top');
    await assertScrollTopPosition(scrollbarPage);
    await scrollbarPage.focus(scrollTop);
    await scrollbarPage.keyboard.press('Enter');
    await scrollbarPage.waitForSelector(scrollTop, { hidden: true });
    assert.deepEqual(await scrollbarPage.evaluate(() => [window.scrollY, document.activeElement?.id]), [0, 'meo-export-root']);
    await scrollbarPage.close();
  }

  const dark = await exportRuntime.renderExportHtmlDocument({
    readingSnapshot: {
      ...lightRenderedSnapshot,
      appearance: 'dark',
      text: 'Opening paragraph before the first heading.\n\n# Intro\n\n## Setup\n\n### Details\n\n## Reference',
      environment: { ...lightRenderedSnapshot.environment, previewSourceColoring: false }
    },
    sourceDocumentPath: path.join(exportDirectory, 'dark.md'),
    outputFilePath: path.join(exportDirectory, 'dark.html'),
    target: 'html',
    mermaidRuntimeSrc: '',
    baseHref: pathToFileURL(`${exportDirectory}${path.sep}`).href,
    title: 'Dark directory',
    includeTableOfContents: true
  });
  const darkPage = await browser.newPage();
  await darkPage.setViewport({ width: 728, height: 720 });
  await darkPage.setContent(dark.htmlDocument);
  await darkPage.waitForSelector(toc, { visible: true });
  const paragraphStart = await assertFirstLine(darkPage);
  await darkPage.addStyleTag({ content: '#meo-export-root { padding-top: 96px; }' });
  assert.ok((await assertFirstLine(darkPage)).button > paragraphStart.button, 'layout changes realign the short directory');
  assert.equal(await darkPage.$eval(toggle, node => node.getAttribute('aria-label')), 'Hide contents');
  await checkContentsContrast(darkPage, 'dark');
  await darkPage.setViewport({ width: 414, height: 720 });
  await darkPage.waitForSelector(toc, { hidden: true });
  await darkPage.click(toggle);
  await checkContentsContrast(darkPage, 'dark');
  assert.ok(await darkPage.$eval(toc, node => {
    const style = getComputedStyle(node);
    return style.backgroundColor !== getComputedStyle(document.body).backgroundColor && style.boxShadow !== 'none';
  }), 'the dark overlay has a raised surface and a shadow');
  await darkPage.close();

  console.log('Export theme fidelity checks passed');
} finally {
  await browser.close();
  await fs.promises.rm(tableOfContentsTempDir, { recursive: true, force: false });
}
