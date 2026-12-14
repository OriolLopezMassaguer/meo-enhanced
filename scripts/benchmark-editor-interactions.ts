import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { launchTestBrowser } from './browser-test-helpers';
import { assessLargeDocument } from '../src/application/largeDocumentPolicy';

// Core interactions only. The production shell and Preview are exercised by
// benchmark-mode-loading.ts. Response is the first RAF observing the result,
// completion also waits for the editor API (including preparation on open).
const build = await Bun.build({
  entrypoints: ['scripts/test-input-cursor-navigation-entry.ts'],
  target: 'browser', format: 'iife'
});
if (!build.success) throw new Error(build.logs.map(String).join('\n'));
const bundle = await build.outputs[0]!.text();
const worker = await Bun.build({ entrypoints: ['webview/src/markdownParseWorker.ts'], target: 'browser', format: 'iife' });
assert.ok(worker.success);
const workerCode = process.argv.includes('--no-worker') ? undefined : await worker.outputs[0]!.text();
const browser = await launchTestBrowser();
const viewport = { width: 1100, height: 720, deviceScaleFactor: 1 };
const violations: string[] = [];
try {
  console.log(await browser.version(), viewport, {
    bundle: createHash('sha256').update(bundle).digest('hex'),
    worker: workerCode ? createHash('sha256').update(workerCode).digest('hex') : 'disabled'
  });
  for (const paragraphs of [80, 30000]) {
    const text = 'needle ordinary text with **bold**.\n\n'.repeat(paragraphs);
    const budget = assessLargeDocument(text).boundedEditorWork;
    assert.equal(budget, paragraphs > 80);
    console.log({ paragraphs, budget, sha256: createHash('sha256').update(text).digest('hex') });
    for (const mode of ['source', 'live'] as const) {
      const page = await browser.newPage();
      const errors: Error[] = [];
      page.on('pageerror', error => errors.push(new Error(String(error))));
      await page.setViewport(viewport);
      await page.setContent('<!doctype html><style>html,body,#app{height:100%;margin:0}</style><div id="app"></div>');
      await page.addStyleTag({ path: 'webview/src/styles.css' });
      await page.addStyleTag({ content: ':root{--meo-font-live:Arial;--meo-font-live-size:16px;--meo-font-source:monospace;--meo-font-source-size:14px;--meo-line-height-live:1.6;--meo-line-height-source:1.5}' });
      if (workerCode) await page.evaluate(code => {
        document.body.dataset.meoMarkdownWorkerSrc = URL.createObjectURL(new Blob([code], { type: 'text/javascript' }));
      }, workerCode);
      await page.addScriptTag({ content: bundle });
      const results = await page.evaluate(async ({ text, mode, budget, paragraphs }) => {
        const api = window as any;
        const samples: Record<string, { response: number; complete: number }> = {};
        const frame = () => new Promise(requestAnimationFrame);
        async function measure<T>(name: string, run: () => T, visible: () => boolean) {
          await frame();
          const start = performance.now();
          const observe = async () => {
            do {
              await frame();
              if (performance.now() - start > 15000) throw new Error('No visible result: ' + name);
            } while (!visible());
            return performance.now() - start;
          };
          const [result, response] = await Promise.all([run(), observe()]);
          samples[name] = { response, complete: performance.now() - start };
          return result;
        }
        let editor: any;
        const content = () => editor.view.contentDOM.textContent as string;
        const hasText = (s: string) => () => content().includes(s);
        await measure('open', async () => {
          editor = api.__createInputCursorEditor({
            parent: document.getElementById('app'), text, initialMode: mode, onApplyTransaction() {}
          });
          if (mode === 'live' && !await editor.prepareLiveSyntax(() => true)) throw new Error('Syntax unavailable');
          await editor.whenVisiblePresentationReady(500);
        }, hasText('needle'));
        try {
          if (api.__usesInputCursorLargeBudget(editor) !== budget) throw new Error('Unexpected work budget');
          await measure('type', () => api.__dispatchProductionInput(editor, 0, 'Z'), hasText('Zneedle'));
          await measure('undo', () => editor.undo(), () => !content().includes('Z') && hasText('needle')());
          if (editor.getText() !== text) throw new Error('Typing undo failed');
          await measure('select', () => editor.view.dispatch({ selection: { anchor: 0, head: 6 } }),
            () => editor.view.state.selection.main.to === 6);
          await measure('search', () => editor.setSearchQuery('needle'),
            () => !!editor.view.dom.querySelector('.meo-search-match'));
          if (editor.countMatches('needle') !== paragraphs) throw new Error('Missing matches');
          await measure('next', () => editor.findNext('needle', { focusEditor: false }),
            () => !!editor.view.dom.querySelector('.meo-search-match-active'));
          const result = await measure('replaceAll', () => editor.replaceAll('needle', 'done'), hasText('done'));
          const replaced = text.replaceAll('needle', 'done');
          if (result.replaced !== paragraphs || editor.getText() !== replaced) throw new Error('Replace failed');
          await measure('undoAll', () => editor.undo(), hasText('needle'));
          if (editor.getText() !== text) throw new Error('Undo failed');
          await measure('redoAll', () => editor.redo(), hasText('done'));
          if (editor.getText() !== replaced) throw new Error('Redo failed');
          const next = mode === 'source' ? 'live' : 'source';
          await measure('switch', async () => {
            const ready = next === 'live' ? await editor.prepareLiveSyntax(() => true) : await editor.prepareSourceSyntax(() => true);
            if (!ready) throw new Error('Mode unavailable');
            editor.setMode(next);
          }, () => editor.view.dom.classList.contains('meo-mode-' + next) && hasText('done')());
          const last = editor.view.state.doc.lines - 2;
          await measure('jump', () => editor.scrollToLine(last, 'center'), () => editor.getVisibleDocumentRange().toLine >= last);
          const end = editor.view.state.doc.line(last).to;
          editor.revealSelection(end, end, { focusEditor: true, align: 'center' });
          await measure('paste', () => editor.pastePlainText('中文粘贴'), hasText('中文粘贴'));
          if (editor.getTextForSave() !== replaced.trimEnd() + '中文粘贴\n\n') throw new Error('Saved text mismatch');
          return samples;
        } finally { editor.destroy(); }
      }, { text, mode, budget, paragraphs });
      console.log(mode, 'response/completion ms', Object.entries(results).map(([key, { response, complete }]) =>
        key + '=' + Math.round(response) + '/' + Math.round(complete)).join(' '));
      assert.deepEqual(errors, []);
      await page.close();
      const common = ['type', 'undo', 'select', 'search', 'next', 'jump', 'paste'];
      if (common.filter(key => results[key]!.complete < 100).length <= common.length / 2) {
        violations.push([paragraphs, mode, 'ordinary actions over budget'].join(' '));
      }
      for (const [action, { complete: ms }] of Object.entries(results)) {
        if (ms > 400) violations.push([paragraphs, mode, action, ms].join(' '));
      }
    }
  }
} finally { await browser.close(); }
assert.deepEqual(violations, [], 'Interaction budget exceeded');
