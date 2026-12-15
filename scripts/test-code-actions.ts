import assert from 'node:assert/strict';
import { mock } from 'bun:test';
import { decodeEditorServiceRequest, decodeEditorServiceResponse } from '../src/protocol/editorServices';

// A CRLF document whose misspelled word sits after a line break, as cSpell reports it.
let text = '# Title\r\nteh word\r\n';
let version = 1;
const uri = { toString: () => 'file:///notes.md' };
const executed: unknown[][] = [];
const applied: unknown[] = [];
const warnings: string[] = [];
let providerCalls: unknown[][] = [];
let providerResult: unknown[] = [];

class Range { constructor(readonly start: number, readonly end: number) {} }
const document = {
  uri,
  get version() { return version; },
  getText: (range?: Range) => range ? text.slice(range.start, range.end) : text,
  positionAt: (offset: number) => offset
};

mock.module('vscode', () => ({
  Range,
  CodeActionKind: { QuickFix: { value: 'quickfix' } },
  workspace: { get textDocuments() { return [document]; }, applyEdit: async (edit: unknown) => { applied.push(edit); return true; } },
  window: { showWarningMessage: async (message: string) => { warnings.push(message); } },
  commands: {
    executeCommand: async (command: string, ...args: unknown[]) => {
      if (command === 'vscode.executeCodeActionProvider') { providerCalls.push(args); return providerResult; }
      executed.push([command, ...args]);
    }
  }
}));

const { applyCodeAction, codeActionCandidates, normalizedOffsetToDocumentOffset } = await import('../src/host/codeActions');

assert.equal(normalizedOffsetToDocumentOffset(text, 0), 0);
assert.equal(normalizedOffsetToDocumentOffset(text, 8), 9, 'CRLF counts as one webview character');
assert.equal(normalizedOffsetToDocumentOffset(text, 11), 12);
assert.equal(normalizedOffsetToDocumentOffset(text, 999), text.length);

providerResult = [
  { title: 'Replace with: the', isPreferred: true, command: { command: 'cSpell.editText', arguments: ['file:///notes.md', 1, []] } },
  { title: 'Disabled', disabled: { reason: 'no' }, edit: {} },
  { title: 'Add to dictionary', command: 'cSpell.addWordToUserDictionary', arguments: ['teh'] },
  { title: 'Edit fix', edit: { kind: 'workspace-edit' } }
];
const offered = await codeActionCandidates(uri as never, 8, 11, 'teh');
assert.deepEqual(providerCalls[0].slice(1), [new Range(9, 12), 'quickfix', 30]);
assert.deepEqual(offered.map(action => [action.title, action.preferred ?? false]), [
  ['Replace with: the', true], ['Add to dictionary', false], ['Edit fix', false]
], 'disabled actions are not offered');
assert.ok(decodeEditorServiceResponse({ type: 'editorServiceResult', requestId: 'x', result: { ok: true, value: { codeActions: offered } } }));

await applyCodeAction(uri as never, offered[0].id);
assert.deepEqual(executed.at(-1), ['cSpell.editText', 'file:///notes.md', 1, []]);
await assert.rejects(applyCodeAction(uri as never, offered[1].id), /no longer available/, 'a list is consumed by its first fix');
assert.equal(warnings.length, 1);

const again = await codeActionCandidates(uri as never, 8, 11, 'teh');
await applyCodeAction(uri as never, again[1].id);
assert.deepEqual(executed.at(-1), ['cSpell.addWordToUserDictionary', 'teh'], 'legacy Command results run as commands');
const edits = await codeActionCandidates(uri as never, 8, 11, 'teh');
await applyCodeAction(uri as never, edits[2].id);
assert.deepEqual(applied.at(-1), { kind: 'workspace-edit' });

const stale = await codeActionCandidates(uri as never, 8, 11, 'teh');
version++;
await assert.rejects(applyCodeAction(uri as never, stale[0].id), /Document changed/);

providerCalls = [];
assert.deepEqual(await codeActionCandidates(uri as never, 8, 11, 'tea'), [], 'a webview ahead of the TextDocument gets no fixes');
assert.equal(providerCalls.length, 0);

const request = (change: object) => ({ type: 'editorService', requestId: 'r', ...change });
assert.ok(decodeEditorServiceRequest(request({ action: 'codeActions', from: 8, to: 11, text: 'teh' })));
assert.equal(decodeEditorServiceRequest(request({ action: 'codeActions', from: 8, to: 11, text: 'te' })), null, 'text must span the range');
assert.equal(decodeEditorServiceRequest(request({ action: 'codeActions', from: 11, to: 8, text: '' })), null);
assert.equal(decodeEditorServiceRequest(request({ action: 'codeActions', from: 1.5, to: 2, text: '' })), null);
assert.ok(decodeEditorServiceRequest(request({ action: 'applyCodeAction', id: 'qf-1' })));
assert.equal(decodeEditorServiceRequest(request({ action: 'applyCodeAction', id: '' })), null);
assert.equal(decodeEditorServiceResponse({ type: 'editorServiceResult', requestId: 'x', result: { ok: true, value: { codeActions: [{ id: 'a', title: '' }] } } }), null);
assert.equal(decodeEditorServiceResponse({ type: 'editorServiceResult', requestId: 'x', result: { ok: true, value: { codeActions: [{ id: 'a', title: 't', preferred: 'yes' }] } } }), null);

console.log('Code action quick-fix checks passed');
