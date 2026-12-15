import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import type { Page } from 'puppeteer-core';
import { darkBuiltInVisuals } from '../src/shared/builtInVisualBaseline';
import { launchTestBrowser } from './browser-test-helpers';
import { checkSearchPanelEntry } from './search-panel-entry-checks';

const repoRoot = path.resolve(import.meta.dir, '..');
const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'meo-webview-search-'));

async function checkReplacementReview(page: Page): Promise<void> {
  const button = '.find-review-replacements';
  const dialog = '.replace-review-dialog';
  const viewport = `${dialog} .replace-review-viewport`;
  const row = (index: number) => `${dialog} li[data-match-index="${index}"]`;
  const checkbox = (index: number) => `${row(index)} input`;
  const rowBackground = (index: number) => page.$eval(row(index), node => getComputedStyle(node).backgroundColor);
  const clearAll = `${dialog} .replace-review-clear-all`;
  const selectAll = `${dialog} .replace-review-select-all`;
  const apply = `${dialog} .settings-primary`;
  await page.click('button[data-mode="source"]');
  await page.waitForFunction(() => document.querySelector('.cm-editor.meo-mode-source')
    && !document.querySelector<HTMLElement>('.editor-host')!.inert);
  await page.evaluate(() => {
    const view = (window as any).__viewportTestView();
    view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: 'First needle\n\nSecond needle.\n' }, selection: { anchor: 0 } });
    if (!document.querySelector('.find-panel.is-visible')) document.querySelector<HTMLButtonElement>('[data-action="find"]')!.click();
    for (const [selector, text] of [['.find-row:first-child input', 'needle'], ['.find-replace-row input', 'thread']]) {
      const input = document.querySelector<HTMLInputElement>(selector!)!;
      input.value = text!;
      input.dispatchEvent(new Event('input', { bubbles: true }));
    }
  });
  const read = () => page.evaluate(() => (window as any).__viewportTestText() as string);
  const undo = async (text: string) => {
    await page.focus('.cm-content');
    await page.keyboard.down('Control');
    try { await page.keyboard.press('KeyZ'); } finally { await page.keyboard.up('Control'); }
    await page.waitForFunction(text => (window as any).__viewportTestText() === text, {}, text);
  };
  const original = await read();
  await page.click(button);
  await page.waitForSelector(`${dialog}[open]`);
  assert.equal(await read(), original);
  assert.equal(await page.$eval(`${dialog} h2`, node => node.textContent), '审阅替换');
  assert.equal(await page.$eval(`${dialog} .replace-review-text`, node => node.textContent), 'First needle');
  assert.equal(await page.$eval(`${dialog} mark.meo-search-match`, node => node.textContent), 'needle');
  assert.equal(await page.$eval(`${dialog} .replace-review-text`, node => {
    const editorMatch = document.querySelector('.cm-editor .meo-search-match:not(.meo-search-match-active)')!;
    const mark = node.querySelector('mark')!;
    const actual = getComputedStyle(mark).backgroundColor;
    return actual !== 'rgba(0, 0, 0, 0)' && actual === getComputedStyle(editorMatch).backgroundColor;
  }), true);
  assert.equal(await page.$eval(`${dialog} .replace-review-text > span`, node => node.scrollWidth <= node.clientWidth), true);
  assert.equal(await page.$eval(viewport, node => node.scrollHeight === node.clientHeight), true);
  const firstRowBackground = await rowBackground(0);
  const secondRowBackground = await rowBackground(1);
  assert.notEqual(firstRowBackground, secondRowBackground);
  assert.equal(await page.$eval(selectAll, node => node.textContent), '全选');
  assert.equal(await page.$eval(clearAll, node => node.textContent), '全部取消');
  if (process.env.MEO_TEST_SCREENSHOTS) {
    fs.mkdirSync(process.env.MEO_TEST_SCREENSHOTS, { recursive: true });
    await page.screenshot({ path: path.join(process.env.MEO_TEST_SCREENSHOTS, 'replacement-review.png') });
  }
  await page.keyboard.press('Escape');
  assert.equal(await page.$(dialog), null);
  assert.equal(await read(), original);
  await page.click(button);
  await page.click(`${dialog} li:nth-child(2) input`);
  await page.click(`${dialog} .settings-primary`);
  const first = original.indexOf('needle');
  assert.equal(await read(), original.slice(0, first) + 'thread' + original.slice(first + 'needle'.length));
  await undo(original);
  await page.click(button);
  await page.evaluate(() => (window as any).__viewportTestView().dispatch({ changes: { from: 0, insert: 'Changed ' } }));
  await page.click(`${dialog} .settings-primary`);
  assert.equal(await read(), 'Changed ' + original, 'stale offsets must not apply');
  assert.match(await page.$eval('.find-status', node => node.textContent ?? ''), /文档已更改/);

  const long = 'needle\n\n'.repeat(75) + 'ordinary prose with a longer reading line\n\n'.repeat(4_200);
  await page.evaluate(text => {
    const view = (window as any).__viewportTestView();
    view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: text }, selection: { anchor: 0 } });
  }, long);
  await page.waitForFunction(() => (window as any).__viewportTestLargeBudget());
  await page.click(button);
  assert.ok((await page.$$(`${dialog} li`)).length < 25, 'mount only the visible rows and their overscan');
  assert.equal(await page.$(checkbox(74)), null);
  assert.equal(await page.$eval(viewport, node => node.clientHeight > innerHeight * 0.48), true);
  await page.click(clearAll);
  assert.equal(await page.$eval(apply, node => (node as HTMLButtonElement).disabled), true);
  await page.hover(viewport);
  await page.mouse.wheel({ deltaY: 10_000 });
  await page.waitForFunction(selector => {
    const list = document.querySelector(selector)!;
    return list.scrollHeight - list.clientHeight - list.scrollTop <= 1 && !!list.querySelector('[data-match-index="74"]');
  }, {}, viewport);
  assert.ok((await page.$$(`${dialog} li`)).length < 25, 'scrolling to the end keeps the list bounded');
  assert.equal(await rowBackground(73), secondRowBackground, 'even results keep the stripe after scrolling');
  assert.equal(await rowBackground(74), firstRowBackground, 'odd results keep the base surface after scrolling');
  assert.equal(await page.$eval(checkbox(74), node => (node as HTMLInputElement).checked), false);
  await page.click(selectAll);
  assert.equal(await page.$eval(checkbox(74), node => (node as HTMLInputElement).checked), true);
  await page.click(clearAll);
  await page.click(checkbox(74));
  await page.keyboard.press('Home');
  assert.equal(await page.$eval(checkbox(0), node => document.activeElement === node && !(node as HTMLInputElement).checked), true);
  await page.keyboard.press('Space');
  assert.equal(await page.$eval(`${dialog} [role="status"]`, node => node.textContent), '已选 2 项，共 75 项');
  await page.click(apply);
  assert.equal(await read() === 'thread\n\n' + 'needle\n\n'.repeat(73) + 'thread\n\n' + long.slice('needle\n\n'.length * 75), true);
  await undo(long);

  await page.setViewport({ width: 620, height: 460 });
  await page.evaluate(() => {
    document.querySelector<HTMLButtonElement>('[data-editor-appearance="light"]')!.click();
    window.dispatchEvent(new MessageEvent('message', { data: {
      type: 'uiLanguageChanged', uiLanguage: 'en', uiLanguagePreference: 'en', automaticUiLanguage: 'en'
    } }));
  });
  await page.click(button);
  assert.equal(await page.$eval(`${dialog} h2`, node => node.textContent), 'Review replacements');
  assert.equal(await page.$eval(clearAll, node => node.textContent), 'Deselect all');
  assert.equal(await page.$eval(selectAll, node => node.textContent), 'Select all');
  assert.notEqual(await rowBackground(0), await rowBackground(1));
  assert.equal(await page.$eval(dialog, node => {
    const bounds = node.getBoundingClientRect();
    return bounds.left >= 0 && bounds.right <= innerWidth && bounds.top >= 0 && bounds.bottom <= innerHeight;
  }), true);
  if (process.env.MEO_TEST_SCREENSHOTS) {
    await page.screenshot({ path: path.join(process.env.MEO_TEST_SCREENSHOTS, 'replacement-review-light.png') });
  }
  await page.keyboard.press('Escape');
  await page.evaluate(() => {
    const view = (window as any).__viewportTestView();
    const context = 'W'.repeat(50);
    view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: `${context} needle ${context}\n\n`.repeat(75) } });
  });
  await page.click(button);
  await page.hover(`${dialog} [data-match-index="4"] .replace-review-text`);
  const excerpt = await page.waitForSelector(`${dialog} .meo-tooltip.is-visible`);
  assert.equal(await excerpt?.evaluate(node => node.textContent?.trim()), `${'W'.repeat(50)} needle ${'W'.repeat(50)}`);
  await page.keyboard.press('Escape');
}

async function main() {
  const build = await Bun.build({
    entrypoints: [path.join(repoRoot, 'scripts', 'test-webview-viewport-entry.ts')],
    outdir: tempDir,
    target: 'browser',
    format: 'iife',
    naming: 'bundle.js'
  });
  if (!build.success) throw new Error(build.logs.map(String).join('\n'));

  const browser = await launchTestBrowser();
  try {
    const page = await browser.newPage();
    await page.setViewport({ width: 900, height: 520 });
    await page.setContent(`<!doctype html><body><div id="app" class="editor-root">
      <div class="mode-toolbar meo-preload-toolbar" aria-hidden="true"></div>
      <div class="editor-wrapper meo-preload-editor-shell" aria-hidden="true"><div class="editor-host"></div></div>
    </div></body>`);
    await page.addStyleTag({ content: 'html,body,#app{height:100%;margin:0}#app{display:flex;flex-direction:column}' });
    await page.addStyleTag({ path: path.join(repoRoot, 'webview', 'src', 'styles.css') });
    await page.addScriptTag({ content: `
      window.__hostMessages = [];
      window.acquireVsCodeApi = () => ({
        postMessage(message) { window.__hostMessages.push(message); },
        getState() { return window.__webviewState; },
        setState(state) { window.__webviewState = state; }
      });
    ` });
    await page.addScriptTag({ path: path.join(tempDir, 'bundle.js') });

    const text = [
      'before needle',
      '',
      '| A | B |',
      '| --- | --- |',
      '| table-selected | value |',
      '| another needle | value |',
      '',
      ...Array.from({ length: 80 }, (_, index) => `line ${index + 1}`)
    ].join('\n');
    await page.evaluate(({ documentText, theme }) => {
      window.dispatchEvent(new MessageEvent('message', { data: {
        type: 'init', documentId: 'file:///search.md', text: documentText, version: 1,
        savedRevision: { version: 1, text: documentText }, diagnostics: [], mode: 'live', uiLanguage: 'zh-CN', sourceLineNumbers: 'on', previewAppearance: 'dark', previewFontFamily: '', previewSourceColoring: true, editorAppearance: 'dark',
        gitChangesGutter: false, gitDiffLineHighlights: false, gitDiffDetailsVisible: false,
        diffBaselineMode: 'current-edit', fixedBaselinePinned: false, fixedBaselineActive: false,
        contentMaxWidthEnabled: false,
        findOptions: { wholeWord: false, caseSensitive: false },
        outlinePosition: 'right', outlineVisible: false, outlineWidth: 260,
        vscodeTheme: null
      }}));
    }, { documentText: text, theme: darkBuiltInVisuals });
    await page.waitForSelector('.editor-host > .cm-editor');
    await new Promise((resolve) => setTimeout(resolve, 100));
    if (process.argv.includes('--selection-entry-only')) {
      await checkSearchPanelEntry(page);
      return;
    }
    const localizedFindChrome = await page.evaluate(() => ({
      panel: document.querySelector('.find-panel')?.getAttribute('aria-label'),
      find: document.querySelector<HTMLInputElement>('.find-input')?.placeholder,
      replace: document.querySelectorAll<HTMLInputElement>('.find-input')[1]?.placeholder,
      close: document.querySelector('.find-close-button')?.getAttribute('aria-label'),
      wholeWord: document.querySelector('.find-option-button')?.getAttribute('aria-label')
    }));

    for (const appearance of ['light', 'dark']) {
      await page.evaluate((value) => {
        document.querySelector<HTMLButtonElement>(`[data-editor-appearance="${value}"]`)!.click();
        document.querySelector<HTMLButtonElement>('[data-action="find"]')!.click();
      }, appearance);
      const aligned = await page.evaluate(() => {
        const [find, replace] = Array.from(document.querySelectorAll('.find-panel .find-input'), input => input.getBoundingClientRect());
        const arrows = ['.find-prev', '.find-next'].map(selector => document.querySelector(selector)!);
        return find.width > 0 && find.left === replace.left && find.right === replace.right &&
          arrows.every(button => button.getAttribute('aria-label') && button.querySelector('svg') && !button.textContent?.trim()) &&
          arrows[0].getAttribute('aria-label') !== arrows[1].getAttribute('aria-label');
      });
      if (!aligned) throw new Error(appearance + ' search fields must align and navigation arrows need distinct accessible names');
      for (const row of ['.find-row:first-child', '.find-replace-row']) {
        const inputSelector = '.find-panel ' + row + ' .find-input';
        const clearSelector = '.find-panel ' + row + ' .find-clear-button';
        await page.$eval(inputSelector, input => { (input as HTMLInputElement).value = ''; input.dispatchEvent(new Event('input', { bubbles: true })); });
        const empty = await page.$eval(clearSelector, button => getComputedStyle(button).display);
        if (empty !== 'none') throw new Error(`${appearance} ${row}: empty input exposes a clear button`);
        await page.type(inputSelector, 'needle');
        await page.mouse.move(10, 610);
        const normal = await page.$eval(clearSelector, button => {
          const style = getComputedStyle(button), input = button.parentElement!.querySelector('input')!;
          const box = button.getBoundingClientRect(), inputBox = input.getBoundingClientRect();
          return { display: style.display, color: style.color, background: style.backgroundColor,
            radius: getComputedStyle(input).borderRadius, inset: box.left >= inputBox.left && box.right <= inputBox.right && box.top > inputBox.top && box.bottom < inputBox.bottom,
            buttonBox: box.toJSON(), inputBox: inputBox.toJSON() };
        });
        await page.hover(clearSelector);
        const hovered = await page.$eval(clearSelector, button => ({ color: getComputedStyle(button).color, background: getComputedStyle(button).backgroundColor }));
        if (normal.display === 'none' || normal.radius !== '6px' || !normal.inset || normal.color === hovered.color
          || normal.background !== 'rgba(0, 0, 0, 0)' || hovered.background !== 'rgba(0, 0, 0, 0)') {
          throw new Error(`${appearance} ${row}: clear button visibility, hover or input geometry regressed: ${JSON.stringify({ normal, hovered })}`);
        }
        await page.click(clearSelector);
        const cleared = await page.$eval(clearSelector, button => ({ value: button.parentElement!.querySelector('input')!.value, display: getComputedStyle(button).display }));
        if (cleared.value !== '' || cleared.display !== 'none') throw new Error(`${appearance} ${row}: clearing did not hide the button`);
      }
      const closeSelector = '.find-close-button';
      const nextSelector = '.find-row:first-child > .format-button:last-child';
      const readToolbarButton = (selector: string) => page.$eval(selector, button => {
        const style = getComputedStyle(button);
        return { color: style.color, background: style.backgroundColor,
          stroke: getComputedStyle(button.querySelector('svg')!).strokeWidth };
      });
      await page.mouse.move(10, 610);
      const closeNormal = await readToolbarButton(closeSelector);
      const nextNormal = await readToolbarButton(nextSelector);
      await page.hover(closeSelector);
      const closeHover = await readToolbarButton(closeSelector);
      await page.hover(nextSelector);
      const nextHover = await readToolbarButton(nextSelector);
      if (JSON.stringify(closeNormal) !== JSON.stringify(nextNormal)
        || JSON.stringify(closeHover) !== JSON.stringify(nextHover)
        || closeNormal.background === closeHover.background) {
        throw new Error(`${appearance}: panel close must share toolbar button styling: ${JSON.stringify({ closeNormal, nextNormal, closeHover, nextHover })}`);
      }
      await page.click('.more-tools-wrapper > button');
      const popupLayout = await page.evaluate(() => {
        const find = document.querySelector<HTMLElement>('.find-panel')!;
        const menu = document.querySelector<HTMLElement>('.more-tools-panel')!;
        const findRect = find.getBoundingClientRect();
        const menuRect = menu.getBoundingClientRect();
        const left = Math.max(findRect.left, menuRect.left);
        const right = Math.min(findRect.right, menuRect.right);
        const top = Math.max(findRect.top, menuRect.top);
        const bottom = Math.min(findRect.bottom, menuRect.bottom);
        const hit = document.elementFromPoint((left + right) / 2, (top + bottom) / 2);
        return {
          radius: getComputedStyle(find).borderRadius,
          border: getComputedStyle(find).borderTopWidth,
          onRight: findRect.left > window.innerWidth / 2,
          fits: findRect.right <= window.innerWidth,
          overlap: right > left && bottom > top,
          menuOnTop: Boolean(hit && menu.contains(hit))
        };
      });
      if (popupLayout.radius !== '10px' || popupLayout.border !== '1px'
        || !popupLayout.onRight || !popupLayout.fits || !popupLayout.overlap || !popupLayout.menuOnTop) {
        throw new Error(`${appearance} search popup layout/stacking regressed: ${JSON.stringify(popupLayout)}`);
      }
      await page.click('.more-tools-wrapper > button');
      await page.click('.find-close-button');
    }

    for (const language of ['en', 'zh-CN']) {
      const titles = await page.evaluate((value) => {
        document.querySelector<HTMLButtonElement>(`[data-ui-language="${value}"]`)!.click();
        const button = document.querySelector<HTMLButtonElement>('[data-action="discard"]')!;
        const normal = button.dataset.tooltip!;
        button.click();
        const armed = button.dataset.tooltip!;
        // Clicking elsewhere cancels confirmation without discarding any content.
        document.body.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
        return { normal, armed };
      }, language);
      const warning = language === 'en' ? /unsaved changes/i : /未保存内容/;
      if (!warning.test(titles.normal) || !warning.test(titles.armed)) {
        throw new Error(`${language} reload tooltip omitted the unsaved-change warning: ${JSON.stringify(titles)}`);
      }
    }

    const tableSelectionText = await page.evaluate(async () => {
      const input = document.querySelector<HTMLTextAreaElement>('tbody textarea')!;
      input.focus();
      input.setSelectionRange(0, 'table-selected'.length);
      document.querySelector<HTMLButtonElement>('[data-action="find"]')!.click();
      await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
      return document.querySelector<HTMLInputElement>('.find-input')!.value;
    });
    await page.click('.find-close-button');

    await page.evaluate(() => {
      const find = document.querySelector<HTMLInputElement>('.find-input')!;
      document.querySelector<HTMLButtonElement>('[data-action="find"]')!.click();
      find.value = 'needle';
      find.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await page.waitForSelector('.meo-search-match');
    const localizedFindStatus = await page.$eval('.find-status', (element) => element.textContent);
    await page.click('[data-mode="preview"]');
    const previewRequestId = await page.evaluate(() => (
      (window as any).__hostMessages as Array<{ type?: string; requestId?: string }>
    ).findLast((message) => message.type === 'requestPreviewRender')?.requestId);
    const previewHtml = Array.from({ length: 90 }, (_, index) => (
      `<p data-source-line="${index + 1}">${index === 20 ? 'Preview selected phrase' : `Preview line ${index + 1}`}</p>`
    )).join('');
    await page.evaluate(({ requestId, html }) => {
      window.dispatchEvent(new MessageEvent('message', { data: {
        type: 'previewRenderResult', requestId, result: { ok: true, value: { hasMermaid: false,
        styles: { dark: 'html,body{margin:0}', light: 'html,body{margin:0}' }, html } }
      }}));
    }, { requestId: previewRequestId, html: previewHtml });
    await page.waitForFunction(() => Boolean(
      document.querySelector<HTMLIFrameElement>('.preview-frame')?.contentDocument?.querySelector('[data-source-line="21"]')
    ));
    await page.click('[data-mode="live"]');
    const liveHighlightCountAfterModeSwitch = await page.$$eval('.meo-search-match', (matches) => matches.length);

    await page.click('.find-close-button');
    await page.click('[data-mode="preview"]');
    await page.waitForFunction(() => !document.querySelector<HTMLElement>('.preview-host')?.hidden);
    const previewWheelPoint = await page.evaluate(() => {
      const frame = document.querySelector<HTMLIFrameElement>('.preview-frame')!;
      const frameWindow = frame.contentWindow!;
      const frameDocument = frame.contentDocument!;
      const target = frameDocument.querySelector<HTMLElement>('[data-source-line="21"]')!;
      const textNode = target.firstChild!;
      const range = frameDocument.createRange();
      range.setStart(textNode, 0);
      range.setEnd(textNode, 'Preview selected phrase'.length);
      frameWindow.getSelection()!.removeAllRanges();
      frameWindow.getSelection()!.addRange(range);

      const scrollElement = frameDocument.scrollingElement!;
      const trace = (window as any).__searchPreviewWheel = { before: scrollElement.scrollTop,
        trusted: false, prevented: false, count: 0, ended: false };
      frameDocument.addEventListener('wheel', event => {
        trace.trusted = event.isTrusted; trace.prevented = event.defaultPrevented; trace.count++;
      });
      frameDocument.addEventListener('scrollend', () => {
        if (trace.count && scrollElement.scrollTop !== trace.before) trace.ended = true;
      });
      const bounds = frame.getBoundingClientRect();
      return { x: bounds.left + bounds.width / 2, y: bounds.top + bounds.height / 2 };
    });
    await page.mouse.move(previewWheelPoint.x, previewWheelPoint.y);
    await page.mouse.wheel({ deltaY: 80 });
    await page.waitForFunction(() => (window as any).__searchPreviewWheel.ended, { timeout: 3000 });
    const previewState = await page.evaluate(async () => {
      const scrollElement = document.querySelector<HTMLIFrameElement>('.preview-frame')!.contentDocument!.scrollingElement!;
      const trace = (window as any).__searchPreviewWheel;
      document.querySelector<HTMLButtonElement>('[data-action="find"]')!.click();
      await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
      return {
        selectedText: document.querySelector<HTMLInputElement>('.find-input')!.value,
        wheelTrusted: trace.trusted,
        wheelCount: trace.count,
        wheelPrevented: trace.prevented,
        wheelDelta: scrollElement.scrollTop - trace.before
      };
    });
    await page.click('.find-close-button');

    await page.evaluate(() => document.querySelector<HTMLIFrameElement>('.preview-frame')!.contentWindow!.getSelection()!.removeAllRanges());
    await page.click('[data-action="find"]');
    const previewReopenedQuery = await page.$eval('.find-input', input => (input as HTMLInputElement).value);
    await page.click('.find-close-button');

    const discardState = await page.evaluate(async () => {
      const messages = (window as any).__hostMessages as Array<{ type?: string; topLine?: number }>;
      messages.length = 0;
      const button = document.querySelector<HTMLButtonElement>('[data-action="discard"]');
      if (!button) return { exists: false, afterClick: 0, firstArmed: false, recoveredAfterTimeout: false, afterSecondClick: 0, finalArmed: false, topLine: null };
      button.click();
      const afterClick = messages.filter((message) => message.type === 'reloadDocumentFromDisk').length;
      const firstArmed = button.classList.contains('is-discard-armed');
      await new Promise((resolve) => window.setTimeout(resolve, 3050));
      const recoveredAfterTimeout = !button.classList.contains('is-discard-armed');
      button.click();
      button.click();
      for (let attempt = 0; attempt < 20
        && !messages.some((message) => message.type === 'reloadDocumentFromDisk'); attempt += 1) {
        await new Promise((resolve) => window.setTimeout(resolve, 10));
      }
      const discard = messages.find((message) => message.type === 'reloadDocumentFromDisk');
      return {
        exists: true,
        afterClick,
        firstArmed,
        recoveredAfterTimeout,
        afterSecondClick: messages.filter((message) => message.type === 'reloadDocumentFromDisk').length,
        finalArmed: button.classList.contains('is-discard-armed'),
        topLine: discard?.topLine ?? null
      };
    });
    const codeBlockIconShape = await page.$eval(
      '[data-action="codeBlock"] svg',
      (icon) => ({ paths: icon.querySelectorAll('path').length, rects: icon.querySelectorAll('rect').length })
    );

    const failures: string[] = [];
    if (JSON.stringify(localizedFindChrome) !== JSON.stringify({
      panel: '查找和替换', find: '查找', replace: '替换', close: '关闭查找', wholeWord: '全字匹配'
    })) {
      failures.push(`Find chrome did not use the resolved language: ${JSON.stringify(localizedFindChrome)}`);
    }
    if (localizedFindStatus !== '2 个匹配项') {
      failures.push(`Find status did not use the resolved language: ${JSON.stringify(localizedFindStatus)}`);
    }
    if (tableSelectionText !== 'table-selected') {
      failures.push(`table selection was not copied into Find: ${JSON.stringify(tableSelectionText)}`);
    }
    if (liveHighlightCountAfterModeSwitch === 0) {
      failures.push(`Live search highlights disappeared during a mode switch: ${liveHighlightCountAfterModeSwitch}`);
    }
    if (previewState.selectedText !== 'Preview selected phrase') {
      failures.push(`Preview selection was not copied into Find: ${JSON.stringify(previewState.selectedText)}`);
    }
    if (previewReopenedQuery !== 'Preview selected phrase') {
      failures.push(`Empty Preview selection must retain the previous query: ${JSON.stringify(previewReopenedQuery)}`);
    }
    if (!previewState.wheelTrusted || previewState.wheelCount !== 1 || previewState.wheelPrevented || Math.abs(previewState.wheelDelta - 80) > 1) {
      failures.push(`Preview wheel must retain native scrolling and selection: ${JSON.stringify(previewState)}`);
    }
    if (
      !discardState.exists ||
      discardState.afterClick !== 0 ||
      !discardState.firstArmed ||
      !discardState.recoveredAfterTimeout ||
      discardState.afterSecondClick !== 1 ||
      discardState.finalArmed ||
      discardState.topLine === null
    ) {
      failures.push(`Discard control did not provide timed two-click confirmation with viewport context: ${JSON.stringify(discardState)}`);
    }
    if (codeBlockIconShape.paths !== 2 || codeBlockIconShape.rects !== 1) {
      failures.push(`Code block control did not use SquareCode: ${JSON.stringify(codeBlockIconShape)}`);
    }
    if (failures.length) throw new Error(failures.join('\n'));
    await checkSearchPanelEntry(page);
    await checkReplacementReview(page);
    console.log('webview search and control checks passed');
  } finally {
    await browser.close();
  }
}

main()
  .finally(() => fs.rmSync(tempDir, { recursive: true, force: true }))
  .catch((error) => {
    console.error(error instanceof Error ? error.stack : error);
    process.exitCode = 1;
  });
