import assert from 'node:assert/strict';
import MarkdownIt from 'markdown-it';
import { prepareMarkdownWithFootnotes } from '../src/export/footnotes';
import { collectMarkdownCodeLines, inspectMarkdownCodeLines } from '../src/export/markdownCodeLines';
import { preparePreviewDocument } from '../src/export/runtime';
import { repeatedTextRun } from '../src/foundation/repeatedText';
import { normalizeMarkdownInput } from '../src/export/sourceMappedMarkdown';

const stockParser = new MarkdownIt();
const fastParser = new MarkdownIt();
fastParser.core.ruler.at('normalize', normalizeMarkdownInput);
for (const ending of ['\n', '\r', '\r\n', '\r\r\n', '\n\r']) {
  const text = ['# A\0B', '', 'alpha\0', 'beta', '', '~~~js', '1\0', '2', '~~~', ''].join(ending);
  assert.deepEqual(fastParser.parse(text, {}), stockParser.parse(text, {}));
}

// Compare with an independent, complete block parse. A heading-like line
// inside a fence must never authorize structural reuse.
const prose = Array.from({ length: 96 }, (_, i) => 'Paragraph ' + i + ' ' + 'a'.repeat(700)).join('\n');
const chapter = '## Chapter\n\n' + prose + '\n\n~~~js\nconst x = "[^n]";\n~~~\n\n>     literal\n\n';
const book = 'Preface\n\n' + chapter.repeat(64) + '~~~ts\nlast\n~~~';
const quoted = '~~~~text\n\n' + chapter.repeat(64) + '~~~~\n\n    after';
const unique = Array.from({ length: 1500 }, (_, i) =>
  `## Section ${i}\n\n- outer\n  - inner\n\n    ~~~${i}\n    example\n    ~~~\n\n>     literal\n\n`).join('');
for (const text of [book, quoted, book.slice(0, -100_000) + 'different' + book.slice(-100_000), unique]) {
  assert.equal(!!repeatedTextRun(text), text !== unique);
  const expected = new Set<number>(), info: string[] = [];
  for (const node of new MarkdownIt().disable('inline').parse(text, {})) {
    if (node.type === 'fence') info.push(node.info);
    if (node.map && (node.type === 'fence' || node.type === 'code_block')) {
      for (let i = node.map[0]; i < node.map[1]; i++) expected.add(i);
    }
  }
  const actual: string[] = [];
  assert.deepEqual(collectMarkdownCodeLines(text, value => actual.push(value)), expected);
  assert.deepEqual(actual, info);
}

const large = Array.from({ length: 120 }, (_, index) => `Paragraph ${index} before reference[^n].\n\n| Header | Value |\n| --- | --- |\n| Cell[^n] | two |\n\n`).join('')
  + '```js\nconst literal = "[^n]";\n```\n\n[^n]: Note.';
const parse = MarkdownIt.prototype.parse;
let wholeScans = 0;
MarkdownIt.prototype.parse = function(source, environment) {
  if (source.length > 4_000) wholeScans++;
  return parse.call(this, source, environment);
};
try {
  const plainTable = '| Heading | Amount |\n| --- | ---: |\n| Plain | 42 |';
  const source = (table: string, gap = '\n') => '# Document\n\n' + table + '\n\n~~~md\n' + gap + plainTable
    + gap + '\n~~~\n\n' + 'Ordinary paragraph.\n\n'.repeat(220);
  const open = (markdownText: string) => preparePreviewDocument({
    markdownText, sourceDocumentPath: '/fixture/preprocessing.md', uiLanguage: 'en', layout: 'full'
  }, true);
  for (const newline of ['\n', '\r\n']) {
    wholeScans = 0;
    const document = open(source(plainTable).replaceAll('\n', newline));
    assert.equal(wholeScans, 0, 'standard tables need no separate code-line scan');
    const table = document.blocks.find(block => block.kind === 'table_open');
    assert.equal(table?.sourceLine, 3);
    assert.equal(table?.sourceEndLine, 5);
    assert.match(document.renderBlock(table!.index).html, /Plain/);
    assert.equal(document.blocks.filter(block => block.kind === 'table_open').length, 1, 'code stays literal');
    wholeScans = 0;
    const adjacent = open(source(plainTable, '').replaceAll('\n', newline));
    assert.equal(wholeScans, 1, 'a delimiter next to a fence needs a code-line check before adding blank lines');
    assert.equal(adjacent.blocks.filter(block => block.kind === 'table_open').length, 1);
    assert.equal(adjacent.blocks.find(block => block.kind === 'fence')?.sourceEndLine, 11);
  }
  for (const changed of [plainTable.replace('| --- | ---: |', '| --- |'), 'Before\n' + plainTable,
    plainTable + '\nAfter', '    ' + plainTable.replaceAll('\n', '\n    '),
    plainTable.replace('Heading', 'Heading\\\\'), '> ' + plainTable.replaceAll('\n', '\n> ')]) {
    wholeScans = 0;
    const document = open(source(changed));
    assert.equal(wholeScans, 1, 'ambiguous repairs retain the original code-line guard: ' + changed);
    assert.ok(document.blocks.some(block => block.kind === 'table_open' || block.kind === 'blockquote_open'));
  }
  for (const layout of ['full', 'side'] as const) {
    wholeScans = 0;
    preparePreviewDocument({ markdownText: large, sourceDocumentPath: '/fixture/notes.md', uiLanguage: 'en', layout }, true);
    console.log(`Footnote ${layout} preparation: ${wholeScans} whole-document code scans`);
    assert.equal(wholeScans, 1, `${layout}: independent definition projection and inline-only rewriting share one global code scan`);
  }
} finally { MarkdownIt.prototype.parse = parse; }

const prepare = (markdown: string, sourcePositions = false) => prepareMarkdownWithFootnotes({ markdown,
  sourceLines: markdown.split('\n').map((_, index) => index + 1) }, {
  sourcePositions, renderMarkdown: text => text, normalizeMarkdown: text => text,
  backToReference: 'Back', backToNumberedReference: number => `Back ${number}`,
  backToReferenceOccurrence: (number, occurrence) => `Back ${number}/${occurrence}`
});
const safe = prepare('Text before note[^n].\n\n```js\nconst literal = "[^n]";\n```\n\n[^n]: Note.');
const hint = (safe as typeof safe & { bodyCodeLines?: ReadonlySet<number> }).bodyCodeLines;
assert.ok(hint, 'inline-only reference substitution must carry its proven code-line index');
assert.deepEqual([...hint], [...collectMarkdownCodeLines(safe.body.markdown)]);

for (const sourcePositions of [false, true]) {
  const repeated = prepare('Text[^n].\n\n[^n]: First note.\n\nNext\n\n[^n]: Duplicate note.\n\n    console.log(1)\n', sourcePositions);
  assert.ok(repeated.body.markdown.includes('</sup>: Duplicate note.'));
  assert.ok(repeated.bodyCodeLines, 'a duplicate label inside an isolated paragraph can reuse the code index');
  assert.deepEqual([...repeated.bodyCodeLines], [...collectMarkdownCodeLines(repeated.body.markdown)]);
  const linked = prepare('Text[^n].\n\n[^n]: First note.\n\nNext\n\n[^n]: destination\n\n    literal', sourcePositions);
  assert.equal(linked.bodyCodeLines, undefined, 'a parsed link definition must still reparse');
}

// Keep fresh parsing when the insertion has no proven inline-content prefix,
// including references at block starts and inside link definitions.
for (const body of ['[^n]\n```js\ncode\n```', '[link]: [^n]\n    ```js\n    code\n    ```',
  '> [^n]\n> ```js\n> code\n> ```']) {
  const result = prepare(`${body}\n\n[^n]: Note.`);
  const codeLines = (result as typeof result & { bodyCodeLines?: ReadonlySet<number> }).bodyCodeLines;
  assert.equal(codeLines, undefined, `structurally sensitive substitution must reparse: ${body}`);
}

for (const label of ['n', 'n|x', 'n\\|x', 'n`x']) for (const container of ['', '> ', '- ']) {
  const markdown = [`| Header[^${label}] | Value |`, '| --- | --- |', `| Cell[^${label}] | two |`]
    .map(line => container + line).join('\n') + '\n\n```js\ncode\n```\n\n[^' + label + ']: Note.';
  const result = prepare(markdown);
  if (label === 'n' && !container) assert.ok(result.bodyCodeLines, 'ordinary table footnotes must share the proven index');
  if (result.bodyCodeLines) assert.deepEqual([...result.bodyCodeLines], [...collectMarkdownCodeLines(result.body.markdown)], markdown);
  else if (label.includes('|')) assert.ok(result.body.markdown.includes('footnote-ref'), 'pipe-label fallback must exercise an actual substitution');
}

let reused = 0, fallback = 0;
const prefixes = ['', 'Prefix ', '# ', '# Prefix ', '> ', '> Prefix ', '- ', '- Prefix ',
  '1. ', '1. Prefix ', '> - ', '> - Prefix ', '    ', '\t', '<!-- ', '<div>', '<!DECL ', '<?processing '];
const references = ['[^n]', '`[^n]`', '\\[^n]', '<span>[^n]</span>', '[link]: [^n]', '[^missing]', '[^n] and[^n]'];
for (const prefix of prefixes) for (const reference of references) for (const following of [
  '\n```js\ncode\n```', '\n\n    ```js\n    code\n    ```', '\n---\n\n| A | B |\n| - | - |', '\n\n> ```js\n> code\n> ```'
]) for (const sourcePositions of [false, true]) {
  const result = prepare(`${prefix}${reference}${following}\n\n[^n]: Note before nested[^other].\n\n[^other]: Other.`, sourcePositions);
  if (result.bodyCodeLines) {
    reused++;
    assert.deepEqual([...result.bodyCodeLines], [...collectMarkdownCodeLines(result.body.markdown)], `${prefix}${reference}${following}`);
  } else fallback++;
}
assert.ok(reused > 0 && fallback > 0, 'the corpus must exercise both proven reuse and conservative fallback');

// A definition directly under its paragraph keeps the blank line that followed
// it. That line shifts every later code line, so a shared index must match too.
for (const above of ['Text before[^n].', '- Item before[^n].', '> Quote before[^n].', '| A[^n] |\n| - |', '```js\ncode\n```'])
for (const definition of ['[^n]: Note.', '[^n]: Note.\n    Continued.', '[^n]: Note.\n[^other]: Other.', '[^n]: Note.\n\n[^other]: Other.'])
for (const below of ['\nAfter.\n\n```js\nconst literal = "[^n]";\n```', '\n```js\ncode\n```\n\nAfter[^n].', '\n> Quote\n\n    indented', '\n---\n\n    indented'])
for (const sourcePositions of [false, true]) {
  const result = prepare(`${above}\n${definition}\n${below}`, sourcePositions);
  const lines = result.body.markdown.split('\n');
  const label = JSON.stringify({ above, definition, below, sourcePositions });
  assert.equal(result.body.sourceLines.length, lines.length, `every body line keeps a source line: ${label}`);
  assert.ok(lines[lines.lastIndexOf(below.split('\n')[1]!) - 1] === '', `the blank line above the next block survives: ${label}`);
  if (result.bodyCodeLines) assert.deepEqual([...result.bodyCodeLines], [...collectMarkdownCodeLines(result.body.markdown)], label);
}

// Removing a complete paragraph between indented blocks can merge their blank
// lines into code. Root alignment alone is insufficient proof of safe reuse.
const joiningCode = '    first\n\nParagraph.\n\n    second';
assert.equal(inspectMarkdownCodeLines(joiningCode).withoutLines(new Set([2])), null);
assert.equal(inspectMarkdownCodeLines('Paragraph before.\nNot independent.').withoutLines(new Set([1])), null);

// Sparse, out-of-order removals shift all three kinds of source coordinates.
// The index should only look up removed lines and their immediate neighbors.
const sparseLines = ['Discard.', '', 'Keep[^n].', '', 'Delete.', '', '| A | B |', '|---|---|', '|[^n]|b|', '',
  '~~~js', 'const literal = "[^n]";', '~~~', '', ...Array<string>(12_000).fill('')];
const sparseInspection = inspectMarkdownCodeLines(sparseLines.join('\n'));
let membershipReads = 0;
class TrackedRemoval extends Set<number> {
  override has(line: number) { membershipReads++; return super.has(line); }
}
const discarded = new TrackedRemoval([5, 1, 4, 0]);
const sparse = sparseInspection.withoutLines(discarded, new Map([[4, '<!--note-->']]));
assert.ok(sparse);
assert.deepEqual([...sparse.codeLines], [9, 10, 11]);
assert.equal(sparse.canInsertInlineHtmlAt(0, 4, 8, '<sup>1</sup>'), true);
assert.equal(sparse.canInsertInlineHtmlAt(7, 1, 5, '<sup>1</sup>'), true);
assert.equal(sparse.canInsertInlineHtmlAt(10, 17, 21, '<sup>1</sup>'), false);
assert.ok(membershipReads < 20, 'a sparse cut must not query the removal set for every retained row');

const blocks = ['Paragraph\ncontinued.', '```js\ncode\n```', '    indented\n    code', '> quote\n> next',
  '- one\n  two\n\n- three', '| A | B |\n| - | - |\n| x | y |', '<div>\nhtml\n</div>', '[ref]: /somewhere',
  '[^n]: note\n\n    continued', 'Title\n---', '~~~\nliteral\n~~~', '<script>\nraw\n</script>',
  '<span>\n\ncontent\n\n</span>'];
let removalChecks = 0, removalFallbacks = 0;
for (const left of blocks) for (const middle of blocks) for (const right of ['After.', '```\ncode\n```', '    after', '- after', '---', '[ref]: /new']) {
  const markdown = `${left}\n\n${middle}\n\n${right}`, lines = markdown.split('\n');
  const inspection = inspectMarkdownCodeLines(markdown);
  for (let from = 0; from < lines.length; from++) for (let to = from + 1; to <= lines.length; to++) {
    const removed = new Set(Array.from({ length: to - from }, (_, offset) => from + offset));
    const projected = inspection.withoutLines(removed);
    if (!projected) { removalFallbacks++; continue; }
    const body = lines.filter((_, index) => !removed.has(index)).join('\n');
    assert.deepEqual([...projected.codeLines], [...collectMarkdownCodeLines(body)], JSON.stringify({ left, middle, right, from, to }));
    const marker = '<!--meo-source-footnote-->';
    const marked = inspection.withoutLines(removed, new Map([[from, marker]]));
    assert.ok(marked, 'an isolated marker retains a proven independent removal');
    const markedBody = lines.flatMap((line, index) => [
      ...(index === from ? ['', marker, ''] : []), ...(!removed.has(index) ? [line] : [])
    ]).join('\n');
    assert.deepEqual([...marked.codeLines], [...collectMarkdownCodeLines(markedBody)], 'source-slot projection matches independent parsing');
    removalChecks++;
  }
}
assert.ok(removalChecks > 1_000 && removalFallbacks > removalChecks);
let multipleCuts = 0;
for (const newline of ['\n', '\r\n']) for (const first of blocks) for (const second of blocks) {
  const parts = [first, 'Paragraph to remove.', second, '[^n]: Note.'];
  const lines = parts.flatMap((part, index) => [...part.split('\n'), ...(index + 1 < parts.length ? ['', ''] : [])]);
  const starts: number[] = [];
  for (let index = 0, line = 0; index < parts.length; index++) { starts.push(line); line += parts[index]!.split('\n').length + 2; }
  const inspection = inspectMarkdownCodeLines(lines.join(newline));
  for (let mask = 1; mask < 16; mask++) {
    const removed = new Set<number>();
    for (let part = 0; part < parts.length; part++) if (mask & 1 << part) {
      for (let line = starts[part]!; line < starts[part]! + parts[part]!.split('\n').length; line++) removed.add(line);
    }
    const projected = inspection.withoutLines(removed);
    if (!projected) continue;
    assert.deepEqual([...projected.codeLines], [...collectMarkdownCodeLines(lines.filter((_, index) => !removed.has(index)).join('\n'))]);
    multipleCuts++;
  }
}
assert.ok(multipleCuts > 1_000, 'multiple cuts must account for all removed lines and both line endings');
console.log('footnote code-line reuse and structural fallback checks passed', { reused, fallback, removalChecks, removalFallbacks, multipleCuts });
