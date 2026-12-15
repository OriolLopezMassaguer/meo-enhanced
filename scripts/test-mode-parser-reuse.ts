import assert from 'node:assert/strict';
import { launchTestBrowser } from './browser-test-helpers';

const build = await Bun.build({ entrypoints: ['scripts/test-mode-parser-reuse-entry.ts'], target: 'browser', format: 'iife' });
if (!build.success) throw Error(build.logs.map(String).join('\n'));
const browser = await launchTestBrowser();
try {
  const page = await browser.newPage();
  await page.setViewport({ width: 1100, height: 720 });
  await page.setContent('<!doctype html><style>html,body,#app{height:100%;margin:0}</style><div id="app"></div>');
  await page.addStyleTag({ path: 'webview/src/styles.css' });
  await page.addStyleTag({ content: ':root{--meo-token-heading-color:rgb(11,22,33);--meo-token-processingInstruction-color:rgb(44,55,66)}' });
  await page.addScriptTag({ content: await build.outputs[0]!.text() });
  const result = await page.evaluate(async () => {
    const h = (window as any).ModeParserReuse;
    h.setShikiTheme({ name: 'native-source', type: 'dark', colors: { 'editor.foreground': '#dddddd' }, tokenColors: [{ scope: 'punctuation.definition.heading.markdown', settings: { foreground: '#0b1621' } }] }, 'source');
    const text = '# Heading\n\n' + 'ordinary paragraph with **strong** text\n\n'.repeat(1000) + '## Final heading';
    const editor = h.createEditor({ parent: document.getElementById('app'), text, initialMode: 'source', onApplyChanges() {} });
    try {
      h.forceParsing(editor.view, text.length, 5000);
      for (let attempt = 0; attempt < 300 && !editor.view.dom.querySelector('.meo-source-token'); attempt++) await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
      const marker = Array.from(editor.view.dom.querySelectorAll('.cm-line span'))
        .find((element: any) => element.textContent === '#') as HTMLElement;
      const sourceMarkerColor = marker ? getComputedStyle(marker).color : null;
      const before = { text: editor.getText(), history: editor.getHistoryDepth(), selection: editor.view.state.selection.toJSON() };
      editor.view.dom.style.setProperty('--meo-font-live-size', '19px');
      editor.view.dom.style.setProperty('--meo-font-source-size', '13px');
      const sizes = h.observeModeTypography(editor.view);
      const retained = [];
      for (const mode of ['live', 'source', 'live', 'source']) {
        const tree = h.currentSyntaxTree(editor.view.state);
        editor.setMode(mode);
        retained.push(h.currentSyntaxTree(editor.view.state) === tree);
      }
      const firstSizes = sizes.slice();
      const after = { text: editor.getText(), history: editor.getHistoryDepth(), selection: editor.view.state.selection.toJSON() };
      editor.setText(text + '\n\nChanged tail');
      h.forceParsing(editor.view, editor.getText().length, 5000);
      const changedTree = h.currentSyntaxTree(editor.view.state);
      editor.setMode('live');
      const stableBefore = { text: editor.getText(), history: editor.getHistoryDepth(), selection: editor.view.state.selection.toJSON() };
      const emptyWork = h.captureLiveProjectionWork(editor);
      editor.view.dispatch({});
      const emptyRetained = !emptyWork();
      const identicalSelectionWork = h.captureLiveProjectionWork(editor);
      editor.view.dispatch({ selection: editor.view.state.selection });
      const identicalSelectionRebuilt = identicalSelectionWork();
      const stableAfter = { text: editor.getText(), history: editor.getHistoryDepth(), selection: editor.view.state.selection.toJSON() };
      const changedSelectionWork = h.captureLiveProjectionWork(editor);
      editor.view.dispatch({ selection: { anchor: 3 } });
      const changedSelectionRebuilt = changedSelectionWork();
      const refreshWork = h.captureLiveProjectionWork(editor);
      editor.refreshDecorations();
      const explicitRefreshRebuilt = refreshWork();
      return { before, after, retained, firstSizes, sourceMarkerColor, changedRetained: h.currentSyntaxTree(editor.view.state) === changedTree,
        emptyRetained, identicalSelectionRebuilt, changedSelectionRebuilt, explicitRefreshRebuilt, stableBefore, stableAfter,
        changedText: editor.getText(), expectedChangedText: text + '\n\nChanged tail' };
    } finally { editor.destroy(); }
  });
  assert.deepEqual(result.firstSizes, ['19px', '13px', '19px', '13px'], 'The first DOM update uses the destination mode font size');
  assert.deepEqual(result.retained, [true, true, true, true], 'Mode switches must retain the completed Markdown parse');
  assert.deepEqual(result.after, result.before, 'Parser reuse must preserve Document, History and Selection');
  assert.equal(result.changedRetained, true, 'An updated Document parse must also survive switching');
  assert.equal(result.changedText, result.expectedChangedText);
  assert.equal(result.sourceMarkerColor, 'rgb(11, 22, 33)', 'Source heading punctuation must use the native TextMate heading token');
  assert.equal(result.emptyRetained, true, 'An empty transaction must reuse Live decorations');
  assert.equal(result.identicalSelectionRebuilt, true, 'An explicit selection must update editing/search reveal state even at the same position');
  assert.deepEqual(result.stableAfter, result.stableBefore, 'Decoration reuse must preserve Document, History and Selection');
  assert.equal(result.changedSelectionRebuilt, true, 'Moving the selection must still update Live presentation');
  assert.equal(result.explicitRefreshRebuilt, true, 'Explicit presentation/resource refreshes must not be skipped');
  const scrolled = await page.evaluate(async () => {
    const h = (window as any).ModeParserReuse;
    const text = 'Reading **formatted** text well below the caret.\n\n'.repeat(6_000);
    const editor = h.createEditor({ parent: document.getElementById('app'), text, initialMode: 'source', onApplyChanges() {} });
    const view = editor.view;
    const frames = async () => { for (let i = 0; i < 6; i++) await new Promise(requestAnimationFrame); };
    try {
      await editor.prepareLiveSyntax(() => true);
      await frames();
      view.scrollDOM.scrollTop = view.scrollDOM.scrollHeight * 0.7;
      await frames();
      const top = () => view.lineBlockAtHeight(view.scrollDOM.getBoundingClientRect().top - view.documentTop).from;
      const start = top(), caret = view.state.selection.main.head;
      let publications = 0;
      const dispatch = view.dispatch.bind(view);
      view.dispatch = (...args: any[]) => {
        const effects = args[0]?.effects;
        if ((Array.isArray(effects) ? effects : [effects]).some(effect => effect && h.isLiveViewportPresentationEffect(effect))) publications++;
        dispatch(...args);
      };
      editor.setMode('live');
      const initial = h.getLivePresentationBand(view.state);
      await frames();
      const live = top();
      editor.setMode('source');
      await frames();
      return { start, caret, initial, live, publications, end: top(), endCaret: view.state.selection.main.head,
        intact: editor.getText() === text, lineLength: view.state.doc.line(1).length + 2 };
    } finally { editor.destroy(); }
  });
  console.log('Scrolled switching', scrolled);
  assert.ok(scrolled.start > 100_000 && scrolled.caret <= scrolled.lineLength, 'fixture scrolls without moving the selection');
  assert.ok(scrolled.initial.from <= scrolled.start && scrolled.initial.to >= scrolled.start,
    'the first Live window must cover the actual reading position, even when the caret is far away');
  assert.equal(scrolled.publications, 0, 'one switch must not need a second reading window for the unchanged position');
  assert.ok(scrolled.intact && scrolled.caret === scrolled.endCaret);
  assert.ok(Math.abs(scrolled.live - scrolled.start) <= scrolled.lineLength && Math.abs(scrolled.end - scrolled.start) <= scrolled.lineLength,
    'the current reading line survives both directions');
  console.log('Mode switches retain production Markdown parsing, reading position, Document and History');
} finally { await browser.close(); }
