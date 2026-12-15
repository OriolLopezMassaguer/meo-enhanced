import assert from 'node:assert/strict';
import { EditorState } from '@codemirror/state';
import { markdownLanguage } from '@codemirror/lang-markdown';
import type { MarkdownParser } from '@lezer/markdown';
import { getInlineMarkdownExtensions } from '../webview/src/helpers/inlineMarkdownParser';
import { inlineStyleDelimiter } from '../src/shared/punctuationInlineStyles';
import { editorMarkdownLanguage } from '../webview/src/liveMode';
import { extractHeadings } from '../webview/src/helpers/markdownSyntax';

for (const marker of ['*', '**', '***', '~~', '==']) {
  const text = `前${marker}TARGET：${marker}后续`;
  const opening = inlineStyleDelimiter(text, 1)!;
  const closing = inlineStyleDelimiter(text, text.lastIndexOf(marker))!;
  assert.equal(opening.length, marker.length);
  assert.equal(opening.canOpen, true);
  assert.equal(closing.canClose, true);
  assert.equal(inlineStyleDelimiter(`${marker} text`, 0)?.canOpen, false);
  assert.equal(inlineStyleDelimiter(`text ${marker}`, 5)?.canClose, false);
}
for (const text of ['===TARGET===', '====TARGET====']) {
  for (let index = 0; index < text.length; index += 1) assert.equal(inlineStyleDelimiter(text, index), null);
}

// Resolving each link in a long flat paragraph must not revisit all earlier
// tokens. The existing parser remains authoritative for the actual elements.
for (const latex of [false, true]) {
  const parser = (markdownLanguage.parser as MarkdownParser).configure(getInlineMarkdownExtensions(latex));
  const native = parser.configure({ remove: ['IsolatedLink'] });
  const probe: MarkdownParser = Object.create(parser);
  let isolated = 0;
  probe.parseInline = function (text, offset) {
    if (text === '[文字 42](path.md)') isolated++;
    return parser.parseInline.call(this, text, offset);
  };
  const long = 'Text $x$ [文字 42](path.md) and `code`. '.repeat(300);
  const shape = (grammar: MarkdownParser, text: string) => {
    const tokens: (string | number)[] = [];
    grammar.parse(text).iterate({
      enter(node) { tokens.push(node.name, node.from, node.to); },
      leave() { tokens.push('/'); }
    });
    return tokens;
  };
  assert.deepEqual(shape(probe, long), shape(native, long));
  assert.equal(isolated, 300, 'flat inline links are resolved in independent contexts');
  const padding = 'Plain text. '.repeat(400);
  for (const front of ['[outer [link](a)](b)', '![alt [link](a)](b)', '[[wiki]]', '[ref][id]', '[^note]',
    '[x](a(b))', '[x](<a> "title")', '[*em*](one)', '[unclosed', '\\[escaped', '**[link](url)**', '$[a](b)$']) {
    const text = '> ' + padding + front + ' [文字 42](path.md) **end**';
    assert.deepEqual(shape(probe, text), shape(native, text), front);
  }
}

// Native asterisk resolution must keep split runs and ambiguous/unmatched syntax.
for (const source of ['***foo** bar*', '*foo **bar***', '**foo *bar***', '**foo *bar* baz**',
  '*foo **bar** baz*', 'a***b***c', 'foo**bar*baz', '**foo*', '*foo**', '***foo* bar**',
  '*foo**bar**baz*', 'foo***bar***baz', '\\**foo*', '*foo\\**']) {
  assert.equal(editorMarkdownLanguage.language.parser.parse(source).toString(), markdownLanguage.parser.parse(source).toString(), source);
}

const source = '# **outer *TARGET：*AFTER** OUTSIDE';
let state = EditorState.create({ doc: source, extensions: [editorMarkdownLanguage] });
const original = extractHeadings(state);
assert.equal(original[0]!.text, 'outer TARGET：AFTER OUTSIDE');
const close = source.indexOf('*AFTER');
const open = source.indexOf('*TARGET');
state = state.update({ changes: [{ from: open, to: open + 1, insert: '' }, { from: close, to: close + 1, insert: '' }] }).state;
assert.equal(extractHeadings(state)[0]!.inlineSegments!.find(segment => segment.text.includes('TARGET'))!.emphasis, false);
state = state.update({ changes: [{ from: open, insert: '*' }, { from: close - 1, insert: '*' }] }).state;
assert.deepEqual(extractHeadings(state), original, 'incremental parsing restores nesting');

// Sparse long paragraphs retain document-relative marker positions and code text.
const prefix = 'plain text 中文 '.repeat(8_000);
const longSource = `# ${prefix}\\**escaped** x 12**\`TARGET**\`**`;
const heading = extractHeadings(EditorState.create({ doc: longSource, extensions: [editorMarkdownLanguage] }))[0]!;
assert.ok(heading.text.endsWith('12TARGET**'));
assert.equal(heading.inlineSegments!.find(segment => segment.text.includes('TARGET'))!.strong, true);
console.log('Inline style delimiter checks passed (native nesting, incremental parsing, sparse long paragraph).');
