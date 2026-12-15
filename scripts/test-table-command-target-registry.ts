import assert from 'node:assert/strict';
import type { TableCommandEditorTarget } from '../webview/src/editor/tableCommandAdapter';
import { createTableCommandTargetRegistry } from '../webview/src/editor/tableCommandTargetRegistry';

const registry = createTableCommandTargetRegistry();
const view = {} as TableCommandEditorTarget['view'];
const target = (tableFrom?: number, owner = view) => ({ view: owner, tableFrom }) as TableCommandEditorTarget;
const original = target(10);
const neighbor = target(40);
const first = registry.register(original);
const second = registry.register(neighbor);
assert.notEqual(first.id, second.id);
assert.equal(registry.resolve(first.id), original);
assert.equal(registry.resolve(second.id), neighbor);

const replacement = target(11);
const otherView = {} as typeof view;
const [next, foreign, unrelated, duplicate] = registry.whileReplacing(first.id, 11, () => {
  const foreign = registry.register(target(11, otherView));
  const unrelated = registry.register(target(10));
  const next = registry.register(replacement);
  first.dispose();
  const duplicate = registry.register(target(11));
  return [next, foreign, unrelated, duplicate];
});
assert.equal(next.id, first.id, 'the table confirmed by the command keeps its id through a rebuild');
assert.notEqual(foreign.id, first.id, 'an equal position in another view may not claim the command');
assert.notEqual(unrelated.id, first.id, 'another table built in the same update may not claim the command');
assert.notEqual(duplicate.id, first.id, 'a replacement may claim the command id only once');
assert.equal(registry.resolve(first.id), replacement, 'old disposal may not clear the active replacement');

next.dispose();
const samePosition = registry.register(target(11));
assert.equal(registry.resolve(first.id), null);
assert.notEqual(samePosition.id, first.id, 'a new table at a retired location needs its own id');

assert.throws(() => registry.whileReplacing(second.id, 40, () => { throw new Error('dispatch failed'); }), /dispatch failed/);
assert.notEqual(registry.register(target(40)).id, second.id, 'a failed dispatch must release its handoff');
const transient = registry.register(target());
const nextTransient = registry.register(target());
assert.notEqual(transient.id, nextTransient.id, 'Source requests have independent ids');

registry.dispose();
assert.equal(registry.resolve(second.id), null);
assert.equal(registry.register(target(0)).id, '');
for (const registration of [second, foreign, unrelated, duplicate, samePosition, transient, nextTransient]) registration.dispose();

console.log('table command target registry checks passed');
