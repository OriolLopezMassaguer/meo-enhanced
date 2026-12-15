import assert from 'node:assert/strict';
import { mock } from 'bun:test';
import * as language from '@codemirror/language';
import { ChangeSet, EditorState, StateEffect, Text } from '@codemirror/state';
import type { EditorView } from '@codemirror/view';
import { Tree } from '@lezer/common';
import { markdownLanguage } from '@codemirror/lang-markdown';
import type { MarkdownParser } from '@lezer/markdown';
import { markdownStructureIdentity } from '../webview/src/editor/markdownStructure';
import { repeatedMarkdownSections } from '../webview/src/editor/repeatedMarkdownSections';
import { encodeMarkdownLanguageHosts, mapUnchangedLanguageHosts } from '../webview/src/editor/markdownLanguageHosts';
import { parseIndependentBlocks, reparseIsolatedParagraph, withParagraphLayouts } from '../webview/src/editor/markdownParagraphLayouts';
import { rememberDocumentTextProjection } from '../webview/src/application/documentTextProjection';
import { hasSameLiveMarkdownSyntax } from '../webview/src/helpers/livePresentationSyntax';
import { collectDocumentMathRanges } from '../webview/src/helpers/displayMathBlocks';
import { collectMarkdownLiteralRanges } from '../webview/src/helpers/markdownLiteralRanges';
import { readCodeFenceSource } from '../webview/src/helpers/codeFenceSource';
import { projectMarkdownDocumentContext } from '../webview/src/markdownContextProjection';
import type { MarkdownSourceContext } from '../webview/src/editor/markdownSourceContext';

const ensure = language.ensureSyntaxTree;
const force = language.forceParsing;
let ensureCalls = 0;
let forceCalls = 0;
mock.module('@codemirror/language', () => ({ ...language,
  forceParsing: (...args: Parameters<typeof force>) => { forceCalls++; return force(...args); },
  ensureSyntaxTree: (...args: Parameters<typeof ensure>) => { ensureCalls++; return ensure(...args); }
}));
const { editorMarkdownLanguage } = await import('../webview/src/liveMode');
const { longCodeBlockSessionUiExtension, codeEditingBlockAt, codeLineNumberSourceAt } = await import('../webview/src/helpers/longCodeBlocks');
const { getLiveRenderedBlocks, fallbackTableCandidates } = await import('../webview/src/helpers/liveRenderedBlocks');
for (const sample of [
  '| first | second |\n| --- | --- |\n| a | b |\n\nlast | column\n--- | ---',
  'Intro 😀\n\n> | quoted | x |\n> | :- | -: |\n> | 1 | 2 |\n\n| a | b |\n| -- | -- |\n',
  '---\nplain\n\nno table |\n---\n\n\t|a|b|\n\t|--|--|'
]) {
  const state = EditorState.create({ doc: sample });
  assert.deepEqual(fallbackTableCandidates(state), fallbackTableCandidates(state, { fromLine: 1, toLine: state.doc.lines }),
    'Jumping between pipe lines preserves full line-walk repair candidates including nested and final delimiters');
}
const { parseFootnotes, projectUnchangedFootnotes } = await import('../webview/src/helpers/footnotes');
const { prepareMarkdownDocumentContext, adoptMarkdownDocumentContext, independentMarkdownContext } = await import('../webview/src/markdownDocumentContext');
const { inlineMarkdownExtensions } = await import('../webview/src/helpers/inlineMarkdownParser');
const { htmlEditingRangeField, setHtmlEditingRangeEffect } = await import('../webview/src/helpers/htmlContent');
const { extractDetailsBlocks } = await import('../webview/src/helpers/markdownSyntax');

const text = 'Reference[^note].\n\n[^note]: Definition\n\n' + Array.from({ length: 80 }, (_, i) =>
  `## Block ${i}\n\n\u0060\u0060\u0060javascript\nconst value = ${i};\n\u0060\u0060\u0060\n\n| A | B |\n| --- | --- |\n| one | two |\n\n`).join('');
let state = EditorState.create({ doc: text, extensions: [editorMarkdownLanguage] });
ensure(state, state.doc.length, 10_000);
state = state.update({}).state;
ensureCalls = 0;
state = state.update({ effects: (await import('@codemirror/state')).StateEffect.appendConfig.of(longCodeBlockSessionUiExtension()) }).state;
assert.equal(ensureCalls, 0, 'code descriptors must read one published syntax snapshot without advancing parsers for each indent');
assert.equal(parseFootnotes(state).references[0]?.number, 1, 'shared footnote numbering remains available');
ensureCalls = 0;
const blocks = getLiveRenderedBlocks(state);
assert.equal(blocks.filter(block => block.kind === 'table').length, 80);
assert.ok(ensureCalls <= 1, `one structural discovery must resolve at most one syntax snapshot; got ${ensureCalls}`);
const tree = language.syntaxTree(state);
const { refreshLiveSyntax } = await import('../webview/src/editor/liveSyntaxPreparation');
for (const bounded of [false, true]) {
  forceCalls = 0;
  refreshLiveSyntax({ state } as EditorView, bounded);
  assert.equal(forceCalls, 0, 'A layout refresh must not reopen a completed Markdown structure for embedded code');
}
const republished = new Tree(tree.type, tree.children, tree.positions, tree.length, tree.propValues);
assert.notEqual(republished, tree);
assert.equal(markdownStructureIdentity(republished), markdownStructureIdentity(tree));
assert.ok(hasSameLiveMarkdownSyntax(tree, republished));
const math = collectDocumentMathRanges(state, tree);
const literals = collectMarkdownLiteralRanges(state, tree);
const fences = readCodeFenceSource(state, tree);
const iterate = Tree.prototype.iterate;
let traversals = 0;
Tree.prototype.iterate = function (...args) { traversals++; return iterate.apply(this, args); };
try {
  assert.deepEqual(getLiveRenderedBlocks(state, { tree: republished }), blocks);
  assert.deepEqual(collectDocumentMathRanges(state, republished), math);
  assert.equal(collectMarkdownLiteralRanges(state, republished), literals);
  assert.equal(readCodeFenceSource(state, republished), fences);
  assert.equal(traversals, 0, 'publishing code tokens must reuse structural discovery, math and literal indexes');
} finally { Tree.prototype.iterate = iterate; }

{
  const { liveInputDerivedWorkExtensions } = await import('../webview/src/editor/liveInputDerivedWork');
  const document = 'Intro\n\n' + '~~~js\nconst a = 1;\n~~~\n\n'.repeat(2_500) + 'Tail';
  let before = EditorState.create({ doc: document, extensions: [
    editorMarkdownLanguage, liveInputDerivedWorkExtensions({ largeDocument: true })
  ] });
  ensure(before, before.doc.length, 10_000);
  before = before.update({}).state.update({ effects: StateEffect.appendConfig.of(longCodeBlockSessionUiExtension()) }).state;
  const pos = document.lastIndexOf('const');
  const last = codeLineNumberSourceAt(before, pos)!;
  assert.equal(last.contentFrom, pos);
  const map = ChangeSet.prototype.mapPos;
  let calls = 0;
  ChangeSet.prototype.mapPos = function (this: ChangeSet, ...args: Parameters<typeof map>) {
    calls++;
    return map.apply(this, args);
  } as typeof map;
  let after: EditorState;
  try {
    const from = document.length;
    after = before.update({ changes: { from, insert: '!' }, selection: { anchor: from + 1 }, userEvent: 'input.type' }).state;
  } finally { ChangeSet.prototype.mapPos = map; }
  assert.ok(calls < 128, 'tail typing must not remap earlier fences: ' + calls);
  console.log(`Tail input after 2,500 code fences used ${calls} position mappings`);
  assert.deepEqual(codeLineNumberSourceAt(after, pos), last);
  const shifted = after.update({ changes: { from: 0, insert: '字' }, userEvent: 'input.type' }).state;
  assert.equal(codeLineNumberSourceAt(shifted, pos + 1)?.contentFrom, pos + 1);
  assert.equal(codeEditingBlockAt(shifted, pos + 1)?.from, last.from + 1);
  assert.deepEqual(codeLineNumberSourceAt(before, pos), last, 'later edits cannot mutate previous session records');
}

const outerParser = (markdownLanguage.parser as MarkdownParser).configure([...inlineMarkdownExtensions, { remove: ['Emoji'] }]);
{
  const plain = '| A | B |\n| --- | --- |\n| first | second |';
  const loose = '| A | B |\n| --- |\n| one | two |';
  const formula = '$$\nx^2\n$$';
  const code = '~~~ts\n' + loose + '\n~~~';
  for (const parts of [[plain, formula, plain], [loose, plain, formula], [plain, loose, formula], [plain, formula, code]]) {
    const text = parts.join('\n\n');
    const tree = outerParser.parse(text);
    const prepared = prepareMarkdownDocumentContext(Text.of(text.split('\n')), tree, 4);
    const { blocks, math } = prepared.blocks();
    assert.equal(blocks.filter(entry => entry.block.kind === 'table').length, parts.includes(code) ? 1 : 2,
      'Unparsed pipe lines before or after accepted tables must retain repair, except inside literal code');
    assert.equal(blocks.filter(entry => entry.block.kind === 'math').length, 1);
    assert.deepEqual(math.map(range => range.content), ['x^2']);
    if (parts.includes(loose)) assert.equal(tree.toString().match(/\bTable\(/g)?.length, 1,
      'The mismatched delimiter must actually exercise repair');
  }
  const text = '~~~ts\nvalue\n~~~\n\n~~~js\n\n~~~\n\n~~~empty\n~~~\n\n~~~open\nlast';
  const { code: fences } = prepareMarkdownDocumentContext(Text.of(text.split('\n')), outerParser.parse(text), 4);
  assert.deepEqual(fences.map(fence => [fence.contentStartLine, fence.lineCount, text.slice(fence.contentFrom, fence.contentTo),
    fence.indentColumns]), [ [2, 'value'], [6, ''], [13, 'last'] ].map(([line, value]) =>
      [line, 1, value, { columns: 0, footnoteNumber: null }]), 'Closed, blank and unfinished fence lines keep exact bounds');
}
{
  const text = 'First `local` words.\n\nLater `remote` words.\n\n[more](elsewhere)';
  const tree = outerParser.parse(text), paragraph = tree.topNode.firstChild!;
  const ranges = collectMarkdownLiteralRanges(EditorState.create({ doc: text }), tree, paragraph);
  assert.deepEqual(ranges, [{ from: 6, to: 13 }], 'a Lezer paragraph scope ends before literals in following paragraphs');
}
{
  const optimized = withParagraphLayouts(outerParser);
  const rows = Array.from({ length: 9 }, (_, i) => `Row **${i}** datum \`${i}0\` [entry ${i}](#record-${i})`);
  const text = rows.join('\n\n');
  const tree = optimized.parse(text);
  assert.deepEqual(tree, outerParser.parse(text), 'each paragraph retains its exact syntax, offsets and context');
  const a = tree.children[1] as Tree, b = tree.children[2] as Tree;
  assert.notEqual(a, b, 'different words require distinct Tree identities');
  assert.equal(a.children[0], b.children[0], 'repeated numbering can share packed markup');
  const parseOpening = (source: string) => {
    const doc = Text.of(source.split('\n'));
    rememberDocumentTextProjection(doc, source);
    const actual = optimized.parse(new language.DocInput(doc));
    assert.deepEqual(actual, outerParser.parse(new language.DocInput(doc)), source.slice(0, 80));
    return actual;
  };
  const table = '| Item | Count |\n| --- | ---: |\n| 中文 1 | 1 |';
  const report = Array.from({ length: 125 }, (_, index) => {
    const n = String(index).padStart(3, '0');
    return ['## Section ' + n, '$$\nx_{' + n + '}\n$$', table.replaceAll('1', n),
      '```ts\nconst value = ' + n + ';\n```', '中文 **' + n + '** `' + n + '` [entry](#row-' + n + ')'].join('\n\n');
  }).join('\n\n') + '\n\n';
  const reference = outerParser.parse(report);
  const collector = independentMarkdownContext(reference.type, 4, false);
  const reportTree = parseIndependentBlocks(optimized, report, collector.visit);
  assert.ok(reportTree);
  assert.deepEqual(reportTree, reference, 'independent layouts preserve the full balanced tree and offsets');
  const compared = prepareMarkdownDocumentContext(Text.of(report.split('\n')), reference, 4);
  const collected = collector.result();
  assert.ok(collected);
  assert.deepEqual(collected.code, compared.code);
  assert.deepEqual(collected.languageHosts, encodeMarkdownLanguageHosts(reference),
    'cached block layouts must project every embedded language range to its current offset');
  assert.deepEqual(collected.footnotes, compared.footnotes);
  assert.deepEqual(collected.blocks(), compared.blocks(), 'table lines, formula contents and literals use the current values');
  for (const tail of ['> quoted', '- list', '---', '[ref]: link', 'a\n---', '    indented', '<!--',
    '```js\nopen', 'text\ncontinuation', '$$\nx', 'A [^note]', 'A [[page]]', 'A &amp; B']) {
    assert.equal(parseIndependentBlocks(optimized, report + tail + '\n\n'), undefined, tail);
  }
  const tables = ['1', '2', '3'].map(n => table.replaceAll('1', n)).join('\n\n') + '\n\n';
  const opened = parseOpening(tables);
  const second = opened.children[1] as Tree, third = opened.children[2] as Tree;
  assert.notEqual(second, third, 'different cell values require independent blocks');
  assert.equal(second.children[0], third.children[0], 'a proven table layout can reuse its packed syntax');
  for (const tail of [
    table, table + '\ncontinuation', table + '\n---', table.replace('1 |', '\\| |'),
    table.replace('中文', '**1**'), table.replace('---:', 'bad'), table + '\n| ' + 'a'.repeat(1100) + ' |',
    '> ' + table.replaceAll('\n', '\n> '), '```\n' + tables + '```', '<!--\n' + tables + '-->',
    rows[1] + '\nunderlined\n---', rows[1] + '\n---', rows[1] + '\nnext line'
  ]) parseOpening(tables + text + '\n\n' + tail + '\n\nAfter');
  for (const line of [
    'Item **1**, `a1`, [1][id1] and *italic*', '中文 **1** 编号 [版本 1](#1) 😀',
    'A **1** and *1*\ncontinuation `1`', 'A **1** and *1* heading\n---',
    '> quoted **1** [link](#1)', '- Item 1 **bold** [link](#1)', 'A **1** | number 1\n---|---\nx|y',
    'A **1** and [^ref1] and [[doc1]]', 'A **1** and $1$ and \\(1\\)', 'A **1** and www.test1.net',
    'A *1* &amp; <code>1</code>', 'A **1** ========== **1**', 'A **1** ' + 'more '.repeat(110)
  ]) {
    const sample = ['1', '2', '9', 'X', '12', '0'].map(d => line.replaceAll('1', d)).join('\n\n');
    assert.deepEqual(optimized.parse(sample), outerParser.parse(sample), line);
  }
}
{
  const parser = withParagraphLayouts(outerParser);
  const rows = Array.from({ length: 4200 }, (_, i) => `Row **${i}** datum \`${i}0\` [entry ${i}](#record-${i})`);
  {
    const sample = [...rows, '😀 `keep` <code>open', 'next</code> and H~2~O and x^2^',
      'Before `raw` <code>local</code>', '| A | B |', '| --- | --- |', '| `cell` | [link](#id) |'].join('\n\n')
      .replaceAll('|\n\n|', '|\n|');
    const state = EditorState.create({ doc: sample }), parsed = parser.parse(sample);
    const expected = collectMarkdownLiteralRanges(state, parsed, { from: 0, to: sample.length });
    assert.ok(expected.some(range => range.htmlCode) && expected.some(range => range.script));
    let inlineVisits = 0;
    parsed.iterate = spec => iterate.call(parsed, { ...spec, enter(node) {
      if (node.name === 'InlineCode') inlineVisits++;
      return spec.enter(node);
    } });
    assert.deepEqual(collectMarkdownLiteralRanges(state, parsed), expected,
      'Packed paragraphs and tables preserve literal bounds and rich metadata without duplicate fallback ranges');
    assert.ok(inlineVisits < 20, 'Large documents should skip individual cursor visits inside packed prose');
  }
  let doc = Text.of(rows.join('\n\n').split('\n')), tree = parser.parse(new language.DocInput(doc));
  for (const [row, insert] of [[1, '字'], [4199, '*more*'], [8399, '😀'], [1, ' ']] as const) {
    const from = doc.line(row).to, next = doc.replace(from, from, Text.of([insert]));
    const replaced = reparseIsolatedParagraph(parser, tree, doc, next,
      { fromA: from, toA: from, fromB: from, toB: from + insert.length });
    assert.ok(replaced, 'isolated paragraph edits must reuse the surrounding structure');
    assert.ok(tree.children.some((child, i) => replaced.children[i] === child), 'unaffected balancing groups survive');
    assert.deepEqual(replaced, outerParser.parse(new language.DocInput(next)), 'complete syntax after isolated edit');
    doc = next; tree = replaced;
  }
  for (const source of ['> before\n>\n> text', 'before\ntext', 'text\n---', '    text', '## text',
    '```\n\ntext\n\n```', '<!--\n\ntext\n\n-->', 'text\n\n|a|\n|-|\n|b|']) {
    const before = Text.of(source.split('\n')), pos = source.indexOf('text');
    const insert = source.startsWith('text') ? '# ' : 'Z';
    const next = before.replace(pos, pos, Text.of([insert]));
    assert.equal(reparseIsolatedParagraph(parser, parser.parse(source), before, next,
      { fromA: pos, toA: pos, fromB: pos, toB: pos + insert.length }), undefined, source);
  }
}
{
  const report = '# Repeated section\n\n**Introduction** ' + 'Some words in a long report. '.repeat(340)
    + '\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\n> quote\n\n```js\ntext\n```\n\nNote[^a].\n\n[^a]: Global\n\n';
  const source = 'Preamble\n\n' + report.repeat(112) + '# Different ending\n\nEnd.';
  const doc = Text.of(source.split('\n'));
  const fragments = repeatedMarkdownSections(outerParser, doc, source);
  assert.ok(fragments.length > 50);
  const reused = outerParser.parse(new language.DocInput(doc), fragments);
  const fresh = outerParser.parse(new language.DocInput(doc));
  const positions = (tree: Tree) => {
    const result: number[] = [];
    tree.iterate({ enter(node) { result.push(node.type.id, node.from, node.to); } });
    return result;
  };
  assert.deepEqual(positions(reused), positions(fresh));
  const modified = source.slice(0, 700_000) + '**bold**!' + source.slice(700_009);
  const changed = Text.of(modified.split('\n'));
  const partial = repeatedMarkdownSections(outerParser, changed, modified);
  assert.ok(partial.length && partial.every(fragment => fragment.to <= 700_000));
  const after = outerParser.parse(new language.DocInput(changed), partial);
  assert.deepEqual(positions(after), positions(outerParser.parse(new language.DocInput(changed))));
  const fenced = '````\n' + source;
  assert.deepEqual(repeatedMarkdownSections(outerParser, Text.of(fenced.split('\n')), fenced), []);
  // Vary heading lengths and the intervening sections. Only complete equal
  // sections with real root headings in the source tree may be offered.
  const chapters = Array.from({ length: 510 }, (_, i) =>
    '## Chapter ' + i + '\n\n' + (i === 310 ? '~~~~markdown\n\n' : '')
      + (i === 185 ? report.replace('Introduction', 'Revised') : report)
      + (i === 310 ? '# Inside fence\n\n~~~~\n\n' : '')
      + '## Summary ' + i + '\n\n' + 'Notes. '.repeat(i % 17 + 2) + '\n\n');
  const irregular = chapters.join(''), mixedDoc = Text.of(irregular.split('\n'));
  const recurring = repeatedMarkdownSections(outerParser, mixedDoc, irregular);
  assert.ok(recurring.length > 300);
  const revised = irregular.indexOf('Revised');
  assert.ok(!recurring.some(fragment => fragment.from <= revised && revised < fragment.to));
  assert.deepEqual(positions(outerParser.parse(new language.DocInput(mixedDoc), recurring)),
    positions(outerParser.parse(new language.DocInput(mixedDoc))), 'reuse must respect fenced destinations and changed inline text');
  const unique = chapters.map((chapter, i) => chapter.replace('# Repeated', '# Series ' + i)).join('');
  assert.deepEqual(repeatedMarkdownSections(outerParser, Text.of(unique.split('\n')), unique), []);
}
{
  const count = 512;
  const text = 'H~2~O and x^2^ with formula $x+1$.\n\n'.repeat(count);
  const state = EditorState.create({ doc: text }), tree = outerParser.parse(text);
  const scripts = collectMarkdownLiteralRanges(state, tree).filter(range => range.script);
  assert.equal(scripts.length, 2 * count);
  let reads = 0;
  for (const range of scripts) {
    const { from } = range;
    Object.defineProperty(range, 'from', { get() { reads++; return from; } });
  }
  const math = collectDocumentMathRanges(state, tree);
  assert.equal(math.length, count);
  assert.ok(math.every(range => range.content === 'x+1'));
  assert.ok(reads <= count * 20, 'script/math containment must advance in source order, got ' + reads + ' boundary reads');
}
{
  let probes = 0;
  const observed = outerParser.configure({ parseInline: [{
    name: 'CountInlineVisits', before: 'Entity', parse() { probes++; return -1; }
  }] });
  const prose = '一段纯正文。 Ordinary words and numbers 123.\n'.repeat(1_000);
  observed.parse(prose);
  assert.equal(probes, 0, 'unmarked prose must not dispatch inline syntax rules for every character');
  observed.parse(prose + '**important**');
  assert.ok(probes < 32, 'a trailing style must not force per-character dispatch over its prose prefix: ' + probes);
  probes = 0;
  observed.parse('**important** ' + prose + '`code` ' + prose);
  assert.ok(probes < 32, 'resume skipping plain text after each inline style: ' + probes);
  const full = outerParser.configure({ remove: ['PlainInlineText'] });
  const ranges = (tree: Tree) => {
    const nodes: [string, number, number][] = [];
    tree.iterate({ enter(node) { nodes.push([node.name, node.from, node.to]); } });
    return nodes;
  };
  const short = ['短句', '*x*', '**加粗**', '~~s~~', '==h==', '~i~', '^2^', 'x@y.test', 'www.a.cc',
    'https://x.cn', 'a  \nb', 'a\\\nb', '[甲](#x)', '![x](a)', '&gt;', '`a`', '<i>', '$x$', '🙂', '1:2', '![[a]]'];
  for (const left of short) for (const right of short) {
    const sample = left + ' ' + right;
    assert.deepEqual(ranges(outerParser.parse(sample)), ranges(full.parse(sample)), 'short mixed syntax: ' + sample);
  }
  for (const suffix of ['', '**em** _x_ ~~strike~~ ~sub~ ^sup^ ==mark==', '[a](b) ![[asset]] &amp; <u>x</u>',
    'www.example.org', 'https://example.org', 'name@example.org', 'mailto:user@example.org',
    'hard   \nbreak', 'escape\\* and `code`', '$x$ and <code>literal</code>',
    'email_user@example.org **bold**', 'word    \nhard break', 'www.example.org/**x**']) {
    const sample = '> quoted prose with enough letters to exercise an inline paragraph.\n> ' + suffix + '\n\n'
      + prose.slice(0, 300) + suffix + '\n\n**before** ' + prose.slice(0, 300) + suffix + ' plain after _end_';
    assert.deepEqual(ranges(observed.parse(sample)), ranges(full.parse(sample)), 'preserve syntax and offsets for ' + suffix);
  }
}
{
  const text = 'Ordinary paragraph with **strong**, _emphasis_ and ~~strike~~.\n\n'.repeat(1000);
  const doc = Text.of(text.split('\n')), tree = outerParser.parse(text);
  traversals = 0;
  Tree.prototype.iterate = function (...args) { traversals++; return iterate.apply(this, args); };
  try {
    const context = prepareMarkdownDocumentContext(doc, tree, 4);
    assert.deepEqual(context.code, []);
    assert.deepEqual(context.blocks(), { blocks: [], literals: [], math: [], details: [], htmlStyles: '' });
    assert.ok(traversals <= 1, 'formatted prose must not require separate full scans for each absent feature: ' + traversals);
  } finally { Tree.prototype.iterate = iterate; }
}
{
  const mixed = [
    '# Heading[^n]', 'References [^n][^m], [^n], [ordinary](url), `[^n]`, [^n](url).',
    '> - item[^m]\n>\n>   ~~~mermaid\n>   graph TD; A-->B\n>   ~~~',
    '    [^n]: literal', '| A | B |\n| --- | --- |\n| [^m] | $x$ |',
    '<details>\n<summary>Fold</summary>\n\nInside.\n\n</details>',
    '<span>Standalone</span>', '$$\nx^2\n$$', '~~~math\ny^2\n~~~',
    '[^n]: First note', '[^m]: Second note', 'End.'
  ].join('\n\n') + '\n\n';
  const prepare = (text: string) => {
    const snapshot = prepareMarkdownDocumentContext(Text.of(text.split('\n')), outerParser.parse(text), 4);
    return { notes: snapshot.footnotes, code: snapshot.code, presentation: snapshot.blocks() };
  };
  const expected = prepare(mixed);
  assert.ok(expected.notes.references.length > 2 && expected.code.length >= 2);
  assert.deepEqual(prepare(mixed + '\n'.repeat(8100)), expected,
    'The sparse worker index must preserve exact code, HTML, table, math and footnote facts');
  for (const cell of ['`value`', '~~old~~ and H~2~O', '`$literal$` and $inline$']) {
    const source = '$$\nbefore\n$$\n\n| Key | Value |\n| --- | --- |\n| a | ' + cell + ' |\n\n$$\nafter\n$$\n\n';
    const value = prepare(source + '\n'.repeat(8100)).presentation;
    assert.deepEqual(value.blocks.map(item => item.block.kind), ['math', 'table', 'math']);
    assert.deepEqual(value.math.map(range => range.content), cell.includes('$inline$')
      ? ['before', 'inline', 'after'] : ['before', 'after']);
  }
}
for (const sample of [
  '    indented\n\nwww.example.org\n\nA ~sub~ and ^sup^, a@example.org.\n',
  'Reference[^n], literal `[^unused]`.\n\n[^n]: **Definition**\n\n    continued\n\n    ```\n    literal[^unused]\n    ```\n\n[^unused]: Unused\n',
  'Formula[^n].\n\n[^n]: Definition\n\n    ```math\n    x^2\n    ```\n\n    $$\n    y^2\n    $$\n',
  '> | A | B |\n> | --- | --- |\n> | one | two |\n\n```mermaid\ngraph TD; A-->B\n```\n\n$$\nx^2\n$$\n\n<div>HTML</div>\n',
  '<details>\n<summary>Section</summary>\n\n**Body** and $x^2$.\n\n</details>\n\n```markdown\n<details>\n<summary>Literal</summary>\n\nLiteral body\n\n</details>\n```\n',
  '---\ntitle: "[^hidden]"\n---\n\n# Heading\n\n- item[^n]\n\n[^n]: definition\n\n\tcontinued\n\n    | A | B |\n    | --- | --- |\n    | one | two |\n',
  '> - [x] task\n>\n>   ```JavaScript\n>   const nested = 1;\n>   ```\n\n- item\n\n\t```\n\tcode\n\t```\n\n```mermaid\ngraph TD; A-->B\n```\n',
  '```empty\n```\n\n```\n\n```\n\n~~~unclosed\nfirst\nsecond\n'
]) for (const tabSize of [2, 4, 8]) {
  let surface = EditorState.create({ doc: sample, selection: { anchor: sample.indexOf('x^2') < 0 ? 0 : sample.indexOf('x^2') },
    extensions: [editorMarkdownLanguage, EditorState.tabSize.of(tabSize), htmlEditingRangeField] });
  ensure(surface, surface.doc.length, 2_000);
  surface = surface.update({}).state;
  const expectedNotes = parseFootnotes(surface);
  const expectedBlocks = getLiveRenderedBlocks(surface);
  const expectedMath = collectDocumentMathRanges(surface);
  const expectedLiterals = collectMarkdownLiteralRanges(surface, language.syntaxTree(surface));
  const expectedDetails = extractDetailsBlocks(surface);
  const expectedCode = readCodeFenceSource(surface);
  if (sample.includes('<summary>Literal')) assert.deepEqual(expectedDetails.map(block => block.summaryText), ['Section'],
    'a literal details element inside Markdown code is never an editable document fold');
  const workerDoc = EditorState.create({ doc: sample }).doc;
  const outer = outerParser.parse(sample);
  const prepared = prepareMarkdownDocumentContext(workerDoc, outer, tabSize);
  const notes = structuredClone(prepared.footnotes), code = structuredClone(prepared.code),
    presentation = structuredClone(prepared.blocks()), discovered = presentation.blocks;
  assert.deepEqual(notes, expectedNotes, 'worker outer syntax must preserve mixed-parser global footnotes');
  assert.deepEqual(presentation.math, expectedMath, 'formula source facts match the surface parser');
  assert.deepEqual(presentation.literals, expectedLiterals, 'literal exclusions remain identical after embedded language publication');
  assert.deepEqual(presentation.details, expectedDetails, 'details remain outer source context, including literal Markdown fences');
  assert.deepEqual(code, expectedCode, 'code bounds, container indentation and normalized languages survive worker transfer');
  adoptMarkdownDocumentContext(surface.doc, language.syntaxTree(surface), tabSize, { kind: 'footnotes', value: notes }, editorMarkdownLanguage.language.parser);
  adoptMarkdownDocumentContext(surface.doc, language.syntaxTree(surface), tabSize, { kind: 'blocks', value: presentation }, editorMarkdownLanguage.language.parser);
  adoptMarkdownDocumentContext(surface.doc, language.syntaxTree(surface), tabSize, { kind: 'code', value: code }, editorMarkdownLanguage.language.parser);
  assert.equal(readCodeFenceSource(surface), code, 'surface code folding consumes the transferred index directly');
  for (const fence of code) {
    assert.equal(surface.doc.line(fence.contentStartLine).from, fence.contentFrom);
    assert.equal(surface.doc.line(fence.contentStartLine + fence.lineCount - 1).to, fence.contentTo);
  }
  assert.equal(parseFootnotes(surface), notes, 'a transferred verified context must be reused directly');
  assert.deepEqual(getLiveRenderedBlocks(surface.update({}).state), expectedBlocks,
    'worker facts retain surface selection filtering for math and nested tables');
  assert.deepEqual(getLiveRenderedBlocks(surface, { includeSelectedMath: true }),
    discovered.map(({ block }) => block), 'transport preserves all source blocks before dynamic selection filtering');
  const html = discovered.find(item => item.block.kind === 'html');
  if (html) {
    const editing = surface.update({ effects: setHtmlEditingRangeEffect.of({ from: html.htmlFrom!, to: surface.doc.line(html.block.endLine).to }) }).state;
    assert.equal(getLiveRenderedBlocks(editing, { includeSelectedMath: true }).filter(block => block.kind === 'html').length,
      discovered.filter(item => item.block.kind === 'html').length - 1, 'HTML editing remains a surface filter over adopted source facts');
  }
  if (notes.references.length) {
    const changedGrammar = surface.update({ effects: StateEffect.reconfigure.of([markdownLanguage, EditorState.tabSize.of(tabSize)]) }).state;
    assert.notEqual(parseFootnotes(changedGrammar), notes, 'a different grammar cannot reuse a verified worker context');
    const changedTabs = surface.update({ effects: StateEffect.reconfigure.of([editorMarkdownLanguage, EditorState.tabSize.of(tabSize === 4 ? 8 : 4)]) }).state;
    assert.notEqual(parseFootnotes(changedTabs), notes, 'tab size participates in context identity');
  }
}
const projectionSource = [
  '# Heading', '', 'Editable intro.', '', '**Formatted** word with a [link](https://example.invalid).', '', '> Quoted body.', '', '- List body.', '',
  'Mixed **editable** H~2~O, $x+1$ with a [link](file.md) and $y$.', '',
  'Note[^n] and `literal`.', '', '[^n]: Definition', '', '    continuation', '',
  '    - Nested item.', '', '      > Nested quote.', '', '      Continuation body.', '',
  '    ```math', '    x^2', '    ```', '', '```javascript', 'const sample = 1;', '```', '',
  '<details>', '<summary>Title</summary>', '', 'Inside details.', '', '</details>', '',
  '| A | B |', '| --- | --- |', '| one | two |', '', '$$', 'y^2', '$$', '',
  '<code>Literal HTML</code>', '', '$$', '', 'Plain display body.', '', '$$', '', 'Tail prose.'
].join('\n');
function sourceContext(source: string, tabSize: number): MarkdownSourceContext {
  const doc = Text.of(source.split('\n')), tree = outerParser.parse(source);
  const prepared = prepareMarkdownDocumentContext(doc, tree, tabSize);
  return { doc, tree, tabSize, footnotes: prepared.footnotes, code: prepared.code, blocks: prepared.blocks() };
}
const facts = ({ footnotes, code, blocks }: MarkdownSourceContext) => ({ footnotes, code, blocks });
{
  const part = 'A `literal` and a [link](page.md).\n\n'.repeat(1030);
  const source = part + 'Edit this paragraph.\n\n' + part + 'H~2~O and <code>literal</code>.';
  const previous = sourceContext(source, 4);
  assert.ok(previous.blocks!.literals.length >= 4096);
  const changes = ChangeSet.of([{ from: part.length + 1, insert: '字' },
    { from: part.length + 6, to: part.length + 8, insert: 'longer' }], source.length);
  const doc = changes.apply(previous.doc);
  const expected = sourceContext(doc.toString(), 4);
  const projected = projectMarkdownDocumentContext(previous, doc, expected.tree, 4, changes);
  assert.ok(projected);
  assert.deepEqual(facts(projected), facts(expected), 'dense literal ranges retain script and HTML metadata across a composed edit');
  const restored = projectMarkdownDocumentContext(projected, previous.doc, previous.tree, 4, changes.invert(previous.doc));
  assert.ok(restored);
  assert.deepEqual(facts(restored), facts(previous), 'dense literal ranges also shift back on undo');
}
for (const tabSize of [2, 4, 8]) {
  const previous = sourceContext(projectionSource, tabSize), original = structuredClone(facts(previous));
  for (const text of ['Heading', 'Editable intro.', '**Formatted** word with a [link](https://example.invalid).', 'Quoted body.', 'List body.',
    'Mixed **editable** H~2~O, $x+1$ with a [link](file.md) and $y$.',
    'Definition', 'continuation', 'Nested item.', 'Nested quote.', 'Continuation body.', 'Inside details.', 'Tail prose.']) {
    for (const edit of [{ from: projectionSource.indexOf(text), insert: 'New ' },
      { from: projectionSource.indexOf(text) + text.length, insert: '中文，。!? ' },
      { from: projectionSource.indexOf(text) + (text.startsWith('**') ? 4 : 2),
        to: projectionSource.indexOf(text) + (text.startsWith('**') ? 6 : 4), insert: '' }]) {
      const changes = ChangeSet.of(edit, previous.doc.length), doc = changes.apply(previous.doc), tree = outerParser.parse(doc.toString());
      const projected = projectMarkdownDocumentContext(previous, doc, tree, tabSize, changes);
      assert.ok(projected, `ordinary prose must project at ${text}, tabs ${tabSize}`);
      assert.deepEqual(mapUnchangedLanguageHosts(encodeMarkdownLanguageHosts(previous.tree), changes),
        encodeMarkdownLanguageHosts(tree), 'projected host ranges agree with a fresh parse');
      assert.deepEqual(facts(projected), facts(sourceContext(doc.toString(), tabSize)), 'projected facts match fresh complete discovery');
      assert.deepEqual(facts(previous), original, 'source projection cannot mutate the preceding revision');
      for (const reference of projected.footnotes.references) if (reference.definition) {
        assert.ok(projected.footnotes.definitions.includes(reference.definition), 'mapped references retain their mapped definition object');
      }
      const undo = changes.invert(previous.doc), restoredDoc = undo.apply(doc), restoredTree = outerParser.parse(restoredDoc.toString());
      const restored = projectMarkdownDocumentContext(projected, restoredDoc, restoredTree, tabSize, undo);
      assert.ok(restored); assert.deepEqual(facts(restored), original, 'plain-prose undo restores complete source facts');
    }
  }
  for (const edit of [{ from: projectionSource.indexOf('Editable') + 2, insert: '*' },
    { from: projectionSource.indexOf('Editable') + 2, insert: '\n' },
    { from: projectionSource.indexOf('[^n]:') + 2, insert: 'x' },
    { from: projectionSource.indexOf('$x+1$') + 2, insert: 'x' },
    { from: projectionSource.indexOf('$x+1$') + 5, insert: '2' },
    { from: projectionSource.indexOf('literal') + 2, insert: 'x' },
    { from: projectionSource.indexOf('sample') + 2, insert: 'x' },
    { from: projectionSource.indexOf('Plain display body.') + 2, insert: 'x' },
    { from: projectionSource.indexOf('example.invalid') + 2, insert: 'x' },
    { from: projectionSource.indexOf('one') + 2, insert: 'x' }]) {
    const changes = ChangeSet.of(edit, previous.doc.length), doc = changes.apply(previous.doc), tree = outerParser.parse(doc.toString());
    assert.equal(projectMarkdownDocumentContext(previous, doc, tree, tabSize, changes), undefined,
      'syntax, definition labels, literals, code and table edits keep authoritative discovery');
  }
  const first = ChangeSet.of({ from: projectionSource.indexOf('Editable') + 3, insert: 'a' }, previous.doc.length);
  const changes = first.compose(ChangeSet.of({ from: projectionSource.indexOf('Editable') + 4, insert: '文' }, first.newLength));
  const doc = changes.apply(previous.doc), tree = outerParser.parse(doc.toString());
  const projected = projectMarkdownDocumentContext(previous, doc, tree, tabSize, changes);
  assert.ok(projected); assert.deepEqual(facts(projected), facts(sourceContext(doc.toString(), tabSize)), 'coalesced worker edits remain exact');
  assert.equal(projectMarkdownDocumentContext(previous, doc, tree, tabSize + 1, changes), undefined, 'tab changes invalidate projection');
  assert.equal(projectMarkdownDocumentContext(previous, doc, new Tree(tree.type, [], [], tree.length), tabSize, changes), undefined,
    'a same-length placeholder cannot supply an outside-structure proof');
  const mathEdit = ChangeSet.of({ from: projectionSource.indexOf('Plain display body.') + 3, insert: 'word' }, previous.doc.length);
  const mathDoc = mathEdit.apply(previous.doc), mathTree = outerParser.parse(mathDoc.toString());
  const primaryOnly = projectMarkdownDocumentContext({ ...previous, blocks: undefined }, mathDoc, mathTree, tabSize, mathEdit);
  assert.ok(primaryOnly, 'Source may retain primary facts before its first rich-context request');
  const lazyRich = prepareMarkdownDocumentContext(mathDoc, mathTree, tabSize, primaryOnly).blocks();
  assert.deepEqual(lazyRich, sourceContext(mathDoc.toString(), tabSize).blocks,
    'entering Live after Source edits must compute current rich content rather than revive an obsolete formula');
}
let grammarProjections = 0;
for (const sample of [
  '**bold** and *italic* with ~~strike~~, ~sub~ and ^super^.',
  'A [label](https://example.invalid/path) and `code`.',
  '[display][target]\n\n[target]: https://example.invalid\n',
  '[display][targe]\n\n[target]: https://example.invalid\n',
  '$x^2$ and normal text.\n\n$$\n\nplain formula body\n\n$$',
  'Before $x$ next $y$ after $z$.', 'Price $5 then $word word$ and $q$.', 'One $x$ next \\$z$ end.',
  'Text $$value$$ words.', 'Text $x$ and $y$1.', 'Text $x$ and `$y$` and $z$.',
  'A line $x$\nNext line $y$.\n\n$$\n\nA $x$ paragraph.\n\n$$',
  '<code>\n\nplain literal body\n\n</code>',
  '<details>\n<summary>Title</summary>\n\nplain body\n\n</details>',
  'Reference[^n].\n\n[^n]: body\n\n  legacy continuation\n',
  '> - [x] Task\n>\n>   continued words\n>\n>   ```math\n>   x^2\n>   ```'
]) {
  const before = sourceContext(sample, 4);
  for (let position = 0; position <= sample.length; position += 3) for (const insert of ['a', '.', ' ']) {
    const changes = ChangeSet.of({ from: position, insert }, before.doc.length), doc = changes.apply(before.doc);
    const tree = outerParser.parse(doc.toString()), projected = projectMarkdownDocumentContext(before, doc, tree, 4, changes);
    if (!projected) continue;
    grammarProjections++;
    assert.deepEqual(facts(projected), facts(sourceContext(doc.toString(), 4)),
      `accepted grammar-boundary projection remains identical to full discovery at ${position}: ${sample}`);
  }
}
assert.ok(grammarProjections > 20, 'ordinary words with inline formatting must use projection, not always fall back');
const crlf = projectionSource.replaceAll('\n', '\r\n'), crlfBefore = sourceContext(crlf, 4);
const crlfChanges = ChangeSet.of({ from: crlf.indexOf('Editable') + 3, insert: '中文' }, crlfBefore.doc.length);
const crlfDoc = crlfChanges.apply(crlfBefore.doc), crlfTree = outerParser.parse(crlfDoc.toString());
const crlfProjected = projectMarkdownDocumentContext(crlfBefore, crlfDoc, crlfTree, 4, crlfChanges);
assert.ok(crlfProjected); assert.deepEqual(facts(crlfProjected), facts(sourceContext(crlfDoc.toString(), 4)), 'source facts retain physical CRLF offsets');

for (const kind of ['prefix', 'suffix', 'definition'] as const) {
  const text = '> Reference[^n].\n\n[^n]: Definition body\n\n    continuation\n';
  let before = EditorState.create({ doc: text, extensions: editorMarkdownLanguage });
  ensure(before, before.doc.length, 2_000); before = before.update({}).state;
  const parsed = parseFootnotes(before), reference = parsed.references[0]!;
  const edit = kind === 'definition' ? text.indexOf('body') : kind === 'prefix' ? reference.containerFrom : reference.containerTo;
  let after = before.update({ changes: { from: edit, insert: 'word' } }).state;
  ensure(after, after.doc.length, 2_000); after = after.update({}).state;
  const changes = ChangeSet.of({ from: edit, insert: 'word' }, before.doc.length);
  let fresh = EditorState.create({ doc: after.doc, extensions: editorMarkdownLanguage });
  ensure(fresh, fresh.doc.length, 2_000); fresh = fresh.update({}).state;
  const expected = parseFootnotes(fresh);
  assert.ok(projectUnchangedFootnotes(before, after, changes, kind === 'definition' ? { editedDefinition: parsed.definitions[0] }
    : { container: { before: { from: reference.containerFrom, to: reference.containerTo },
      after: { from: expected.references[0]!.containerFrom, to: expected.references[0]!.containerTo } } }));
  const projected = parseFootnotes(after);
  assert.deepEqual(projected, expected, 'surface footnote projection keeps actual paragraph edges and edited definition metadata');
  assert.equal(projected.references[0]!.definition, projected.definitions[0]);
  assert.equal(projected.referencesByContainerKey.values().next().value![0], projected.references[0]);
}
console.log('Structural snapshots and ordinary-prose source-context projection match full discovery, including undo and rejected structural edits');
