import assert from 'node:assert/strict';
import { EditorState } from '@codemirror/state';
import { markdownLanguage } from '@codemirror/lang-markdown';
import type { MarkdownParser } from '@lezer/markdown';
import { scanLatexMath, mathDelimiterLength } from '../src/shared/latexMathScanner';
import { mathFenceBodyRange } from '../src/shared/mathFence';
import { renderMarkdownToHtml } from '../src/export/renderMarkdown';
import exportRuntime, { preparePreviewDocument } from '../src/export/runtime';
import { getInlineMarkdownExtensions } from '../webview/src/helpers/inlineMarkdownParser';
import { createMathLiteralSyntaxExtension } from '../webview/src/helpers/markdownLiteralSyntax';
import { collectDocumentMathRanges, readFencedDisplayMathRanges, readMathRangesBetween, getMathCompletionBody } from '../webview/src/helpers/displayMathBlocks';
import { latexDelimitersFacet } from '../webview/src/editor/mathSyntaxPreference';
import { prepareMarkdownDocumentContext } from '../webview/src/markdownDocumentContext';
import { decodePreviewRenderRequest } from '../src/protocol/previewRender';
import { decodeExportSnapshotResponse } from '../src/protocol/exportSnapshot';
import darkPlus from '@shikijs/themes/dark-plus';
import { activateShikiCodeHighlighting, setShikiTheme, requestShikiTokens, getShikiTokens } from '../webview/src/helpers/shikiHighlighter';
import { latexMarkdownSyntaxLanguage } from '../webview/src/adapters/markdownSyntaxGrammar';
import { getPreviewPreset, previewPresets } from '../src/foundation/previewPresets';

{
  const literal: MarkdownParser = Object.create(markdownLanguage.parser);
  let passes = 0;
  literal.parse = (...args) => { passes++; return markdownLanguage.parser.parse(...args); };
  const grammar = (markdownLanguage.parser as MarkdownParser).configure(createMathLiteralSyntaxExtension(literal, true));
  const source = 'Ordinary $x+1$ and $y^2$ with [link](file.md) and `code`. '.repeat(500);
  let formulas = 0;
  grammar.parse(source).iterate({ enter(node) { if (node.name === 'InlineMath') formulas++; } });
  assert.equal(formulas, 1000);
  assert.equal(passes, 0, 'simple formulas should not reparse the entire mixed paragraph for exclusions');
  const display = grammar.parse('$$\nS_{12} = \\sum_{j=1}^{12} x_j\n$$');
  assert.equal(display.topNode.firstChild?.firstChild?.name, 'InlineMath');
  assert.equal(passes, 0, 'plain display math has no literal candidates to parse');
  const nested = grammar.parse('$x [a](u$) + 1$ and $a [b](url) + c$');
  assert.equal(passes, 1, 'possible nested literals still use the shared full context once');
  assert.equal(nested.topNode.firstChild?.getChildren('InlineMath').length, 2);
  assert.equal(nested.topNode.firstChild?.firstChild?.getChildren('InlineMathExcluded').length, 2,
    'the dollar in the URL cannot close its surrounding math');
}

const enabled = { latexDelimiters: true };
const render = (text: string, latexDelimiters = false, contentOnly = false) => renderMarkdownToHtml({
  markdownText: text, markdownFilePath: '', target: 'html', latexDelimiters, contentOnly
});
const samples = [String.raw`\( a+b \)`, String.raw`\[a+b\]`, '\\[\na+b\n\\]',
  '> \\[\n> a+b\n> \\]', '- \\[\n  a+b\n  \\]'];
for (const text of samples) {
  assert.equal(scanLatexMath(text).length, 0, 'default preserves bracket escapes');
  const [range] = scanLatexMath(text, enabled);
  assert.equal(range?.content, 'a+b', text);
  assert.equal(range.raw, text.slice(range.from, range.to));
  assert.equal(mathDelimiterLength(range), 2);
  assert.equal(render(text).hasMath, false);
  assert.equal(render(text, true).hasMath, true, text);
  assert.match(render(text, true, true).html, /<math\b/, 'Word/content-only uses the same MathML formula');
}
for (const text of [...samples, samples[0] + ' and $x^2$', '```math\n\\(a+b\\)\n```']) {
  for (const preset of previewPresets) {
    const options = { markdownText: text, sourceDocumentPath: '', uiLanguage: 'en' as const, preset: preset.id };
    const off = exportRuntime.renderPreviewDocument({ ...options, latexDelimiters: false });
    const on = exportRuntime.renderPreviewDocument({ ...options, latexDelimiters: true });
    if (preset.renderer === 'github-readme') {
      assert.equal(on.html, off.html, 'GitHub README syntax must ignore the LaTeX switch: ' + text);
      assert.equal(on.html.includes('class="meo-export-math'), text.includes('$') || text.startsWith('```math'), 'GitHub retains its dollar and fenced math syntax');
    } else {
      assert.notEqual(on.html, off.html, preset.id + ' follows the LaTeX switch');
      assert.ok(on.html.includes('class="meo-export-math'));
    }
  }
}
const githubBase = getPreviewPreset('github-readme');
const githubCopy = { ...githubBase, id: 'user:github-copy' as const };
const customGithubOptions = { markdownText: samples[0], sourceDocumentPath: '', uiLanguage: 'en' as const, preset: githubCopy.id, presetDefinition: githubCopy };
assert.equal(exportRuntime.renderPreviewDocument({ ...customGithubOptions, latexDelimiters: true }).html,
  exportRuntime.renderPreviewDocument({ ...customGithubOptions, latexDelimiters: false }).html,
  'Presets using the GitHub renderer share its fixed syntax');
assert.match(render(String.raw`note \(optional\)`).html, /note \(optional\)/);
assert.match(render(String.raw`\[draft\]`).html, /\[draft\]/);
for (const text of [String.raw`\(hello world\)`, String.raw`\( 12 \)`, String.raw`\(\text{a \) b} + c\)`]) {
  assert.equal(scanLatexMath(text, enabled).length, 1, 'explicit math does not guess whether content resembles prose');
}
for (const text of [String.raw`\\(x\\)`, String.raw`\\[x\\]`, String.raw`\(x\]`, String.raw`\[x\)`,
  '\\(a\nb\\)', '\\[\nx\n# Next\n\\]', String.raw`\(\)`, String.raw`\[\]`]) {
  assert.deepEqual(scanLatexMath(text, enabled), [], text);
  assert.equal(render(text, true).hasMath, false, text);
}
for (const text of ['cost $2.50 and $2.00', '(optional) [draft]', '$a+b$', '$$\na+b\n$$']) {
  assert.deepEqual(scanLatexMath(text, enabled), scanLatexMath(text), 'dollar syntax/prose unchanged');
}
for (const text of ['`\\(x\\)`', '```js\n\\[x\\]\n```', '<code>\\(x\\)</code>',
  '[link](https://example.test/\\(x\\))', '<!-- \\(x\\) -->']) {
  assert.equal(render(text, true).hasMath, false, 'protected Markdown context: ' + text);
}
const body = mathFenceBodyRange(String.raw`  \( a+b \)  `, true);
assert.equal(String.raw`  \( a+b \)  `.slice(body.from, body.to), ' a+b ');
const parser = (enabled: boolean) => (markdownLanguage.parser as MarkdownParser).configure(getInlineMarkdownExtensions(enabled));
for (const latexDelimiters of [false, true]) {
  const grammar = parser(latexDelimiters);
  for (const text of samples) {
    const tree = grammar.parse(text);
    const state = EditorState.create({ doc: text, extensions: latexDelimitersFacet.of(latexDelimiters) });
    const context = prepareMarkdownDocumentContext(state.doc, tree, 4, undefined, latexDelimiters).blocks();
    assert.equal(context.math.length, Number(latexDelimiters), 'background and main thread agree: ' + text);
  }
  for (const text of ['`\\(x\\)`', '```text\n\\[x\\]\n```', '[link](https://example.test/\\(x\\))']) {
    const state = EditorState.create({ doc: text, extensions: latexDelimitersFacet.of(latexDelimiters) });
    assert.equal(collectDocumentMathRanges(state, grammar.parse(text)).length, 0);
  }
}
for (const on of [false, true]) {
  const distant = 'Ordinary words.\n\n' + 'More text.\n\n'.repeat(1000) + (on ? '\\[' : '$$') + '\n\\al';
  const initial = EditorState.create({ doc: distant, extensions: [latexDelimitersFacet.of(on)] });
  const initialTree = parser(on).parse(distant);
  collectDocumentMathRanges(initial, initialTree);
  let tail = initial.doc;
  while (tail.children) tail = tail.children.at(-1)!;
  assert.notEqual(tail, initial.doc);
  let reads = 0;
  const original = tail.sliceString;
  tail.sliceString = function (...args) { reads++; return original.apply(this, args); };
  try {
    assert.equal(getMathCompletionBody(initial, 8, initialTree), null);
    assert.equal(reads, 0, 'a first-line caret must not scan the distant tail for display markers');
    assert.ok(getMathCompletionBody(initial, distant.length, initialTree)?.display,
      'a negative local result must not hide a later unfinished display');
  } finally { tail.sliceString = original; }
  const body = 'A [link](path) and $x$.\n\n$$\na+b\n$$\n\n' + (on ? '\\[\ny\n\\]\n\n' : '');
  const text = body.repeat(600) + 'Ordinary prose near the end.';
  const state = EditorState.create({ doc: text, extensions: [latexDelimitersFacet.of(on)] });
  const tree = parser(on).parse(text);
  collectDocumentMathRanges(state, tree);
  const slice = EditorState.prototype.sliceDoc;
  let largest = 0;
  EditorState.prototype.sliceDoc = function (from = 0, to = this.doc.length) {
    if (this === state) largest = Math.max(largest, to - from);
    return slice.call(this, from, to);
  };
  try {
    for (let step = 0; step < 20; step++) assert.equal(getMathCompletionBody(state, text.length - step, tree), null);
  } finally { EditorState.prototype.sliceDoc = slice; }
  assert.ok(largest < 128, 'caret motion after closed equations must not copy the document prefix: ' + largest);
  for (const snippet of ['$$\n\\al', ...(on ? ['\\[\n\\al'] : [])]) {
    const next = state.update({ changes: { from: text.length, insert: '\n\n' + snippet } }).state;
    const unfinished = getMathCompletionBody(next, next.doc.length, parser(on).parse(next.doc.toString()));
    assert.ok(unfinished?.display && next.doc.sliceString(unfinished.from, next.doc.length).trim() === '\\al',
      'a newly opened display after closed formulas still supports completion');
  }
}
for (const marked of ['\\( \\al| \\)', '\\( \\al|', '\\[\n\\al|\n\\]', '\\[\n\\al|', '\\(12 meters \\al|']) {
  const position = marked.indexOf('|'), text = marked.replace('|', '');
  const state = EditorState.create({ doc: text, extensions: [latexDelimitersFacet.of(true)] });
  const context = getMathCompletionBody(state, position);
  assert.ok(context, 'complete and unfinished math supports completion: ' + marked);
  assert.equal(text.slice(context.from, position).trim(), marked.includes('12 meters') ? '12 meters \\al' : '\\al');
}
{
  const text = 'Intro with $x$.\n\n\\[\na+b\n\\]\n\n~~~math\ny\n~~~';
  const off = EditorState.create({ doc: text });
  const on = EditorState.create({ doc: off.doc, extensions: latexDelimitersFacet.of(true) });
  const tree = markdownLanguage.parser.parse(text);
  for (const state of [off, on, off, on]) {
    const ranges = collectDocumentMathRanges(state, tree);
    assert.equal(ranges.filter(range => range.fencedDisplay).length, state === on ? 2 : 1,
      'the same text and tree must respect the active delimiter setting');
    const displayed = readFencedDisplayMathRanges(state, tree);
    assert.deepEqual(displayed, ranges.filter(range => range.fencedDisplay));
    ranges.at(-1)!.fenceSource!.prefix = 'mutated copy';
    assert.notEqual(displayed.at(-1)?.fenceSource?.prefix, 'mutated copy');
    assert.equal(readFencedDisplayMathRanges(state, tree), displayed, 'a stable revision reuses its display-only projection');
  }
}
{
  const text = 'Inline $x$ and $y$.\n\n'.repeat(2_000) + '$$\na+b\n$$\n\n~~~math\nc+d\n~~~\n';
  const state = EditorState.create({ doc: text }), tree = markdownLanguage.parser.parse(text);
  const full = collectDocumentMathRanges(state, tree);
  const display = readFencedDisplayMathRanges(state, tree);
  assert.equal(display.length, 2);
  for (const position of [0, 7, 12, text.length / 2 | 0, text.indexOf('a+b'), text.indexOf('c+d'), text.length]) {
    for (const end of [position, Math.min(position + 39, text.length)]) {
      assert.deepEqual(readMathRangesBetween(state, position, end, tree),
        full.filter(range => range.from <= end && range.to >= position));
    }
  }
  assert.equal(readMathRangesBetween(state, text.indexOf('a+b'), text.indexOf('a+b'), tree)[0], display[0],
    'point lookups share accepted records, including a formula starting outside the viewport');
}
const many = samples.slice(2, 3).map(text => text + '\n\n').join('').repeat(256);
const prepared = preparePreviewDocument({ markdownText: many, latexDelimiters: true, sourceDocumentPath: '', uiLanguage: 'en' }, true);
assert.ok(prepared.renderAll().html.includes('data-meo-deferred-math'), 'large/windowed Preview retains the syntax preference');
const githubWindowed = (latexDelimiters: boolean) => preparePreviewDocument({
  markdownText: many, latexDelimiters, sourceDocumentPath: '', uiLanguage: 'en', preset: 'github-readme'
}, true);
assert.equal(githubWindowed(true).renderAll().html, githubWindowed(false).renderAll().html, 'Windowed GitHub Preview also ignores the switch');
const request = { type: 'requestPreviewRender', requestId: 'math', text: samples[0], uiLanguage: 'en', environment: { previewFontFamily: '' }, latexDelimiters: true };
assert.equal(decodePreviewRenderRequest(request)?.latexDelimiters, true);
assert.equal(decodePreviewRenderRequest({ ...request, latexDelimiters: 'true' }), null);
const snapshot = { type: 'exportSnapshotResult', requestId: 'math', result: { ok: true, value: {
  snapshotId: 'math', text: samples[0], uiLanguage: 'en', appearance: 'light', environment: { previewFontFamily: '' }, latexDelimiters: true
} } };
assert.equal(decodeExportSnapshotResponse(snapshot)?.result.ok, true);
assert.equal(decodeExportSnapshotResponse({ ...snapshot, result: { ok: true, value: { ...snapshot.result.value, latexDelimiters: 'true' } } }), null);
for (const target of ['html', 'pdf', 'docx'] as const) for (const latexDelimiters of [false, true]) {
  const exported = await exportRuntime.renderExportHtmlDocument({
    readingSnapshot: { snapshotId: 'math', text: samples[0]!, uiLanguage: 'en', appearance: 'light', latexDelimiters,
      environment: { previewFontFamily: '', previewSourceColoring: false } },
    sourceDocumentPath: '', outputFilePath: '', target, title: 'Math', mermaidRuntimeSrc: '', baseHref: '', shikiLanguageAssetsRoot: ''
  });
  assert.equal(exported.hasMath, latexDelimiters, target + ' uses the frozen export syntax choice');
}
for (const target of ['html', 'pdf'] as const) {
  const renderGithubExport = (latexDelimiters: boolean) => exportRuntime.renderExportHtmlDocument({
    readingSnapshot: { snapshotId: 'github-math', text: samples[0] + '\n\n' + samples[2],
      uiLanguage: 'en', appearance: 'light', preset: 'github-readme', latexDelimiters,
      environment: { previewFontFamily: '', previewSourceColoring: false } },
    sourceDocumentPath: '', outputFilePath: '', target, title: 'Math', mermaidRuntimeSrc: '', baseHref: '', shikiLanguageAssetsRoot: ''
  });
  const off = await renderGithubExport(false), on = await renderGithubExport(true);
  assert.equal(on.hasMath, false, target + ' export retains fixed GitHub syntax');
  assert.equal(on.htmlDocument, off.htmlDocument, target + ' export ignores the LaTeX switch');
}
setShikiTheme(darkPlus, 'source');
const release = activateShikiCodeHighlighting('source');
try {
  const text = '\\( \\frac{a}{b} \\)\n\n\\[\n\\sqrt{x}\n\n\\]\n\n# Heading';
  for (const language of ['markdown', latexMarkdownSyntaxLanguage, 'markdown']) {
    requestShikiTokens(language, text, 'source');
    let tokens = getShikiTokens(language, text, 'source');
    for (let attempt = 0; !tokens && attempt < 3000; attempt++) {
      await new Promise(resolve => setTimeout(resolve, 1));
      tokens = getShikiTokens(language, text, 'source');
    }
    assert.ok(tokens, 'syntax tokens are published');
    assert.equal(tokens.map(line => line.map(fragment => fragment.content).join('')).join('\n'), text);
    assert.equal(tokens.flat().some(fragment => fragment.scopeNames?.includes('entity.name.function.math.tex')), language === latexMarkdownSyntaxLanguage,
      'opt-in grammar colors formulas without affecting disabled documents');
    assert.ok(tokens.at(-1)!.some(fragment => fragment.scopeNames?.some(scope => scope.startsWith('markup.heading'))), 'Markdown recovers after the closer');
  }
} finally { release(); }
console.log('Opt-in LaTeX delimiters: literal defaults, shared parsing, completion, containers, protection, Preview and MathML passed');
