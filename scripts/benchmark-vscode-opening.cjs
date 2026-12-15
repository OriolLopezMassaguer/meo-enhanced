// Time the real custom editor, including VS Code openWith, on disposable copies.
// Confirm a trusted keystroke and the exact saved file after the visible UI is ready.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { Worker, workerData, parentPort, isMainThread } = require('node:worker_threads');
const puppeteer = require('puppeteer-core');
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const coverGif = 'R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==';
const rememberSource = process.env.MEO_OPENING_REMEMBER_SOURCE === '1';
const tailImage = process.env.MEO_OPENING_TAIL_IMAGE === '1';

async function verifyTailImage(frame, mode) {
  await frame.waitForFunction(mode => {
    if (mode === 'source') return document.querySelector('.editor-host .cm-content')?.textContent.includes('![Tail](opening-cover.gif)');
    const content = mode === 'preview' ? document.querySelector('.preview-frame').contentDocument : document.querySelector('.editor-host .cm-content');
    return [...content.querySelectorAll('img')].some(img => {
      const box = img.getBoundingClientRect();
      return img.complete && img.naturalWidth === 1 && img.naturalHeight === 1 && box.height > 0
        && box.top < img.ownerDocument.defaultView.innerHeight && box.bottom > 0
        && (img.currentSrc.endsWith('/opening-cover.gif') || img.currentSrc.endsWith('R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw=='));
    });
  }, { timeout: 15000 }, mode).catch(async error => {
    const tail = await frame.evaluate(mode => {
      const content = mode === 'preview' ? document.querySelector('.preview-frame').contentDocument.body : document.querySelector('.editor-host .cm-content');
      return { marker: content.textContent.includes('Tail marker'), images: [...content.querySelectorAll('img')].slice(-3).map(img => ({
        alt: img.alt === 'Tail', src: img.currentSrc.slice(-55), loaded: img.complete, naturalWidth: img.naturalWidth,
        box: img.getBoundingClientRect().toJSON(), viewport: img.ownerDocument.defaultView.innerHeight })) };
    }, mode);
    throw new Error('Missing tail image ' + JSON.stringify(tail) + ': ' + error.message);
  });
}

function richPrefix(source, kind) {
  if (kind === 'original') return '';
  const fixture = source.replaceAll('\r\n', '\n');
  const extract = pattern => {
    const block = fixture.match(pattern)?.[0];
    assert.ok(block, 'Missing fixture block ' + pattern);
    return block;
  };
  const table = () => extract(/^\|.*\n\|[ :|-]+\n(?:\|.+\n){3}/m);
  if (kind === 'table') return table() + '\n';
  if (kind === 'table-first') return table() + '\nOpening probe\n\n**Rendered marker**\n\n';
  if (kind === 'code') return extract(/^```typescript\n[\s\S]+?^```$/m) + '\n\n';
  const math = extract(/^\$\$\n[\s\S]+?^\$\$$/m), diagram = extract(/^```mermaid\n[\s\S]+?^```$/m);
  if (kind === 'leading') return [diagram, 'Opening probe\n\n**Rendered marker**' +
    (tailImage ? ' [Tail](#meo-tail-image)' : ''), math, table()].join('\n\n') + '\n';
  const cover = kind === 'cover' ? '![Cover](data:image/gif;base64,' + coverGif + ')\n\n'
    : kind === 'localcover' ? '![Cover](opening-cover.gif)\n\n' : '';
  return cover + [math, diagram, table()].join('\n\n') + '\n';
}

// Resolve targets in the actual body, independent of the synthetic opening.
// Reach them through the normal document navigation and mode handlers.
async function checkRichNavigation(frame, text, mode, run, output) {
  if (process.env.MEO_OPENING_RICH_NAVIGATION !== '1') return;
  const targets = [];
  for (const [kind, pattern] of [
    ['table', /^\|.*\n\|[ :|-]+\|\n\|\s*([^|\n]+)\|[^\n]*\n\|/gm],
    ['wide', /^\|(?:[^|\n]*\|){9,}\n\|[ :|-]+\|\n\|\s*([^|\n]+)\|/gm],
    ['math', /^\$\$\n[^\n]+\n\$\$$/gm],
    ['diagram', /^```mermaid\nflowchart /gm]
  ]) {
    const matches = [...text.matchAll(pattern)];
    assert.ok(matches.length >= 3, 'Expected repeated ' + kind + ' in the benchmark body');
    for (const match of [matches[Math.floor(matches.length / 2)], matches.at(-1)]) {
      targets.push({ kind, offset: match.index, marker: match[1]?.trim() });
    }
  }
  let line = 1, pos = -1;
  for (const target of targets.sort((a, b) => a.offset - b.offset)) {
    while (pos < target.offset - 1) { pos = text.indexOf('\n', pos + 1); line++; }
    target.line = line;
  }
  run.rich = [];
  const inspect = async target => {
    const before = performance.now();
    await frame.evaluate(({ line, id }) => window.dispatchEvent(new MessageEvent('message', { data: {
      type: 'documentOperationRequest', requestId: 'rich-' + id, operation: { kind: 'reveal', line }
    } })), { line: target.marker ? target.line : target.line - 2, id: run.rich.length });
    const visible = (mode, target) => {
      // Preview can replace the frame document while applying a new window.
      // Always resolve its current document from the enclosing Webview.
      const doc = mode === 'preview' ? document.querySelector('.preview-frame')?.contentDocument : document;
      const root = doc?.querySelector(mode === 'preview' ? '.meo-export-doc' : '.editor-host .cm-content');
      const selector = target.kind === 'diagram' ? '.meo-mermaid-svg-wrapper svg,.meo-export-mermaid.is-rendered svg'
        : target.kind === 'math' ? '.katex-display .katex' : 'table tbody td';
      const found = root && [...root.querySelectorAll(selector)].find(el => {
        const r = el.getBoundingClientRect();
        return (!target.marker || el.textContent.trim() === target.marker)
          && r.height > 0 && r.width > 0 && r.top < doc.defaultView.innerHeight && r.bottom > 0
          && el.checkVisibility({ visibilityProperty: true, opacityProperty: true });
      });
      return found?.getBoundingClientRect().toJSON();
    };
    const sample = { ...target };
    run.rich.push(sample);
    try {
      const first = await frame.waitForFunction(visible, { timeout: 5000 }, mode, target);
      sample.ms = performance.now() - before;
      await first.dispose();
      await wait(300);
      // A valid layout box and checkVisibility can both succeed while
      // Chromium clips the entire table at a large document offset.
      const box = await frame.evaluate(visible, mode, target);
      assert.ok(box, 'Rich content disappeared after layout');
      const element = mode === 'preview' ? await frame.$('.preview-frame') : await frame.frameElement();
      const viewport = await element.boundingBox();
      await element.dispose();
      box.x += viewport.x;
      box.y += viewport.y;
      const page = frame.page();
      const image = await page.screenshot({ path: path.join(output, target.kind + '-' + run.rich.length + '.png') });
      const png = require('sharp')(image);
      const scale = (await png.metadata()).width / await page.evaluate(() => innerWidth);
      const left = Math.ceil(Math.max(box.x, viewport.x) * scale) + 2;
      const top = Math.ceil(Math.max(box.y, viewport.y) * scale) + 2;
      const crop = { left, top,
        width: Math.floor(Math.min(box.x + box.width, viewport.x + viewport.width) * scale) - left - 2,
        height: Math.floor(Math.min(box.y + box.height, viewport.y + viewport.height) * scale) - top - 2 };
      const data = await png.extract(crop).greyscale().raw().toBuffer();
      let lo = 255, hi = 0;
      for (const value of data) { lo = Math.min(lo, value); hi = Math.max(hi, value); }
      sample.ink = { crop, lo, hi };
      assert.ok(hi - lo > 55, 'The visible rich content has no painted detail');
    } catch (error) {
      await frame.page().screenshot({ path: path.join(output, 'rich-failure.png') });
      throw new Error('Failed to display ' + JSON.stringify(target) + ': ' + error.message);
    }
  };
  for (const target of targets) await inspect(target);
  for (const to of ['source', mode]) {
    await frame.evaluate(to => document.querySelector('button[data-mode="' + to + '"]').click(), to);
    await frame.waitForFunction(to => document.getElementById('app').dataset.mode === to
      && document.querySelector('button[data-mode="' + to + '"][aria-selected="true"]:not([aria-busy="true"])')
      && !document.querySelector('.editor-surface[data-preview-preparing],.editor-surface[data-source-preview-preparing]')
      && (to === 'preview' ? !document.querySelector('.preview-frame').contentDocument.documentElement.inert
        : document.querySelector('.cm-content').checkVisibility({ visibilityProperty: true })), { timeout: 30000 }, to);
  }
  await inspect(targets.find(target => target.kind === 'table'));
}

async function checkOpeningSwitch(frame, target, run, output) {
  await frame.evaluate(observeOpening, 'leading', target, true);
  const start = performance.now();
  await frame.click('button[data-mode="' + target + '"]');
  await frame.waitForFunction(() => window.__switchSamples.exposed, { timeout: 15000 }).catch(async error => {
    run.exitFrames = await frame.evaluate(() => window.__switchSamples);
    await frame.page().screenshot({ path: path.join(output, run.phase + '-failure.png') });
    throw error;
  });
  run.exitMs = performance.now() - start;
  run.exitMode = target;
  await frame.page().screenshot({ path: path.join(output, run.phase + '-exit.png') });
  if (target === 'live') {
    await frame.waitForFunction(() => performance.getEntriesByName('meo.open.liveTransitionComplete').length,
      { timeout: 30000 });
    await frame.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    run.exitCompleteMs = performance.now() - start;
  }
  run.exitFrames = await frame.evaluate(() => {
    window.__switchSamples.stop = true;
    return window.__switchSamples;
  });
  assert.ok(run.exitFrames.exposed > 0 && run.exitFrames.first.scrollTop <= 1);
  assert.ok(run.exitFrames.ready, 'No complete editing frame after leaving Preview');
  assert.equal(run.exitFrames.incomplete, 0, 'Preview exit exposed unfinished content');
  const back = performance.now();
  await frame.click('button[data-mode="preview"]');
  await frame.waitForFunction(() => {
    const panel = document.querySelector('.preview-frame');
    return document.getElementById('app').dataset.mode === 'preview'
      && document.querySelector('button[data-mode="preview"][aria-selected="true"]:not([aria-busy="true"])')
      && !panel.closest('[hidden],[inert]') && !panel.contentDocument.documentElement.inert
      && panel.contentDocument.querySelector('table tbody td');
  });
  run.backMs = performance.now() - back;
}

function observeOpening(kind, mode, switching = false) {
  const key = switching ? '__switchSamples' : '__openingSamples';
  if (window[key] || !document.getElementById('app')) return;
  const samples = window[key] = { started: performance.now(), covered: 0, exposed: 0, incomplete: 0,
    frameGaps: [], longTasks: [] };
  const record = (list, item) => {
    list.push(item);
    list.sort((a, b) => b.duration - a.duration);
    if (list.length > 8) list.pop();
  };
  const observer = new PerformanceObserver(list => {
    for (const entry of list.getEntries()) {
      record(samples.longTasks, { start: Math.round(entry.startTime), duration: Math.round(entry.duration) });
    }
  });
  if (PerformanceObserver.supportedEntryTypes.includes('longtask')) observer.observe({ type: 'longtask', buffered: true });
  let previous = samples.started;
  const sample = () => {
    if (samples.stop) { observer.disconnect(); return; }
    const now = performance.now();
    if (now - previous >= 50) record(samples.frameGaps, { start: Math.round(previous),
      duration: Math.round(now - previous), visibility: document.visibilityState, exposed: samples.exposed > 0 });
    previous = now;
    const host = document.querySelector('.editor-host'), editor = host?.querySelector('.cm-content');
    const preview = document.querySelector('.preview-frame');
    const content = mode === 'preview' ? preview?.contentDocument?.querySelector('.meo-export-doc') : editor;
    const visible = node => {
      const box = node.getBoundingClientRect();
      return box.height > 0 && box.width > 0 && box.top < node.ownerDocument.defaultView.innerHeight && box.bottom > 0
        && node.checkVisibility({ visibilityProperty: true, opacityProperty: true });
    };
    if (switching && (!editor?.isContentEditable || host.inert || !visible(editor))
      || [...document.querySelectorAll('.meo-startup-loading,.editor-loading,.preview-loading')].some(visible)
      || !(editor && visible(editor)) && !(preview && visible(preview))) {
      samples.covered++;
    } else {
      const has = selector => !!content && [...content.querySelectorAll(selector)].some(visible);
      const colors = new Set([...(content?.querySelectorAll('.meo-md-code-line-numbered span[style],code.hljs span[style]') ?? [])]
        .filter(visible).map(el => el.ownerDocument.defaultView.getComputedStyle(el).color));
      const status = { mode: document.getElementById('app').dataset.mode,
        sourceInk: mode === 'source' && [...(content?.querySelectorAll('.cm-line span[class]') ?? [])]
          .some(span => visible(span) && span.textContent.includes('Rendered marker')),
        prepareFlowchart: document.documentElement.hasAttribute('data-meo-prepare-flowchart'),
        diagramEngine: !!(window.__meoMermaidSystem || window.mermaid),
        scrollTop: mode === 'preview' ? preview?.contentDocument?.scrollingElement?.scrollTop
          : host?.querySelector('.cm-scroller')?.scrollTop,
        image: kind.endsWith('cover') && [...(content?.querySelectorAll('img') ?? [])]
          .some(img => img.complete && img.naturalWidth > 0 && visible(img)
            && (img.currentSrc.endsWith('R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==')
              || img.currentSrc.endsWith('/opening-cover.gif'))),
        table: has('.meo-md-html-table tbody td,table tbody td'), math: has('.katex'),
        diagram: has('.meo-mermaid-svg-wrapper svg,.meo-export-mermaid.is-rendered .meo-export-mermaid-svg svg'), code: colors.size >= 3,
        loading: has('.meo-mermaid-loading,[aria-busy="true"]'), strong: has('.meo-md-strong,strong'),
        raw: has('.meo-mermaid-editing-preview') || [...(content?.querySelectorAll('.cm-line') ?? [])]
          .some(line => visible(line) && /^`{3}mermaid/.test(line.textContent)) };
      const ready = status.mode === mode && content && visible(content) && !status.loading
        && (mode === 'source' ? status.sourceInk && content.textContent.includes('**Rendered marker**') && !status.diagram
          && (switching || !status.diagramEngine && !status.prepareFlowchart)
          : status.strong && !status.raw && (!kind.endsWith('cover') || status.image) && (kind === 'original' || (kind === 'code' ? status.code
            : status.table && (kind === 'table' || kind === 'table-first' || status.diagram && status.math))));
      samples.exposed++;
      samples.first ??= { ...status, time: performance.now() };
      samples.last = status;
      if (!ready) {
        samples.incomplete++;
        samples.failure ??= { ...status, time: performance.now() };
      }
      else samples.ready ??= performance.now();
    }
    requestAnimationFrame(sample);
  };
  requestAnimationFrame(sample);
}

// Puppeteer pauses newly attached Webview workers until its CDP session
// resumes them. Keep that session and the test clock independent of the VS Code
// extension host, which can be busy synchronizing a huge Markdown document.
exports.run = async () => {
  const vscode = require('vscode');
  const workspace = path.join(process.env.MEO_PERF_OUTPUT, 'workspace');
  assert.equal(vscode.workspace.workspaceFolders[0].uri.fsPath.toLowerCase(), workspace.toLowerCase());
  const extension = vscode.extensions.getExtension('huangko555.meo-enhanced');
  await vscode.workspace.getConfiguration('files').update('autoSave', 'off', vscode.ConfigurationTarget.Workspace);
  await vscode.workspace.getConfiguration('meoEnhanced.performance').update('largeDocumentOptimization',
    process.env.MEO_OPENING_MODE === 'source' && !rememberSource, vscode.ConfigurationTarget.Workspace);
  async function perform(action, file) {
    if (action === 'active') return extension.isActive;
    if (action === 'save') return vscode.commands.executeCommand('workbench.action.files.save');
    if (action === 'close') return vscode.commands.executeCommand('workbench.action.closeActiveEditor');
    assert.equal(path.dirname(file), workspace);
    const uri = vscode.Uri.file(file);
    if (action === 'verifyActive') {
      const active = vscode.window.tabGroups.activeTabGroup.activeTab;
      const document = vscode.workspace.textDocuments.find(item => item.uri.toString() === uri.toString());
      return { active: active?.input?.uri?.toString() === uri.toString(), lines: document?.lineCount };
    }
    if (action === 'open') {
      // Observe the native document handoff without pre-opening or reading it.
      // Both clocks use process-relative Node performance.now() in this host.
      let documentAt;
      const listener = vscode.workspace.onDidOpenTextDocument(document => {
        if (document.uri.toString() === uri.toString()) documentAt ??= performance.now();
      });
      try {
        await vscode.commands.executeCommand('vscode.openWith', uri, 'meoEnhanced.editor', { preview: false });
        return documentAt;
      } finally { listener.dispose(); }
    }
    assert.equal(action, 'closeFile');
    const tabs = vscode.window.tabGroups.all.flatMap(g => g.tabs).filter(t => t.input?.uri?.toString() === uri.toString());
    assert.equal(tabs.length, 1);
    assert.ok(await vscode.window.tabGroups.close(tabs));
  }
  const driver = new Worker(__filename, { workerData: { version: vscode.version, extensionPath: extension.extensionPath } });
  await new Promise((resolve, reject) => {
    driver.on('message', async ({ id, action, file }) => {
      try { driver.postMessage({ id, value: await perform(action, file) }); }
      catch (error) { driver.postMessage({ id, error: String(error.stack || error) }); }
    });
    driver.once('error', reject);
    driver.once('exit', code => code === 0 ? resolve() : reject(new Error('Opening driver exited with code ' + code)));
  });
};

let sequence = 0;
function host(action, file) {
  const id = ++sequence;
  return new Promise((resolve, reject) => {
    const accept = result => {
      if (result.id !== id) return;
      parentPort.off('message', accept);
      if (result.error) reject(new Error(result.error)); else resolve(result.value);
    };
    parentPort.on('message', accept);
    parentPort.postMessage({ id, action, file });
  });
}

const existingOpening = process.env.MEO_OPENING_EXISTING === '1';
const phasesFor = size => size >= 32 * 1024 * 1024 ? ['first'] : ['first', 'second'];

function openingFixture(original) {
  const bytes = fs.readFileSync(original);
  const source = bytes.toString('utf8');
  // Prefer a byte-identical fixture when the opening already affords both
  // an unambiguous typing target and a separate Live formatting assertion.
  const head = source.slice(0, 1024);
  const heading = /^# ([^\r\n*_`<>[\]]+)$/m.exec(head);
  const strong = /\*\*([^*\r\n]+)\*\*/.exec(head);
  const kind = process.env.MEO_OPENING_CONTENT ?? 'original';
  const exact = !!(kind === 'original' && heading && strong && !source.includes('\r') && !source.startsWith('\ufeff'));
  const body = process.env.MEO_OPENING_SHORT === '1' ? source.split(/\r?\n/, 150).join('\n') : source.replaceAll('\r\n', '\n');
  const text = exact ? source : (kind === 'leading' || kind === 'table-first' ? '' : 'Opening probe\n\n**Rendered marker**\n\n')
    + richPrefix(source, kind) + body + (tailImage ? '\n\n## Meo tail image\n\n![Tail](opening-cover.gif)\n\nTail marker' : '');
  return { bytes, text, kind, exact, heading, strong };
}

// Create the same bytes before VS Code starts watching the workspace. A
// just-created file may separately trigger Markdown language server indexing.
if (isMainThread && require.main === module && process.argv[2] === '--prepare-opening') {
  assert.ok(existingOpening);
  const { text, kind } = openingFixture(process.env.MEO_PERF_DOCUMENT);
  const workspace = path.join(process.env.MEO_PERF_OUTPUT, 'workspace');
  for (const phase of phasesFor(Buffer.byteLength(text))) {
    fs.writeFileSync(path.join(workspace, phase + '.md'), text, { flag: 'wx' });
  }
  if (kind === 'localcover' || tailImage) fs.writeFileSync(path.join(workspace, 'opening-cover.gif'), Buffer.from(coverGif, 'base64'), { flag: 'wx' });
}

async function measure() {
  const original = process.env.MEO_PERF_DOCUMENT, output = process.env.MEO_PERF_OUTPUT;
  const workspace = path.join(output, 'workspace'), mode = process.env.MEO_OPENING_MODE;
  assert.ok(['live', 'source', 'preview'].includes(mode));
  async function selectMode(browser) {
    // VS Code extension tests use process-local globalState. Seed the mode
    // via the UI, then measure a fresh Webview with an active extension.
    const file = path.join(workspace, 'seed.md');
    fs.writeFileSync(file, '# Seed\n\nA **small** document.', { flag: 'wx' });
    await host('open', file);
    const until = performance.now() + 30000;
    while (performance.now() < until) {
      for (const page of await browser.pages()) for (const frame of page.frames()) {
        if (frame.detached || !frame.parentFrame()?.url().startsWith('vscode-webview:')) continue;
        if (!await frame.evaluate(() => !!document.querySelector('#app .cm-content') && !document.querySelector('.meo-startup-loading')).catch(() => false)) continue;
        await frame.evaluate(mode => document.querySelector('button[data-mode="' + mode + '"]').click(), mode);
        await frame.waitForFunction(mode => document.getElementById('app').dataset.mode === mode
          && document.querySelector('button[data-mode="' + mode + '"][aria-selected="true"]')
          && (mode === 'source' ? document.querySelector('.cm-content').textContent.includes('**small**')
            : document.querySelector('.preview-frame')?.contentDocument?.querySelector('strong')
              && !document.querySelector('.preview-frame').contentDocument.documentElement.inert), {}, mode);
        await wait(500);
        await host('close');
        while (!frame.detached && performance.now() < until) await wait(10);
        assert.ok(frame.detached, 'Seed Webview must detach before starting a new measurement');
        return;
      }
      await wait(20);
    }
    throw Error('Could not prepare mode preference');
  }
  const { bytes, text, kind, exact, heading, strong } = openingFixture(original);
  const targetHeading = exact && mode === 'live';
  const probe = targetHeading ? heading[1] : exact ? text.split('\n', 1)[0] : 'Opening probe';
  const marker = exact ? strong[1] : 'Rendered marker';
  const offset = targetHeading ? heading.index + heading[0].length : text.indexOf(probe) + probe.length;
  const result = { vscode: workerData.version, isolatedDriver: true, mode, kind, exact, profiled: process.env.MEO_PERF_PROFILE === '1',
    rememberSource, existingOpening, tailImage, bytes: Buffer.byteLength(text), lines: text.split('\n').length,
    fixture: hash(text), driver: hash(fs.readFileSync(__filename)), runs: [],
    previewWorker: hash(fs.readFileSync(path.join(workerData.extensionPath, 'dist/preview-render-worker.js'))),
    markdownWorker: hash(fs.readFileSync(path.join(workerData.extensionPath, 'webview/dist/markdown-parse-worker.js'))),
    build: hash(fs.readFileSync(path.join(workerData.extensionPath, 'webview/dist/index.js'))) };
  let browser, hostProfiler;
  try {
    browser = await puppeteer.connect({ browserURL: process.env.MEO_PERF_BROWSER_URL, defaultViewport: null });
    if (mode === 'preview' || mode === 'source' && (rememberSource || result.bytes < 300_000)) await selectMode(browser);
    if (!existingOpening && (kind === 'localcover' || tailImage)) fs.writeFileSync(path.join(workspace, 'opening-cover.gif'), Buffer.from(coverGif, 'base64'), { flag: 'wx' });
    // Isolate giant-file samples in fresh processes so the previous Webview's
    // outstanding disposal and heap collection do not overlap the next load.
    for (const phase of phasesFor(result.bytes)) {
      const file = path.join(workspace, phase + '.md');
      assert.notEqual(file.toLowerCase(), path.resolve(original).toLowerCase());
      if (existingOpening) assert.ok(fs.readFileSync(file, 'utf8') === text, 'Existing fixture changed before open');
      else fs.writeFileSync(file, text, { flag: 'wx' });
      const run = { phase, activeBeforeOpen: await host('active') };
      result.runs.push(run);
      if (result.profiled) {
        const { Session } = require('node:inspector/promises');
        hostProfiler = new Session();
        hostProfiler.connectToMainThread();
        await hostProfiler.post('Profiler.enable');
        await hostProfiler.post('Profiler.start');
      }
      let failure;
      const wall = Date.now(), start = performance.now();
      const opening = host('open', file)
        .then(documentAt => {
          run.commandMs = performance.now() - start;
          if (documentAt !== undefined) run.documentMs = documentAt - start;
        }, error => { failure = error; });
      let frame, profiling;
      const stopProfile = async () => {
        if (!result.profiled) return;
        const host = await hostProfiler.post('Profiler.stop');
        hostProfiler.disconnect();
        hostProfiler = undefined;
        fs.writeFileSync(path.join(output, phase + '-host.cpuprofile'), JSON.stringify(host.profile));
        assert.equal(profiling, frame, 'The opening profile must belong to the measured Webview');
        const { profile } = await frame.client.send('Profiler.stop');
        fs.writeFileSync(path.join(output, phase + '.cpuprofile'), JSON.stringify(profile));
        await frame.client.send('Profiler.disable');
      };
      while (!frame && performance.now() - start < 60000) {
        if (failure) throw failure;
        for (const page of await browser.pages()) for (const target of page.frames()) {
          if (target.detached || !target.parentFrame()?.url().startsWith('vscode-webview:')) continue;
          try {
            if (result.profiled && (!profiling || profiling.detached) && await target.evaluate(() => !!document.getElementById('app'))) {
              await target.client.send('Profiler.enable');
              await target.client.send('Profiler.start');
              run.profileStart = await target.evaluate(() => performance.now());
              profiling = target;
            }
            if (kind !== 'original' || mode === 'preview') await target.evaluate(observeOpening, kind, mode);
            if (await target.evaluate(mode => !!document.querySelector(mode === 'preview' ? '#app .preview-frame' : '#app .editor-host .cm-content'), mode)) {
              frame = target; break;
            }
          } catch (error) {
            if (!/detached|Execution context was destroyed|Cannot find context|Target closed/i.test(String(error))) throw error;
          }
        }
        if (!frame) await wait(10);
      }
      assert.ok(frame, 'Editor failed to mount');
      run.mountedMs = performance.now() - start;
      if (kind !== 'original' || mode === 'preview') {
        await frame.waitForFunction(() => window.__openingSamples?.ready || window.__openingSamples?.exposed > 350,
          { timeout: mode === 'preview' ? 30000 : 15000 }).catch(() => {});
        run.frames = await frame.evaluate(() => window.__openingSamples);
        fs.writeFileSync(path.join(output, 'frames.json'), JSON.stringify(run.frames));
        if (!run.frames?.ready) await frame.page().screenshot({ path: path.join(output, 'editor.png') });
        assert.ok(run.frames?.ready, 'Expected visible opening widgets never settled');
        if (kind === 'leading' || kind === 'table-first') assert.ok(run.frames.first.scrollTop <= 1, 'Opening must show the top of the first block');
      }
      if (mode === 'preview') {
        await frame.waitForFunction(() => {
          const panel = document.querySelector('.preview-frame');
          return !!document.querySelector('button[data-mode="preview"][aria-selected="true"]')
            && !panel.closest('[hidden],[inert]') && !document.querySelector('.meo-startup-loading')
            && panel.contentDocument.scrollingElement.scrollHeight > panel.contentWindow.innerHeight;
        });
        run.readyMs = performance.now() - start;
        Object.assign(run, await frame.evaluate(() => ({ marks: performance.getEntriesByType('mark')
          .filter(e => e.name.startsWith('meo.')).map(e => [e.name, e.startTime]), origin: performance.timeOrigin })));
        run.navigationMs = run.origin - wall;
        if (process.env.MEO_OPENING_FULL === '1' && text.length >= 1_000_000) {
          await frame.waitForFunction(() => document.querySelector('.preview-frame')?.contentDocument
            ?.documentElement.dataset.meoPreviewWindowed === 'true', { timeout: 30000 });
          await frame.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
          run.completeMs = performance.now() - start;
        }
        run.frames = await frame.evaluate(() => {
          window.__openingSamples.stop = true;
          return window.__openingSamples;
        });
        const target = process.env.MEO_OPENING_SWITCH;
        if (target) await checkOpeningSwitch(frame, target, run, output);
        await frame.evaluate(() => document.querySelector('.preview-frame').contentWindow.focus());
        await frame.page().keyboard.press('PageDown');
        await frame.waitForFunction(() => document.querySelector('.preview-frame').contentDocument.scrollingElement.scrollTop > 0);
        run.interactiveMs = performance.now() - start;
        if (text.length >= 1_000_000) {
          await frame.waitForFunction(() => document.querySelector('.preview-frame')?.contentDocument
            ?.documentElement.dataset.meoPreviewWindowed === 'true', { timeout: 30000 });
          await frame.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
          run.completeMs ??= performance.now() - start;
          assert.ok(await frame.evaluate(() => document.querySelector('.preview-frame').contentDocument.scrollingElement.scrollTop > 0),
            'Full Preview must preserve reading progress');
          const navigate = process.env.MEO_OPENING_NAVIGATION === '1';
          if (navigate) {
            const end = performance.now();
            await frame.page().keyboard.press('End');
            const visibleEnd = () => {
              const doc = document.querySelector('.preview-frame').contentDocument;
              const scroll = doc.scrollingElement;
              if (scroll.scrollHeight - scroll.clientHeight - scroll.scrollTop > 2) return false;
              // An estimated spacer can reach the end before any actual
              // content does. Require a visible last window and no bottom gap.
              const visible = node => {
                const box = node.getBoundingClientRect();
                return box.height > 0 && box.top < scroll.clientHeight && box.bottom > 0;
              };
              return [...doc.querySelectorAll('[data-meo-preview-block]')].some(visible)
                && ![...doc.querySelectorAll('[data-meo-preview-gap]')].some(visible);
            };
            await frame.waitForFunction(visibleEnd, { timeout: 15000 }).catch(async error => {
              run.jumpFailure = await frame.evaluate(() => {
                const doc = document.querySelector('.preview-frame').contentDocument;
                const scroll = doc.scrollingElement;
                const nodes = [...doc.querySelectorAll('[data-meo-preview-block],[data-meo-preview-gap]')];
                return { top: scroll.scrollTop, height: scroll.scrollHeight, viewport: scroll.clientHeight,
                  focus: document.activeElement?.className, active: doc.activeElement?.tagName,
                  tail: nodes.slice(-6).map(node => ({ block: node.dataset.meoPreviewBlock, gap: node.dataset.meoPreviewGap,
                    line: node.dataset.sourceLine, top: node.getBoundingClientRect().top, bottom: node.getBoundingClientRect().bottom })) };
              });
              await frame.page().screenshot({ path: path.join(output, 'end-failure.png') });
              throw error;
            });
            if (tailImage) run.endHasFootnotes = await frame.evaluate(() =>
              !!document.querySelector('.preview-frame').contentDocument.querySelector('.footnotes,[role="doc-endnotes"],.meo-export-footnotes,[data-meo-preview-footnotes]'));
            run.jumpEndMs = performance.now() - end;
            await frame.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
            await new Promise(resolve => setTimeout(resolve, 100));
            assert.ok(await frame.evaluate(visibleEnd), 'Preview drifted away from the last visible window');
          }
          const home = performance.now();
          await frame.page().keyboard.press('Home');
          await frame.waitForFunction(() => document.querySelector('.preview-frame').contentDocument.scrollingElement.scrollTop < 1);
          if (kind === 'rich' || kind === 'leading' || kind.endsWith('cover')) await frame.waitForFunction(needImage => {
            const doc = document.querySelector('.preview-frame').contentDocument;
            return (!needImage || [...doc.images].some(img => img.complete && img.naturalWidth && img.getBoundingClientRect().height))
              && doc.querySelector('.meo-export-mermaid.is-rendered .meo-export-mermaid-svg svg') && doc.querySelector('.katex') && doc.querySelector('table tbody td');
          }, {}, kind.endsWith('cover'));
          if (navigate) run.jumpHomeMs = performance.now() - home;
        }
        if (process.env.MEO_OPENING_NAVIGATION === '1') await frame.page().screenshot({ path: path.join(output, 'editor.png') });
        if (tailImage) {
          // Preview moves footnotes after the final body block. Test that
          // block separately via the document's own link, even with a footer.
          const jump = performance.now();
          await frame.evaluate(() => document.querySelector('.preview-frame').contentDocument
            .querySelector('a[data-meo-preview-href="#meo-tail-image"]').click());
          await verifyTailImage(frame, mode);
          run.tailImageMs = performance.now() - jump;
        }
        await checkRichNavigation(frame, text, mode, run, output);
        await opening;
        await stopProfile();
        assert.ok(run.frames.covered > 0 && run.frames.exposed > 0);
        assert.equal(run.frames.incomplete, 0, 'Preview exposed unfinished content');
        assert.equal(fs.readFileSync(file, 'utf8'), text);
        // As with the mode seed, let the extension host persist the return
        // to Preview before closing the panel and opening the second sample.
        if (target && phase === 'first' && phasesFor(result.bytes).length > 1) await wait(500);
        await host('close');
        const closing = performance.now() + 5000;
        while (!frame.detached && performance.now() < closing) await wait(20);
        assert.ok(frame.detached, 'The previous preview must detach before opening another document');
        continue;
      }
      await frame.waitForFunction((mode, probe, marker) => {
        const app = document.getElementById('app'), host = document.querySelector('.editor-host');
        const content = host?.querySelector('.cm-content');
        if (app?.dataset.mode !== mode || !host || host.hidden || host.inert || !content?.isContentEditable
          || !content.checkVisibility({ visibilityProperty: true }) || content.closest('[inert],[aria-busy="true"]')
          || !document.querySelector('.editor-loading')?.hidden || document.querySelector('.meo-startup-loading')
          || !document.querySelector('button[data-mode="' + mode + '"][aria-selected="true"]')
          || !content.textContent.includes(probe)) return false;
        if (mode === 'live' ? ![...content.querySelectorAll('.meo-md-strong')].some(el => el.textContent.includes(marker))
          : !content.textContent.includes('**' + marker + '**')) return false;
        const visible = node => { const r = node.getBoundingClientRect(); return r.height && r.bottom > 0 && r.top < innerHeight; };
        if ([...host.querySelectorAll('[aria-busy="true"],img')].some(node =>
          visible(node) && (node.getAttribute('aria-busy') === 'true' || (node.tagName === 'IMG' && !node.complete)))) return false;
        const line = [...content.querySelectorAll('.cm-line')].find(el => el.textContent.endsWith(probe));
        if (!line || !visible(line)) return false;
        const key = [line.getBoundingClientRect().top, content.offsetHeight, content.textContent].join('|');
        const stable = window.__openingFrame === key;
        window.__openingFrame = key;
        return stable;
      }, { timeout: 60000 }, mode, probe, marker);
      run.readyMs = performance.now() - start;
      const waitForFull = async () => {
        await frame.waitForFunction(() => performance.getEntriesByName('meo.open.complete').length > 0, { timeout: 60000 });
        await frame.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
        run.completeMs = performance.now() - start;
      };
      if (process.env.MEO_OPENING_FULL === '1') {
        run.waitedBeforeInput = true;
        if (mode === 'source') {
          await opening;
          if (failure) throw failure;
          const state = await host('verifyActive', file);
          assert.ok(state.active, 'Source editor must be the active workbench tab');
          assert.equal(state.lines, result.lines, 'The Host must own the complete Source document');
          run.completeMs = performance.now() - start;
        } else await waitForFull();
      }
      run.hadFocus = await frame.evaluate(() => document.hasFocus());
      const clickTarget = targetHeading || kind === 'leading' || kind === 'table-first';
      if (clickTarget) {
        const line = await frame.evaluateHandle(probe =>
          [...document.querySelectorAll('.editor-host .cm-line')].find(el => el.textContent.endsWith(probe)), probe);
        run.clickLine = await line.evaluate(el => {
          const rect = el.getBoundingClientRect();
          el.addEventListener('pointerdown', event => { window.__openingPointer = event.isTrusted; },
            { capture: true, once: true });
          return { top: rect.top, height: rect.height, scrollTop: el.closest('.cm-scroller').scrollTop };
        });
        await line.asElement().click();
        await line.dispose();
        // The workbench can acknowledge CDP input while the nested Webview
        // is still receiving the click. Account for delivery before typing.
        await frame.waitForFunction(() => window.__openingPointer, { timeout: 5000 }).catch(async error => {
          await frame.page().screenshot({ path: path.join(output, 'pointer-failure.png') });
          throw new Error('The workbench did not deliver the first click to the target line', { cause: error });
        });
        run.pointerReadyMs = performance.now() - start;
        await frame.page().keyboard.press('End');
      }
      const beforeKey = await frame.evaluate((probe, targetHeading) => {
        const content = document.querySelector('.editor-host .cm-content');
        const line = [...content.querySelectorAll('.cm-line')].find(el => el.textContent.endsWith(probe));
        content.focus({ preventScroll: true });
        if (!targetHeading) {
          const range = document.createRange();
          range.selectNodeContents(line); range.collapse(false);
          const selection = getSelection(); selection.removeAllRanges(); selection.addRange(range);
        }
        window.__openingPaint = new Promise(resolve => content.addEventListener('input', event => {
          const inputAt = performance.now();
          requestAnimationFrame(() => requestAnimationFrame(() => resolve({
            trusted: event.isTrusted, painted: content.textContent.includes(probe + 'x'),
            inputPaintMs: performance.now() - inputAt
          })));
        }, { once: true, capture: true }));
        const selection = getSelection(), range = document.createRange();
        range.selectNodeContents(line);
        const onTarget = line.contains(selection.focusNode);
        if (onTarget) range.setEnd(selection.focusNode, selection.focusOffset);
        const lines = [...content.querySelectorAll('.cm-line')];
        return { onTarget, atEnd: onTarget && range.toString().endsWith(probe),
          diagramEngine: !!(window.__meoMermaidSystem || window.mermaid),
          pointerReceived: window.__openingPointer, targetLine: lines.indexOf(line), focusLine: lines.findIndex(el => el.contains(selection.focusNode)),
          targetTop: line.getBoundingClientRect().top, scrollTop: content.closest('.cm-scroller').scrollTop,
          navigation: performance.timeOrigin, viewport: [innerWidth, innerHeight], focused: document.hasFocus(),
          marks: performance.getEntriesByType('mark').filter(e => e.name.startsWith('meo.')).map(e => [e.name, e.startTime]),
          loads: performance.getEntriesByType('resource').filter(e => /(?:worker|index|editor|bootstrap|chunk-[\w-]+)\.js/.test(e.name))
            .map(e => [e.name.split('/').pop().split('?')[0], Math.round(e.startTime), Math.round(e.responseEnd)]).slice(0,20) };
      }, probe, clickTarget);
      run.navigationMs = beforeKey.navigation - wall;
      Object.assign(run, beforeKey);
      if (mode === 'source') assert.equal(beforeKey.diagramEngine, false,
        'Source must not execute a diagram engine while opening or receiving the first click');
      if (!run.onTarget || !run.atEnd) await frame.page().screenshot({ path: path.join(output, 'caret-failure.png') });
      if (clickTarget) assert.ok(run.pointerReceived, 'The focused editor must receive the first trusted click');
      assert.ok(run.onTarget && run.atEnd, 'Caret must be at the end of the intended line before typing');
      await frame.page().keyboard.type('x');
      const paint = await frame.evaluate(() => Promise.race([window.__openingPaint,
        new Promise((_, reject) => setTimeout(() => reject(Error('Input missing')), 10000))]));
      run.editableMs = performance.now() - start;
      Object.assign(run, paint);
      assert.ok(paint.trusted && paint.painted, 'First trusted edit must be visible');
      if (run.marks.some(([name]) => name === 'meo.open.visible')) {
        if (!run.waitedBeforeInput) await waitForFull();
        run.marks = await frame.evaluate(() => performance.getEntriesByType('mark')
          .filter(e => e.name.startsWith('meo.')).map(e => [e.name, e.startTime]));
        assert.ok(await frame.evaluate((probe, marker) => {
          const content = document.querySelector('.editor-host .cm-content');
          return content.textContent.includes(probe + 'x')
            && [...content.querySelectorAll('.meo-md-strong')].some(el => el.textContent.includes(marker));
        }, probe, marker), 'Full publication must keep the formatted opening and the first edit in view');
      }
      // End opening observations before deliberately scrolling all widgets off screen.
      await stopProfile();
      if (kind !== 'original') run.frames = await frame.evaluate(() => {
        window.__openingSamples.stop = true;
        return window.__openingSamples;
      });
      if (process.env.MEO_OPENING_NAVIGATION === '1') {
        const host = await frame.$('.editor-host');
        await host.screenshot({ path: path.join(output, 'editor.png') });
        await host.dispose();
        const keyboard = frame.page().keyboard;
        for (const key of ['End', 'Home']) {
          const at = performance.now();
          await keyboard.down('Control');
          try { await keyboard.press(key); } finally { await keyboard.up('Control'); }
          await frame.waitForFunction((key, probe, lastLine) => {
            const scroller = document.querySelector('.editor-host .cm-scroller');
            // Short documents have a viewport and scroll-beyond-end padding
            // larger than 5% of their height. Check the actual final caret,
            // visible final row and its text instead of a scroll percentage.
            if (key === 'End' && lastLine !== null) {
              const selection = document.getSelection();
              const line = [...scroller.querySelectorAll('.cm-content .cm-line')].at(-1);
              if (!line || !selection?.isCollapsed || !line.contains(selection.focusNode)) return false;
              const rect = line.getBoundingClientRect(), bounds = scroller.getBoundingClientRect();
              const tail = document.createRange();
              tail.selectNodeContents(line);
              tail.setStart(selection.focusNode, selection.focusOffset);
              return rect.bottom > bounds.top && rect.top < bounds.bottom && !tail.toString()
                && line.textContent === lastLine && scroller.scrollTop > 0;
            }
            return key === 'End' ? scroller.scrollTop > scroller.scrollHeight * 0.95
              : scroller.scrollTop < 100 && scroller.querySelector('.cm-content').textContent.includes(probe + 'x');
          }, { timeout: 15000 }, key, probe, process.env.MEO_OPENING_SHORT === '1' || (kind === 'original' && result.lines <= 150)
            ? text.slice(text.lastIndexOf('\n') + 1) : null).catch(async error => {
            run.jumpFailure = await frame.evaluate((key, probe) => {
              const scroller = document.querySelector('.editor-host .cm-scroller');
              return { key, scrollTop: scroller.scrollTop, height: scroller.scrollHeight,
                focused: document.activeElement?.className,
                editedLine: scroller.querySelector('.cm-content').textContent.includes(probe + 'x') };
            }, key, probe);
            throw error;
          });
          if (tailImage && key === 'End') await verifyTailImage(frame, mode);
          run['jump' + key + 'Ms'] = performance.now() - at;
          if (key === 'Home') {
            await wait(300);
            assert.ok(await frame.evaluate(() => document.querySelector('.editor-host .cm-scroller').scrollTop < 100),
              'The first block must remain in view after its layout settles');
          }
        }
      }
      await checkRichNavigation(frame, text, mode, run, output);
      await opening;
      if (failure) throw failure;
      await host('save');
      const expected = text.slice(0, offset) + 'x' + text.slice(offset);
      const size = Buffer.byteLength(expected);
      const saved = () => fs.statSync(file).size === size && fs.readFileSync(file, 'utf8') === expected;
      const deadline = performance.now() + 10000;
      while (!saved() && performance.now() < deadline) await wait(25);
      assert.ok(saved(), 'Saved file must equal the entire edited document');
      if (run.frames) {
        assert.ok(run.frames.covered > 0 && run.frames.exposed > 0);
        assert.equal(run.frames.incomplete, 0, 'Uncovered frames must show finished widgets, including during full publication');
      }
      await host('closeFile', file);
      await wait(300);
    }
    result.passed = true;
  } catch (error) { result.error = String(error.stack || error); throw error; }
  finally {
    hostProfiler?.disconnect();
    browser?.disconnect();
    result.originalUnchanged = bytes.equals(fs.readFileSync(original));
    fs.writeFileSync(path.join(output, 'result.json'), JSON.stringify(result, null, 2));
    assert.ok(result.originalUnchanged);
  }
}

if (!isMainThread) measure().catch(error => { throw error; });
