import { installPackagedMermaid } from './mermaid-runtime-test-helpers';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';
import type { Page } from 'puppeteer-core';
import { launchTestBrowser, closeTestBrowser } from './browser-test-helpers';
import { assessLargeDocument } from '../src/foundation/largeDocument';

type Fixture = { name: string; kind: 'math' | 'html' | 'code' | 'mermaid'; block: string; body: string; side?: boolean; width?: number };

/** Mark each release epoch in pixels: a rAF geometry read may precede the same
 * frame's CodeMirror write, so only its corresponding compositor PNG is visual evidence. */
async function observeHandoffPaints(page: Page, frames: (count?: number) => Promise<unknown>, selector = '.cm-line') {
  await page.evaluate(selector => {
    const view = (window as any).nativeEditor.view;
    const witness = () => {
      for (const line of view.contentDOM.querySelectorAll(selector))
        if (line.textContent === 'AFTER TARGET' && !line.hasAttribute('data-handoff-witness'))
          line.setAttribute('data-handoff-witness', '');
    };
    witness();
    const observer = new MutationObserver(witness);
    observer.observe(view.contentDOM, { childList: true, subtree: true,
      attributes: true, attributeFilter: ['data-handoff-witness'] });
    const epoch = document.createElement('div');
    epoch.id = 'handoff-paint-epoch';
    epoch.style.cssText = 'position:fixed;left:0;top:0;width:12px;height:12px;background:rgb(10,70,90);z-index:2147483647;pointer-events:none';
    document.body.append(epoch);
    (window as any).handoffPaintObserver = observer;
  }, selector);
  // Paint the geometry-neutral positive control before the deliberately pending input.
  await frames(3);
  const client = await page.createCDPSession();
  const paints: string[] = [];
  client.on('Page.screencastFrame', event => {
    paints.push(event.data);
    void client.send('Page.screencastFrameAck', { sessionId: event.sessionId });
  });
  await client.send('Page.startScreencast', { format: 'png', everyNthFrame: 1 });
  await frames(2);
  let expectedFrames = 0;
  let rawTops: Array<number | null> = [];
  return {
    async sample(count: number) {
      expectedFrames = count;
      rawTops = [];
      for (let index = 0; index < count; index++) {
        rawTops.push(await page.evaluate(async index => {
          await new Promise(requestAnimationFrame);
          const view = (window as any).nativeEditor.view;
          const target = view.contentDOM.querySelector('[data-handoff-witness]') as HTMLElement | null;
          const top = target?.getBoundingClientRect().top ?? null;
          document.getElementById('handoff-paint-epoch')!.style.backgroundColor = `rgb(${20 + index * 10},70,90)`;
          return top;
        }, index));
        // Screencast packets can coalesce rAF updates. Keep the continuous
        // stream, and observe this actual epoch before advancing its marker.
        paints.push((await client.send('Page.captureScreenshot', { format: 'png', fromSurface: true })).data);
      }
      return rawTops;
    },
    async finish(label: string, beforeTop: number) {
      try {
        await frames(2); // Let the terminal epoch reach the compositor before stopping capture.
        // Screencast delivery can omit its unchanged terminal surface. Capture
        // that actual compositor frame too; all intermediate epochs stay required.
        paints.push((await client.send('Page.captureScreenshot', { format: 'png', fromSurface: true })).data);
        await client.send('Page.stopScreencast');
        const samples: Array<{ epoch: number | null; top: number }> = [];
        for (const encoded of paints) {
          const { data, info } = await sharp(Buffer.from(encoded, 'base64')).removeAlpha().raw().toBuffer({ resolveWithObject: true });
          let top = -1;
          for (let y = 0; y < info.height && top < 0; y++) {
            let count = 0;
            for (let x = 0; x < info.width; x++) {
              const offset = (y * info.width + x) * info.channels;
              if (data[offset]! > 240 && data[offset + 1]! < 20 && data[offset + 2]! > 240) count++;
            }
            if (count > 100) top = y;
          }
          const pixel = (5 * info.width + 5) * info.channels;
          const epoch = data[pixel + 1] === 70 && data[pixel + 2] === 90
            ? Math.round((data[pixel]! - 20) / 10) : null;
          samples.push({ epoch, top });
        }
        const baseline = samples.some(sample => sample.epoch === -1 && sample.top >= 0
          && Math.abs(sample.top - Math.round(beforeTop)) <= 2);
        const observed = new Set(samples.map(sample => sample.epoch));
        const complete = Array.from({ length: expectedFrames }, (_, index) => index).every(index => observed.has(index));
        const release = samples.filter(sample => sample.epoch !== null && sample.epoch >= 0);
        const retained = release.length > 0 && release.every(sample => sample.top >= 0
          && Math.abs(sample.top - Math.round(beforeTop)) <= 2);
        if (!baseline || !complete || !retained) {
          const folder = `.local/block-editing-acceptance/${label.replaceAll('/', '-')}`;
          fs.mkdirSync(folder, { recursive: true });
          paints.forEach((paint, index) => fs.writeFileSync(`${folder}/${index}.png`, Buffer.from(paint, 'base64')));
          fs.writeFileSync(`${folder}/samples.json`, JSON.stringify({ beforeTop, rawTops, samples }, null, 2));
        }
        assert.ok(baseline, label + ': the actual painted reading target is a visible positive control');
        assert.ok(complete, label + ': every release epoch must have compositor evidence ' + JSON.stringify(samples));
        assert.ok(retained, label + ': every painted release frame retains the target within 2px ' + JSON.stringify({ rawTops, samples }));
        return paints.length;
      } finally {
        await client.detach();
        await page.evaluate(() => {
          (window as any).handoffPaintObserver.disconnect();
          document.getElementById('handoff-paint-epoch')?.remove();
          for (const line of document.querySelectorAll('[data-handoff-witness]')) line.removeAttribute('data-handoff-witness');
          delete (window as any).handoffPaintObserver;
        });
      }
    }
  };
}

/** Native pointer/keyboard handoffs, including the intermediate presentation and actual painted frames. */
async function checkBlockEditingHandoffs(page: Page,
  mount: (text: string, width: number) => Promise<void>,
  select: (position: number) => Promise<void>,
  frames: (count?: number) => Promise<unknown>): Promise<void> {
  const mermaid = '```mermaid\nflowchart TD\n' + Array.from({ length: 26 }, (_, i) =>
    `N${i}[Stage ${i}] --> N${i + 1}[Stage ${i + 1}]`).join('\n') + '\n```';
  const fixtures: Fixture[] = [
    { name: 'dollar-math', kind: 'math', block: '$$\nx^2 + y^2 = 1\n$$', body: 'x^2' },
    { name: 'fenced-math', kind: 'math', block: '```tex\nx^2 + y^2 = 1\n```', body: 'x^2' },
    { name: 'quoted-math', kind: 'math', block: '> $$\n> x^2 + y^2 = 1\n> $$', body: 'x^2' },
    { name: 'footnote-math', kind: 'math', block: '[^probe]: note\n\n    $$\n    x^2 + y^2 = 1\n    $$', body: 'x^2' },
    { name: 'html', kind: 'html', block: '<div>\n<p>ALPHA</p>\n</div>', body: 'ALPHA' },
    { name: 'code', kind: 'code', block: '```js\nconst alpha = 1;\n```', body: 'const alpha' },
    { name: 'folded-code', kind: 'code', block: '```js\n' + Array.from({ length: 70 }, (_, i) =>
      `const value${i} = ${i};`).join('\n') + '\n```', body: 'const value0' },
    { name: 'mermaid-stacked', kind: 'mermaid', block: mermaid, body: 'Stage 26' },
    { name: 'mermaid-side', kind: 'mermaid', block: mermaid, body: 'Stage 26', side: true },
    { name: 'mermaid-narrow', kind: 'mermaid', block: mermaid, body: 'Stage 26', width: 520 }
  ];
  const prefix = Array.from({ length: 35 }, (_, i) => `Before paragraph ${i}\n`).join('\n') + '\n';
  const suffix = Array.from({ length: 35 }, (_, i) => `Following paragraph ${i}\n`).join('\n');
  const richSuffix = '\n\n' + Array.from({ length: 49 }, (_, i) => `\`\`\`js\nconst block${i} = ${i};\n\`\`\``).join('\n\n');
  const textSuffix = '\n\n' + Array.from({ length: 3000 }, (_, i) => `Following paragraph ${i}\n`).join('\n');
  const snapshot = () => page.evaluate(() => {
    const view = (window as any).nativeEditor.view;
    const target = Array.from(view.contentDOM.querySelectorAll<HTMLElement>('.cm-line'))
      .find((line: any) => line.textContent === 'AFTER TARGET') as HTMLElement | undefined;
    return { head: view.state.selection.main.head, focus: view.hasFocus, top: target?.getBoundingClientRect().top,
      scrollTop: view.scrollDOM.scrollTop,
      math: view.dom.querySelectorAll('.meo-md-math-fenced-display').length,
      mathEditing: view.dom.querySelectorAll('.meo-math-live-result').length,
      htmlEditing: view.dom.querySelectorAll('.meo-md-html-live-result').length,
      side: view.dom.querySelectorAll('.meo-mermaid-inline-preview').length,
      mermaid: view.dom.querySelector('.meo-mermaid-toolbar')?.getAttribute('data-meo-mermaid-mode') };
  });
  const center = async (position: number) => {
    await page.evaluate(position => {
      const view = (window as any).nativeEditor.view;
      view.dispatch({ effects: view.constructor.scrollIntoView(position, { y: 'center' }) });
    }, position);
    await frames(10);
  };
  const expectEditing = (state: Awaited<ReturnType<typeof snapshot>>, fixture: Fixture, editing: boolean, label: string) => {
    if (fixture.kind === 'math') {
      assert.equal(state.mathEditing, Number(editing), label + ': only the current formula owns an editing result');
      assert.equal(state.math, 1, label + ': exactly one formula result');
    }
    if (fixture.kind === 'html') assert.equal(state.htmlEditing, Number(editing), label + ': HTML result ownership');
    if (fixture.kind === 'mermaid') {
      assert.equal(state.mermaid, editing ? 'edit' : 'preview', label + ': Mermaid presentation');
      assert.equal(state.side, Number(editing && !!fixture.side), label + ': side layout ownership');
    }
  };
  let cases = 0, paintedFrames = 0;
  const selectedCase = process.argv.find(arg => arg.startsWith('--handoff-case='))?.slice('--handoff-case='.length);
  for (const profile of ['ordinary', 'rich', 'text'] as const) for (const fixture of fixtures) {
    if (profile === 'text' && !['dollar-math', 'mermaid-side'].includes(fixture.name)) continue;
    const label = `${profile}/${fixture.name}`, width = fixture.width ?? 1200;
    if (selectedCase && selectedCase !== label) continue;
    const text = prefix + fixture.block + '\n\nAFTER TARGET\n\n' + suffix
      + (profile === 'rich' ? richSuffix : profile === 'text' ? textSuffix : '');
    const body = prefix.length + fixture.block.indexOf(fixture.body);
    let closing = prefix.length + fixture.block.lastIndexOf('\n') + 1;
    let after = text.indexOf('AFTER TARGET');
    await mount(text, width);
    await select(body);
    await center(after);
    if (fixture.side) {
      await page.$eval('.meo-mermaid-layout-btn', (button: any) => button.click());
      await frames(10);
      await center(after);
    }
    await page.evaluate(() => (window as any).nativeEditor.view.focus());
    const before = await snapshot();
    expectEditing(before, fixture, true, label + '/enter');
    if (fixture.kind === 'math') {
      const gutter = await page.evaluate(body => {
        const view = (window as any).nativeEditor.view, caret = view.coordsAtPos(body);
        const cells = Array.from(view.dom.querySelectorAll('.cm-lineNumbers .cm-gutterElement')) as HTMLElement[];
        const cell = cells.find(cell => caret && Math.abs(cell.getBoundingClientRect().top - caret.top) <= 3);
        return cell ? { text: cell.textContent, hidden: cell.classList.contains('meo-md-hide-line-number') } : null;
      }, body);
      assert.ok(gutter && !gutter.hidden, label + ': editable formula keeps its native source line number ' + JSON.stringify(gutter));
    }
    assert.ok(before.top !== undefined && before.top > 150 && before.top < 650, label + ': below-block target starts in mid-viewport');
    let point = await page.evaluate(label => {
      const view = (window as any).nativeEditor.view;
      const line = Array.from((view.contentDOM as HTMLElement).querySelectorAll('.cm-line'))
        .find(element => element.textContent === 'AFTER TARGET');
      const text = line && document.createTreeWalker(line, NodeFilter.SHOW_TEXT).nextNode();
      if (!line || !text) throw new Error(label + ': missing mounted prose for the pointer target');
      const glyph = document.createRange();
      glyph.setStart(text, 0);
      glyph.setEnd(text, 1);
      const bounds = glyph.getBoundingClientRect();
      const x = Math.ceil(bounds.left + bounds.width / 4);
      const y = (bounds.top + bounds.bottom) / 2;
      if (!bounds.width || !line.contains(document.elementFromPoint(x, y))) {
        throw new Error(label + ': the mounted prose is not a visible pointer target');
      }
      return { x, y };
    }, label);
    const sideIdentity = fixture.side && await page.evaluate(() => {
      const w = window as any;
      w.handoffSidePanel = document.querySelector('.meo-mermaid-inline-preview');
      return !!w.handoffSidePanel;
    });
    const pointerPaint = await observeHandoffPaints(page, frames);
    // Leave immediately after real native input, while derived work may still
    // be queued. A settled, selection-only fixture misses that ownership race.
    const insertAt = body + fixture.body.length;
    await page.evaluate(insertAt => {
      const view = (window as any).nativeEditor.view;
      view.dispatch({ selection: { anchor: insertAt } });
    }, insertAt);
    await page.keyboard.type('7');
    const expectedSource = text.slice(0, insertAt) + '7' + text.slice(insertAt);
    assert.equal(await page.evaluate(() => (window as any).nativeEditor.getText()), expectedSource,
      label + ': native digit reaches the selected source position');
    closing++;
    after++;
    if (fixture.kind === 'mermaid' && !fixture.side) {
      // A tall stacked canvas separates its source and following prose by
      // several screens. Finish its actual render before preparing a distant
      // click; immediate handoff during pending work is covered by side mode.
      await page.waitForFunction(() => Array.from(document.querySelectorAll('.meo-mermaid-editing-preview svg'))
        .some(svg => svg.textContent?.includes('Stage 267')));
      // A real wheel gesture retires the input's viewport owner without
      // changing the source selection, as a real scroll to that prose would.
      const wheelPoint = await page.evaluate(() => {
        const scroller = (window as any).nativeEditor.view.scrollDOM as HTMLElement;
        scroller.addEventListener('wheel', event => {
          if (event.isTrusted) scroller.dataset.handoffWheel = 'received';
        }, { once: true, passive: true });
        const viewport = scroller.getBoundingClientRect();
        return { x: viewport.right - 35, y: viewport.top + viewport.height / 2 };
      });
      await page.mouse.move(wheelPoint.x, wheelPoint.y);
      await page.mouse.wheel({ deltaY: 1 });
      await page.waitForSelector('.cm-scroller[data-handoff-wheel="received"]');
      await page.evaluate(after => {
        const { nativeEditor, MermaidEditingHarness } = window as any;
        const { view } = nativeEditor;
        const viewport = MermaidEditingHarness.getViewportController(view);
        viewport.revealPositionUntilStable(after, { y: 'center' }, viewport.beginNavigationReveal());
      }, after);
      await frames(10);
      point = await page.evaluate(({ after, label }) => {
        const view = (window as any).nativeEditor.view, caret = view.coordsAtPos(after);
        if (!caret) throw new Error(label + ': missing post-input click target ' + JSON.stringify({ after,
          actual: view.state.doc.sliceString(after, after + 30), head: view.state.selection.main.head, viewport: view.viewport }));
        return { x: caret.left + 2, y: (caret.top + caret.bottom) / 2 };
      }, { after, label });
    }
    await page.mouse.move(point.x, point.y);
    await page.mouse.down();
    await frames(10);
    const held = await snapshot();
    expectEditing(held, fixture, true, label + '/held');
    assert.ok(held.top !== undefined && Math.abs(held.top - before.top!) <= 2, label + ': no reflow underneath a held pointer');
    if (sideIdentity) assert.equal(await page.evaluate(() => (window as any).handoffSidePanel ===
      document.querySelector('.meo-mermaid-inline-preview')), true, label + ': held side panel retains DOM identity');
    await page.mouse.up();
    await pointerPaint.sample(16);
    paintedFrames += await pointerPaint.finish(label + '/pointer', before.top!);
    const released = await snapshot();
    expectEditing(released, fixture, false, label + '/released');
    assert.ok(released.focus && released.head >= after && released.head <= after + 'AFTER TARGET'.length, label + ': clicked prose owns the caret');
    assert.ok(released.top !== undefined && Math.abs(released.top - before.top!) <= 2,
      label + ': release retains the clicked prose ' + JSON.stringify({ before, held, released, point, after }));
    if (profile === 'rich' && fixture.side) {
      fs.mkdirSync('.local/block-editing-acceptance', { recursive: true });
      await page.screenshot({ path: '.local/block-editing-acceptance/side-pointer-released.png' });
    }

    // Re-enter natively selected source, then leave from its last physical line.
    // The reading attachment must retire even when the source is a different
    // Markdown root or a held presentation selection has already moved away.
    await select(closing);
    await center(after);
    expectEditing(await snapshot(), fixture, true, label + '/keyboard-enter');
    const keyboardTop = (await snapshot()).top;
    const keyboardPaint = fixture.side ? await observeHandoffPaints(page, frames) : null;
    await page.keyboard.press('ArrowDown');
    if (keyboardPaint) {
      await keyboardPaint.sample(18);
      paintedFrames += await keyboardPaint.finish(label + '/keyboard', keyboardTop!);
    } else await frames(18);
    expectEditing(await snapshot(), fixture, false, label + '/keyboard-exit');
    assert.equal(await page.evaluate(() => (window as any).nativeEditor.getText()), expectedSource,
      label + ': only the native digit changes source across handoffs');
    cases++;
  }
  assert.ok(cases > 0, 'Selected handoff case must exist');
  console.log(`Block handoffs passed: ${cases} ordinary/rich/text cases, held pointer/release/keyboard and ${paintedFrames} compositor frames`);
}

async function checkNativeInputHandoffs(page: Page,
  mount: (text: string, width: number) => Promise<void>,
  select: (position: number) => Promise<void>,
  frames: (count?: number) => Promise<unknown>): Promise<void> {
  const fixtures = [
    { name: 'mermaid-stacked', block: '```mermaid\nflowchart LR\nA --> B\n```', body: 'A --> B', side: false },
    { name: 'mermaid-side', block: '```mermaid\nflowchart LR\nA --> B\n```', body: 'A --> B', side: true },
    { name: 'math', block: '$$\nx^2 + y^2 = 1\n$$', body: 'x^2' },
    { name: 'html', block: '<div>\n<p>Alpha</p>\n</div>', body: 'Alpha' },
    { name: 'folded-code', block: '```js\n' + Array.from({ length: 70 }, (_, i) => `const value${i} = ${i};`).join('\n') + '\n```', body: 'const value50' }
  ];
  const selected = process.argv.find(arg => arg.startsWith('--handoff-case='))?.slice('--handoff-case='.length);
  if (selected && selected !== 'native' && !selected.startsWith('native/')) return;
  const prefix = Array.from({ length: 35 }, (_, i) => `Before paragraph ${i}\n`).join('\n') + '\n';
  const table = '| Header | Status |\n| --- | --- |\n| AFTER TARGET | Ready |';
  let cases = 0;
  for (const large of [false, true]) for (const fixture of fixtures) {
    const label = `native/${large ? 'large' : 'ordinary'}/${fixture.name}`;
    if (selected && selected !== 'native' && selected !== label) continue;
    const suffix = Array.from({ length: large ? 12000 : 35 }, (_, i) => `Following paragraph ${i}\n`).join('\n');
    const text = prefix + fixture.block + '\n\n' + table + '\n\n' + suffix;
    assert.equal(assessLargeDocument(text).boundedEditorWork, large, label + ': production size policy');
    await mount(text, 1200);
    await select(prefix.length + fixture.block.indexOf(fixture.body));
    assert.equal(await page.evaluate(() => (window as any).MermaidEditingHarness.usesLargeDocumentDerivedWorkBudget(
      (window as any).nativeEditor.view.state)), large, label + ': actual derived-work budget');
    if (fixture.side) {
      await page.$eval('.meo-mermaid-layout-btn', (button: any) => button.click());
      await frames(10);
    }
    await page.evaluate(position => {
      const view = (window as any).nativeEditor.view;
      view.dispatch({ effects: view.constructor.scrollIntoView(position, { y: 'center' }) });
      view.focus();
    }, text.indexOf('AFTER TARGET'));
    await frames(16);
    const snapshot = () => page.evaluate(() => {
      const view = (window as any).nativeEditor.view;
      const cell = Array.from(view.contentDOM.querySelectorAll('.meo-md-html-table-cell-content'))
        .find((node: any) => node.textContent === 'AFTER TARGET') as HTMLElement | undefined;
      const input = cell?.querySelector('textarea');
      const preview = cell?.querySelector('.meo-md-html-table-cell-preview');
      const range = document.createRange();
      if (preview) range.selectNodeContents(preview);
      const text = range.getBoundingClientRect();
      return { top: cell?.getBoundingClientRect().top, x: text.left + 3, y: (text.top + text.bottom) / 2,
        active: !!input && document.activeElement === input, value: input?.value,
        folded: view.dom.querySelectorAll('.meo-md-long-code-placeholder').length,
        head: view.state.selection.main.head,
        mode: view.dom.querySelector('.meo-mermaid-toolbar')?.getAttribute('data-meo-mermaid-mode') };
    });
    const before = await snapshot();
    assert.ok(before.top !== undefined && before.top > 150 && before.top < 650, label + ': visible table text target');
    if (fixture.name.startsWith('mermaid')) assert.equal(before.mode, 'edit', label + ': source is open');
    const paints = await observeHandoffPaints(page, frames, '.meo-md-html-table-cell-content');
    await page.mouse.move(Math.ceil(before.x), Math.floor(before.y));
    await page.mouse.down();
    await frames(5);
    const held = await snapshot();
    assert.ok(held.top !== undefined && Math.abs(held.top - before.top!) <= 2,
      label + ': target stays under held pointer ' + JSON.stringify({ before, held }));
    await page.mouse.up();
    await paints.sample(24);
    await paints.finish(label, before.top!);
    const after = await snapshot();
    assert.ok(after.active && after.value === 'AFTER TARGET', label + ': clicked native cell owns focus');
    assert.ok(after.head >= text.indexOf('AFTER TARGET') && after.head <= text.indexOf('AFTER TARGET') + 12,
      label + ': outer selection follows the accepted cell');
    assert.ok(after.top !== undefined && Math.abs(after.top - before.top!) <= 2,
      label + ': collapse retains the clicked cell ' + JSON.stringify({ before, held, after }));
    if (fixture.name.startsWith('mermaid')) assert.equal(after.mode, 'preview', label + ': source retires');
    assert.equal(await page.evaluate(() => (window as any).nativeEditor.getText()), text, label + ': no text mutation');
    await page.mouse.move(1100, 650);
    await page.mouse.wheel({ deltaY: 160 });
    await frames(20);
    const scrolled = await snapshot();
    assert.ok(scrolled.top !== undefined && scrolled.top < after.top! - 100, label + ': newer user scroll retires retention');
    cases++;
  }
  assert.ok(cases > 0, 'Selected native-input handoff exists');
  console.log(`Native-input block handoffs passed: ${cases} ordinary/large cases, painted release frames and new user scroll`);
}

const build = await Bun.build({ entrypoints: ['scripts/test-mermaid-editing-entry.ts'], target: 'browser', format: 'iife' });
assert.ok(build.success, build.logs.map(String).join('\n'));
const browser = await launchTestBrowser();
let failure: unknown;
try {
  const page = await browser.newPage();
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.setContent('<!doctype html><style>html,body,#app{height:100%;margin:0}</style><div id="app" class="editor-host"></div>');
  await page.addStyleTag({ path: 'webview/src/styles.css' });
  const katexDirectory = 'node_modules/katex/dist';
  await page.addStyleTag({ content: fs.readFileSync(path.join(katexDirectory, 'katex.min.css'), 'utf8')
    .replace(/url\((fonts\/[^)]+)\)/g, (_match, file) =>
      `url(data:font/${path.extname(file).slice(1)};base64,${fs.readFileSync(path.join(katexDirectory, file)).toString('base64')})`) });
  await page.addStyleTag({ content: ':root{--meo-font-live:Arial;--meo-font-source:monospace;--meo-font-live-size:16px;--meo-font-source-size:14px}[data-handoff-witness]{background:#ff00ff!important}' });
  await installPackagedMermaid(page);
  await page.addScriptTag({ content: await build.outputs[0]!.text() });
  const frames = (n = 8) => page.evaluate(async n => {
    for (let i = 0; i < n; i++) await new Promise(resolve => requestAnimationFrame(resolve));
  }, n);
  const mount = async (text: string, width: number) => {
    await page.setViewport({ width, height: 800, deviceScaleFactor: 1 });
    await page.evaluate(({ text, width }) => {
      const w = window as any, appearance = width === 520 ? 'light' : 'dark';
      w.nativeEditor?.destroy();
      document.getElementById('app')!.replaceChildren();
      w.MermaidEditingHarness.applyBuiltInVisualBaseline(appearance);
      w.MermaidEditingHarness.applyUiTheme(appearance, false);
      w.MermaidEditingHarness.applyCodeTheme(appearance);
      w.nativeEditor = w.MermaidEditingHarness.createEditor({ parent: document.getElementById('app'), text,
        initialMode: 'live', uiLanguage: width === 520 ? 'zh-CN' : 'en', onApplyChanges() {} });
    }, { text, width });
    await frames(16);
  };
  const select = async (anchor: number) => {
    await page.evaluate(anchor => {
      const view = (window as any).nativeEditor.view;
      view.dispatch({ selection: { anchor }, scrollIntoView: true });
      view.focus();
    }, anchor);
    await frames();
  };
  if (!process.argv.some(arg => arg === '--handoff-case=native' || arg.startsWith('--handoff-case=native/')))
    await checkBlockEditingHandoffs(page, mount, select, frames);
  await checkNativeInputHandoffs(page, mount, select, frames);
  assert.deepEqual(errors, []);
} catch (error) { failure = error; }
if (failure === undefined) await closeTestBrowser(browser); else await closeTestBrowser(browser, failure);
