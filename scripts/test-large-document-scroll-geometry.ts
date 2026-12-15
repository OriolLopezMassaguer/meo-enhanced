import assert from 'node:assert/strict';
import sharp from 'sharp';
import { closeTestBrowser, launchTestBrowser } from './browser-test-helpers';

const dpr = 2.5;
const build = async (entry: string) => {
  const result = await Bun.build({ entrypoints: [entry], target: 'browser', format: 'iife' });
  assert.ok(result.success, result.logs.map(String).join('\n'));
  return result.outputs[0]!.text();
};
const bundle = await build('scripts/test-editing-features-entry.ts');
const worker = await build('webview/src/markdownParseWorker.ts');
const browser = await launchTestBrowser(undefined, dpr);
let primaryError: unknown;
try {
  // At a distant scroll position a 21px line can measure 20.67px on a 150%
  // display. Reproduce the rounding on mounted rows without changing layout.
  const metricsPage = await browser.newPage();
  try {
    await metricsPage.setViewport({ width: 960, height: 660, deviceScaleFactor: 1.5 });
    await metricsPage.setContent('<!doctype html><style>.cm-editor{height:600px}.cm-content>.cm-line:not([style]){transform:scaleY(0.984127)}</style>');
    await metricsPage.addScriptTag({ content: bundle });
    const heights = await metricsPage.evaluate(async () => {
      const { EditorView } = (window as any).EditingFeaturesHarness;
      const view = new EditorView({ parent: document.body, doc: 'short line\n'.repeat(600_000) });
      try {
        const samples = [];
        for (const height of [21, 24]) {
          view.contentDOM.style.lineHeight = height + 'px';
          view.requestMeasure();
          for (let i = 0; i < 5; i++) await new Promise(requestAnimationFrame);
          if (view.scrollDOM.scrollHeight >= height * view.state.doc.lines) throw new Error('Expected a scaled document');
          const row = view.contentDOM.querySelector('.cm-line').getBoundingClientRect();
          if (row.height >= height - 0.3) throw new Error('Expected fractional row bounds');
          samples.push(view.defaultLineHeight);
        }
        return samples;
      } finally { view.destroy(); }
    });
    assert.deepEqual(heights, [21, 24], 'Scaled line metrics must follow actual line spacing despite rounded row bounds');
    // Large decoration receipts can span two unmeasured gaps separated by
    // the reading position. Batching must preserve that measured island.
    const geometry = await metricsPage.evaluate(async () => {
      const { EditorView, Decoration, StateEffect, StateField } = (window as any).EditingFeaturesHarness;
      const publish = StateEffect.define();
      const blocks = StateField.define({
        create: (state: any) => Decoration.set([
          Decoration.line({ attributes: { style: 'height: 123px' } }).range(state.doc.line(1001).from)
        ]),
        update: (value: any, tr: any) => {
          const receipt = tr.effects.find((effect: any) => effect.is(publish));
          return receipt ? value.update({ add: receipt.value }) : value.map(tr.changes);
        },
        provide: (field: any) => EditorView.decorations.from(field)
      });
      const measure = async (batch: number) => {
        const view = new EditorView({ parent: document.body, doc: 'one test line\n'.repeat(2000), extensions: [blocks] });
        try {
          const doc = view.state.doc, center = doc.line(1001).from;
          view.dispatch({ effects: EditorView.scrollIntoView(center, { y: 'center' }) });
          for (let i = 0; i < 5; i++) await new Promise(requestAnimationFrame);
          const measured = view.lineBlockAt(center).height;
          const replacements = [];
          for (let n = 4; n < 2000; n += 6) {
            if (Math.abs(n - 1001) < 100) continue;
            replacements.push(Decoration.replace({ block: true }).range(doc.line(n).from, doc.line(n + 2).to));
          }
          for (let i = 0; i < replacements.length; i += batch) {
            view.dispatch({ effects: publish.of(replacements.slice(i, i + batch)) });
          }
          // Inspect the map before another measurement could repair it.
          const lines = Array.from({ length: doc.lines }, (_, row) => {
            const { from, to, top, height } = view.lineBlockAt(doc.line(row + 1).from);
            return [from, to, Math.round(top * 100), Math.round(height * 100)];
          });
          return { measured, after: view.lineBlockAt(center).height, lines };
        } finally { view.destroy(); }
      };
      return [await measure(32), await measure(1000)];
    });
    assert.equal(geometry[0]!.measured, 123);
    assert.equal(geometry[1]!.after, 123);
    assert.deepEqual(geometry[1], geometry[0], 'Bulk and incremental publication must agree on every line');
  } finally { await metricsPage.close(); }
  for (const prefix of [40, 850_000]) {
    const page = await browser.newPage();
    const errors: string[] = [];
    page.on('pageerror', error => errors.push(String(error)));
    page.on('console', message => {
      if (/Measure loop restarted|Viewport failed to stabilize/.test(message.text())) errors.push(message.text());
    });
    try {
      await page.setViewport({ width: 1000, height: 760, deviceScaleFactor: dpr });
      await page.setContent('<!doctype html><style>html,body,#app{height:100%;margin:0}</style><div id="app" class="editor-host"></div>');
      await page.addStyleTag({ path: 'webview/src/styles.css' });
      await page.addStyleTag({ content: '.cm-content{--meo-code-background:#353638}:root{--meo-font-live:Arial;--meo-font-live-size:18px;--meo-line-height-live:1.55;--meo-font-source:monospace;--meo-font-source-size:14px;--meo-line-height-source:1.5}' });
      await page.addScriptTag({ content: bundle });
      const state = await page.evaluate(({ prefix, worker }) => {
        document.body.dataset.meoMarkdownWorkerSrc = URL.createObjectURL(new Blob([worker], { type: 'text/javascript' }));
        const scope = window as any, { createEditor, EditorView, usesLargeDocumentDerivedWorkBudget } = scope.EditingFeaturesHarness;
        const rows = Array.from({ length: 18 }, (_, i) => '  "row": ' + i + ',');
        const paragraph = 'A paragraph with uneven line lengths and **formatting**. '.repeat(3);
        // A large sparse prefix followed by dense text makes character fractions
        // a particularly poor approximation to wrapped line positions.
        const text = '\n'.repeat(prefix) + ['~~~json', ...rows, '~~~', '',
          ...Array.from({ length: 240 }, (_, i) => i % 2 ? '' : paragraph),
          '~~~text', 'wrapped-'.repeat(450), '~~~', '', ...Array(138).fill('Tail paragraph.')].join('\n');
        const editor = scope.editor = createEditor({ parent: document.querySelector('#app'), text,
          initialMode: 'source', onApplyTransaction() { throw new Error('Reading changed the document'); } });
        const { view } = editor;
        scope.frames = async (count: number) => { while (count-- > 0) await new Promise(requestAnimationFrame); };
        scope.go = async (line: number) => {
          view.dispatch({ effects: EditorView.scrollIntoView(view.state.doc.line(line).from, { y: 'start', yMargin: 0 }) });
          await scope.frames(8);
        };
        scope.position = () => {
          const top = view.scrollDOM.getBoundingClientRect().top;
          for (const node of view.contentDOM.querySelectorAll(':scope > .cm-line')) {
            const rect = node.getBoundingClientRect();
            if (rect.bottom <= top + 1 || rect.top >= top + view.scrollDOM.clientHeight) continue;
            const line = view.state.doc.lineAt(view.posAtDOM(node)).number;
            return line + (top - rect.top) / rect.height;
          }
          throw new Error('The editor painted an empty viewport');
        };
        return { optimized: usesLargeDocumentDerivedWorkBudget(view.state), lines: view.state.doc.lines };
      }, { prefix, worker });
      assert.equal(state.optimized, prefix > 40);
      const target = state.lines - 185;
      for (const mode of ['source', 'live']) {
        const initial = await page.evaluate(async ({ mode, target, prefix }) => {
          const scope = window as any, { editor, frames, go, position } = scope;
          await frames(4);
          if (mode === 'live') {
            if (!await editor.prepareLiveSyntax(() => true)) throw new Error('Live syntax was not prepared');
            await editor.setMode('live');
            await frames(6);
          }
          await go(target);
          const view = editor.view;
          const line = position(), scaled = view.scrollDOM.scrollHeight < view.defaultLineHeight * view.state.doc.lines * 0.8;
          // Repeated jumps can land near the edge of the previous measured band.
          // The destination must stay put as the intervening gap is remapped.
          for (const delta of [22, 160, 71, 218, 100, 244]) {
            await go(prefix + delta);
            if (Math.abs(position() - prefix - delta) > 2) throw new Error(`${mode}: jump to ${prefix + delta} drifted to ${position()}`);
          }
          let previous = -1, fraction = 0;
          for (const next of [0.1, 0.63, 0.3, 1, 0]) {
            view.scrollDOM.scrollTop = next * (view.scrollDOM.scrollHeight - view.scrollDOM.clientHeight);
            await frames(6);
            const visible = position();
            if ((visible - previous) * (next - fraction) <= 0) throw new Error(`${mode}: thumb jump to ${next} stalled or reversed`);
            previous = visible;
            fraction = next;
          }
          await go(target);
          return { line, scaled };
        }, { mode, target, prefix });
        assert.equal(initial.scaled, prefix > 40);
        assert.ok(Math.abs(initial.line - target) < 2, `${mode}: expected ${target}, saw ${initial.line}`);
        await page.mouse.move(550, 380);
        for (const direction of [-1, 1]) {
          await page.evaluate(() => {
            const scope = window as any;
            scope.samples = [];
            const sample = () => { scope.samples.push(scope.position()); scope.frame = requestAnimationFrame(sample); };
            sample();
          });
          for (let step = 0; step < 16; step++) {
            await page.mouse.wheel({ deltaY: direction * 137 });
            await page.evaluate(() => (window as any).frames(3));
          }
          const samples: number[] = await page.evaluate(async () => {
            const scope = window as any;
            await scope.frames(12);
            cancelAnimationFrame(scope.frame);
            return scope.samples;
          });
          for (let i = 1; i < samples.length; i++) {
            assert.ok(direction * (samples[i]! - samples[i - 1]!) > -0.25,
              `${mode}: visible lines reversed during wheel ${direction}: ${samples.slice(Math.max(0, i - 2), i + 2)}`);
          }
          assert.ok(direction * (samples.at(-1)! - samples[0]!) > 20, `${mode}: wheel input stalled`);
        }
        const reveals = await page.evaluate(async target => {
          const { editor, frames, go } = window as any, view = editor.view;
          const pos = view.state.doc.line(target).from;
          const results = [];
          for (const align of ['center', 'upper', 'search']) {
            await go(1);
            let expected = pos;
            if (align === 'search') {
              expected = view.state.doc.line(view.state.doc.lines - 137).from;
              const result = editor.findNext('Tail paragraph.', { focusEditor: false });
              if (!result.found) throw new Error('Tail match missing');
              // Search intentionally schedules its reveal on the next frame.
              await frames(1);
            } else if (align === 'upper') editor.scrollToLine(target, 'upper');
            else editor.revealSelection(pos, pos, { focusEditor: false, align });
            const samples = [];
            for (let frame = 0; frame < 12; frame++) {
              await frames(1);
              // Geometry queries on the view itself would flush a pending measurement.
              const line = [...view.contentDOM.querySelectorAll(':scope > .cm-line')]
                .find(node => view.posAtDOM(node) === expected);
              const bounds = view.scrollDOM.getBoundingClientRect();
              samples.push(line ? (line.getBoundingClientRect().top - bounds.top) / bounds.height : null);
            }
            const selection = view.state.selection.main;
            results.push({ align, samples, selected: selection.anchor === expected
              && selection.head === expected + (align === 'search' ? 'Tail paragraph.'.length : 0) });
          }
          return results;
        }, target);
        for (const { align, samples, selected } of reveals) {
          const expected = align === 'upper' ? 0.3 : 0.5;
          assert.ok(selected && samples.every((position: number | null) => position !== null && Math.abs(position - expected) < 0.1),
            `${mode} ${align}: distant navigation must stay on the requested line: ${JSON.stringify(samples)}`);
        }
        const beforeResize = await page.evaluate(async target => {
          const { go, position } = window as any;
          await go(target);
          return position();
        }, target);
        for (const [width, deviceScaleFactor] of [[900, 1.25], [1000, dpr]] as const) {
          await page.setViewport({ width, height: 760, deviceScaleFactor });
          const after = await page.evaluate(async () => {
            const { editor, frames, position } = window as any;
            editor.view.requestMeasure();
            await frames(8);
            return { line: position(), height: editor.view.scrollDOM.scrollHeight };
          });
          assert.ok(Math.abs(after.line - beforeResize) < 2,
            `${mode} resize to ${deviceScaleFactor}: reading line changed from ${beforeResize} to ${after.line}`);
          if (initial.scaled) assert.ok(after.height * deviceScaleFactor < 2 ** 24, 'scaled height must follow the display');
        }
      }
      const clip = await page.evaluate(async line => {
        const { editor, frames } = window as any;
        editor.scrollToLine(line, 'top');
        await frames(12);
        const rows = [...document.querySelectorAll<HTMLElement>('.cm-content > .meo-md-code-line-numbered')];
        if (rows.length < 16) throw new Error('Distant code rows did not mount');
        const first = rows[1]!.getBoundingClientRect(), last = rows[15]!.getBoundingClientRect();
        return { x: Math.floor(first.right - 60), y: Math.ceil(first.top), width: 2, height: Math.floor(last.top - first.top) };
      }, prefix + 1);
      // DOM rectangles can touch while Chromium still paints two physical
      // pixels of page background between individual code rows.
      const strip = await page.screenshot({ clip, captureBeyondViewport: false });
      const { channels } = await sharp(strip).stats();
      assert.deepEqual(channels.map(channel => [channel.min, channel.max]), [[53, 53], [54, 54], [56, 56]],
        'Code background must be painted and continuous between rows');
      assert.deepEqual(errors, []);
      console.log(`${state.lines} lines: Source and Live navigation, bidirectional wheel and code background passed`);
    } finally { await page.close(); }
  }
} catch (error) { primaryError = error; throw error; }
finally {
  if (primaryError === undefined) await closeTestBrowser(browser);
  else await closeTestBrowser(browser, primaryError);
}
