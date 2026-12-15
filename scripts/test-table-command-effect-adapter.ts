import assert from 'node:assert/strict';
import type { TransactionSpec } from '@codemirror/state';
import type { EditorView } from '@codemirror/view';
import {
  createCodeMirrorTableCommandEffectAdapter
} from '../webview/src/editor/internal/codeMirrorTableCommandEffectAdapter';
import type { TableCommandEditorTarget } from '../webview/src/editor/tableCommandAdapter';

const atomicTransactions: TransactionSpec[] = [
  { changes: { from: 0, to: 5, insert: '| A |\n| --- |\n| edited |\n|  |' }, effects: [] },
  { changes: { from: 0, to: 5, insert: '| A |\n| --- |\n| edited again |\n|  |' }, effects: [] }
];
const atomicDispatches: TransactionSpec[] = [];
const replacements: Array<[string, number]> = [];
const restored: string[] = [];
const errors: unknown[] = [];
let atomicBuilds = 0;
let disposed = 0;

const view = {
  state: { doc: { toString: () => '| A |' } },
  dispatch(spec: TransactionSpec) { atomicDispatches.push(spec); }
} as unknown as EditorView;

const target: TableCommandEditorTarget = {
  view,
  tableFrom: 0,
  buildAtomicCommandTransaction(request) {
    atomicBuilds += 1;
    assert.equal(request.command, 'insert-row-below');
    assert.deepEqual(request.target, { tableId: 'table-1', row: 1, column: 0, selection: null });
    return {
      transaction: atomicTransactions[atomicBuilds - 1],
      replacementTableFrom: 0,
      outcome: 'changed',
      restoreInteraction: () => restored.push('changed')
    };
  },
  preserveViewport(run) { run(); }
};

const adapter = createCodeMirrorTableCommandEffectAdapter({
  resolveTarget(tableId) {
    return tableId === 'table-1' ? target : null;
  },
  whileReplacing(tableId, tableFrom, run) {
    replacements.push([tableId, tableFrom]);
    run();
  },
  reportError(error) { errors.push(error); },
  dispose() { disposed += 1; }
});

const atomic = await adapter.execute({
  type: 'executeCommand', commandId: 1, command: 'insert-row-below',
  target: { tableId: 'table-1', row: 1, column: 0, selection: null }
}).completion;
assert.deepEqual(atomic, { type: 'commandCompleted', commandId: 1, outcome: 'changed' });
assert.equal(atomicBuilds, 1);
assert.equal(atomicDispatches.length, 1, 'one atomic effect must dispatch exactly once');
assert.deepEqual(replacements, [['table-1', 0]], 'the dispatch uses the planned replacement anchor, including offset zero');
assert.deepEqual(atomicDispatches[0], { userEvent: 'input.table-command', ...atomicTransactions[0] },
  'the atomic edit retains its plan and enters the shared user-input presentation path');

assert.deepEqual(await adapter.execute({
  type: 'executeCommand', commandId: 3, command: 'delete-row',
  target: { tableId: 'missing', row: 1, column: 0, selection: null }
}).completion, { type: 'commandCompleted', commandId: 3, outcome: 'no-op' });

await adapter.execute({
  type: 'restoreInteraction', commandId: 1,
  target: { tableId: 'table-1', row: 1, column: 0, selection: null }, outcome: 'changed'
}).completion;
assert.deepEqual(restored, ['changed']);

await adapter.execute({
  type: 'executeCommand', commandId: 6, command: 'insert-row-below',
  target: { tableId: 'table-1', row: 1, column: 0, selection: null }
}).completion;
assert.equal(atomicDispatches.length, 2, 'each atomic effect must add exactly one dispatch');
assert.deepEqual(atomicDispatches[1], { userEvent: 'input.table-command', ...atomicTransactions[1] },
  'each dispatch preserves its plan effects and classifies the user command');
adapter.externalDocumentPresented();
await adapter.execute({
  type: 'restoreInteraction', commandId: 6,
  target: { tableId: 'table-1', row: 1, column: 0, selection: null }, outcome: 'changed'
}).completion;
assert.deepEqual(restored, ['changed'], 'document invalidation must clear stale interaction restore');

const failing = createCodeMirrorTableCommandEffectAdapter({
  resolveTarget() {
    return { ...target, buildAtomicCommandTransaction() { throw new Error('expected failure'); } };
  },
  whileReplacing() { assert.fail('a failed plan must not transfer ownership'); },
  reportError(error) { errors.push(error); },
  dispose() { disposed += 1; }
});
assert.deepEqual(await failing.execute({
  type: 'executeCommand', commandId: 4, command: 'delete-column',
  target: { tableId: 'table-1', row: 1, column: 0, selection: null }
}).completion, { type: 'commandFailed', commandId: 4 });
assert.equal(errors.length, 1);

adapter.dispose();
adapter.dispose();
assert.equal(disposed, 1);
assert.equal(await adapter.execute({
  type: 'executeCommand', commandId: 5, command: 'align-right',
  target: { tableId: 'table-1', row: 1, column: 0, selection: null }
}).completion, null);
assert.equal(atomicDispatches.length, 2);

console.log('table command effect adapter contracts passed');
