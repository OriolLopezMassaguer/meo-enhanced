import assert from 'node:assert/strict';
import { scanLatexMath, scanLatexMathAt, scanMathInInlineContext } from '../src/shared/latexMathScanner';

{
  const text = '$a$ $b$ $c$ $d$';
  const ordered = [{ from: 0, to: 3 }, { from: 8, to: 11 }];
  const unordered = [{ from: 9, to: 11 }, { from: 0, to: 2 }, { from: 8, to: 10 },
    { from: 2, to: 3 }, { from: NaN, to: 20 }, { from: 12, to: 12 }, { from: 1, to: 2 }];
  for (const input of [ordered, unordered]) {
    const excludedRanges = Object.freeze(input.map(range => Object.freeze(range)));
    assert.deepEqual(scanLatexMath(text, { excludedRanges }).map(range => range.content), ['b', 'd']);
    assert.equal(scanLatexMathAt(text, 8, { excludedRanges }), null);
  }
}

{
  const input = '$x$ [link](ref) `code` '.repeat(1_024);
  const step = input.length / 1_024;
  let reads = 0;
  const literals = Array.from({ length: 1_024 }, (_, i) => ({
    get from() { reads++; return i * step + 4; }, to: i * step + 15
  }));
  for (let i = 0; i < 1_024; i++) {
    assert.equal(scanMathInInlineContext(input, i * step, literals, false)?.math.content, 'x');
  }
  assert.ok(reads < 20 * 1_024, 'each opener should inspect only the nearby literals');
  for (const [text, ranges] of [
    ['$x `$` y$', [{ from: 3, to: 6 }]],
    ['[$x$](url)', [{ from: 0, to: 10 }, { from: 6, to: 9 }]],
    ['a $x [a](url) y$ b', [{ from: 5, to: 13 }, { from: 9, to: 12 }]],
    ['a $x `$` y$ b', [{ from: 5, to: 7 }, { from: 6, to: 8 }]],
    ['\\(x `\\)` + y\\)', [{ from: 4, to: 8 }]]
  ] as const) {
    const index = Math.max(0, text.indexOf('$'));
    const excludedRanges = ranges.filter(range => range.from > index);
    const expected = scanLatexMathAt(text, index, { latexDelimiters: true, excludedRanges });
    assert.deepEqual(scanMathInInlineContext(text, index, ranges, true), expected && {
      math: expected, children: excludedRanges.filter(range => range.to < expected.to)
    }, text);
  }
}


for (const prefix of ['', '> ', '    ']) {
  const unfinished = [prefix + '$$', prefix + '\\frac{', prefix + '$$'].join('\n');
  const range = scanLatexMath(unfinished)[0];
  assert.equal(range?.fencedDisplay, true, 'A structural display fence survives unfinished TeX braces');
  assert.equal(range?.content, '\\frac{');
}

assert.deepEqual(scanLatexMath('before $x^2$ after'), [
  {
    from: 7,
    to: 12,
    mode: 'inline',
    content: 'x^2',
    raw: '$x^2$'
  }
]);

assert.deepEqual(scanLatexMath('$$\n\\frac{a}{b}\n$$'), [
  {
    from: 0,
    to: 17,
    mode: 'display',
    content: '\\frac{a}{b}',
    raw: '$$\n\\frac{a}{b}\n$$',
    fencedDisplay: true
  }
]);

assert.deepEqual(scanLatexMath('escaped \\$not$ then $a$ and $b_2$'), [
  { from: 20, to: 23, mode: 'inline', content: 'a', raw: '$a$' },
  { from: 28, to: 33, mode: 'inline', content: 'b_2', raw: '$b_2$' }
]);

assert.deepEqual(scanLatexMath('$12.50$ $hello world$ $x').map(range => range.content), ['12.50']);
assert.deepEqual(scanLatexMath('$\\text{a $ b}$'), [
  {
    from: 0,
    to: 14,
    mode: 'inline',
    content: '\\text{a $ b}',
    raw: '$\\text{a $ b}$'
  }
]);

assert.deepEqual(
  scanLatexMath('`$code$` and $x$', { excludedRanges: [{ from: 0, to: 8 }] }),
  [{ from: 13, to: 16, mode: 'inline', content: 'x', raw: '$x$' }]
);

assert.deepEqual(scanLatexMath('prefix $$a\nb$$ suffix'), []);
assert.deepEqual(scanLatexMath('one $a$ two $$b$$ three'), [
  { from: 4, to: 7, mode: 'inline', content: 'a', raw: '$a$' },
  { from: 12, to: 17, mode: 'display', content: 'b', raw: '$$b$$', fencedDisplay: false }
]);
assert.deepEqual(scanLatexMath('$**bold**$ $this is ordinary prose$'), []);
assert.deepEqual(scanLatexMath(`$${'a'.repeat(121)}$`), []);

for (const body of ['A^{**}', 'n![x]', 'n! [x]', 'ABC=DEF', 'ABC + DEF', 'ABC<DEF',
  "\\text{``hello''}", '\\text{a~~b}', '\\verb+a__b+', '\\verb$path$']) {
  const raw = '$' + body + '$';
  assert.deepEqual(scanLatexMath(raw), [{ from: 0, to: raw.length, mode: 'inline', content: body, raw }], body);
}

const verbBody = '\\verb+$HOME+ \\verb*+{+';
for (const [open, close, mode] of [['$', '$', 'inline'], ['\\(', '\\)', 'inline'],
  ['$$', '$$', 'display'], ['\\[', '\\]', 'display']] as const) {
  const raw = open + verbBody + close;
  assert.deepEqual(scanLatexMath(raw + ' and $z$', { latexDelimiters: true }).map(range => [range.mode, range.raw, range.content]),
    [[mode, raw, verbBody], ['inline', '$z$', 'z']], raw);
}
for (const text of ['$__bold__$', '$~~struck~~$', '$`literal`$', '$![figure](image.png)$',
  '$two words = more text$', '$hello <br> world$', 'Cost $5 [details](https://example.com) or $10.']) {
  assert.deepEqual(scanLatexMath(text), [], text);
}
assert.deepEqual(scanLatexMath('$\\verb+unclosed\nthen $z$ +$').map(range => range.content), ['z']);
assert.deepEqual(
  scanLatexMath('$a xx$code$yy + b$', { excludedRanges: [{ from: 5, to: 11 }] }),
  [{
    from: 0,
    to: 18,
    mode: 'inline',
    content: 'a xx$code$yy + b',
    raw: '$a xx$code$yy + b$'
  }]
);

assert.equal(scanLatexMathAt('$$x$$', 1), null, 'A delimiter cannot start inside a dollar run');
assert.deepEqual(scanLatexMathAt('prefix\n$$\nx\n$$', 7), {
  from: 7,
  to: 14,
  mode: 'display',
  content: 'x',
  raw: '$$\nx\n$$',
  fencedDisplay: true
});
assert.equal(scanLatexMathAt('prefix $$\nx\n$$', 7), null);

const scannerContractCases: ReadonlyArray<Readonly<{
  label: string;
  text: string;
  options?: Parameters<typeof scanLatexMath>[1];
  expected: ReturnType<typeof scanLatexMath>;
}>> = [
  {
    label: 'inline, display, and later prose remain independently bounded',
    text: 'lead $x^2$ middle $$y_1$$ tail',
    expected: [
      { from: 5, to: 10, mode: 'inline', content: 'x^2', raw: '$x^2$' },
      { from: 18, to: 25, mode: 'display', content: 'y_1', raw: '$$y_1$$', fencedDisplay: false }
    ]
  },
  ...[0, 1, 2, 3].map((indent): Readonly<{
    label: string;
    text: string;
    expected: ReturnType<typeof scanLatexMath>;
  }> => {
    const spaces = ' '.repeat(indent);
    const text = `${spaces}$$\n${spaces}x^2\n${spaces}$$`;
    return {
      label: `fenced display math preserves the ${indent}-space source boundary`,
      text,
      expected: [{
        from: indent,
        to: text.length,
        mode: 'display',
        content: 'x^2',
        raw: `$$\n${spaces}x^2\n${spaces}$$`,
        fencedDisplay: true
      }]
    };
  }),
  {
    label: 'currency and ordinary prose do not consume a later formula',
    text: 'Pay $12.50 and save $5 today; use $x^2$ after $hello world$.',
    expected: [{ from: 34, to: 39, mode: 'inline', content: 'x^2', raw: '$x^2$' }]
  },
  {
    label: 'adjacent square and round brackets are valid TeX without commands',
    text: '$[x](y)$',
    expected: [{ from: 0, to: 8, mode: 'inline', content: '[x](y)', raw: '$[x](y)$' }]
  },
  {
    label: 'currency beside a Markdown link does not consume the next formula',
    text: 'Pay $5 [details](https://example.com) then $x$',
    expected: [{ from: 43, to: 46, mode: 'inline', content: 'x', raw: '$x$' }]
  },
  {
    label: 'escaped dollars and an unclosed line do not consume later content',
    text: 'literal \\$not-math\\$ and $unfinished\nthen $z_3$ tail',
    expected: [{ from: 42, to: 47, mode: 'inline', content: 'z_3', raw: '$z_3$' }]
  },
  {
    label: 'code-like ranges are excluded without hiding following math',
    text: '`$code$` then $a+b$',
    options: { excludedRanges: [{ from: 0, to: 8 }] },
    expected: [{ from: 14, to: 19, mode: 'inline', content: 'a+b', raw: '$a+b$' }]
  },
  {
    label: 'brace errors recover at a later independent formula',
    text: '$\\frac{a}{b$ prose then $c^2$ tail',
    expected: [{ from: 24, to: 29, mode: 'inline', content: 'c^2', raw: '$c^2$' }]
  }
];

for (const { label, text, options, expected } of scannerContractCases) {
  assert.deepEqual(scanLatexMath(text, options), expected, label);
  const padding = 'Ordinary prose without a math opener.\n'.repeat(3_000);
  assert.deepEqual(scanLatexMath(padding + text, {
    ...options,
    excludedRanges: options?.excludedRanges?.map(range => ({ from: range.from + padding.length, to: range.to + padding.length }))
  }), expected.map(range => ({ ...range, from: range.from + padding.length, to: range.to + padding.length })),
  label + ' after a large prose prefix');
}


for (const source of ['> $$\n> x^2\n> $$', '> > $$\n> > x^2\n> > $$', '- $$\n  x^2\n  $$', '> - $$\n>   x^2\n>   $$']) {
  const [range] = scanLatexMath(source); assert.equal(range?.content, 'x^2'); assert.equal(range?.fencedDisplay, true);
  assert.equal(source.slice(range.from, range.to), range.raw);
}
assert.deepEqual(scanLatexMath('> $$\nplain text\n> $$'), []);
assert.deepEqual(scanLatexMath('> $$\n> x^2\n$$'), []);
assert.deepEqual(scanLatexMath('> $$\n> \n> $$'), []);
assert.equal(scanLatexMathAt('> $$\n> \n> $$', 2, { includeEmptyDisplay: true })?.content, '');

console.log('Shared LaTeX math scanner checks passed');
