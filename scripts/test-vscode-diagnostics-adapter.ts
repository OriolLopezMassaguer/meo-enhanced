import assert from 'node:assert/strict';
import { mock } from 'bun:test';
import { createDocumentOffsetMapper, createNormalizedOffsetMapper, normalizeDocumentText } from '../src/foundation/documentText';

const documentUri = { toString: () => 'file:///notes.md' };
const diagnostics = [{
  range: { start: 0, end: 5 },
  severity: 0,
  message: 'Compiler error',
  source: 'TypeScript',
  code: { value: 2322 }
}];

mock.module('vscode', () => ({
  languages: {
    getDiagnostics: (uri: unknown) => {
      assert.equal(uri, documentUri);
      return diagnostics;
    }
  }
}));

const { createVscodeDiagnosticsAdapter } = await import('../src/host/vscodeDiagnosticsAdapter');
const document = {
  uri: documentUri,
  getText: () => 'error\r\nnext',
  offsetAt: (position: number) => position
};

assert.deepEqual(createVscodeDiagnosticsAdapter(document as never).read(), [{
  from: 0,
  to: 5,
  severity: 0,
  message: 'Compiler error',
  source: 'TypeScript',
  code: '2322'
}], 'VS Code/compiler diagnostics must remain serialized without creating MEO diagnostics');

diagnostics.push({ ...diagnostics[0], source: 'markdownlint' });
const adapter = createVscodeDiagnosticsAdapter(document as never);
assert.deepEqual(adapter.read(true).map(item => item.source), ['TypeScript']);
assert.deepEqual(adapter.read(false).map(item => item.source), ['TypeScript', 'markdownlint']);
diagnostics.shift();
assert.deepEqual(createVscodeDiagnosticsAdapter({ ...document,
  getText() { throw Error('Suppressed findings must not materialize the full document'); }
} as never).read(true), []);

for (const raw of ['', 'a\r\nb\rc\n', '\r\n\r\n', '😀\r\n文\r\n']) {
  const toLogical = createNormalizedOffsetMapper(raw);
  const toPhysical = createDocumentOffsetMapper(raw);
  for (let offset = raw.length; offset >= 0; offset--) {
    assert.equal(toLogical(offset), normalizeDocumentText(raw.slice(0, offset)).length);
  }
  for (let offset = 0; offset <= normalizeDocumentText(raw).length; offset++) {
    assert.equal(toLogical(toPhysical(offset)), offset);
  }
  assert.equal(toLogical(-1), 0);
  assert.equal(toLogical(raw.length + 1), normalizeDocumentText(raw).length);
}

for (const line of ['中文😀a\n', '中文😀a\r\n', 'a\r\nb\rc\n']) {
  for (const count of [4, 160_000]) {
    const text = line.repeat(count);
    const offsets = Array.from({ length: 100 }, (_, i) => (count - 1 - i % count) * line.length);
    diagnostics.splice(0, diagnostics.length, ...offsets.map(start => ({
      range: { start, end: start + 1 }, message: 'mapped', severity: 1, source: 'test', code: { value: 1 }
    })));
    const original = String.prototype.charCodeAt;
    let reads = 0, mapped;
    try {
      String.prototype.charCodeAt = function(index) {
        if (String(this) === text && ++reads > text.length * 2 + 100) {
          throw new Error('Diagnostics must not rescan the document per endpoint');
        }
        return original.call(this, index);
      };
      mapped = createVscodeDiagnosticsAdapter({ ...document, getText: () => text } as never).read();
    } finally { String.prototype.charCodeAt = original; }
    const logicalWidth = line.replaceAll('\r\n', '\n').length;
    assert.deepEqual(mapped.map(d => [d.from, d.to]), offsets.map(offset => {
      const from = offset / line.length * logicalWidth;
      return [from, from + 1];
    }));
  }
}
console.log('VS Code diagnostics adapter checks passed');
