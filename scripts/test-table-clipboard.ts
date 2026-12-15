import assert from 'node:assert/strict';
import {
  pasteTableCells,
  planTablePaste,
  readTableCellClipboard,
  meoTableClipboardMime,
  parseMeoTableClipboard,
  parseTsvTableClipboard,
  serializeMeoTableClipboard
} from '../webview/src/editor/tableClipboard';

const source = [['**bold**', 'a\\|b'], ['line<br>two', '']];
assert.deepEqual(parseMeoTableClipboard(serializeMeoTableClipboard(source)), {
  cells: source,
  source: 'meo'
});
assert.equal(parseMeoTableClipboard('{"version":2,"cells":[["x"]]}'), null);
assert.equal(parseMeoTableClipboard('{"version":1,"cells":"x"}'), null);
assert.equal(parseTsvTableClipboard('ordinary paragraph\nwith a line break'), null,
  'ordinary multiline text must remain a native single-cell paste');
assert.deepEqual(parseTsvTableClipboard('A\tB\r\n1\t2'), {
  cells: [['A', 'B'], ['1', '2']],
  source: 'external'
});
assert.deepEqual(parseTsvTableClipboard('"line 1\nline 2"\t"a""b"'), {
  cells: [['line 1\nline 2', 'a"b']],
  source: 'external'
});

const ordinary = { row: 1, column: 1, width: 2, height: 2 };
const payload = parseTsvTableClipboard('a|b\t<b>\nc\td')!;
const plan = planTablePaste(ordinary, payload)!;
assert.equal(plan.width, 3);
assert.equal(plan.height, 3);
const original = [['A', 'B'], ['x', 'y']];
assert.deepEqual(pasteTableCells(plan, original, ['right', 'left'], null), {
  cells: [['A', 'B', ''], ['x', 'a\\|b', '&lt;b&gt;'], ['', 'c', 'd']],
  alignments: ['right', 'left', null]
});
assert.deepEqual(original, [['A', 'B'], ['x', 'y']], 'planning must not modify the current table');
const atLimit = { row: 1, column: 0, height: 1000, width: 10 };
assert.ok(planTablePaste(atLimit, payload));
assert.equal(planTablePaste({ ...atLimit, column: 9 }, payload), null);
assert.equal(planTablePaste({ ...atLimit, height: 1001 }, payload), null);
assert.equal(planTablePaste({ ...atLimit, row: 999 }, payload), null);
const read = (values: Record<string, string>) => readTableCellClipboard({ getData: type => values[type] ?? '' }, false);
assert.equal(read({ 'text/plain': 'a\nnormal second line' }), null);
assert.deepEqual(read({ 'text/plain': '| A | B |\n| --- | --- |\n| a | b |' }),
  { source: 'meo', cells: [['A', 'B'], ['a', 'b']] });
assert.equal(read({ 'text/plain': 'a\tb\n'.repeat(5001) }), 'limit');
assert.equal(read({ 'text/plain': 'a\tb\n' + 'x'.repeat(5_000_000) }), 'limit');
assert.equal(read({ 'text/plain': '| A | B |\n| --- | --- |\n' + '| a | b |\n'.repeat(5000) }), 'limit');
assert.equal(read({ [meoTableClipboardMime]: serializeMeoTableClipboard([Array(10001).fill('x')]),
  'text/plain': 'incomplete\tfallback' }), 'limit', 'an oversized source cannot silently fall back to partial data');

console.log('table clipboard contracts passed');
