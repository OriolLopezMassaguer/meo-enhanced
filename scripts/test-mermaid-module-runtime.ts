import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { pathToFileURL } from 'node:url';
import { launchTestBrowser, closeTestBrowser } from './browser-test-helpers';
import exportRuntime from '../src/export/runtime';
import { openingMermaidHints } from '../src/extension/webviewResourceHints';

const topFlowchart = '~~~mermaid\r\nflowchart LR; A-->B\r\n~~~\r\n';
const shouldPrepareOpeningFlowchart = (...args: Parameters<typeof openingMermaidHints>) =>
  openingMermaidHints(...args).prepareOpeningFlowchart;
assert.equal(openingMermaidHints(topFlowchart, 'source', false).preloadMermaid, false);
assert.equal(openingMermaidHints(topFlowchart + 'x'.repeat(500_000), 'live', true).preloadMermaid, false);
assert.equal(openingMermaidHints('x\n'.repeat(500_000) + topFlowchart, 'preview', false).preloadMermaid, false);
assert.equal(openingMermaidHints('~~~mermaid\nsequenceDiagram\nA->>B: Hi\n~~~', 'live', false).preloadMermaid, true);
assert.ok(shouldPrepareOpeningFlowchart(topFlowchart, 'live', false));
assert.ok(shouldPrepareOpeningFlowchart(topFlowchart, 'preview', true));
assert.ok(shouldPrepareOpeningFlowchart('# Title\n\n| A | B |\n|---|---|\n| 1 | 2 |\n\n' + topFlowchart, 'live', false));
assert.ok(!shouldPrepareOpeningFlowchart(topFlowchart, 'source', false));
assert.ok(!shouldPrepareOpeningFlowchart(topFlowchart + 'x'.repeat(500_000), 'live', true));
for (const other of ['Mermaid in prose', '~~~mermaid\nflowchart LR; A-->B',
  '~~~mermaid\nsequenceDiagram\nA->>B: Hi\n~~~', '~~~mermaid\nflowchart LR\n%%{init:{}}%%\n~~~',
  '~~~text\n' + topFlowchart, '<!--\n' + topFlowchart, '\n'.repeat(10) + topFlowchart, 'x\n'.repeat(1500) + topFlowchart]) {
  assert.ok(!shouldPrepareOpeningFlowchart(other, 'live', false));
}

const dist = path.resolve('webview/dist/mermaid');
assert.ok(fs.existsSync(path.join(dist, 'mermaidRuntime.js')), 'Build the production Webview first');
const build = await Bun.build({ entrypoints: ['scripts/test-preview-mermaid-runtime-entry.ts'], target: 'browser', format: 'iife' });
assert.ok(build.success, build.logs.map(String).join('\n'));
const entry = await build.outputs[0]!.text();
let failElkOnce = false;
let delayElkOnce = false;
let failDependencyOnce = false;
let failBranchOnce: string | undefined;
let holdRuntimeModuleOnce = false;
let releaseHeldRuntimeModule: (() => void) | null = null;
let markHeldRuntimeModuleRequest: (() => void) | null = null;
const moduleRequests = new Map<string, number>();
const preloadNames: string[] = JSON.parse(fs.readFileSync(path.join(dist, 'preload.json'), 'utf8'));
const server = Bun.serve({ hostname: '127.0.0.1', port: 0, async fetch(request) {
  const pathname = new URL(request.url).pathname;
  if (pathname === '/entry.js') return new Response(entry, { headers: { 'content-type': 'text/javascript' } });
  if (pathname === '/classic.js') return new Response(Bun.file('webview/dist/mermaid.min.js'));
  if (pathname === '/reference.js') return new Response(Bun.file('node_modules/mermaid/dist/mermaid.min.js'));
  if (pathname.startsWith('/module/') || pathname.startsWith('/mermaid/')) {
    moduleRequests.set(pathname, (moduleRequests.get(pathname) ?? 0) + 1);
    if (pathname === failBranchOnce) {
      failBranchOnce = undefined;
      return new Response('Unavailable', { status: 503 });
    }
    if (pathname.endsWith('/mermaidRuntime.js') && holdRuntimeModuleOnce) {
      holdRuntimeModuleOnce = false;
      markHeldRuntimeModuleRequest?.();
      await new Promise<void>(resolve => { releaseHeldRuntimeModule = resolve; });
      releaseHeldRuntimeModule = null;
    }
    if (pathname.endsWith(`/${preloadNames[1]}`) && failDependencyOnce) {
      failDependencyOnce = false;
      return new Response('Unavailable', { status: 503 });
    }
    if (pathname.endsWith('/elk-worker-source.js') && failElkOnce) {
      failElkOnce = false;
      return new Response('Unavailable', { status: 503 });
    }
    if (pathname.endsWith('/elk-worker-source.js') && delayElkOnce) {
      delayElkOnce = false;
      await new Promise(resolve => setTimeout(resolve, 5_200));
    }
    const file = path.resolve(dist, pathname.replace(/^\/(?:module|mermaid)\//, ''));
    return file.startsWith(dist + path.sep) && fs.existsSync(file)
      ? new Response(Bun.file(file)) : new Response('Not found', { status: 404 });
  }
  return new Response('<!doctype html><html><head><meta charset="UTF-8">'
    + (new URL(request.url).searchParams.has('no-preload') ? '' : '<link rel="modulepreload" href="/module/mermaidRuntime.js">'
    + preloadNames.map(name => `<link rel="preload" as="script" crossorigin="anonymous" href="/module/${name}">`).join(''))
    + '<style>body{font:16px Arial}</style></head>'
    + '<body data-meo-mermaid-src="/classic.js" data-meo-mermaid-module-src="/module/mermaidRuntime.js">'
    + '<div id="source"></div><script src="/entry.js"></script></body></html>', { headers: {
    'content-type': 'text/html', 'content-security-policy': "default-src 'none'; script-src 'self'; style-src 'unsafe-inline'; connect-src 'self'; font-src 'self' data:; img-src data:; worker-src blob:"
  } });
} });
const browser = await launchTestBrowser().catch(error => { server.stop(true); throw error; });
try {
  const page = await browser.newPage();
  await page.evaluateOnNewDocument(() => {
    const scope = window as any, Native = Worker;
    scope.System = { original: true };
    scope.__layoutWorkers = 0; scope.__layoutJobs = 0;
    window.Worker = class extends Native {
      constructor(url: string | URL, options?: WorkerOptions) { super(url, options); scope.__layoutWorkers++; }
      postMessage(message: any, ...rest: any[]) {
        if (message.graph?.id) scope.__layoutJobs++;
        super.postMessage(message, ...rest);
      }
    };
  });
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(String(error)));
  await page.goto(server.url.href);
  await page.waitForFunction(() => (window as any).__loadMermaidRuntime);
  const paletteLookup = await page.evaluate(() => {
    const style = document.documentElement.style;
    const identity = () => (window as any).__mermaidIdentity().themeKey;
    const observer = new MutationObserver(() => {});
    observer.observe(document.body, { childList: true });
    try {
      style.setProperty('--meo-code-background', 'rgb(24 42 63)');
      const direct = identity();
      const writes = observer.takeRecords().length;
      style.setProperty('--meo-code-background', '#182a3f');
      const resolved = identity();
      style.setProperty('--meo-code-background', 'rgb(241 250 255)');
      return { writes, equivalent: direct === resolved, changed: direct !== identity() };
    } finally {
      observer.disconnect();
      style.removeProperty('--meo-code-background');
    }
  });
  assert.deepEqual(paletteLookup, { writes: 0, equivalent: true, changed: true },
    'resolved palette lookup avoids DOM probes and matches browser colors across theme changes');
  const sourceOnly = await page.evaluate(async () => {
    const scope = window as any;
    scope.__source = scope.__createSharedMermaidEditor({ parent: document.getElementById('source'),
      text: '# Source\n\n```mermaid\nflowchart LR; A-->B\n```', initialMode: 'source' });
    for (let index = 0; index < 4; index++) await new Promise(resolve => requestAnimationFrame(resolve));
    return { initialized: Boolean(scope.mermaid), classic: performance.getEntriesByType('resource').some(entry => entry.name.endsWith('/classic.js')) };
  });
  assert.deepEqual(sourceOnly, { initialized: false, classic: false }, 'Source may prefetch core modules without executing the diagram runtime');
  const loaded = await page.evaluate(async () => {
    const scope = window as any, first = scope.__loadMermaidRuntime(), second = scope.__loadMermaidRuntime();
    const samePending = first === second, [a, b] = await Promise.all([first, second]);
    return { samePending, sameRuntime: a === b && a === scope.mermaid,
      bytes: performance.getEntriesByType('resource').filter(entry => entry.name.includes('/module/'))
        .reduce((sum, entry) => sum + (entry as PerformanceResourceTiming).decodedBodySize, 0) };
  });
  assert.ok(loaded.samePending && loaded.sameRuntime, 'concurrent Live/Preview consumers share one module load and runtime');
  assert.ok(await page.evaluate(async () => {
    let taskRan = false;
    const channel = new MessageChannel();
    channel.port1.onmessage = () => { taskRan = true; channel.port1.close(); channel.port2.close(); };
    channel.port2.postMessage(null);
    await (window as any).__meoMermaidSystem.import(new URL('/module/core.js', location.href).href);
    return taskRan;
  }), 'Cached diagram imports must let queued interaction tasks run between rendering stages');
  for (const name of preloadNames) assert.equal(moduleRequests.get(`/module/${name}`), 1,
    `Prefetched ${name} must be reused without a second download`);
  assert.ok(await page.evaluate(() => (window as any).System.original), 'The private diagram loader must preserve an existing System global');
  const allModuleBytes = fs.readdirSync(dist).filter(name => name.endsWith('.js'))
    .reduce((bytes, name) => bytes + fs.statSync(path.join(dist, name)).size, 0);
  assert.ok(loaded.bytes < allModuleBytes / 2,
    'loading core cannot eagerly fetch every diagram engine');
  const samples = ['flowchart LR; A[One]-->B[Two]', 'sequenceDiagram\nAlice->>Bob: Hello',
    'classDiagram\nAnimal <|-- Duck', 'mindmap\n  root((Root))\n    A\n    B',
    '---\nconfig:\n  layout: elk\n---\nflowchart LR\n  A[One]-->B[Two]',
    'stateDiagram-v2\n  [*] --> Ready\n  Ready --> Done',
    'erDiagram\n  READER ||--o{ DOCUMENT : reads', 'pie title Shares\n  "One" : 30\n  "Two" : 70',
    'flowchart LR\n  A["$$x^2 + 1$$"] --> B[Result]',
    'flowchart TB\n  subgraph Outer[Outer title]\n    subgraph Inner[Inner title]\n      A[Start] --> B[Next]\n    end\n    C[Outside] --> A\n  end\n  B --> D[Finish]',
    'flowchart LR\n  A[Start] -->|First label| B[Middle]\n  B -->|Second label| C[Finish]\n  C --> A',
    'stateDiagram-v2\n  state Outer {\n    [*] --> Ready\n    Ready --> Done\n  }\n  Outer --> Finished'];
  const render = async (target: typeof page) => target.evaluate(async samples => {
    const runtime = (window as any).mermaid;
    runtime.initialize({ startOnLoad: false, securityLevel: 'strict', deterministicIds: true, theme: 'default' });
    const result = [];
    for (let index = 0; index < samples.length; index++) {
      const value = await runtime.render('fixture' + index, samples[index]);
      const host = document.createElement('div'); host.innerHTML = value.svg; document.body.append(host);
      const svg = host.querySelector('svg')!;
      result.push({ viewBox: svg.getAttribute('viewBox'), nodes: svg.querySelectorAll('.node,.actor,.classGroup').length });
    }
    return result;
  }, samples);
  const modular = await render(page);
  const layoutWork = await page.evaluate(() => ({ workers: (window as any).__layoutWorkers,
    jobs: (window as any).__layoutJobs, fetched: performance.getEntriesByType('resource').some(entry => entry.name.endsWith('/elk-worker-source.js')) }));
  assert.equal(layoutWork.workers, 1, 'Live/Preview diagram layouts share one real worker instead of creating one engine per graph');
  assert.ok(layoutWork.jobs >= 8 && layoutWork.fetched, 'the default ELK paths must execute through the packaged worker under the production CSP');
  for (const [name, count] of moduleRequests) {
    assert.equal(count, 1, `Static dependency preloads must share the script download for ${name}`);
  }
  assert.equal(await page.evaluate(async () => (await (window as any).__meoMermaidSystem.import(
    new URL('/module/elk-worker-source.js', location.href).href)).default),
    fs.readFileSync('node_modules/elkjs/lib/elk-worker.min.js', 'utf8'),
    'The lazy module must return the exact official worker source');
  const classic = await browser.newPage();
  await classic.goto(server.url.href);
  await classic.addScriptTag({ url: new URL('reference.js', server.url).href });
  assert.deepEqual(modular, await render(classic), 'official module and classic distributions retain graph geometry and node structure');
  const configHistory = (target: typeof page) => target.evaluate(async () => {
    const runtime = (window as any).mermaid, api = runtime.mermaidAPI;
    const snapshots: unknown[] = [];
    const read = () => {
      const config = api.getConfig();
      const original = JSON.stringify(config);
      config.theme = 'mutated';
      config.flowchart.curve = 'mutated';
      config.themeVariables.primaryColor = '#123abc';
      config.secure.push('mutated');
      if (config.example) {
        config.example.nested.value = 'mutated';
        config.example.items.push('mutated');
      }
      if (JSON.stringify(api.getConfig()) !== original) throw new Error('Configuration read leaked mutable data');
      snapshots.push(JSON.parse(original));
    };
    runtime.initialize({ startOnLoad: false, securityLevel: 'strict', theme: 'base',
      themeVariables: { primaryColor: '#674520' }, flowchart: { curve: 'linear' },
      example: { nested: { value: 'original' }, items: ['a', 'b', 'a'], optional: null } });
    read();
    api.updateSiteConfig({ flowchart: { curve: 'step' } });
    read();
    await runtime.parse('---\nconfig:\n  theme: dark\n  securityLevel: loose\n---\nflowchart LR; A-->B');
    read();
    api.reset();
    read();
    runtime.initialize({ startOnLoad: false, theme: 'forest', securityLevel: 'strict' });
    read();
    return snapshots;
  });
  assert.deepEqual(await configHistory(page), await configHistory(classic),
    'configuration copies must match upstream across overrides, directives, resets and theme changes');
  assert.ok(await page.evaluate(() => !performance.getEntriesByType('resource').some(entry => entry.name.endsWith('/classic.js'))));
  await page.evaluate(() => (window as any).__source.destroy());
  const warm = await browser.newPage();
  let flowchartModules: string[];
  let diagramModule: string;
  try {
    await warm.setCacheEnabled(false);
    let sourceRequests = 0;
    warm.on('request', request => { if (request.url().endsWith('/elk-worker-source.js')) sourceRequests++; });
    await warm.goto(server.url.href);
    const prepared = await warm.evaluate(async () => {
      const scope = window as any;
      const fence = '~~~mermaid\nflowchart LR; A-->B\n~~~';
      for (const text of ['Mermaid in prose', 'x\n'.repeat(1500) + fence,
        '~~~mermaid\nsequenceDiagram\nA->>B: Hello\n~~~', '~~~mermaid\nflowchart LR; A-->B']) {
        scope.__preloadOpeningFlowchart(text);
      }
      if (document.querySelector('link[data-meo-elk-preload]')) throw new Error('Unrelated or distant diagram hint');
      let workers = 0, jobs = 0;
      const NativeWorker = Worker;
      window.Worker = class extends NativeWorker {
        constructor(url: string | URL, options?: WorkerOptions) { super(url, options); workers++; }
        postMessage(message: any, ...rest: any[]) {
          if (message.graph?.id) jobs++;
          super.postMessage(message, ...rest);
        }
      };
      scope.__preloadOpeningFlowchart('# Title\n\n' + fence);
      scope.__preloadOpeningFlowchart(fence);
      const hint = document.querySelector<HTMLLinkElement>('link[data-meo-elk-preload]')!;
      await new Promise<void>((resolve, reject) => {
        hint.onload = () => resolve();
        hint.onerror = () => reject(new Error('Missing ELK preload'));
        setTimeout(() => reject(new Error('ELK preload timed out')), 5000);
      });
      const before = { workers, jobs, executed: !!scope.mermaid || !!scope.__meoMermaidSystem };
      const runtime = await scope.__loadMermaidRuntime();
      runtime.initialize({ startOnLoad: false, securityLevel: 'strict' });
      const { svg } = await runtime.render('warmOpening', 'flowchart LR; A-->B');
      return { before, workers, jobs, rendered: svg.includes('<svg') };
    });
    assert.deepEqual(prepared, { before: { workers: 0, jobs: 0, executed: false }, workers: 1, jobs: 1, rendered: true },
      'The hint only downloads assets and leaves worker admission to the renderer');
    assert.equal(sourceRequests, 1, 'The selected ELK layout must reuse the preloaded worker source');
    // Derive the expected graph from a real render, independent of bundle hashes.
    const modules = await warm.evaluate(() => {
      const entries: [string, any][] = Array.from((window as any).__meoMermaidSystem.entries());
      return { paths: entries.map(([url]) => new URL(url).pathname),
        diagram: new URL(entries.find(([, module]) => module.diagram)![0]).pathname };
    });
    flowchartModules = modules.paths.sort();
    const openingNames: string[] = JSON.parse(fs.readFileSync(path.join(dist, 'flowchart-preload.json'), 'utf8'));
    assert.deepEqual([...openingNames, 'elk-worker-source.js'].sort(), flowchartModules.map(name => path.basename(name)).sort(),
      'The opening manifest and the separately preloaded worker must cover exactly the rendered flowchart');
    diagramModule = modules.diagram;
  } finally { await warm.close(); }
  const opening = await browser.newPage();
  try {
    await opening.goto(server.url.href);
    await opening.evaluate(() => {
      const scope = window as any, Native = Worker;
      scope.__workers = scope.__jobs = 0;
      window.Worker = class extends Native {
        constructor(url: string | URL, options?: WorkerOptions) { super(url, options); scope.__workers++; }
        postMessage(message: any, ...rest: any[]) {
          if (message.graph?.id) scope.__jobs++;
          super.postMessage(message, ...rest);
        }
      };
      scope.__prepareOpeningFlowchart();
      if (document.querySelector('link[data-meo-elk-preload]')) throw new Error('Preloaded without Host hint');
      document.documentElement.setAttribute('data-meo-prepare-flowchart', '');
      scope.__prepareOpeningFlowchart();
      scope.__prepareOpeningFlowchart();
    });
    await opening.waitForFunction(() => (window as any).__workers === 1);
    await opening.waitForFunction(paths => paths.every(path =>
      (window as any).__meoMermaidSystem.get(new URL(path, location.href).href)), { timeout: 5000 }, flowchartModules);
    assert.deepEqual(await opening.evaluate(() => {
      const entries: [string, unknown][] = Array.from((window as any).__meoMermaidSystem.entries());
      return entries.map(([url]) => new URL(url).pathname).sort();
    }), flowchartModules, 'Prepare precisely the default flowchart modules before the first render');
    assert.deepEqual(await opening.evaluate(async () => {
      const scope = window as any;
      const before = { jobs: scope.__jobs, initialized: !!scope.mermaid };
      const runtime = await scope.__loadMermaidRuntime();
      runtime.initialize({ startOnLoad: false, securityLevel: 'strict' });
      const { svg } = await runtime.render('confirmedOpening', 'flowchart LR; A-->B');
      return { before, workers: scope.__workers, jobs: scope.__jobs, rendered: svg.includes('<svg') };
    }), { before: { jobs: 0, initialized: false }, workers: 1, jobs: 1, rendered: true },
    'Opening preparation must not render content and the real renderer must reuse its worker');
    await opening.evaluate((text) => {
      const scope = window as any;
      const app = document.createElement('div');
      app.id = 'app';
      app.dataset.mode = 'live';
      const host = document.createElement('div');
      host.className = 'editor-host';
      app.append(host);
      document.body.append(app);
      const loader = scope.__meoMermaidSystem;
      const budget = loader.hasOpeningRenderBudget;
      if (budget()) throw new Error('An interactive surface must keep yielding');
      host.inert = true;
      const editor = document.createElement('div');
      editor.className = 'cm-editor';
      host.append(editor);
      if (budget()) throw new Error('A mounted editor must keep yielding even under a cover');
      editor.remove();
      scope.__openingImports = 0;
      loader.hasOpeningRenderBudget = () => {
        const allowed = budget();
        if (allowed) scope.__openingImports++;
        return allowed;
      };
      scope.__prepareLeadingLiveDiagram('~~~text\n' + text);
      scope.__prepareLeadingLiveDiagram(text.trimEnd() + 'unfinished');
      scope.__prepareLeadingLiveDiagram(text);
      scope.__prepareLeadingLiveDiagram(text);
    }, topFlowchart);
    await opening.waitForFunction(() => (window as any).__jobs === 2);
    await opening.waitForFunction(() => !document.querySelector('div[aria-hidden="true"] svg'));
    assert.equal(await opening.evaluate(() => (window as any).__jobs), 2,
      'Only the closed leading Live fence starts layout and identical requests share it');
    assert.ok(await opening.evaluate(() => (window as any).__openingImports > 0),
      'The confirmed leading diagram must reuse the opening turn for cached imports');
    await opening.waitForFunction(() => !(window as any).__meoMermaidSystem.hasOpeningRenderBudget(),
      { timeout: 1000 });
  } finally { await opening.close(); }
  const retryBranch = await browser.newPage();
  try {
    await retryBranch.setCacheEnabled(false);
    await retryBranch.goto(server.url.href);
    failBranchOnce = diagramModule;
    const failed = retryBranch.waitForResponse(response =>
      new URL(response.url()).pathname === diagramModule && response.status() === 503, { timeout: 5000 });
    await retryBranch.evaluate(() => {
      document.documentElement.setAttribute('data-meo-prepare-flowchart', '');
      (window as any).__prepareOpeningFlowchart();
    });
    await failed;
    await retryBranch.waitForFunction(path =>
      !(window as any).__meoMermaidSystem.has(new URL(path, location.href).href), { timeout: 5000 }, diagramModule);
    assert.ok(await retryBranch.evaluate(async () => {
      const runtime = await (window as any).__loadMermaidRuntime();
      runtime.initialize({ startOnLoad: false, securityLevel: 'strict' });
      return (await runtime.render('retryBranch', 'flowchart LR; A-->B')).svg.includes('<svg');
    }), 'A transient failure in a speculative diagram import must allow a real render');
  } finally { await retryBranch.close(); }
  const retryOpening = await browser.newPage();
  try {
    await retryOpening.goto(new URL('?no-preload', server.url).href);
    failDependencyOnce = true;
    await retryOpening.evaluate(() => {
      document.documentElement.setAttribute('data-meo-prepare-flowchart', '');
      (window as any).__prepareOpeningFlowchart();
    });
    await retryOpening.waitForFunction(() => document.documentElement.dataset.meoMermaidRuntimeLoadAttempt === '1');
    assert.ok(await retryOpening.evaluate(async () =>
      typeof (await (window as any).__loadMermaidRuntime()).render === 'function'),
    'A failed early dependency must not poison the first real render');
  } finally { await retryOpening.close(); }
  const retry = await browser.newPage();
  await retry.goto(server.url.href);
  const retried = await retry.evaluate(async () => {
    const scope = window as any;
    document.body.dataset.meoMermaidModuleSrc = '/module/missing.js';
    let rejected = false;
    try { await scope.__loadMermaidRuntime(); } catch { rejected = true; }
    document.body.dataset.meoMermaidModuleSrc = '/module/mermaidRuntime.js';
    const runtime = await scope.__loadMermaidRuntime();
    return rejected && typeof runtime.render === 'function';
  });
  assert.ok(retried, 'a failed module URL cannot poison a later valid runtime request');
  const uncancelledRuntimeLoad = await browser.newPage();
  try {
    await uncancelledRuntimeLoad.goto(new URL('?no-preload', server.url).href);
    let heldRuntimeRequest!: () => void;
    const runtimeRequestStarted = new Promise<void>(resolve => { heldRuntimeRequest = resolve; });
    holdRuntimeModuleOnce = true;
    markHeldRuntimeModuleRequest = heldRuntimeRequest;
    await uncancelledRuntimeLoad.evaluate(() => {
      const scope = window as any;
      scope.__cancelledMermaidRuntimeController = new AbortController();
      scope.__cancelledMermaidRuntimeLoad = scope.__loadMermaidRuntime(
        scope.__cancelledMermaidRuntimeController.signal
      );
      scope.__sharedMermaidRuntimeLoad = scope.__loadMermaidRuntime();
    });
    await runtimeRequestStarted;
    assert.equal(await uncancelledRuntimeLoad.evaluate(async () => {
      const scope = window as any;
      scope.__cancelledMermaidRuntimeController.abort();
      return await scope.__cancelledMermaidRuntimeLoad.then(() => false, () => true);
    }), true, 'a cancelled caller must settle without cancelling an ordinary shared runtime caller');
    releaseHeldRuntimeModule?.();
    releaseHeldRuntimeModule = null;
    assert.ok(await uncancelledRuntimeLoad.evaluate(async () =>
      typeof (await (window as any).__sharedMermaidRuntimeLoad).render === 'function'
    ), 'an ordinary shared runtime caller must retain the pending load after another caller aborts');
  } finally {
    markHeldRuntimeModuleRequest = null;
    releaseHeldRuntimeModule?.();
    releaseHeldRuntimeModule = null;
    await uncancelledRuntimeLoad.close();
  }
  const siblingSignalRuntimeLoad = await browser.newPage();
  try {
    await siblingSignalRuntimeLoad.goto(new URL('?no-preload', server.url).href);
    let heldRuntimeRequest!: () => void;
    const runtimeRequestStarted = new Promise<void>(resolve => { heldRuntimeRequest = resolve; });
    holdRuntimeModuleOnce = true;
    markHeldRuntimeModuleRequest = heldRuntimeRequest;
    await siblingSignalRuntimeLoad.evaluate(() => {
      const scope = window as any;
      scope.__firstMermaidRuntimeController = new AbortController();
      scope.__secondMermaidRuntimeController = new AbortController();
      scope.__firstMermaidRuntimeLoad = scope.__loadMermaidRuntime(scope.__firstMermaidRuntimeController.signal);
      scope.__secondMermaidRuntimeLoad = scope.__loadMermaidRuntime(scope.__secondMermaidRuntimeController.signal);
    });
    await runtimeRequestStarted;
    assert.equal(await siblingSignalRuntimeLoad.evaluate(async () => {
      const scope = window as any;
      scope.__firstMermaidRuntimeController.abort();
      return await scope.__firstMermaidRuntimeLoad.then(() => false, () => true);
    }), true, 'one signal waiter may leave a shared runtime load');
    releaseHeldRuntimeModule?.();
    releaseHeldRuntimeModule = null;
    assert.ok(await siblingSignalRuntimeLoad.evaluate(async () =>
      typeof (await (window as any).__secondMermaidRuntimeLoad).render === 'function'
    ), 'a remaining signal waiter must retain the shared runtime load after its sibling aborts');
  } finally {
    markHeldRuntimeModuleRequest = null;
    releaseHeldRuntimeModule?.();
    releaseHeldRuntimeModule = null;
    await siblingSignalRuntimeLoad.close();
  }
  const abandonedRuntimeLoad = await browser.newPage();
  try {
    await abandonedRuntimeLoad.goto(new URL('?no-preload', server.url).href);
    let heldRuntimeRequest!: () => void;
    const runtimeRequestStarted = new Promise<void>(resolve => { heldRuntimeRequest = resolve; });
    holdRuntimeModuleOnce = true;
    markHeldRuntimeModuleRequest = heldRuntimeRequest;
    await abandonedRuntimeLoad.evaluate(() => {
      const scope = window as any;
      scope.__abandonedMermaidRuntimeController = new AbortController();
      scope.__abandonedMermaidRuntimeLoad = scope.__loadMermaidRuntime(
        scope.__abandonedMermaidRuntimeController.signal
      );
    });
    await runtimeRequestStarted;
    const recoveredAfterAbort = await abandonedRuntimeLoad.evaluate(async () => {
      const scope = window as any;
      scope.__abandonedMermaidRuntimeController.abort();
      const abandoned = await scope.__abandonedMermaidRuntimeLoad.then(() => false, () => true);
      const runtime = await scope.__loadMermaidRuntime();
      return abandoned && typeof runtime.render === 'function';
    });
    assert.ok(recoveredAfterAbort,
      'an abandoned module load must release its shared pending identity so a later load can recover');
  } finally {
    markHeldRuntimeModuleRequest = null;
    releaseHeldRuntimeModule?.();
    releaseHeldRuntimeModule = null;
    await abandonedRuntimeLoad.close();
  }
  const classicRetry = await browser.newPage();
  await classicRetry.goto(new URL('?no-preload', server.url).href);
  failDependencyOnce = true;
  assert.ok(await classicRetry.evaluate(async () => {
    const scope = window as any;
    delete document.body.dataset.meoMermaidModuleSrc;
    let failed = false;
    try { await scope.__loadMermaidRuntime(); } catch { failed = true; }
    return failed && typeof (await scope.__loadMermaidRuntime()).render === 'function';
  }), 'Classic loading must recover from a failed nested dependency');
  await classicRetry.close();
  const workerRetry = await browser.newPage();
  await workerRetry.goto(server.url.href);
  const workerSource = '/module/elk-worker-source.js';
  const requestsBeforeFailure = moduleRequests.get(workerSource) ?? 0;
  failElkOnce = true;
  const recovered = await workerRetry.evaluate(async () => {
    const runtime = await (window as any).__loadMermaidRuntime();
    runtime.initialize({ startOnLoad: false, securityLevel: 'strict' });
    // A preparation failure may be retried by the first layout if no graph
    // was waiting when the worker source failed.
    try { await runtime.render('unavailable', 'flowchart LR; A-->B'); } catch {}
    const retry = await runtime.render('recovered', 'flowchart LR; A-->B');
    return retry.svg.includes('<svg');
  });
  assert.equal(failElkOnce, false, 'Exercise the actual packaged worker source failure');
  assert.equal(moduleRequests.get(workerSource), requestsBeforeFailure + 2, 'Retry the failed source and reuse the recovered worker');
  assert.ok(recovered, 'A failed worker module must be evicted so a later request can recover');
  await workerRetry.close();
  const workerTimeout = await browser.newPage();
  workerTimeout.on('pageerror', error => errors.push(String(error)));
  await workerTimeout.goto(server.url.href);
  delayElkOnce = true;
  assert.ok(await workerTimeout.evaluate(async () => {
    const runtime = await (window as any).__loadMermaidRuntime();
    runtime.initialize({ startOnLoad: false, securityLevel: 'strict' });
    let failed = false;
    try { await runtime.render('delayed', 'flowchart LR; A-->B'); } catch { failed = true; }
    const retry = await runtime.render('afterTimeout', 'flowchart LR; A-->B');
    await new Promise(resolve => setTimeout(resolve, 600));
    return failed && retry.svg.includes('<svg');
  }), 'A worker source timeout must recover without late-script errors');
  await workerTimeout.close();
  const offlineRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'meo-mermaid-offline-'));
  try {
    const outputHtmlPath = path.join(offlineRoot, 'document.html');
    const options = {
      sourceDocumentPath: path.join(offlineRoot, 'source.md'), outputFilePath: outputHtmlPath,
      title: 'Offline Mermaid', target: 'html' as const,
      baseHref: pathToFileURL(path.join(offlineRoot, 'original-location') + path.sep).href, shikiLanguageAssetsRoot: path.dirname(dist),
      mermaidRuntimeSrc: pathToFileURL(path.resolve('webview/dist/mermaid.min.js')).href,
      mermaidRuntimeDirectory: dist
    };
    const markdown = (diagrams: readonly string[]) => diagrams.map(source => `\`\`\`mermaid\n${source}\n\`\`\``).join('\n\n');
    const readingSnapshot = { snapshotId: 'mermaid-offline', appearance: 'light' as const, uiLanguage: 'en' as const,
      text: markdown([...samples, 'flowchart TD\n  A[:::invalid syntax']),
      environment: { previewFontFamily: '', previewSourceColoring: false } };
    const { htmlDocument } = await exportRuntime.renderExportHtmlDocument({ ...options, readingSnapshot });
    assert.doesNotMatch(htmlDocument, /data-meo-export-mermaid-runtime\s+src=/, 'HTML must not contain an installation-local runtime URL');
    await exportRuntime.writeHtmlExport({ htmlDocument, outputHtmlPath });
    assert.deepEqual(fs.readdirSync(offlineRoot), ['document.html'], 'The recipient gets just one file, without sidecars');
    const invalidRuntimeDirectory = path.join(offlineRoot, 'no-assets');
    const prose = await exportRuntime.renderExportHtmlDocument({ ...options, mermaidRuntimeDirectory: invalidRuntimeDirectory,
      readingSnapshot: { ...readingSnapshot, text: 'Mermaid is mentioned without a diagram.' } });
    assert.doesNotMatch(prose.htmlDocument, /data-meo-export-mermaid-runtime/, 'Plain HTML must not read or carry the rendering engine');
    const offline = await browser.newPage();
    const network: string[] = [];
    offline.on('pageerror', error => errors.push(String(error)));
    await offline.setRequestInterception(true);
    const documentUrl = pathToFileURL(outputHtmlPath).href;
    offline.on('request', request => {
      if (request.url() !== documentUrl && !/^(blob|data):/.test(request.url())) {
        network.push(new URL(request.url()).protocol); void request.abort();
      }
      else void request.continue();
    });
    await offline.goto(documentUrl);
    await offline.waitForFunction(() => (window as any).__MEO_EXPORT_READY__ === true);
    assert.deepEqual(await offline.evaluate(() => ({
      error: (window as any).__MEO_EXPORT_ERROR__,
      diagrams: document.querySelectorAll('.meo-export-mermaid.is-rendered').length,
      failed: document.querySelectorAll('.meo-export-mermaid.is-error code.language-mermaid').length
    })), { error: null, diagrams: samples.length, failed: 1 }, 'A single offline HTML must render valid diagrams and keep the source of invalid diagrams');
    assert.deepEqual(network, [], 'Offline HTML must not require local installation paths or remote resources');
    await offline.close();

    const printRoot = path.join(offlineRoot, 'print-runtime');
    fs.mkdirSync(printRoot);
    fs.cpSync(dist, path.join(printRoot, 'mermaid'), { recursive: true });
    fs.copyFileSync('webview/dist/mermaid.min.js', path.join(printRoot, 'mermaid.min.js'));
    const printHtmlPath = path.join(printRoot, 'document.html');
    const print = await exportRuntime.renderExportHtmlDocument({ ...options, target: 'pdf', outputFilePath: printHtmlPath,
      mermaidRuntimeSrc: pathToFileURL(path.join(printRoot, 'mermaid.min.js')).href,
      readingSnapshot: { ...readingSnapshot, text: markdown(samples) } });
    fs.writeFileSync(printHtmlPath, print.htmlDocument);
    const localPrint = await browser.newPage();
    localPrint.on('pageerror', error => errors.push(String(error)));
    await localPrint.setRequestInterception(true);
    localPrint.on('request', request => {
      if (/^https?:/.test(request.url())) { network.push(new URL(request.url()).protocol); void request.abort(); }
      else void request.continue();
    });
    await localPrint.goto(pathToFileURL(printHtmlPath).href);
    await localPrint.waitForFunction(() => (window as any).__MEO_EXPORT_READY__ === true);
    assert.equal(await localPrint.$$eval('.meo-export-mermaid.is-rendered', blocks => blocks.length), samples.length,
      'The print path must still load the relocated lazy graph through file URLs');
    assert.deepEqual(network, [], 'The relocated print runtime must not require remote assets');
    await localPrint.close();
  } finally {
    assert.equal(path.dirname(offlineRoot), os.tmpdir());
    fs.rmSync(offlineRoot, { recursive: true, force: true });
  }
  assert.deepEqual(errors, []);
  console.log(`Mermaid modules: CSP, Source prefetch without execution, shared load, ${loaded.bytes} core bytes, ${samples.length} graph geometry comparisons including ELK/math, retry, and single-file offline HTML passed`);
} finally { await closeTestBrowser(browser); server.stop(true); }
