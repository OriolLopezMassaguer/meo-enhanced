import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { closeTestBrowser, launchTestBrowser } from './browser-test-helpers';
import { createLargeDocumentFixtures } from './large-document-fixtures';
import exportRuntime from '../src/export/runtime';
import { createPreviewDocument } from '../src/export/previewDocument';
import { readPreviewFixtureText } from './preview-render-fixture';
import { openingMermaidHints, webviewPreloadModules } from '../src/extension/webviewResourceHints';
import { getWebviewPreloadShellCss, getWebviewPreloadShellMarkup } from '../src/shared/webviewPreloadShell';
import { installModeLoadingReadiness } from './mode-loading-readiness';
import { exceedsLargeDocumentTextBudget } from '../src/foundation/largeDocument';

if (!process.argv.includes('--confirm-long-run')) throw new Error('Repeated mode sampling requires --confirm-long-run');
const option = (name: string, fallback: string) => process.argv[process.argv.indexOf(name) + 1] ?? fallback;
const rounds = process.argv.includes('--rounds') ? Number(option('--rounds', '5')) : 5;
assert.ok(Number.isInteger(rounds) && rounds >= 1 && rounds <= 20);
const label = process.argv.includes('--label') ? option('--label', 'sample') : 'sample';
assert.match(label, /^[a-z0-9-]+$/);
function readBuild(dist: string, version: 'before' | 'after') {
  assert.ok(fs.existsSync(path.join(dist, 'index.js')), 'Build the production Webview first');
  const mermaidScripts: string[] = JSON.parse(fs.readFileSync(path.join(dist, 'mermaid/preload.json'), 'utf8'));
  const openingManifest = path.join(dist, 'mermaid/flowchart-preload.json');
  const flowchartScripts: string[] | undefined = version === 'before' && !fs.existsSync(openingManifest)
    ? undefined : JSON.parse(fs.readFileSync(openingManifest, 'utf8'));
  const manifest = path.join(dist, 'preload.json');
  // Older production builds predate shared module hints.
  const sharedModules: string[] = version === 'before' && !fs.existsSync(manifest)
    ? [] : JSON.parse(fs.readFileSync(manifest, 'utf8'));
  const assets = fs.readdirSync(dist, { recursive: true }).map(String).map(name => name.replaceAll(path.sep, '/'))
    .filter(name => /\.(js|css)$/.test(name)).sort();
  const buildHash = createHash('sha256');
  for (const name of assets) buildHash.update(name).update(fs.readFileSync(path.join(dist, name)));
  const bootstrap = fs.existsSync(path.join(dist, 'bootstrap.js'));
  return { dist, version, mermaidScripts, flowchartScripts, sharedModules, bootstrap, buildSha256: buildHash.digest('hex') };
}
const current = readBuild(path.resolve('webview/dist'), 'after');
const baseline = process.argv.includes('--compare-dist') ? readBuild(path.resolve(option('--compare-dist', '')), 'before') : null;
// Alternate within each pair to distribute browser warm-up and machine load.
function variants(index: number) {
  return !baseline ? [current] : index % 2 ? [baseline, current] : [current, baseline];
}
const allModes = ['live', 'source', 'preview'] as const;
const requestedMode = process.argv.includes('--mode') ? option('--mode', '') : undefined;
assert.ok(requestedMode === undefined || allModes.includes(requestedMode as typeof allModes[number]), 'Unknown mode');
const modes: readonly typeof allModes[number][] = requestedMode === undefined ? allModes : [requestedMode as typeof allModes[number]];
const startupOnly = process.argv.includes('--startup-only');
// Optional, deterministic latency for the Host's initial saved-revision read.
// Keep simulated delays separate from the default local measurements.
const hostDelayMs = process.argv.includes('--host-delay-ms') ? Number(option('--host-delay-ms', '')) : 0;
assert.ok(Number.isSafeInteger(hostDelayMs) && hostDelayMs >= 0 && hostDelayMs <= 5000);
const viewport = { width: 1100, height: 720, deviceScaleFactor: 1 };
const fixtures: Array<{ kind: string; text: string }> = createLargeDocumentFixtures().filter(f => ['ordinary', 'rich-heavy', 'lines-heavy'].includes(f.kind));
// Opt in so historical four-fixture reports stay comparable. A large
// single diagram can outlive the opening cover, especially in Preview.
const graphKind = process.argv.includes('--fixture') ? option('--fixture', '') : '';
const graphNodes = graphKind === 'flowchart-small' ? 4 : graphKind === 'flowchart-large' ? 100 : 0;
if (graphNodes) {
  fixtures.push({ kind: graphKind, text: ['# Large document flowchart', '', '~~~mermaid', 'flowchart TB',
    ...Array.from({ length: graphNodes - 1 }, (_, i) =>
      `  id${i}[Node ${i}]-->|edge ${i}|id${i + 1}[Node ${i + 1}]`), '~~~', '', 'End of diagram'].join('\n') });
}
fixtures.push({ kind: 'mention-only', text: fixtures[0]!.text + '\n\nThis guide discusses Mermaid without containing diagrams.' });
const selectedFixtures = process.argv.includes('--fixture')
  ? fixtures.filter(f => f.kind === option('--fixture', '')) : fixtures;
assert.ok(selectedFixtures.length > 0, 'Unknown fixture');
const samples: unknown[] = [];
const preloadMermaid = process.argv.includes('--preload-mermaid');
// Each context closes before the next sample can change the served build.
let activeBuild = current;
const server = Bun.serve({
  hostname: '127.0.0.1', port: 0,
  fetch(request) {
    const { dist, sharedModules, flowchartScripts } = activeBuild;
    const pathname = new URL(request.url).pathname;
    if (pathname === '/') {
      const params = new URL(request.url).searchParams;
      const diagrams = params.has('preload');
      const opening = params.has('flowchart') && !!flowchartScripts;
      const mermaidScripts = opening ? flowchartScripts : activeBuild.mermaidScripts;
      const preloadModules = [...sharedModules, ...webviewPreloadModules(diagrams, opening)];
      return new Response('<!doctype html><html' + (params.has('markdown') ? ' data-meo-preload-markdown' : '')
        + (params.has('flowchart') ? ' data-meo-prepare-flowchart' : '') + '>'
        + (activeBuild.bootstrap ? '<script type="module" src="/bootstrap.js"></script>' : '')
        + '<style>' + getWebviewPreloadShellCss() + '</style><link rel="stylesheet" href="/katex/katex-embedded.css"><link rel="stylesheet" href="/index.css">'
        + preloadModules.map(module => `<link rel="modulepreload" href="/${module}">`).join('')
        + (diagrams ? mermaidScripts.map(file => `<link rel="preload" as="script" crossorigin="anonymous" href="/mermaid/${file}">`).join('') : '')
        + '<body class="vscode-dark" data-meo-mermaid-src="/mermaid.min.js" data-meo-mermaid-module-src="/mermaid/mermaidRuntime.js" data-meo-katex-src="/katex/katex-embedded.css"'
        + ' data-meo-markdown-worker-src="/markdown-parse-worker.js" data-meo-shiki-worker-src="/shiki-highlight-worker.js"'
        + ' data-meo-statistics-worker-src="/document-statistics-worker.js" data-meo-git-diff-worker-src="/git-diff-worker.js"><div id="app" class="editor-root">'
        + getWebviewPreloadShellMarkup() + '</div><script type="module" src="/index.js"></script>', { headers: { 'Content-Type': 'text/html' } });
    }
    const file = path.resolve(dist, '.' + decodeURIComponent(pathname));
    if (!file.startsWith(dist + path.sep) || !fs.existsSync(file)) return new Response('Not found', { status: 404 });
    return new Response(Bun.file(file));
  }
});
const browser = await launchTestBrowser().catch(error => { server.stop(true); throw error; });
let primaryError: unknown;
try {
  for (let round = 0; round < rounds; round++) for (const fixture of selectedFixtures) for (const initialMode of modes)
  for (const build of variants(round + selectedFixtures.indexOf(fixture) + modes.indexOf(initialMode))) {
    activeBuild = build;
    // A separate context and disabled HTTP cache give each mode fresh Webview state.
    // This excludes VS Code activation, OS file-cache coldness and network latency.
    const context = await browser.createBrowserContext();
    const page = await context.newPage();
    const errors: string[] = [];
    let mermaidRequests = 0;
    page.on('request', request => { if (request.url().endsWith('/mermaid.min.js') || new URL(request.url()).pathname.startsWith('/mermaid/')) mermaidRequests += 1; });
    page.on('pageerror', error => errors.push(String(error)));
    try {
      await page.setViewport(viewport);
      await page.setCacheEnabled(false);
      const init = {
        type: 'init', documentId: 'file:///mode-benchmark.md', text: fixture.text, version: 1,
        savedRevision: { version: 1, text: fixture.text }, diagnostics: [], mode: initialMode, uiLanguage: 'en',
        sourceLineNumbers: 'on', previewAppearance: 'dark', previewFontFamily: '', previewSourceColoring: true,
        editorAppearance: 'dark', editorFontSizeMode: 'auto', editorFontSize: 14,
        gitChangesGutter: false, gitDiffLineHighlights: false, gitDiffDetailsVisible: false,
        diffBaselineMode: 'current-edit', fixedBaselinePinned: false, fixedBaselineActive: false,
        contentMaxWidthEnabled: false, findOptions: { wholeWord: false, caseSensitive: false },
        outlinePosition: 'right', outlineVisible: false, outlineWidth: 260,
        restoreReadingPositionOnOpen: false, vscodeTheme: null
      };
      const documents = new Map<string, ReturnType<typeof createPreviewDocument>>();
      await page.exposeFunction('__hostMessage', async (message: any) => {
        if (message.type === 'ready') {
          if (hostDelayMs) await Bun.sleep(hostDelayMs);
          return { ...init, pageId: message.pageId };
        }
        if (message.type === 'requestPreviewDocument') {
          const document = documents.get(message.documentId);
          assert.ok(document, 'Missing windowed Preview document');
          return { type: 'previewDocumentResult', documentId: message.documentId, requestId: message.requestId,
            result: { ok: true, value: await document.run(message.operation) } };
        }
        if (message.type !== 'requestPreviewRender') return null;
        const source = readPreviewFixtureText(message, init);
        assert.ok(source.ok, 'Preview must use the initialized revision');
        const options = { markdownText: source.value, sourceDocumentPath: 'C:/mode-benchmark.md',
          uiLanguage: message.uiLanguage, styleEnvironment: message.environment, layout: message.layout, preset: message.preset };
        const document = message.window ? createPreviewDocument(message.requestId, options) : null;
        if (document) documents.set(message.requestId, document);
        return {
          type: 'previewRenderResult', requestId: message.requestId,
          result: { ok: true, value: document ? document.open(message.window.anchorLine) : exportRuntime.renderPreviewDocument(options) }
        };
      });
      await page.evaluateOnNewDocument(installModeLoadingReadiness);
      const requiredNodes = initialMode !== 'source' ? graphNodes : 0;
      await page.evaluateOnNewDocument((requiredNodes: number) => {
        const scope = window as any;
        scope.__times = { ready: 0, init: 0, content: 0, interactive: 0 };
        scope.acquireVsCodeApi = () => ({ getState() {}, setState() {}, postMessage(message: any) {
          if (message.type === 'ready' && !scope.__times.ready) scope.__times.ready = performance.now();
          scope.__hostMessage(message).then((response: any) => {
            if (!response) return;
            if (response.type === 'init' && !scope.__times.init) {
              scope.__times.init = performance.now();
              scope.__startupMode = response.mode;
            }
            window.dispatchEvent(new MessageEvent('message', { data: response }));
          });
        } });
        scope.__isReady = (mode: string) => scope.__modeLoadingReadiness(mode, 'Large document').content;
        scope.__isInteractive = (mode: string) => scope.__modeLoadingReadiness(mode, 'Large document').interactive;
        const observe = () => {
          const mode = scope.__startupMode;
          if (scope.__times.init) {
            const readiness = scope.__modeLoadingReadiness(mode, 'Large document');
            if (readiness.content && !scope.__times.content) scope.__times.content = performance.now();
            if (readiness.interactive && !scope.__times.interactive) scope.__times.interactive = performance.now();
          }
          if (scope.__times.interactive && requiredNodes && scope.__graphOnScreen(mode, requiredNodes)) {
            scope.__times.graphVisible = performance.now();
          }
          if (!scope.__times.interactive || (requiredNodes && !scope.__times.graphVisible)) requestAnimationFrame(observe);
        };
        scope.__graphOnScreen = (mode: string, count: number) => {
          const surface = mode === 'preview'
            ? document.querySelector<HTMLIFrameElement>('.preview-frame')?.contentDocument : document;
          const svg = surface?.querySelector<SVGSVGElement>(mode === 'preview'
            ? '.meo-export-mermaid.is-rendered svg' : '.meo-mermaid-block .meo-mermaid-svg-wrapper svg');
          if (!svg || svg.closest('[aria-busy="true"]') || svg.querySelectorAll('.node').length !== count) return false;
          const rect = svg.getBoundingClientRect();
          return rect.width > 0 && rect.height > 0 && rect.top < surface!.documentElement.clientHeight && rect.bottom > 0;
        };
        requestAnimationFrame(observe);
      }, requiredNodes);
      const hints = openingMermaidHints(fixture.text, initialMode, false);
      const preload = preloadMermaid ? /mermaid/i.test(fixture.text) : hints.preloadMermaid;
      const url = new URL(server.url);
      if (preload) url.searchParams.set('preload', '1');
      if (hints.prepareOpeningFlowchart) url.searchParams.set('flowchart', '1');
      if (exceedsLargeDocumentTextBudget(fixture.text.length, fixture.text.split('\n').length)) url.searchParams.set('markdown', '1');
      await page.goto(url.href, { waitUntil: 'load' });
      await page.waitForFunction(() => (window as any).__times.content > 0, { timeout: 60000 });
      await page.waitForFunction(() => (window as any).__times.interactive > 0, { timeout: 60000 });
      if (requiredNodes) await page.waitForFunction(() => (window as any).__times.graphVisible > 0, { timeout: 60000 });
      const startup = await page.evaluate(() => ({ ...(window as any).__times,
        mode: document.getElementById('app')?.dataset.mode,
        font: getComputedStyle(document.querySelector('.cm-content') ?? document.body).font
      }));
      assert.equal(startup.mode, initialMode, 'Startup must settle in the requested mode');
      if (!startupOnly) await new Promise(resolve => setTimeout(resolve, 300));
      const startupMermaidRequests = mermaidRequests;
      const startupMermaidExecuted = await page.evaluate(() => Boolean((window as any).mermaid));
      if (initialMode === 'source') assert.equal(await page.evaluate(() => Boolean((window as any).__meoMermaidSystem)),
        false, 'Source must not execute diagram modules, even for a leading flowchart');
      if (initialMode === 'source' && (!preloadMermaid || !preload)) {
        assert.equal(startupMermaidRequests, 0, 'Source must not load the unused Mermaid runtime');
      }
      const switches = [];
      const visitedModes = new Set<string>([initialMode]);
      let from: string = initialMode;
      for (const to of startupOnly ? [] : ['source', 'preview', 'live', 'preview', 'source', 'live']) {
        if (to === from) continue;
        // Let async resources and the preceding transition settle before the next sample.
        await new Promise(resolve => setTimeout(resolve, 300));
        const transition = await page.evaluate(async (mode, requiredGraphNodes) => {
          const started = performance.now();
          document.querySelector<HTMLButtonElement>(`button[data-mode="${mode}"]`)!.click();
          return await new Promise<{ contentDurationMs: number; interactiveDurationMs: number }>((resolve, reject) => {
            let contentDurationMs: number | undefined;
            const observe = () => {
              const readiness = (window as any).__modeLoadingReadiness(mode, 'Large document');
              if (readiness.content && contentDurationMs === undefined) contentDurationMs = performance.now() - started;
              if (readiness.interactive && contentDurationMs !== undefined
                && (!requiredGraphNodes || (window as any).__graphOnScreen(mode, requiredGraphNodes))) {
                resolve({ contentDurationMs, interactiveDurationMs: performance.now() - started });
              }
              else if (performance.now() - started > 60000) reject(new Error(`Transition timed out: ${mode}`));
              else requestAnimationFrame(observe);
            };
            requestAnimationFrame(observe);
          });
        }, to, to === 'source' ? 0 : graphNodes);
        switches.push({ from, to, firstVisit: !visitedModes.has(to), durationMs: transition.contentDurationMs,
          interactiveDurationMs: transition.interactiveDurationMs });
        visitedModes.add(to);
        from = to;
      }
      if (!startupOnly && fixture.kind === 'rich-heavy') {
        await page.waitForFunction(() => {
          const svg = document.querySelector('.meo-mermaid-block svg');
          return !!svg && svg.getBoundingClientRect().height > 0;
        }, { timeout: 30000 });
      }
      assert.deepEqual(errors, []);
      samples.push({ ...(baseline ? { version: build.version } : {}), round, fixture: fixture.kind, initialMode, startup, startupMermaidRequests, startupMermaidExecuted,
        windowedPreviewDocuments: documents.size, switches });
      const graph = requiredNodes ? `, ${Math.round(startup.graphVisible)} ms graph` : '';
      console.log(`${label} ${build.version} ${round + 1}/${rounds} ${fixture.kind} ${initialMode}: ${Math.round(startup.content)} ms content, ${Math.round(startup.interactive)} ms interactive${graph}`);
    } finally { await context.close(); }
  }
  const { sharedModules, mermaidScripts, buildSha256 } = current;
  const report = {
    schemaVersion: baseline ? 3 : 2,
    ...(baseline ? { beforeBuildSha256: baseline.buildSha256, beforeSharedModules: baseline.sharedModules,
      beforeMermaidScripts: baseline.mermaidScripts, beforeFlowchartScripts: baseline.flowchartScripts } : {}),
    driverSha256: createHash('sha256').update(fs.readFileSync(import.meta.path)).digest('hex'),
    readinessSha256: createHash('sha256').update(fs.readFileSync(path.resolve('scripts/mode-loading-readiness.ts'))).digest('hex'),
    shellSha256: createHash('sha256').update(getWebviewPreloadShellCss()).update(getWebviewPreloadShellMarkup()).digest('hex'),
    hintSha256: createHash('sha256').update(fs.readFileSync('src/extension/webviewResourceHints.ts')).digest('hex'),
    label, rounds, requestedMode: requestedMode ?? 'all', startupOnly, hostDelayMs,
    earlyHandshake: current.bootstrap, ...(baseline ? { beforeEarlyHandshake: baseline.bootstrap } : {}),
    preloadPolicy: preloadMermaid ? 'legacy-word-match' : 'opening-mode-and-fence',
    preloadModules: { false: [...sharedModules, ...webviewPreloadModules(false)], true: [...sharedModules, ...webviewPreloadModules(true)] },
    mermaidScripts, flowchartScripts: current.flowchartScripts,
    flowchartModules: [...sharedModules, ...webviewPreloadModules(true, true)], createdAt: new Date().toISOString(),
    readiness: {
      ...(graphNodes ? {
        graphVisible: `First interactive Live or Preview frame with the ${graphNodes}-node SVG on screen and no busy ancestor. Switches also require this graph.`
      } : {}),
      content: 'Historical first-content predicate.',
      interactive: 'First RAF where the selected target is visible, non-inert, not aria-busy and uncovered; Preview also requires a non-inert rendered document.'
    },
    head: Bun.spawnSync(['git', 'rev-parse', 'HEAD']).stdout.toString().trim(),
    buildSha256, browser: await browser.version(), bun: Bun.version,
    platform: process.platform, arch: process.arch, cpu: os.cpus()[0]?.model, logicalCpuCount: os.cpus().length, viewport, cache: 'disabled; fresh browser context per startup',
    scope: startupOnly
      ? 'Built Webview plus in-process real Preview renderer; startup times from navigation. Omits mode transitions. Only flowchart fixtures track the final diagram. Excludes Extension Host activation, real VS Code IPC and OS cold file cache.'
      : 'Built Webview plus in-process real Preview renderer; startup ready/content/interactive times from navigation; transition durationMs is first-content and interactiveDurationMs is the first interactive frame. Excludes Extension Host activation, real VS Code IPC, OS cold file cache and final rich-resource settlement.',
    fixtures: selectedFixtures.map(f => ({ kind: f.kind, bytes: Buffer.byteLength(f.text), sha256: createHash('sha256').update(f.text).digest('hex') })), samples
  };
  const output = path.resolve('.local/probes', `mode-loading-${label}-${Date.now()}.json`);
  fs.mkdirSync(path.dirname(output), { recursive: true });
  fs.writeFileSync(output, JSON.stringify(report, null, 2) + '\n');
  console.log(`Report: ${output}`);
} catch (error) { primaryError = error; }
finally {
  server.stop(true);
  if (primaryError === undefined) await closeTestBrowser(browser);
  else await closeTestBrowser(browser, primaryError);
}
