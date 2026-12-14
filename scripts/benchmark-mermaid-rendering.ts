import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { closeTestBrowser, launchTestBrowser } from './browser-test-helpers';

// Example: bun scripts/benchmark-mermaid-rendering.ts --confirm-long-run --compare-dist .local/before-live-cold
// Keep this separate from Webview readiness. A fresh context measures the
// first layout, followed by progressively larger diagrams in that same page.
if (!process.argv.includes('--confirm-long-run')) throw new Error('Repeated graph sampling requires --confirm-long-run');
const option = (key: string) => process.argv.includes(key) ? process.argv[process.argv.indexOf(key) + 1] : undefined;
const rounds = Number(option('--rounds') ?? 3);
assert.ok(Number.isInteger(rounds) && rounds > 0 && rounds <= 20);
const sizes = [2, 12, 40, 100];
const graphs = sizes.map(nodes => ({
  nodes,
  source: 'flowchart TB\n' + Array.from({ length: nodes - 1 }, (_, i) =>
    `  id${i}[Node ${i}]-->|edge ${i}|id${i + 1}[Node ${i + 1}]`).join('\n')
}));
function build(dist: string, version: string) {
  const directory = path.resolve(dist, 'mermaid');
  const hash = createHash('sha256');
  for (const name of fs.readdirSync(directory).filter(file => file.endsWith('.js')).sort()) {
    hash.update(name).update(fs.readFileSync(path.join(directory, name)));
  }
  return { version, directory, sha256: hash.digest('hex') };
}
const after = build('webview/dist', 'after');
const previous = option('--compare-dist');
if (process.argv.includes('--compare-dist')) assert.ok(previous, 'Supply a baseline Webview dist directory');
const builds = previous ? [build(previous, 'before'), after] : [after];
const server = Bun.serve({
  hostname: '127.0.0.1', port: 0,
  fetch(request) {
    const pathname = new URL(request.url).pathname;
    if (pathname === '/') return new Response('<!doctype html><body style="font:16px Arial"></body>',
      { headers: { 'Content-Type': 'text/html' } });
    const match = /^\/(before|after)\/([\w-]+\.js)$/.exec(pathname);
    const entry = builds.find(item => item.version === match?.[1]);
    return match && entry ? new Response(Bun.file(path.join(entry.directory, match[2]!))) : new Response('', { status: 404 });
  }
});
const browser = await launchTestBrowser().catch(error => { server.stop(true); throw error; });
let failure: unknown;
try {
  const samples = [];
  for (let round = 0; round < rounds; round++) {
    let expected: string[] | undefined;
    for (const { version } of round % 2 ? [...builds].reverse() : builds) {
      const context = await browser.createBrowserContext();
      try {
        const page = await context.newPage();
        const errors: string[] = [];
        page.on('pageerror', error => errors.push(String(error)));
        await page.setCacheEnabled(false);
        await page.goto(server.url.href);
        const timings = await page.evaluate(async ({ version, graphs }) => {
          const started = performance.now();
          const { default: runtime } = await import('/' + version + '/mermaidRuntime.js');
          runtime.initialize({ securityLevel: 'strict', startOnLoad: false, deterministicIds: true, theme: 'base',
            themeVariables: { primaryColor: '#765432', fontSize: '16px' } });
          const initializeMs = performance.now() - started;
          const renders = [];
          for (const { nodes, source } of graphs) {
            const start = performance.now();
            const { svg } = await runtime.render('meo' + nodes, source);
            const renderMs = performance.now() - start;
            const host = document.createElement('div');
            host.innerHTML = svg;
            const viewBox = host.querySelector('svg')?.getAttribute('viewBox');
            if (!viewBox || host.querySelectorAll('.node').length !== nodes) throw new Error('Incomplete diagram');
            renders.push({ nodes, renderMs, viewBox });
          }
          return { initializeMs, renders };
        }, { version, graphs });
        assert.deepEqual(errors, []);
        const boxes = timings.renders.map(item => item.viewBox);
        if (expected) assert.deepEqual(boxes, expected, 'Graph geometry changed between builds');
        expected = boxes;
        samples.push({ version, round, ...timings });
        console.log(version, round + 1, ...timings.renders.map(item => `${item.nodes}=${Math.round(item.renderMs)}ms`));
      } finally { await context.close(); }
    }
  }
  const output = path.resolve('.local/probes', `mermaid-rendering-${Date.now()}.json`);
  fs.mkdirSync(path.dirname(output), { recursive: true });
  fs.writeFileSync(output, JSON.stringify({
    scope: 'Production runtime.render to SVG. First layout cold, remaining layouts warm. Excludes shell, editor and final paint.',
    browser: await browser.version(), rounds, builds: builds.map(({ version, sha256 }) => ({ version, sha256 })),
    driverSha256: createHash('sha256').update(fs.readFileSync(import.meta.path)).digest('hex'), samples
  }, null, 2) + '\n');
  console.log(`Report: ${output}`);
} catch (error) { failure = error; }
finally {
  server.stop(true);
  if (failure === undefined) await closeTestBrowser(browser);
  else await closeTestBrowser(browser, failure);
}
