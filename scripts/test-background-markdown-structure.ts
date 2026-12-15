import assert from 'node:assert/strict';
import { launchTestBrowser, closeTestBrowser } from './browser-test-helpers';
import { syntaxParsingBuildPlugin } from './test-editor-syntax-parsing-build';

const build = await Bun.build({ entrypoints: ['scripts/test-live-decoration-history-entry.ts'], target: 'browser', format: 'iife',
  plugins: [{ name: 'observe-foreground-outer-parse', setup(builder) {
    builder.onLoad({ filter: /webview[\\/]src[\\/]editor[\\/]blockWidgetHeight\.ts$/ }, async ({ path }) => {
      const source = await Bun.file(path).text();
      const marker = 'export function estimateBlockWidgetHeight(request: BlockWidgetHeightRequest): number {';
      assert.equal(source.split(marker).length, 2);
      return { loader: 'ts', contents: source.replace(marker, marker
        + '\n  if ((globalThis as any).__countColdHeights) (globalThis as any).__coldHeights = ((globalThis as any).__coldHeights ?? 0) + 1;') };
    });
    builder.onLoad({ filter: /webview[\\/]src[\\/]editor[\\/]markdownTreeTransfer\.ts$/ }, async ({ path }) => {
      const source = await Bun.file(path).text(), marker = '            await yieldToHost();';
      assert.equal(source.split(marker).length, 2);
      return { loader: 'ts', contents: source.replace(marker,
        '            (globalThis as any).__syntaxReceiveYields = ((globalThis as any).__syntaxReceiveYields ?? 0) + 1;\n'
        + '            if ((globalThis as any).__pauseSyntaxReceive) { (globalThis as any).__pauseSyntaxReceive = false; await new Promise<void>(resolve => { (globalThis as any).__releaseSyntaxReceive = resolve; }); }\n'
        + marker) };
    });
    builder.onLoad({ filter: /webview[\\/]src[\\/]editor[\\/]liveSyntaxPreparation\.ts$/ }, async ({ path }) => {
      const source = await Bun.file(path).text();
      const wait = '      await new Promise(resolve => setTimeout(resolve, 16));';
      assert.equal(source.split(wait).length, 2);
      return { loader: 'ts', contents: source
        .replaceAll('performance.now()', '(performance.now() + ((globalThis as any).__livePreparationClockOffset ?? 0))')
        .replace(wait, '      (globalThis as any).__livePreparationWaitTicks = ((globalThis as any).__livePreparationWaitTicks ?? 0) + 1;\n' + wait)
        .replace('    await yieldForPresentation();', '    (globalThis as any).__livePreparationForegroundTicks = ((globalThis as any).__livePreparationForegroundTicks ?? 0) + 1;\n    await yieldForPresentation();') };
    });
    for (const [file, marker, guard] of [
      ['displayMathBlocks', '  const literalRanges = collectMarkdownLiteralRanges(state, tree, scope);', '!scope && excludedRanges.length === 0'],
      ['markdownLiteralRanges', '  const ranges: SourceRange[] = [];', '!scope'],
      ['markdownSyntax', '  const detailsBlocks: DetailsBlockInfo[] = [];', 'tree.length > 100000']
    ]) builder.onLoad({ filter: new RegExp(`webview[\\\\/]src[\\\\/]helpers[\\\\/]${file}\\.ts$`) }, async ({ path }) => {
      const source = await Bun.file(path).text();
      assert.equal(source.split(marker).length, 2);
      return { loader: 'ts', contents: source.replace(marker,
        `  if (state.doc.length > 100000 && (${guard})) ((globalThis as any).__foregroundContextScans ??= []).push('${file}');\n${marker}`) };
    });
    builder.onLoad({ filter: /webview[\\/]src[\\/]helpers[\\/]footnotes\.ts$/ }, async ({ path }) => {
      const source = await Bun.file(path).text();
      const marker = /\): FootnoteDefinition\[\] \{\r?\n  const definitions/;
      assert.equal(source.match(new RegExp(marker.source, 'g'))?.length, 1);
      return { loader: 'ts', contents: source.replace(marker,
        '): FootnoteDefinition[] {\n  if (!scope && state.doc.length > 100000) (globalThis as any).__foregroundFootnoteScans = ((globalThis as any).__foregroundFootnoteScans ?? 0) + 1;\n  const definitions') };
    });
    builder.onLoad({ filter: /webview[\\/]src[\\/]helpers[\\/]liveRenderedBlocks\.ts$/ }, async ({ path }) => {
      const source = await Bun.file(path).text();
      const marker = 'function discoverRenderedBlocks(state: EditorState, tree: Tree): DiscoveredBlock[] {';
      assert.equal(source.split(marker).length, 2);
      return { loader: 'ts', contents: source.replace(marker, marker
        + '\n  if (state.doc.length > 100000) (globalThis as any).__foregroundBlockScans = ((globalThis as any).__foregroundBlockScans ?? 0) + 1;') };
    });
    builder.onLoad({ filter: /webview[\\/]src[\\/]helpers[\\/]longCodeBlocks\.ts$/ }, async ({ path }) => {
      const source = await Bun.file(path).text();
      const marker = 'function collectLongCodeBlockDescriptors(state: EditorState): LongCodeBlockDescriptor[] {';
      assert.equal(source.split(marker).length, 2);
      return { loader: 'ts', contents: source.replace(marker,
        marker + '\n  (globalThis as any).__codeDescriptorScans = ((globalThis as any).__codeDescriptorScans ?? 0) + 1;') };
    });
    builder.onLoad({ filter: /webview[\\/]src[\\/]helpers[\\/]codeFenceSource\.ts$/ }, async ({ path }) => {
      const source = await Bun.file(path).text();
      const marker = 'function discoverCodeFences(state: EditorState, tree: Tree): MarkdownCodeFence[] {';
      assert.equal(source.split(marker).length, 2);
      return { loader: 'ts', contents: source.replace(marker, marker
        + '\n  if (state.doc.length > 100000 && tree.children.length) (globalThis as any).__codeSourceScans = ((globalThis as any).__codeSourceScans ?? 0) + 1;') };
    });
    builder.onLoad({ filter: /node_modules[\\/]@lezer[\\/]lr[\\/]dist[\\/]index\.js$/ }, async ({ path }) => {
      const source = await Bun.file(path).text(), marker = '    advanceStack(stack, stacks, split) {';
      assert.equal(source.split(marker).length, 2);
      const start = '    createParse(input, fragments, ranges) {';
      assert.equal(source.split(start).length, 2);
      return { loader: 'js', contents: source.replace(marker,
        marker + '\nif(this.stream.input.length>100000)globalThis.__largeCodeSteps=(globalThis.__largeCodeSteps??0)+1;')
        .replace(start, start + '\nif(input.length>100000)globalThis.__hostStarts?.push(ranges[0].from);') };
    });
    builder.onLoad({ filter: /webview[\\/]src[\\/]editor[\\/]backgroundMarkdownStructure\.ts$/ }, async ({ path }) => {
      const source = await Bun.file(path).text();
      const marker = '  if (!result.tree || !backend.canPublish(context.state.doc)) return ParseContext.getSkippingParser(result.ready).startParse(input, fragments, ranges);';
      assert.equal(source.split(marker).length, 2);
      return { loader: 'ts', contents: source.replace(marker,
        '  if (!result.tree || !backend.canPublish(context.state.doc)) { (globalThis as any).__backgroundWaiterStarts = ((globalThis as any).__backgroundWaiterStarts ?? 0) + 1; return ParseContext.getSkippingParser(result.ready).startParse(input, fragments, ranges); }')
        .replace("20_000);", "((globalThis as any).__markdownWorkerDeadlineMs ?? 20_000));") };
    });
    builder.onLoad({ filter: /webview[\\/]src[\\/]editor[\\/]markdownLanguageHosts\.ts$/ }, async ({ path }) => {
      const source = await Bun.file(path).text();
      const marker = 'export function markdownLanguageHostRanges(tree: Tree | TreeBuffer): readonly { from: number; to: number }[] {';
      assert.equal(source.split(marker).length, 2);
      return { loader: 'ts', contents: source.replace(marker, marker
        + '\n  if (tree.length > 100000) (globalThis as any).__foregroundLanguageHostScans = ((globalThis as any).__foregroundLanguageHostScans ?? 0) + 1;') };
    });
    builder.onLoad({ filter: /node_modules[\\/]@lezer[\\/]markdown[\\/]dist[\\/]index\.js$/ }, async ({ path }) => {
      const source = await Bun.file(path).text(), marker = '    advance() {';
      assert.equal(source.split(marker).length, 2);
      return { loader: 'js', contents: source.replace(marker, marker + '\n'
        + 'if(this.input.length>100000&&this.ranges[0].from===0&&this.ranges.at(-1).to===this.input.length)'
        + 'globalThis.__foregroundLargeMarkdownAdvances=(globalThis.__foregroundLargeMarkdownAdvances??0)+1;') };
    });
  } }, syntaxParsingBuildPlugin()] });
assert.ok(build.success, build.logs.map(String).join('\n'));
const bundle = await build.outputs[0]!.text();
const workerBuild = await Bun.build({ entrypoints: ['webview/src/markdownParseWorker.ts'], target: 'browser', format: 'iife',
  plugins: [{ name: 'observe-worker-context-preparation', setup(builder) {
    builder.onLoad({ filter: /[\\/]katex[\\/]dist[\\/]katex\.(?:js|mjs)$/ }, () => ({ loader: 'js', contents:
      'throw new Error("Source structure must not initialize the formula renderer"); export default {};' }));
    builder.onLoad({ filter: /webview[\\/]src[\\/]markdownDocumentContext\.ts$/ }, async ({ path }) => {
      const source = await Bun.file(path).text(), marker = '  const state = EditorState.create({ doc, extensions: [EditorState.tabSize.of(tabSize), latexDelimitersFacet.of(latexDelimiters)] });';
      assert.equal(source.split(marker).length, 2);
      return { loader: 'ts', contents: source.replace(marker,
        '  (globalThis as any).__contextPreparations = ((globalThis as any).__contextPreparations ?? 0) + 1;\n' + marker) };
    });
    builder.onLoad({ filter: /webview[\\/]src[\\/]markdownParseWorker\.ts$/ }, async ({ path }) => {
      let source = await Bun.file(path).text();
      for (const kind of ['syntax', 'blocks']) {
        const marker = `self.postMessage({ id: request.id, kind: '${kind}',`;
        assert.equal(source.split(marker).length, 2);
        source = source.replace(marker, marker + ' __contextPreparations: (globalThis as any).__contextPreparations,');
      }
      return { loader: 'ts', contents: source };
    });
  } }] });
assert.ok(workerBuild.success, workerBuild.logs.map(String).join('\n'));
const workerBundle = await workerBuild.outputs[0]!.text();
const server = Bun.serve({ hostname: '127.0.0.1', port: 0, fetch(request) {
  const path = new URL(request.url).pathname;
  if (path === '/bundle.js') return new Response(bundle, { headers: { 'content-type': 'text/javascript; charset=utf-8' } });
  if (path === '/worker.js') return new Response(workerBundle, { headers: { 'content-type': 'text/javascript' } });
  if (path === '/cold-worker-headers.js') return Bun.sleep(100).then(() => new Response(workerBundle, { headers: { 'content-type': 'text/javascript' } }));
  if (path === '/cold-worker-body.js' || path === '/cold-worker-stalled.js') return new Response(new ReadableStream({ start(controller) {
    const encoder = new TextEncoder(); controller.enqueue(encoder.encode('/* cold worker source */'));
    if (path.endsWith('body.js')) setTimeout(() => { try { controller.enqueue(encoder.encode(workerBundle)); controller.close(); } catch {} }, 100);
  } }), { headers: { 'content-type': 'text/javascript' } });
  if (path === '/bad-worker.js') return new Response('throw new Error("deliberate parser fixture failure")', { headers: { 'content-type': 'text/javascript' } });
  if (path === '/stall-worker.js') return new Response('self.onmessage = () => {};', { headers: { 'content-type': 'text/javascript' } });
  if (path === '/styles.css') return new Response(Bun.file('webview/src/styles.css'), { headers: { 'content-type': 'text/css' } });
  return new Response('<link rel="stylesheet" href="/styles.css"><style>html,body,#editor{height:100%;margin:0}</style>'
    + '<body data-meo-markdown-worker-src="/worker.js"><div id="editor"></div><script src="/bundle.js"></script></body>', { headers: {
    'content-type': 'text/html; charset=utf-8',
    'content-security-policy': "default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; connect-src 'self'; worker-src blob:"
  } });
} });
const browser = await launchTestBrowser().catch(error => { server.stop(true); throw error; });
let stage = 'startup';
let activePage: Awaited<ReturnType<typeof browser.newPage>> | undefined;
const browserErrors: string[] = [];
try {
  const page = await browser.newPage(); page.setDefaultTimeout(15_000);
  activePage = page;
  const errors: string[] = []; page.on('pageerror', error => errors.push(String(error)));
  page.on('pageerror', error => browserErrors.push(String(error)));
  page.on('console', message => { if (message.type() === 'error') browserErrors.push(message.text().slice(0, 1_000)); });
  await page.evaluateOnNewDocument(() => {
    const scope = window as any, Native = Worker;
    scope.__parseRequests = []; scope.__workerCreates = 0; scope.__workerStops = 0;
    window.Worker = class extends Native {
      constructor(url: string | URL, options?: WorkerOptions) {
        super(url, options); scope.__workerCreates++;
        this.addEventListener('message', event => {
          if (['syntax', 'blocks'].includes(event.data.kind)) (scope.__workerContextReceipts ??= []).push({ id: event.data.id,
            kind: event.data.kind, prepares: event.data.__contextPreparations, projectedFrom: event.data.projectedFrom,
            syntaxNodes: event.data.tree?.count,
            hasPayload: event.data.footnotes !== undefined || event.data.code !== undefined || event.data.value !== undefined,
            contextBytes: JSON.stringify([event.data.footnotes, event.data.code, event.data.value]).length });
          if (scope.__corruptProjection === event.data.kind && typeof event.data.projectedFrom === 'number') {
            scope.__corruptProjection = undefined; event.data.projectedFrom = -1;
          }
          if (scope.__corruptLanguageHosts && event.data.kind === 'syntax') {
            scope.__corruptLanguageHosts = false;
            event.data.languageHosts = Float64Array.of(0, event.data.length + 1);
          }
          if (!scope.__holdParseReplies && !(scope.__holdBlockReplies && event.data.kind === 'blocks')) return;
          event.stopImmediatePropagation();
          (scope.__heldParseReplies ??= []).push({ worker: this, data: event.data });
        });
      }
      postMessage(message: any, ...rest: any[]) {
        scope.__parseRequests.push({ initial: typeof message.text === 'string' || message.binary?.bytes instanceof ArrayBuffer, units: message.text?.length,
          binary: message.binary?.encoding,
          changesBytes: JSON.stringify(message.changes ?? null).length, base: message.base, id: message.id,
          blocks: message.blocks, tabSize: message.tabSize, changes: message.changes });
        super.postMessage(message, ...rest);
        if (typeof message.text === 'string' && scope.__editOnInitial) {
          scope.__editOnInitial = false;
          queueMicrotask(() => {
            scope.__liveHistory.input(scope.__editor, 4, 'pre');
            scope.__editor.view.focus(); scope.__editedDuringInitial = true;
          });
        }
      }
      terminate() { scope.__workerStops++; super.terminate(); }
    };
  });
  await page.goto(server.url.href);
  await page.waitForFunction(() => (window as any).__liveHistory);
  await page.evaluate(() => {
    const api = (window as any).__liveHistory;
    const editor = api.create({ parent: document.getElementById('editor'), text: '# Small\n\nordinary', initialMode: 'source' });
    editor.destroy();
  });
  assert.equal(await page.evaluate(() => (window as any).__workerCreates), 0, 'ordinary documents keep their original parser');
  await page.evaluate(() => {
    const scope = window as any;
    const text = 'EDIT\n\n```javascript\nconst nearValue = "near";\n```\n\nNear note[^global] and literal `[^fake]`.\n\n'
      + '**Paragraph** with *formatting* next to $x+1$ and $y$.\n\n'
      + '**Paragraph** with *formatting* and ordinary words.\n\n'.repeat(9_000)
      + '```javascript\nconst distantValue = "distant";\n```\n\n'
      + '[^global]: formatted **definition**\n\n    continuation\n\n    - Nested item.\n\n      > Nested quote.\n\n      Nested tail.\n\n    ```\n    literal[^fake]\n    ```\n\n[^fake]: Unused\n\n[^other]: A later global definition\n\n'
      + '| A | B |\n| --- | --- |\n| one | two |\n\n<div>HTML block</div>\n\n$$\nx^2\n$$\n\nDOCUMENT-END\n';
    scope.__original = text;
    scope.__editOnInitial = true;
    scope.__editor = scope.__liveHistory.create({ parent: document.getElementById('editor'), text, initialMode: 'source' });
    const content = scope.__editor.view.contentDOM as HTMLElement;
    scope.__sourceOpening = {
      pending: !scope.__liveHistory.markdownReady(scope.__editor),
      embedded: [...content.querySelectorAll('.cm-line span')].some(span => span.textContent === 'const'),
      bold: [...content.querySelectorAll('.cm-line span')].some(span => span.textContent?.includes('Paragraph')),
      rows: content.querySelectorAll('.cm-line.meo-src-code-block').length
    };
  });
  assert.deepEqual(await page.evaluate(() => (window as any).__sourceOpening),
    { pending: true, embedded: true, bold: true, rows: 3 },
    'Source must paint visible Markdown, embedded syntax and code rows before the first worker reply');
  const ready = () => page.waitForFunction(() => (window as any).__liveHistory.markdownReady((window as any).__editor));
  const projectedReceipt = async () => {
    await page.waitForFunction(() => {
      const scope = window as any, request = scope.__parseRequests.at(-1);
      return scope.__workerContextReceipts.some((receipt: any) => receipt.id === request.id
        && receipt.kind === (request.blocks ? 'blocks' : 'syntax'));
    });
    const wire = await page.evaluate(() => {
      const scope = window as any, request = scope.__parseRequests.at(-1);
      return { request, receipts: scope.__workerContextReceipts.filter((receipt: any) => receipt.id === request.id) };
    });
    assert.ok(wire.receipts.length > 0);
    for (const receipt of wire.receipts) {
      assert.equal(receipt.projectedFrom, wire.request.base, 'projection must name the exact worker base revision');
      assert.equal(receipt.hasPayload, false, 'unchanged source facts must not be cloned across the worker boundary again');
      assert.ok(receipt.contextBytes < 32, 'projection receipt has no full fact arrays or formula strings');
      if (receipt.kind === 'syntax') assert.ok(receipt.syntaxNodes < 64,
        `a word edit cannot retransmit the full balancing tree (${receipt.syntaxNodes} nodes)`);
    }
  };
  stage = 'initial structure'; await ready();
  assert.ok(await page.evaluate(() => (window as any).__parseRequests.every((request: any) => !request.blocks)),
    'Source-only revisions prepare global notes without preparing Live block presentation');
  assert.ok(await page.evaluate(() => (window as any).__workerContextReceipts.length >= 2));
  assert.equal(await page.evaluate(() => (window as any).__workerContextReceipts.at(-1).prepares), 1,
    'ordinary prose input during initial parsing must project unchanged source facts instead of rediscovering the entire worker context');
  await projectedReceipt();
  await page.evaluate(async () => { await (window as any).__editor.prepareLiveSyntax(() => true); });
  assert.ok(await page.evaluate(() => (window as any).__backgroundWaiterStarts < 100), 'background preparation cannot busy-poll the placeholder parser');
  assert.ok(await page.evaluate(() => (window as any).__editedDuringInitial
    && (window as any).__editor.getText().startsWith('EDITpre')), 'input during the initial worker request reaches the latest revision');
  await page.keyboard.down('Control');
  try { await page.keyboard.press('z'); } finally { await page.keyboard.up('Control'); }
  await ready();
  assert.ok(await page.evaluate(() => (window as any).__editor.getText() === (window as any).__original));
  for (const mode of ['source', 'live'] as const) {
    stage = mode + ' input';
    const continuity = await page.evaluate(async mode => {
      const scope = window as any;
      await scope.__editor.prepareLiveSyntax(() => true);
      await scope.__editor.setMode(mode);
      scope.__before = scope.__editor.getText();
      scope.__editor.view.dispatch({ selection: { anchor: 4 } });
      scope.__editor.view.focus();
      const keywords = () => [...document.querySelectorAll('.cm-line span')].filter(node => node.textContent === 'const').length;
      const keywordBefore = keywords(), rowsBefore = document.querySelectorAll('.cm-line.meo-src-code-block').length;
      for (const character of 'background中文') scope.__liveHistory.input(scope.__editor, scope.__editor.view.state.selection.main.head, character);
      return { keywordBefore, keywordAfter: keywords(), rowsBefore, rowsAfter: document.querySelectorAll('.cm-line.meo-src-code-block').length,
        prepares: scope.__workerContextReceipts.at(-1).prepares };
    }, mode);
    if (mode === 'source') {
      assert.ok(continuity.keywordBefore > 0 && continuity.rowsBefore > 0);
      assert.equal(continuity.keywordAfter, continuity.keywordBefore, 'pending background revisions must not clear Source colors');
      assert.equal(continuity.rowsAfter, continuity.rowsBefore, 'pending background revisions must not clear Source code row presentation');
    }
    await ready();
    assert.equal(await page.evaluate(() => (window as any).__workerContextReceipts.at(-1).prepares), continuity.prepares,
      'Source and Live plain typing must retain global source facts in the worker');
    await projectedReceipt();
    assert.ok(await page.evaluate(() => (window as any).__editor.getText().startsWith('EDITbackground中文')));
    const note = await page.evaluate(() => {
      const scope = window as any, text = scope.__editor.getText();
      return { parsed: scope.__liveHistory.footnotes(scope.__editor), referenceFrom: text.indexOf('[^global]'),
        definitionFrom: text.indexOf('[^global]:') };
    });
    assert.deepEqual(note.parsed.numbers, [['global', 1]]);
    assert.equal(note.parsed.references.length, 1, 'inline and fenced code cannot become references');
    assert.equal(note.parsed.references[0].from, note.referenceFrom);
    assert.equal(note.parsed.references[0].definitionFrom, note.definitionFrom);
    await page.keyboard.down('Control');
    try { await page.keyboard.press('z'); } finally { await page.keyboard.up('Control'); }
    stage = mode + ' undo';
    await ready();
    assert.ok(await page.evaluate(() => (window as any).__editor.getText() === (window as any).__before), 'native browser undo restores exact source');
  }
  stage = 'formatted paragraph projection';
  const formatted = await page.evaluate(() => {
    const scope = window as any;
    scope.__beforeFormatted = scope.__editor.getText();
    const prepares = scope.__workerContextReceipts.at(-1).prepares;
    scope.__liveHistory.input(scope.__editor, scope.__beforeFormatted.indexOf('Paragraph') + 3, '格式');
    return prepares;
  });
  await ready();
  await page.waitForFunction(() => !(window as any).__liveHistory.pending((window as any).__editor));
  assert.equal(await page.evaluate(() => (window as any).__workerContextReceipts.at(-1).prepares), formatted,
    'words inside inline formatting next to formulas retain the worker source indexes');
  await projectedReceipt();
  await page.evaluate(async () => { await (window as any).__editor.undo(); });
  await ready();
  assert.equal(await page.evaluate(() => (window as any).__workerContextReceipts.at(-1).prepares), formatted,
    'formatted prose undo also maps the unchanged source indexes');
  await projectedReceipt();
  assert.equal(await page.evaluate(() => (window as any).__editor.getText() === (window as any).__beforeFormatted), true);
  for (const mode of ['source', 'live'] as const) for (const target of ['definition', 'continuation', 'Nested tail.']) {
    stage = `${mode} footnote-body projection: ${target}`;
    const prepares = await page.evaluate(async ({ mode, target }) => {
      const scope = window as any;
      if (mode === 'live') await scope.__editor.prepareLiveSyntax(() => true);
      await scope.__editor.setMode(mode);
      scope.__beforeFootnote = scope.__editor.getText();
      const prepares = scope.__workerContextReceipts.at(-1).prepares;
      scope.__liveHistory.input(scope.__editor, scope.__beforeFootnote.indexOf(target) + 3, '中文');
      return prepares;
    }, { mode, target });
    await ready();
    await page.waitForFunction(() => !(window as any).__liveHistory.pending((window as any).__editor));
    await projectedReceipt();
    assert.equal(await page.evaluate(() => (window as any).__workerContextReceipts.at(-1).prepares), prepares,
      'plain footnote-body input must not rediscover global source facts');
    assert.deepEqual(await page.evaluate(() => (window as any).__liveHistory.footnotes((window as any).__editor).numbers), [['global', 1]]);
    await page.evaluate(async () => { await (window as any).__editor.undo(); });
    await ready(); await projectedReceipt();
    assert.equal(await page.evaluate(() => (window as any).__workerContextReceipts.at(-1).prepares), prepares,
      'footnote-body undo also uses a base-revision receipt');
    assert.ok(await page.evaluate(() => (window as any).__editor.getText() === (window as any).__beforeFootnote));
  }
  stage = 'published revision gates derived refresh';
  await page.waitForFunction(() => !(window as any).__liveHistory.pending((window as any).__editor));
  await page.evaluate(() => {
    const scope = window as any;
    scope.__beforeDelayed = scope.__editor.getText();
    scope.__editor.view.dispatch({ selection: { anchor: 4 } });
    scope.__editor.view.focus(); scope.__holdParseReplies = true;
    scope.__meoSyntaxParseCalls = [];
  });
  await page.keyboard.type('nativepace', { delay: 40 });
  await new Promise(resolve => setTimeout(resolve, 650));
  const held = await page.evaluate(() => {
    const scope = window as any;
    return { replies: scope.__heldParseReplies?.length ?? 0, pending: scope.__liveHistory.pending(scope.__editor),
      published: scope.__liveHistory.markdownReady(scope.__editor), exact: scope.__editor.getText() === 'EDITnativepace' + scope.__beforeDelayed.slice(4),
      blockingParses: scope.__meoSyntaxParseCalls.filter((call: any) => call.timeout > 8) };
  });
  assert.ok(held.replies > 0 && held.exact && !held.published);
  assert.deepEqual(held.blockingParses, [], 'native input must not synchronously wait for pending background Markdown or unrelated embedded grammars');
  assert.ok(held.pending, 'Live must not commit a full presentation refresh against the pending outer placeholder');
  await page.evaluate(() => {
    const scope = window as any; scope.__holdParseReplies = false;
    for (const { worker, data } of scope.__heldParseReplies.splice(0)) worker.dispatchEvent(new MessageEvent('message', { data }));
  });
  await ready();
  await page.waitForFunction(() => !(window as any).__liveHistory.pending((window as any).__editor));
  await page.keyboard.down('Control');
  try { await page.keyboard.press('z'); } finally { await page.keyboard.up('Control'); }
  await ready();
  assert.ok(await page.evaluate(() => (window as any).__editor.getText() === (window as any).__beforeDelayed), 'paced input retains exact single-group undo after worker publication');
  assert.equal(await page.evaluate(() => (window as any).__foregroundLargeMarkdownAdvances ?? 0), 0,
    'Source, Live, input and undo must never parse the entire Markdown on the foreground thread');
  assert.equal(await page.evaluate(() => (window as any).__foregroundLanguageHostScans ?? 0), 0,
    'worker-backed Source/Live must never rediscover global mixed-language hosts on the foreground thread');
  stage = 'syntax publishes before rich block context';
  await page.waitForFunction(() => !(window as any).__liveHistory.pending((window as any).__editor));
  await page.evaluate(() => {
    const scope = window as any;
    scope.__holdBlockReplies = true;
    scope.__liveHistory.input(scope.__editor, 4, 'staged');
  });
  await ready();
  await page.waitForFunction(() => (window as any).__heldParseReplies?.length);
  await page.evaluate(() => (window as any).__editor.view.dispatch({ selection: { anchor: 8 } }));
  await new Promise(resolve => setTimeout(resolve, 650));
  assert.ok(await page.evaluate(() => {
    const scope = window as any;
    return scope.__liveHistory.pending(scope.__editor) && scope.__liveHistory.markdownReady(scope.__editor)
      && scope.__liveHistory.footnotes(scope.__editor).numbers[0][1] === 1;
  }), 'published syntax and notes cannot release a Live refresh before the matching rich index arrives');
  await page.evaluate(() => {
    const scope = window as any; scope.__holdBlockReplies = false;
    for (const { worker, data } of scope.__heldParseReplies.splice(0)) worker.dispatchEvent(new MessageEvent('message', { data }));
  });
  await page.waitForFunction(() => !(window as any).__liveHistory.pending((window as any).__editor));
  stage = 'changed global footnote context';
  await page.evaluate(() => {
    const scope = window as any;
    scope.__beforeNewReference = scope.__editor.getText();
    scope.__liveHistory.input(scope.__editor, 4, '[^other]', Date.now() + 1_000);
  });
  await ready();
  await page.waitForFunction(() => !(window as any).__liveHistory.pending((window as any).__editor));
  assert.deepEqual(await page.evaluate(() => (window as any).__liveHistory.footnotes((window as any).__editor).numbers),
    [['other', 1], ['global', 2]], 'adding a reference updates global numbering beyond the viewport');
  await page.evaluate(async () => { await (window as any).__editor.undo(); });
  await ready();
  await page.waitForFunction(() => !(window as any).__liveHistory.pending((window as any).__editor));
  assert.ok(await page.evaluate(() => (window as any).__editor.getText() === (window as any).__beforeNewReference));
  assert.ok(await page.evaluate(() => document.querySelector('.meo-md-footnote-ref')?.getAttribute('aria-label') === 'Jump to footnote 1'),
    'settled undo must restore the visible global reference number as well as source bytes');
  assert.deepEqual(await page.evaluate(() => ({ notes: (window as any).__foregroundFootnoteScans ?? 0,
    blocks: (window as any).__foregroundBlockScans ?? 0 })), { notes: 0, blocks: 0 },
  'entry, input, undo and syntax publication must reuse worker context without foreground global discovery');
  assert.deepEqual(await page.evaluate(() => (window as any).__foregroundContextScans ?? []), [],
    'global formula, literal and details source facts must also come from the worker');
  assert.equal(await page.evaluate(() => (window as any).__codeSourceScans ?? 0), 0,
    'Source and Live must not walk the entire published tree to rediscover code fences');
  stage = 'near code palette';
  await page.evaluate(async () => {
    const scope = window as any;
    await scope.__editor.setMode('source');
    scope.__editor.scrollToLine(4, 'center');
  });
  await page.waitForFunction(() => [...document.querySelectorAll('.cm-line span')].some(node => node.textContent === 'const'));
  await page.evaluate(() => {
    const scope = window as any;
    const keyword = [...document.querySelectorAll('.cm-line span')].find(node => node.textContent === 'const')!;
    scope.__keywordColor = getComputedStyle(keyword).color;
    scope.__outerIdentity = scope.__liveHistory.markdownIdentity(scope.__editor);
    scope.__codeScansBefore = scope.__codeDescriptorScans;
    scope.__editor.scrollToLine(scope.__editor.view.state.doc.lineAt(scope.__editor.getText().indexOf('const distantValue')).number, 'center');
  });
  stage = 'distant code palette';
  await page.waitForFunction(() => {
    const line = [...document.querySelectorAll('.cm-line')].find(node => node.textContent?.includes('const distantValue'));
    const keyword = line && [...line.querySelectorAll('span')].find(node => node.textContent === 'const');
    return keyword && getComputedStyle(keyword).color === (window as any).__keywordColor;
  });
  const requests = await page.evaluate(() => (window as any).__parseRequests);
  assert.ok(await page.evaluate(() => (window as any).__outerIdentity === (window as any).__liveHistory.markdownIdentity((window as any).__editor)),
    'real mixed-language publication must retain the outer Markdown identity');
  assert.ok(await page.evaluate(() => (window as any).__codeScansBefore === (window as any).__codeDescriptorScans),
    'distant code-language publication must not rediscover all code descriptors');
  assert.equal(requests.filter((request: any) => request.initial).length, 1, 'send one initial full snapshot');
  assert.ok(requests.some((request: any) => request.blocks && JSON.stringify(request.changes) === `[${requests[0].units}]`),
    'same-document Live preparation reuses the worker replica and syntax with an empty edit');
  assert.ok(requests.length >= 5 && requests.filter((request: any) => !request.initial).every((request: any) => request.changesBytes < 2_000),
    `following jobs transfer composed edits only: ${JSON.stringify(requests)}`);
  await page.evaluate(() => (window as any).__editor.destroy());
  assert.equal(await page.evaluate(() => (window as any).__workerStops), 1, 'destroy retires the owned parser worker');

  stage = 'bulk history reuses only exact completed revisions';
  const replay = await page.evaluate(async () => {
    const scope = window as any, api = scope.__liveHistory;
    const original = 'Before[^note]\n\n' + ('ordinary **text**\n\n'.repeat(500) + '## After\n\n').repeat(5)
      + '[^note]: first\n\n[^new]: second\n';
    const editor = api.create({ parent: document.getElementById('editor'), text: original, initialMode: 'live' });
    const holdUpdate = async (edit: () => void) => {
      scope.__holdParseReplies = true;
      scope.__heldParseReplies = [];
      edit();
      const deadline = performance.now() + 3000;
      while (!scope.__heldParseReplies.some((reply: any) => reply.data.kind === 'blocks')) {
        if (performance.now() > deadline) throw new Error('Expected a pending parser result');
        await new Promise(requestAnimationFrame);
      }
    };
    const releaseUpdate = () => {
      scope.__holdParseReplies = false;
      for (const { worker, data } of scope.__heldParseReplies.splice(0)) worker.dispatchEvent(new MessageEvent('message', { data }));
    };
    try {
      await editor.prepareLiveSyntax(() => true);
      const initial = api.markdownIdentity(editor);
      editor.replaceAll('ordinary', 'changed!');
      await editor.prepareLiveSyntax(() => true);
      const dense = scope.__parseRequests.at(-1);
      if (!dense.initial || !dense.base || dense.units !== original.length || dense.changes !== undefined) {
        throw new Error('Dense replacement should send one revision-checked text snapshot');
      }
      const changed = api.markdownIdentity(editor), requests = scope.__parseRequests.length;
      await editor.undo();
      const undo = api.markdownIdentity(editor) === initial && editor.getText() === original;
      await editor.redo();
      const redo = api.markdownIdentity(editor) === changed && editor.getText() === original.replaceAll('ordinary', 'changed!');
      const newRequests = scope.__parseRequests.length - requests;
      await editor.undo();
      api.input(editor, 0, '[^new] ');
      await editor.prepareLiveSyntax(() => true);
      const afterEdit = { undo, redo, newRequests, exact: editor.getText() === '[^new] ' + original,
        fresh: api.markdownIdentity(editor) !== initial, notes: api.footnotes(editor).numbers,
      };
      // Replay before the worker replies. Undo must not queue behind the
      // replacement, and redo must consume that exact in-flight result.
      const previous = api.markdownIdentity(editor);
      const headings = editor.getHeadings();
      await holdUpdate(() => editor.replaceAll('ordinary', 'longer text'));
      const sent = scope.__parseRequests.length;
      const mapped = editor.getHeadings();
      const outline = editor.isOutlinePending() && mapped.length === 5 && mapped.every((h: any, i: number) =>
        h.from === headings[i].from + (i + 1) * 1500 && h.line === headings[i].line);
      await editor.undo();
      const immediateUndo = api.markdownIdentity(editor) === previous && editor.getText() === '[^new] ' + original;
      const pendingRedo = editor.redo();
      await new Promise(requestAnimationFrame);
      const unpublished = !api.markdownReady(editor) && editor.getText() === '[^new] ' + original.replaceAll('ordinary', 'longer text');
      releaseUpdate();
      await pendingRedo;
      const ready = api.markdownReady(editor), redundantRequests = scope.__parseRequests.length - sent;
      const typedBase = api.markdownIdentity(editor), text = editor.getText();
      await holdUpdate(() => api.input(editor, 0, 'X'));
      const typingUndo = await Promise.race([
        editor.undo().then(() => api.markdownIdentity(editor) === typedBase && editor.getText() === text),
        new Promise(resolve => setTimeout(() => resolve(false), 1000))
      ]);
      releaseUpdate();
      await editor.redo();
      const typingRedo = editor.getText() === 'X' + text && api.markdownReady(editor);
      // A replay has a new Text identity. It must itself be a valid base for
      // a subsequent batch even though the worker owns a different object.
      const restored = api.markdownIdentity(editor);
      editor.replaceAll('longer text', 'short');
      await editor.prepareLiveSyntax(() => true);
      const beforeUndo = scope.__parseRequests.length;
      await editor.undo();
      return { ...afterEdit, outline, immediateUndo, unpublished, ready, redundantRequests, typingUndo,
        typingRedo, repeated: beforeUndo === scope.__parseRequests.length && api.markdownIdentity(editor) === restored
          && editor.getText() === 'X' + text, failure: api.parseFailure(editor) };
    } finally { scope.__holdParseReplies = false; editor.destroy(); }
  });
  assert.deepEqual(replay, { undo: true, redo: true, newRequests: 0, exact: true, outline: true, typingUndo: true, typingRedo: true,
    fresh: true, notes: [['new', 1], ['note', 2]], immediateUndo: true, unpublished: true, ready: true,
    redundantRequests: 0, repeated: true, failure: null });

  stage = 'mixed languages stay inside the reading viewport';
  await page.evaluate(() => {
    const scope = window as any;
    const text = 'A paragraph for ordinary editing.\n\n~~~js\nconst answer = 42;\n~~~\n\n'.repeat(2_500)
      + '~~~js\nconst searchTarget = 99;\n~~~\n';
    scope.__hostStarts = [];
    scope.__denseEditor = scope.__liveHistory.create({ parent: document.getElementById('editor'), text, initialMode: 'source' });
  });
  await page.waitForFunction(() => (window as any).__liveHistory.markdownReady((window as any).__denseEditor));
  const demand = await page.evaluate(async () => {
    const scope = window as any, editor = scope.__denseEditor;
    const observe = async () => {
      for (let i = 0; i < 5; i++) await new Promise(requestAnimationFrame);
      const starts = scope.__hostStarts.splice(0) as number[];
      return { total: starts.length, distant: starts.filter(from => from > 10_000).length };
    };
    const initial = await observe();
    await editor.prepareLiveSyntax(() => true);
    editor.setMode('live');
    const live = await observe();
    scope.__liveHistory.input(editor, 6, '字');
    await editor.prepareLiveSyntax(() => true);
    await editor.whenVisiblePresentationReady(1500);
    const edited = await observe();
    const exact = editor.getText().startsWith('A para字graph');
    const found = editor.findNext('searchTarget').found;
    await editor.whenVisiblePresentationReady(1500);
    return { initial, live, edited, exact, found };
  });
  await page.waitForFunction(() => {
    const scope = window as any, editor = scope.__denseEditor;
    return scope.__liveHistory.syntaxPath(editor, editor.view.state.selection.main.from + 1).includes('Script');
  });
  const search = await page.evaluate(() => {
    const scope = window as any, editor = scope.__denseEditor;
    const end = editor.view.state.doc.length;
    const searchStarts = scope.__hostStarts as number[];
    const search = { visible: editor.view.viewport.to > end - 1000,
      middle: searchStarts.filter(from => from > 10_000 && from < end - 10_000).length,
      tail: searchStarts.filter(from => from > end - 10_000).length };
    editor.destroy();
    delete scope.__hostStarts;
    return search;
  });
  assert.ok(demand.initial.total > 0 && demand.exact, 'visible code must parse and the edit must reach the document');
  assert.equal(demand.initial.distant + demand.live.distant + demand.edited.distant, 0,
    'publishing complete Markdown must not start distant embedded languages: ' + JSON.stringify(demand));

  assert.ok(demand.found && search.visible && search.tail > 0,
    'a search reveal must load the newly visible language at the end of the document: ' + JSON.stringify(search));
  assert.equal(search.middle, 0, 'search reveal must not parse all embedded languages before its target');

  stage = 'large code incremental parsing';
  await page.evaluate(() => {
    const scope = window as any;
    const text = '```javascript\n' + Array.from({ length: 9_000 }, (_, index) => `const value${index} = { number: ${index}, text: "sample" };\n`).join('') + '```\n';
    scope.__codeEditor = scope.__liveHistory.create({ parent: document.getElementById('editor'), text, initialMode: 'source' });
  });
  await page.waitForFunction(() => (window as any).__liveHistory.markdownReady((window as any).__codeEditor));
  const codeSteps = await page.evaluate(() => {
    const scope = window as any, editor = scope.__codeEditor;
    const before = scope.__largeCodeSteps ?? 0;
    scope.__liveHistory.input(editor, editor.getText().indexOf('value0') + 5, 'X');
    return before;
  });
  await page.waitForFunction(() => (window as any).__liveHistory.markdownReady((window as any).__codeEditor));
  const incrementalCodeSteps = await page.evaluate(before => (window as any).__largeCodeSteps - before, codeSteps);
  assert.ok(incrementalCodeSteps < 5_000, `a code edit must reuse existing inner-language fragments: ${incrementalCodeSteps} LR steps`);
  await page.evaluate(() => (window as any).__codeEditor.destroy());

  stage = 'a deep code edit must not reopen the same embedded language on every preparation slice';
  const deepCode = await page.evaluate(async () => {
    const scope = window as any, api = scope.__liveHistory;
    const text = '~~~javascript\nconst prior = 1;\n~~~\n\n~~~javascript\n'
      + 'const sample = [ { x: (words + 1) } ];\n'.repeat(12_000) + '~~~\n\nEnd';
    const editor = api.create({ parent: document.getElementById('editor'), text, initialMode: 'source',
      initialLongCodeBlockFolding: false });
    try {
      await editor.prepareLiveSyntax(() => true);
      await editor.setMode('live');
      const pos = editor.view.state.doc.line(7_202).from + 24;
      editor.revealSelection(pos, pos, { focusEditor: true, align: 'center' });
      for (let i = 0; i < 8; i++) await new Promise(requestAnimationFrame);
      scope.__hostStarts = [];
      api.input(editor, pos, 'y');
      const ready = await editor.prepareLiveSyntax(() => scope.__hostStarts.length < 12);
      const published = api.markdownReady(editor), starts = scope.__hostStarts.length;
      const deadline = performance.now() + 5000;
      while (ready && !api.syntaxPath(editor, pos).includes('Script') && performance.now() < deadline) {
        await new Promise(requestAnimationFrame);
      }
      return { ready, published, starts, embedded: api.syntaxPath(editor, pos).includes('Script'),
        exact: editor.getText() === text.slice(0, pos) + 'y' + text.slice(pos) };
    } finally { delete scope.__hostStarts; editor.destroy(); }
  });
  assert.ok(deepCode.exact && deepCode.ready && deepCode.published && deepCode.starts < 12,
    'Publish the certified Markdown without restarting a deep code parse: ' + JSON.stringify(deepCode));

  assert.ok(deepCode.embedded, 'The visible script grammar still completes after publishing the outer structure');

  stage = 'ordered-list numbering waits for pending background syntax';
  const numberedCode = '\n```text\n10. START\n20. WAIT\n30. STOP\n```\n\n1. one\n1. two\n';
  await page.evaluate(numberedCode => {
    const scope = window as any;
    scope.__numberedEditor = scope.__liveHistory.create({ parent: document.getElementById('editor'),
      text: scope.__original + numberedCode, initialMode: 'source' });
  }, numberedCode);
  await page.waitForFunction(() => (window as any).__liveHistory.markdownReady((window as any).__numberedEditor));
  const numbering = await page.evaluate(() => {
    const scope = window as any, editor = scope.__numberedEditor, api = scope.__liveHistory;
    const tail = () => editor.getText().slice(scope.__original.length);
    const type = (after: string, text: string) => api.input(editor, editor.getText().lastIndexOf(after) + after.length, text);
    scope.__holdParseReplies = true;
    type('START', 'a');
    const pending = !api.markdownReady(editor);
    type('STARTa', 'b');
    const code = tail();
    type('one', '!');
    return { pending, code, list: tail() };
  });
  assert.equal(numbering.pending, true, 'the second and third edits must precede the Worker reply');
  assert.equal(numbering.code, numberedCode.replace('START', 'STARTab'), 'pending syntax must not renumber code');
  assert.equal(numbering.list, numbering.code.replace('one', 'one!'), 'pending syntax does not prove a list');
  await page.evaluate(() => {
    const scope = window as any; scope.__holdParseReplies = false;
    for (const { worker, data } of scope.__heldParseReplies.splice(0)) worker.dispatchEvent(new MessageEvent('message', { data }));
  });
  await page.waitForFunction(() => (window as any).__liveHistory.markdownReady((window as any).__numberedEditor));
  assert.equal(await page.evaluate(() => {
    const scope = window as any, editor = scope.__numberedEditor;
    scope.__liveHistory.input(editor, editor.getText().lastIndexOf('one!') + 4, '!');
    const text = editor.getText().slice(scope.__original.length);
    editor.destroy();
    return text;
  }), numbering.list.replace('1. one!', '1. one!!').replace('1. two', '2. two'), 'the next confirmed edit renumbers the list only');

  for (const dispose of [false, true]) {
    stage = dispose ? 'dispose during syntax reception' : 'input during syntax reception';
    await page.evaluate(() => {
      const scope = window as any;
      scope.__pauseSyntaxReceive = true; scope.__releaseSyntaxReceive = undefined;
      scope.__receivingEditor = scope.__liveHistory.create({ parent: document.getElementById('editor'), text: scope.__original, initialMode: 'source' });
    });
    await page.waitForFunction(() => typeof (window as any).__releaseSyntaxReceive === 'function');
    const during = await page.evaluate(dispose => {
      const scope = window as any, editor = scope.__receivingEditor;
      scope.__liveHistory.input(editor, 4, 'DURING');
      const exact = editor.getText() === 'EDITDURING' + scope.__original.slice(4);
      const partialPublished = scope.__liveHistory.markdownReady(editor);
      if (dispose) editor.destroy();
      scope.__releaseSyntaxReceive(); scope.__releaseSyntaxReceive = undefined;
      return { exact, partialPublished };
    }, dispose);
    assert.deepEqual(during, { exact: true, partialPublished: false },
      'input stays exact and partially received syntax must never be published');
    if (!dispose) {
      await page.waitForFunction(() => (window as any).__liveHistory.markdownReady((window as any).__receivingEditor));
      assert.equal(await page.evaluate(() => {
        const scope = window as any;
        return scope.__receivingEditor.getText() === 'EDITDURING' + scope.__original.slice(4);
      }), true, 'only the latest exact revision may finish after reception resumes');
      await page.evaluate(() => (window as any).__receivingEditor.destroy());
    }
  }

  for (const part of ['syntax', 'blocks']) for (const cancel of [false, true]) {
    stage = 'background ' + part + ' wait retains foreground budget' + (cancel ? ' and cancels' : '');
    await page.evaluate(part => {
      const scope = window as any;
      scope.__holdParseReplies = part === 'syntax'; scope.__holdBlockReplies = part === 'blocks';
      scope.__heldParseReplies = []; scope.__livePreparationClockOffset = 0; scope.__livePreparationWaitTicks = 0;
      scope.__budgetCurrent = true; scope.__budgetOutcome = { status: 'pending' };
      scope.__budgetEditor = scope.__liveHistory.create({ parent: document.getElementById('editor'), text: scope.__original, initialMode: 'source' });
    }, part);
    if (part === 'blocks') await page.waitForFunction(() => (window as any).__liveHistory.markdownReady((window as any).__budgetEditor));
    await page.evaluate(() => {
      const scope = window as any;
      scope.__budgetTask = scope.__budgetEditor.prepareLiveSyntax(() => scope.__budgetCurrent).then(
        (ready: boolean) => { scope.__budgetOutcome = { status: 'ready', ready }; },
        (error: unknown) => { scope.__budgetOutcome = { status: 'failed', error: String(error) }; });
    });
    await page.waitForFunction(part => (window as any).__heldParseReplies.some((reply: any) => reply.data.kind === part), {}, part);
    const ticks = await page.evaluate(() => {
      const scope = window as any;
      // Advance only Live's local clock. The worker's real deadline and the
      // exact revision remain owned by the existing background service.
      scope.__livePreparationClockOffset = 11_000;
      return scope.__livePreparationWaitTicks;
    });
    await page.waitForFunction(ticks => (window as any).__budgetOutcome.status !== 'pending'
      || (window as any).__livePreparationWaitTicks > ticks, {}, ticks);
    assert.deepEqual(await page.evaluate(() => (window as any).__budgetOutcome), { status: 'pending' },
      'waiting for valid background work must not exhaust the independent foreground parser budget');
    if (cancel) {
      await page.evaluate(() => { (window as any).__budgetCurrent = false; });
      await page.waitForFunction(() => (window as any).__budgetOutcome.status !== 'pending');
      assert.deepEqual(await page.evaluate(() => (window as any).__budgetOutcome), { status: 'ready', ready: false },
        'a newer intent still cancels while the worker is held');
    }
    await page.evaluate(() => {
      const scope = window as any;
      scope.__holdParseReplies = scope.__holdBlockReplies = false;
      for (const reply of scope.__heldParseReplies.splice(0)) reply.worker.dispatchEvent(new MessageEvent('message', { data: reply.data }));
    });
    await page.waitForFunction(() => (window as any).__budgetOutcome.status !== 'pending');
    const settled = await page.evaluate(async cancel => {
      const scope = window as any, editor = scope.__budgetEditor;
      const outcome = scope.__budgetOutcome;
      if (!cancel && outcome.ready) await editor.setMode('live');
      const value = { outcome, exact: editor.getText() === scope.__original, history: editor.getHistoryDepth(),
        mode: editor.view.dom.classList.contains('meo-mode-live') ? 'live' : 'source' };
      editor.destroy(); delete scope.__livePreparationClockOffset;
      return value;
    }, cancel);
    assert.deepEqual(settled, { outcome: { status: 'ready', ready: !cancel }, exact: true,
      history: { undo: 0, redo: 0 }, mode: cancel ? 'source' : 'live' });
  }

  for (const part of ['syntax', 'blocks']) {
    stage = 'reject mismatched ' + part + ' projection base';
    const invalid = await page.evaluate(async part => {
      const scope = window as any;
      const editor = scope.__liveHistory.create({ parent: document.getElementById('editor'), text: scope.__original, initialMode: 'source' });
      await editor.prepareLiveSyntax(() => true); await editor.setMode('live');
      scope.__corruptProjection = part;
      scope.__liveHistory.input(editor, 4, 'safe');
      let error = '';
      try { await editor.prepareLiveSyntax(() => true); } catch (reason) { error = String(reason); }
      await editor.setMode('source');
      const exact = editor.getText() === 'EDITsafe' + scope.__original.slice(4);
      editor.destroy(); return { error, exact, consumed: scope.__corruptProjection === undefined };
    }, part);
    assert.ok(invalid.consumed && invalid.exact, 'a rejected receipt must retain the exact editable source');
    assert.match(invalid.error, /Invalid Markdown (source projection base|block context)/);
  }

  stage = 'reject invalid mixed-language hosts';
  const invalidHosts = await page.evaluate(async () => {
    const scope = window as any;
    scope.__corruptLanguageHosts = true;
    const editor = scope.__liveHistory.create({ parent: document.getElementById('editor'), text: scope.__original, initialMode: 'source' });
    let error = '';
    try { await editor.prepareLiveSyntax(() => true); } catch (reason) { error = String(reason); }
    scope.__liveHistory.input(editor, 4, 'safe');
    const exact = editor.getText() === 'EDITsafe' + scope.__original.slice(4);
    editor.destroy();
    return { error, exact, consumed: scope.__corruptLanguageHosts === false };
  });
  assert.ok(invalidHosts.consumed && invalidHosts.exact, 'a rejected host index retains exact editable Source');
  assert.match(invalidHosts.error, /Invalid Markdown language hosts/);

  stage = 'background worker retains its own deadline';
  const stalled = await page.evaluate(async () => {
    const scope = window as any;
    document.body.dataset.meoMarkdownWorkerSrc = '/stall-worker.js';
    scope.__markdownWorkerDeadlineMs = 40;
    const editor = scope.__liveHistory.create({ parent: document.getElementById('editor'), text: scope.__original, initialMode: 'source' });
    let error = '';
    try { await editor.prepareLiveSyntax(() => true); } catch (reason) { error = String(reason); }
    scope.__liveHistory.input(editor, 4, 'safe');
    const exact = editor.getText() === 'EDITsafe' + scope.__original.slice(4);
    editor.destroy(); delete scope.__markdownWorkerDeadlineMs;
    document.body.dataset.meoMarkdownWorkerSrc = '/worker.js';
    return { error, exact };
  });
  assert.match(stalled.error, /Markdown parser worker timed out/);
  assert.ok(stalled.exact, 'an expired background request must still retain exact editable Source');

  const failure = await page.evaluate(async () => {
    const scope = window as any;
    document.body.dataset.meoMarkdownWorkerSrc = '/bad-worker.js';
    const editor = scope.__liveHistory.create({ parent: document.getElementById('editor'), text: scope.__original, initialMode: 'source' });
    let error = '';
    try { await editor.prepareLiveSyntax(() => true); } catch (reason) { error = String(reason); }
    scope.__liveHistory.input(editor, 4, 'safe');
    const textIntact = editor.getText() === 'EDITsafe' + scope.__original.slice(4);
    editor.destroy();
    return { error, textIntact };
  });
  assert.match(failure.error, /deliberate parser fixture failure/);
  assert.ok(failure.textIntact, 'worker failure retains editable Source and exact text');
  assert.equal(await page.evaluate(() => (window as any).__foregroundLargeMarkdownAdvances ?? 0), 0, 'failure cannot fall back to a blocking full parse');
  assert.equal(await page.evaluate(() => (window as any).__foregroundLanguageHostScans ?? 0), 0,
    'distant language demand, changed hosts and invalid packets cannot fall back to foreground global host discovery');
  assert.deepEqual(errors, []);
  assert.ok(await page.evaluate(() => (window as any).__syntaxReceiveYields > 1),
    'production worker reception must give input/paint multiple task opportunities');
  stage = 'cold Live waits for authoritative presentation';
  const cold = await page.evaluate(() => {
    const scope = window as any;
    document.body.dataset.meoMarkdownWorkerSrc = '/worker.js';
    scope.__holdParseReplies = true; scope.__heldParseReplies = [];
    scope.__countColdHeights = true; scope.__coldHeights = 0;
    scope.__coldText = '# Cold Live\n\nReference[^global].\n\n' + Array.from({ length: 320 }, (_, index) =>
      `| Name | Value |\n| --- | --- |\n| Item ${index} | **value** |\n\nParagraph ${index}. ${'ordinary text '.repeat(25)}\n\n`).join('')
      + '[^global]: A global definition.\n';
    scope.__coldEditor = scope.__liveHistory.create({ parent: document.getElementById('editor'), text: scope.__coldText, initialMode: 'live' });
    return { heights: scope.__coldHeights, exact: scope.__coldEditor.getText() === scope.__coldText };
  });
  assert.ok(cold.exact);
  assert.equal(cold.heights, 0, 'cold Live must not create provisional rich widgets before the matching worker context exists');
  await page.waitForFunction(() => (window as any).__heldParseReplies?.length > 0);
  await page.evaluate(() => {
    const scope = window as any; scope.__countColdHeights = false; scope.__holdParseReplies = false;
    for (const { worker, data } of scope.__heldParseReplies.splice(0)) worker.dispatchEvent(new MessageEvent('message', { data }));
  });
  await page.evaluate(async () => {
    const scope = window as any; await scope.__coldEditor.prepareLiveSyntax(() => true);
    await scope.__coldEditor.whenVisiblePresentationReady(500);
  });
  await page.waitForSelector('.meo-md-html-table:not(.meo-md-html-table-sticky-table)');
  assert.equal(await page.$eval('.meo-md-footnote-ref', element => element.getAttribute('aria-label')), 'Jump to footnote 1',
    'cold Live must resolve a visible reference using the authoritative distant definition');
  assert.equal(await page.evaluate(() => (window as any).__foregroundLargeMarkdownAdvances ?? 0), 0,
    'cold Live cannot compensate for delayed worker facts by parsing the document on the foreground thread');
  assert.ok(await page.evaluate(() => {
    const scope = window as any;
    const exact = scope.__coldEditor.getText() === scope.__coldText;
    scope.__coldEditor.destroy();
    return exact;
  }), 'authoritative cold Live publication retains exact source');
  stage = 'leading fence geometry while rich blocks are in flight';
  const scansBeforeFence = await page.evaluate(() => {
    const scope = window as any;
    scope.__holdBlockReplies = true; scope.__heldParseReplies = [];
    const text = '~~~js\n' + 'let value = 1;\n'.repeat(30) + '~~~\n\n' + scope.__coldText;
    const editor = scope.__fenceEditor = scope.__liveHistory.create({
      parent: document.getElementById('editor'), text, initialMode: 'live'
    });
    scope.__fenceReady = editor.prepareLiveSyntax(() => true);
    return scope.__foregroundBlockScans ?? 0;
  });
  await page.waitForFunction(() => {
    const scope = window as any;
    return scope.__heldParseReplies.length && scope.__liveHistory.markdownReady(scope.__fenceEditor);
  });
  assert.equal(await page.evaluate(async () => {
    const scope = window as any, view = scope.__fenceEditor.view;
    view.scrollDOM.scrollTop = 64;
    view.scrollDOM.dispatchEvent(new Event('scroll'));
    await new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
    return scope.__foregroundBlockScans ?? 0;
  }), scansBeforeFence, 'sticky geometry cannot rediscover all blocks between syntax and rich publication');
  await page.evaluate(async () => {
    const scope = window as any;
    scope.__holdBlockReplies = false;
    for (const { worker, data } of scope.__heldParseReplies.splice(0)) worker.dispatchEvent(new MessageEvent('message', { data }));
    await scope.__fenceReady;
    scope.__fenceEditor.view.scrollDOM.scrollTop = 96;
    scope.__fenceEditor.view.scrollDOM.dispatchEvent(new Event('scroll'));
  });
  await page.waitForSelector('.meo-block-sticky-header:not([hidden]) .meo-code-block-actions');
  await page.evaluate(() => (window as any).__fenceEditor.destroy());
  stage = 'huge Live opening while the full worker is paused';
  await page.evaluate(() => {
    const scope = window as any;
    scope.__holdParseReplies = true; scope.__heldParseReplies = [];
    scope.__beforeOpeningScans = scope.__foregroundContextScans?.length ?? 0;
    scope.__openingSource = '# Title\n\n**Opening** prose.\n\n$$\nx^2\n$$\n\n| Left | Right |\n|---|---|\n| one | two |\n\n'
      + 'A paragraph of ordinary content.\n\n'.repeat(32_000)
      + '| a | b |\n|---|---|\n| 1 | 2 |\n\nEnd.';
    scope.__openingEditor = scope.__liveHistory.create({ parent: document.getElementById('editor'),
      text: scope.__openingSource, initialMode: 'live', sourceLineNumbers: 'on' });
  });
  await page.waitForFunction(() => (window as any).__heldParseReplies.length === 2);
  assert.deepEqual(await page.evaluate(() => {
    const scope = window as any;
    return (scope.__foregroundContextScans ?? []).slice(scope.__beforeOpeningScans);
  }), [], 'a full-length placeholder must not trigger global math or literal discovery while opening');
  assert.deepEqual(await page.evaluate(() => {
    const scope = window as any, api = scope.__liveHistory, editor = scope.__openingEditor;
    const started = editor.presentOpeningLiveSection();
    const view = editor.view, before = api.openingState(view.state);
    view.dispatch({ effects: api.pointerEffect(true) });
    view.dispatch({ selection: { anchor: 13 } });
    const held = api.openingState(view.state) === before;
    view.dispatch({ effects: api.pointerEffect(false) });
    const after = api.openingState(view.state);
    const released = after?.selection.main.head === 13 && after.doc === before.doc;
    view.dispatch({ selection: { anchor: 7 } });
    const headingGutter = !!editor.view.dom.querySelector('.meo-md-heading-line-number-h1');
    // The replacement widget owns the visible number. Its hidden source
    // anchor belongs to gutterLineClass and need not have a DOM row.
    const mathGutter = api.gutterClasses(editor, 5).includes('meo-rendered-block-preview-anchor-gutter')
      && editor.view.dom.querySelector('.meo-rendered-block-preview-line-number')?.textContent === '5';
    api.input(editor, 7, '字');
    return { started, held, released, headingGutter, mathGutter, strong: editor.view.dom.querySelector('.meo-md-strong')?.textContent,
      math: !!editor.view.dom.querySelector('.katex'), table: !!editor.view.dom.querySelector('.meo-md-html-table tbody td'),
      exact: editor.getText() === scope.__openingSource.replace('Title', 'Title字'), complete: api.markdownReady(editor) };
  }), { started: true, held: true, released: true, headingGutter: true, mathGutter: true, strong: 'Opening', math: true, table: true, exact: true, complete: false });
  assert.deepEqual(await page.evaluate(async () => {
    const scope = window as any, api = scope.__liveHistory, editor = scope.__openingEditor;
    scope.__holdParseReplies = false;
    for (const { worker, data } of scope.__heldParseReplies.splice(0)) worker.dispatchEvent(new MessageEvent('message', { data }));
    await editor.prepareLiveSyntax(() => true);
    const complete = api.markdownReady(editor), table = api.renderedBlocks(editor).some((block: any) =>
      block.kind === 'table' && block.startLine > 32_000);
    const exact = editor.getText() === scope.__openingSource.replace('Title', 'Title字');
    await editor.undo();
    const undone = editor.getText() === scope.__openingSource;
    editor.destroy();
    const notes = api.create({ parent: document.getElementById('editor'), initialMode: 'live',
      text: 'Note[^n]\n\n' + scope.__openingSource + '\n\n[^n]: Remote' });
    const unsafe = notes.presentOpeningLiveSection();
    notes.destroy();
    function presentImage(markdown: string) {
      const book = api.create({ parent: document.getElementById('editor'), initialMode: 'live',
        text: '# Cover\n\n' + markdown + '\n\n' + scope.__openingSource + '\n\n[cover]: remote.png' });
      try { return book.presentOpeningLiveSection(); }
      finally { book.destroy(); }
    }
    return { complete, exact, table, undone, unsafe, standalone: presentImage('![cover](cover.png)'),
      reference: presentImage('![cover][cover]'), incomplete: presentImage('![cover](cover.png') };
  }), { complete: true, exact: true, table: true, undone: true, unsafe: false,
    standalone: true, reference: false, incomplete: false });
  stage = 'reading a formula at the very beginning of a huge document';
  assert.deepEqual(await page.evaluate(() => {
    const scope = window as any;
    const editor = scope.__liveHistory.create({ parent: document.getElementById('editor'), initialMode: 'live',
      text: '$$\nx^2\n$$\n\n' + scope.__openingSource });
    try {
      const started = editor.presentOpeningLiveSection();
      const first = editor.view.dom.querySelector('.meo-md-math-fenced-display[data-meo-math-anchor="0"]');
      return { started, formula: !!first?.querySelector('.katex'), caret: editor.view.state.selection.main.head,
        editing: !!editor.view.dom.querySelector('.meo-latex-math-editing-block') };
    } finally { editor.destroy(); }
  }), { started: true, formula: true, caret: 0, editing: false });
  stage = 'leaving a newly opened Preview while the first formula is visible';
  assert.deepEqual(await page.evaluate(async () => {
    const scope = window as any, api = scope.__liveHistory;
    const text = '$$\nx^2\n$$\n\n' + scope.__openingSource;
    const editor = api.create({ parent: document.getElementById('editor'), initialMode: 'source', text });
    try {
      const possible = editor.canStartOpeningLiveSection();
      editor.setMode('live', null, { openingAtTop: true });
      const started = editor.presentOpeningLiveSection();
      const visible = () => !!editor.view.dom.querySelector('.meo-md-math-fenced-display[data-meo-math-anchor="0"] .katex')
        && !editor.view.dom.querySelector('.meo-latex-math-editing-block')
        && !!editor.view.dom.querySelector('.meo-md-html-table tbody td');
      const first = visible();
      await editor.prepareLiveSyntax(() => true);
      return { possible, started, first, complete: visible(), caret: editor.view.state.selection.main.head,
        exact: editor.getText() === text };
    } finally { editor.destroy(); }
  }), { possible: true, started: true, first: true, complete: true, caret: 0, exact: true });
  stage = 'opening parse handoff';
  for (const edit of [false, true]) {
    assert.deepEqual(await page.evaluate(async edit => {
      const scope = window as any, api = scope.__liveHistory;
      const text = scope.__original, bytes = new TextEncoder().encode(text).buffer;
      const first = scope.__parseRequests.length;
      await api.preloadClassicWorker('/worker.js');
      api.prepareOpeningMarkdown('/worker.js', text, false, { bytes, encoding: 'utf-8' }, edit ? 'source' : 'preview');
      const transferred = !bytes.byteLength && scope.__parseRequests.length === first + 1;
      const editor = api.create({ parent: document.getElementById('editor'), text, initialMode: 'source' });
      try {
        await new Promise(requestAnimationFrame);
        if (edit) api.input(editor, 4, 'change');
        await editor.prepareLiveSyntax(() => true);
        const requests = scope.__parseRequests.slice(first);
        return { transferred, blocks: requests[0]?.blocks, initial: requests.filter((r: any) => r.initial).length,
          binary: requests[0]?.binary ?? null, exact: editor.getText() === (edit ? 'EDITchange' + text.slice(4) : text),
          ready: api.markdownReady(editor) };
      } finally { editor.destroy(); api.cancelOpeningMarkdown(); }
    }, edit), { transferred: true, blocks: false, initial: 1, binary: 'utf-8', exact: true, ready: true },
    'Source and Preview must transfer the validated buffer only once and preserve edits before a Live switch');
  }
  assert.deepEqual(await page.evaluate(async () => {
    const scope = window as any, api = scope.__liveHistory;
    const starts = scope.__workerCreates, stops = scope.__workerStops, requests = scope.__parseRequests.length;
    const pending = api.preloadClassicWorker('/worker.js');
    api.cancelOpeningMarkdown();
    await pending;
    if (scope.__workerCreates !== starts) throw Error('Cancelled preloading created a worker');
    await api.preloadClassicWorker('/worker.js');
    api.cancelOpeningMarkdown();
    return { starts: scope.__workerCreates - starts, stops: scope.__workerStops - stops,
      messages: scope.__parseRequests.length - requests };
  }), { starts: 1, stops: 1, messages: 0 }, 'preparing the parser never sends a document or retains an unused worker');
  assert.deepEqual(await page.evaluate(async () => {
    const scope = window as any, api = scope.__liveHistory;
    const starts = scope.__workerCreates, stops = scope.__workerStops, requests = scope.__parseRequests.length;
    await api.preloadClassicWorker('/bad-worker.js');
    const deadline = performance.now() + 5000;
    while (scope.__workerStops === stops && performance.now() < deadline) await new Promise(requestAnimationFrame);
    return { starts: scope.__workerCreates - starts, stops: scope.__workerStops - stops,
      messages: scope.__parseRequests.length - requests };
  }), { starts: 1, stops: 1, messages: 0 }, 'a failed preload is retired before the next real document requests a parser');
  assert.deepEqual(await page.evaluate(async () => {
    const scope = window as any, api = scope.__liveHistory;
    const section = 'Opening **text**.\n\n'.repeat(500);
    const bytes = new TextEncoder().encode(section).buffer;
    const requests = scope.__parseRequests.length, stops = scope.__workerStops;
    await api.preloadClassicWorker('/worker.js');
    api.prepareOpeningMarkdown('/worker.js', section.repeat(32), false,
      { bytes, encoding: 'utf-8', repeat: { start: 0, period: section.length, count: 32 } });
    api.cancelOpeningMarkdown();
    await new Promise(resolve => setTimeout(resolve, 0));
    return { retained: bytes.byteLength === section.length, stops: scope.__workerStops - stops,
      messages: scope.__parseRequests.length - requests };
  }), { retained: true, stops: 1, messages: 0 }, 'closing before the compact transfer releases the worker without sending text');
  for (const kind of ['same', 'binary', 'wide', 'compact', 'changed', 'grammar', 'cancel'] as const) {
    const counts = await page.evaluate(async kind => {
      const scope = window as any, api = scope.__liveHistory;
      const section = 'Opening **text**.\n\n'.repeat(500);
      const text = '😀\n\n' + section.repeat(32) + 'End.';
      const first = scope.__parseRequests.length, stops = scope.__workerStops;
      const receipts = scope.__workerContextReceipts.length;
      scope.__holdParseReplies = false;
      const repeat = kind === 'compact' ? { start: 4, period: section.length, count: 32 } : undefined;
      const bytes = kind === 'wide' ? Uint16Array.from({ length: text.length }, (_, i) => text.charCodeAt(i)).buffer
        : repeat || kind === 'binary'
        ? new TextEncoder().encode(repeat ? '😀\n\n' + section + 'End.' : text).buffer : undefined;
      const created = scope.__workerCreates;
      // Exercise the race where init arrives before the worker fetch resolves.
      if (kind === 'same') void api.preloadClassicWorker('/worker.js');
      if (bytes) await api.preloadClassicWorker('/worker.js');
      api.prepareOpeningMarkdown('/worker.js', bytes ? text : text.replaceAll('\n', '\r\n'), kind === 'grammar',
        bytes ? { bytes, encoding: kind === 'wide' ? 'utf-16le' : 'utf-8', repeat } : undefined);
      if (bytes && ((repeat ? bytes.byteLength === 0 : bytes.byteLength !== 0) || scope.__workerCreates !== created + 1)) {
        throw Error('Only compact text should yield the opening task before transferring the buffer');
      }
      const deadline = performance.now() + 10000;
      while (scope.__workerContextReceipts.length < receipts + 2) {
        if (performance.now() > deadline) throw Error('Initial parse did not complete before editor mount');
        await new Promise(requestAnimationFrame);
      }
      if (bytes && bytes.byteLength !== 0) throw Error('The opening worker did not take ownership of the validated bytes');
      if (kind === 'cancel') api.cancelOpeningMarkdown();
      const actual = kind === 'changed' ? 'Changed' + text.slice(7) : text;
      const editor = api.create({ parent: document.getElementById('editor'), text: actual, initialMode: 'live' });
      const ready = await editor.prepareLiveSyntax(() => true);
      const exact = editor.getText() === actual;
      editor.destroy();
      return { ready, exact, starts: scope.__parseRequests.slice(first).filter((r: any) => r.initial).length,
        stops: scope.__workerStops - stops };
    }, kind);
    const expected = kind === 'same' || kind === 'binary' || kind === 'wide' || kind === 'compact' ? 1 : 2;
    assert.deepEqual(counts, { ready: true, exact: true, starts: expected, stops: expected }, kind);
  }
  stage = 'foreground parser retains its own deadline';
  await page.evaluate(() => {
    const scope = window as any;
    delete document.body.dataset.meoMarkdownWorkerSrc;
    scope.__meoSyntaxParseControls = { backgroundLimit: 0, ensure: 'partial', force: 'false' };
    scope.__livePreparationClockOffset = 0; scope.__livePreparationForegroundTicks = 0;
    scope.__foregroundBudgetEditor = scope.__liveHistory.create({ parent: document.getElementById('editor'), text: scope.__original, initialMode: 'source' });
    scope.__foregroundBudgetOutcome = { status: 'pending' };
    scope.__foregroundBudgetTask = scope.__foregroundBudgetEditor.prepareLiveSyntax(() => true).then(
      (ready: boolean) => { scope.__foregroundBudgetOutcome = { status: 'ready', ready }; },
      (error: unknown) => { scope.__foregroundBudgetOutcome = { status: 'failed', error: String(error) }; });
  });
  await page.waitForFunction(() => (window as any).__livePreparationForegroundTicks > 0);
  await page.evaluate(() => { (window as any).__livePreparationClockOffset = 11_000; });
  await page.waitForFunction(() => (window as any).__foregroundBudgetOutcome.status !== 'pending');
  const foregroundDeadline = await page.evaluate(() => {
    const scope = window as any, editor = scope.__foregroundBudgetEditor;
    scope.__liveHistory.input(editor, 4, 'safe');
    const result = { outcome: scope.__foregroundBudgetOutcome, exact: editor.getText() === 'EDITsafe' + scope.__original.slice(4) };
    editor.destroy(); delete scope.__livePreparationClockOffset; delete scope.__meoSyntaxParseControls;
    document.body.dataset.meoMarkdownWorkerSrc = '/worker.js';
    return result;
  });
  assert.deepEqual(foregroundDeadline, { outcome: { status: 'failed', error: 'Error: Live syntax preparation timed out' }, exact: true },
    'foreground parsing still fails at its original local budget without discarding Source');
  assert.deepEqual(errors, []);

  for (const part of ['headers', 'body']) {
    stage = 'cold worker ' + part + ' completes without losing Source input';
    const cold = await page.evaluate(async part => {
      const scope = window as any, nativeTimeout = AbortSignal.timeout, budgets: number[] = [];
      AbortSignal.timeout = milliseconds => { budgets.push(milliseconds); return nativeTimeout(milliseconds === 5_000 ? 50 : milliseconds === 20_000 ? 500 : milliseconds); };
      document.body.dataset.meoMarkdownWorkerSrc = '/cold-worker-' + part + '.js';
      const editor = scope.__liveHistory.create({ parent: document.getElementById('editor'), text: scope.__original, initialMode: 'source' });
      try {
        scope.__liveHistory.input(editor, 4, 'safe');
        let ready = false;
        for (let attempt = 0; attempt < 1000; attempt++) {
          const error = scope.__liveHistory.parseFailure(editor); if (error) throw new Error(error);
          if (scope.__liveHistory.markdownReady(editor)) { ready = true; break; }
          await new Promise(resolve => setTimeout(resolve, 10));
        }
        return { ready, exact: editor.getText() === 'EDITsafe' + scope.__original.slice(4), history: editor.getHistoryDepth(), budget: budgets[0] };
      } finally { editor.destroy(); AbortSignal.timeout = nativeTimeout; document.body.dataset.meoMarkdownWorkerSrc = '/worker.js'; }
    }, part);
    assert.deepEqual(cold, { ready: true, exact: true, history: { undo: 1, redo: 0 }, budget: 20_000 },
      'healthy packaged source can outlast the former loader cutoff while retaining the edited revision');
  }
  stage = 'stalled cold worker source retains a finite loading deadline';
  const assetFailure = await page.evaluate(async () => {
    const scope = window as any, nativeTimeout = AbortSignal.timeout, budgets: number[] = [];
    AbortSignal.timeout = milliseconds => { budgets.push(milliseconds); return nativeTimeout(milliseconds === 5_000 ? 50 : milliseconds === 20_000 ? 500 : milliseconds); };
    document.body.dataset.meoMarkdownWorkerSrc = '/cold-worker-stalled.js';
    const editor = scope.__liveHistory.create({ parent: document.getElementById('editor'), text: scope.__original, initialMode: 'source' });
    try {
      let error = '';
      for (let attempt = 0; attempt < 1000; attempt++) { error = scope.__liveHistory.parseFailure(editor) ?? ''; if (error) break; await new Promise(resolve => setTimeout(resolve, 10)); }
      scope.__liveHistory.input(editor, 4, 'safe');
      return { error, exact: editor.getText() === 'EDITsafe' + scope.__original.slice(4), budget: budgets[0] };
    } finally { editor.destroy(); AbortSignal.timeout = nativeTimeout; document.body.dataset.meoMarkdownWorkerSrc = '/worker.js'; }
  });
  assert.match(assetFailure.error, /AbortError|TimeoutError|aborted|timed out/i);
  assert.ok(assetFailure.exact && assetFailure.budget === 20_000, 'loading failure keeps exact editable Source without an unlimited wait');
  assert.deepEqual(errors, []);

  console.log(`Background Markdown: CSP worker, no foreground full parse, ${requests.length} jobs/one snapshot, receipt-only prose updates, strict projection bases, CJK input, undo, modes, distant code palette, ${incrementalCodeSteps} incremental code LR steps, disposal, independent preparation deadlines, cold worker assets, failure and authoritative cold Live passed`);
} catch (error) {
  console.error(JSON.stringify({ stage, browserErrors, details: await activePage?.evaluate(() => {
    const scope = window as any;
    return { requests: scope.__parseRequests, syntax: scope.__editor && scope.__liveHistory.syntaxInfo(scope.__editor),
      failure: scope.__editor && scope.__liveHistory.parseFailure(scope.__editor), foreground: scope.__foregroundLargeMarkdownAdvances,
      keywordColor: scope.__keywordColor, lines: [...document.querySelectorAll('.cm-line')].slice(0, 8).map(node => node.outerHTML.slice(0, 1_000)),
      embedded: scope.__embeddedRequests, path: scope.__editor && scope.__liveHistory.syntaxPath(scope.__editor, scope.__editor.getText().indexOf('const nearValue')+7) };
  }).catch(String) }));
  throw error;
} finally { await closeTestBrowser(browser); server.stop(true); }
