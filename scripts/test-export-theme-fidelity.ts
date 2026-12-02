import lightPlus from '@shikijs/themes/light-plus';
import assert from 'node:assert/strict';
import { codeToTokens } from 'shiki';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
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
const frontmatterColors = {
  key: '#9a6700',
  value: '#24292f',
  pillBackground: '#d0d7de'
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
    const color = (selector: string, property: 'color' | 'backgroundColor' = 'color') => {
      const element = document.querySelector<HTMLElement>(selector);
      return element ? getComputedStyle(element)[property] : `missing:${selector}`;
    };
    return {
      lines,
      frontmatter: {
        key: color('.meo-export-frontmatter-key'),
        value: color('.meo-export-frontmatter-value'),
        pillBackground: color('.meo-export-frontmatter-pill', 'backgroundColor'),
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

  const expectedFrontmatter = {
    key: toRgb(frontmatterColors.key),
    value: toRgb(frontmatterColors.value),
    pillBackground: toRgb(frontmatterColors.pillBackground),
    containerPaddingLeft: '0px',
    rowBorderTopWidth: '1px',
    keyBorderRightWidth: '1px',
    keyColumnWidth: 124
  };
  if (mismatches.length > 0 || JSON.stringify(actual.frontmatter) !== JSON.stringify(expectedFrontmatter)) {
    throw new Error(`Light export theme differs from its code and reading palette: ${JSON.stringify({
      mismatchCount: mismatches.length,
      firstMismatches: mismatches.slice(0, 12),
      expectedFrontmatter,
      actualFrontmatter: actual.frontmatter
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
  await page.setViewport({ width: 1200, height: 720 });
  await page.goto(recipientUrl);
  await page.waitForSelector('.meo-export-mermaid.is-rendered svg');
  assert.ok(await page.$eval('img[alt="Local diagram"]', img => (img as HTMLImageElement).naturalWidth));
  assert.ok(await page.$('.meo-export-math-display .katex-html'));
  assert.deepEqual(blocked, [], 'the recipient needs only the exported HTML');

  const toggle = '.meo-export-contents-toggle';
  const toc = '.meo-export-toc';
  const grip = '.meo-export-contents-resizer';
  const targetLink = `.meo-export-toc-link[href="#${encodeURIComponent('目标标题')}"]`;
  const assertCurrent = async (selector: string) => {
    await page.waitForSelector(`${selector}[aria-current="location"]`);
    assert.equal(await page.$$eval('[aria-current="location"]', nodes => nodes.length), 1);
  };
  assert.equal(await page.$eval(toggle, node => node.textContent), '收起目录');
  assert.equal(await page.$eval(toc, node => getComputedStyle(node).position), 'fixed');
  const beforeWidth = await page.$eval(toc, node => node.getBoundingClientRect().width);
  await page.click(targetLink);
  await assertCurrent(targetLink);
  assert.equal(page.url(), `${recipientUrl}#${encodeURIComponent('目标标题')}`);
  const targetTop = () => page.$eval('#目标标题', node => node.getBoundingClientRect().top);
  const beforeResizeTop = await targetTop();
  const handle = await page.$(grip);
  const box = (await handle?.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, 250);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 + 110, 250, { steps: 5 });
  await page.mouse.up();
  await page.waitForFunction((selector, width) => document.querySelector(selector)!.getBoundingClientRect().width > width, {}, toc, beforeWidth + 100);
  assert.ok(Math.abs(await targetTop() - beforeResizeTop) <= 2, 'resizing keeps the reading position');
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 1200, 'wide content fits the reading column');
  await page.focus(grip);
  await page.keyboard.press('Home');
  assert.equal(await page.$eval(grip, node => node.getAttribute('aria-valuenow')), '192');
  await page.click(toggle);
  await page.waitForSelector(toc, { hidden: true });
  assert.equal(await page.$eval(toggle, node => node.getAttribute('aria-expanded')), 'false');
  await page.click(toggle);
  await assertCurrent(targetLink);
  await page.evaluate(() => document.querySelector('#section-45')!.scrollIntoView());
  await assertCurrent('.meo-export-toc-link[href="#section-45"]');
  assert.equal(page.url(), `${recipientUrl}#${encodeURIComponent('目标标题')}`, 'reading does not write browser history');
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  await assertCurrent('.meo-export-toc-link[href="#last-section"]');
  await page.click('.meo-export-toc-link[href="#closing-notes"]');
  await assertCurrent('.meo-export-toc-link[href="#closing-notes"]');

  await page.setViewport({ width: 414, height: 740 });
  await page.waitForSelector(toc, { hidden: true });
  const mainWidth = () => page.$eval('.meo-export-doc', node => node.getBoundingClientRect().width);
  const compactWidth = await mainWidth();
  await page.click(toggle);
  await page.waitForSelector(toc, { visible: true });
  assert.equal(await mainWidth(), compactWidth, 'the narrow directory overlays the reading area');
  await page.click('.meo-export-toc-link[href="#section-2"]');
  await page.waitForSelector(toc, { hidden: true });
  assert.equal(page.url(), `${recipientUrl}#section-2`);
  await assertCurrent('.meo-export-toc-link[href="#section-2"]');
  await page.click(toggle);
  await page.keyboard.press('Escape');
  await page.waitForSelector(toc, { hidden: true });
  await page.emulateMediaType('print');
  assert.equal(await page.$eval(toc, node => getComputedStyle(node).position), 'static');
  assert.equal(await page.$eval(toggle, node => getComputedStyle(node).display), 'none');

  const staticPage = await browser.newPage();
  await staticPage.setJavaScriptEnabled(false);
  await staticPage.goto(recipientUrl);
  assert.equal(await staticPage.$eval(toc, node => getComputedStyle(node).position), 'static');
  assert.equal(await staticPage.$(toggle), null);
  for (const [selector, id] of [
    [targetLink, '目标标题'], [`a:not(.meo-export-toc-link)[href="#${encodeURIComponent('目标标题')}"]`, '目标标题'],
    ['a#fnref-1', 'fn-1'], ['.footnote-backref', 'fnref-1']
  ] as const) {
    await staticPage.goto(recipientUrl);
    await Promise.all([staticPage.waitForNavigation(), staticPage.click(selector)]);
    assert.equal(staticPage.url(), `${recipientUrl}#${encodeURIComponent(id)}`);
  }
  await staticPage.close();

  console.log('Export theme fidelity checks passed');
} finally {
  await browser.close();
  await fs.promises.rm(tableOfContentsTempDir, { recursive: true, force: false });
}
