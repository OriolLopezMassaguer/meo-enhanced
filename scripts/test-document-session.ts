import assert from 'node:assert/strict';
import { ChangeSet, Text } from '@codemirror/state';
import { documentEdit, documentSnapshotFromString } from '../webview/src/adapters/documentSnapshot';
import { markdownText } from '../webview/src/adapters/markdownText';
import { repeatedTextRun } from '../src/foundation/repeatedText';
import {
  createDocumentSession,
  transitionDocumentSession
} from '../src/domain/documentSession';
import { readDocumentText, type DocumentTextChange } from '../src/foundation/documentSnapshot';

{
  const section = '## Section\n' + 'abc 📚\n'.repeat(8192);
  const source = 'intro\n' + section.repeat(80) + 'end';
  const run = repeatedTextRun(source)!;
  assert.ok(run.count > 2);
  const doc = markdownText(source);
  assert.ok(doc.eq(Text.of(source.split('\n'))));
  const at = run.start + run.period * 2;
  const changed = doc.replace(at - 1, at + 1, Text.of(['new', 'line']));
  assert.equal(changed.toString(), source.slice(0, at - 1) + 'new\nline' + source.slice(at + 1));
  assert.equal(doc.toString(), source);
}

function createTransactionEdit(base: string, changes: readonly DocumentTextChange[]) {
  const before = Text.of([base]);
  const transaction = ChangeSet.of(changes, before.length);
  return documentEdit(transaction, before, transaction.apply(before));
}

function assertMultiRangeRebase(input: {
  readonly label: string;
  readonly base: string;
  readonly host: string;
  readonly changes: readonly DocumentTextChange[];
  readonly expected: string;
}): void {
  const edit = createTransactionEdit(input.base, input.changes);
  for (const [representation, baseText, hostText] of [
    ['string', input.base, input.host],
    ['snapshot', documentSnapshotFromString(input.base), documentSnapshotFromString(input.host)]
  ] as const) {
    const createState = () => createDocumentSession({
      documentId: `file:///multi-range-${input.label}-${representation}.md`,
      revision: { number: 1, text: baseText },
      savedRevision: { revisionNumber: 1, text: baseText }
    });

    const hostFirstRevision = transitionDocumentSession(createState(), {
      type: 'revisionReceived',
      revision: { number: 2, text: hostText }
    });
    const hostFirst = transitionDocumentSession(hostFirstRevision.state, {
      type: 'draftChanged', text: edit.after, edit
    });
    assert.equal(readDocumentText(hostFirst.state.draft?.text ?? ''), input.expected,
      `${input.label}: Host-first ${representation} replays every local range`);
    assert.equal(hostFirst.state.draft?.baseRevision, 2);
    assert.equal(hostFirst.state.draft?.conflictBaseText, undefined);
    assert.deepEqual(hostFirst.effects.map(effect => effect.type), ['persistDraft', 'presentText']);

    const localFirstDraft = transitionDocumentSession(createState(), {
      type: 'draftChanged', text: edit.after, edit
    });
    const localFirst = transitionDocumentSession(localFirstDraft.state, {
      type: 'revisionReceived',
      revision: { number: 2, text: hostText }
    });
    assert.equal(readDocumentText(localFirst.state.draft?.text ?? ''), input.expected,
      `${input.label}: local-first ${representation} replays every local range`);
    assert.equal(readDocumentText(localFirst.state.pendingChange?.text ?? ''), input.expected);
    assert.equal(localFirst.state.draft?.baseRevision, 2);
    assert.equal(localFirst.state.draft?.conflictBaseText, undefined);
    assert.deepEqual(localFirst.effects.map(effect => effect.type), [
      'persistDraft', 'presentText', 'submitChange'
    ]);
  }
}

// Rebased multi-range transactions must remain a real edit lineage. A second
// Host revision and a following local transaction both operate on that lineage,
// rather than falling back to a one-span draft comparison.
for (const [representation, initialText, hostV2, hostV3] of [
  ['string', 'abcdef', 'abCdef', 'abCDef'],
  ['snapshot', documentSnapshotFromString('abcdef'), documentSnapshotFromString('abCdef'), documentSnapshotFromString('abCDef')]
] as const) {
  const local = createTransactionEdit('abcdef', [
    { from: 0, to: 1, insert: 'X' },
    { from: 5, to: 6, insert: 'Y' }
  ]);
  const createState = () => createDocumentSession({
    documentId: `file:///lineage-${representation}.md`,
    revision: { number: 1, text: initialText },
    savedRevision: { revisionNumber: 1, text: initialText }
  });

  let localThenHost = transitionDocumentSession(createState(), {
    type: 'draftChanged', text: local.after, edit: local
  });
  localThenHost = transitionDocumentSession(localThenHost.state, {
    type: 'revisionReceived', revision: { number: 2, text: hostV2 }
  });
  assert.equal(readDocumentText(localThenHost.state.draft?.text ?? ''), 'XbCdeY');
  assert.equal(readDocumentText(localThenHost.state.draft?.edit?.before ?? ''), 'abCdef');
  assert.equal(readDocumentText(localThenHost.state.draft?.edit?.after ?? ''), 'XbCdeY');
  const afterSecondHost = transitionDocumentSession(localThenHost.state, {
    type: 'revisionReceived', revision: { number: 3, text: hostV3 }
  });
  assert.equal(readDocumentText(afterSecondHost.state.draft?.text ?? ''), 'XbCDeY',
    `local -> Host v2 -> Host v3 keeps multi-range lineage for ${representation}`);
  assert.equal(afterSecondHost.state.draft?.conflictBaseText, undefined);

  const hostFirst = transitionDocumentSession(createState(), {
    type: 'revisionReceived', revision: { number: 2, text: hostV2 }
  });
  const hostThenLocal = transitionDocumentSession(hostFirst.state, {
    type: 'draftChanged', text: local.after, edit: local
  });
  const hostLocalHost = transitionDocumentSession(hostThenLocal.state, {
    type: 'revisionReceived', revision: { number: 3, text: hostV3 }
  });
  assert.equal(readDocumentText(hostLocalHost.state.draft?.text ?? ''), 'XbCDeY',
    `Host v2 -> local -> Host v3 keeps multi-range lineage for ${representation}`);

  const followUp = createTransactionEdit('XbCdeY', [{ from: 4, to: 5, insert: 'E' }]);
  const localFollowUp = transitionDocumentSession(localThenHost.state, {
    type: 'draftChanged', text: followUp.after, edit: followUp
  });
  const localHostLocalHost = transitionDocumentSession(localFollowUp.state, {
    type: 'revisionReceived', revision: { number: 3, text: hostV3 }
  });
  assert.equal(readDocumentText(localHostLocalHost.state.draft?.text ?? ''), 'XbCDEY',
    `local -> Host v2 -> local -> Host v3 composes rebased lineage for ${representation}`);
}

// A Host revision equal to the current draft is acceptance, not a request to
// resubmit. This does not match a later draft and therefore cannot clear it.
{
  const local = createTransactionEdit('abcdef', [{ from: 0, to: 1, insert: 'X' }]);
  const drafted = transitionDocumentSession(createDocumentSession({
    documentId: 'file:///accepted-local-draft.md',
    revision: { number: 1, text: 'abcdef' },
    savedRevision: { revisionNumber: 1, text: 'abcdef' }
  }), { type: 'draftChanged', text: local.after, edit: local });
  const accepted = transitionDocumentSession(drafted.state, {
    type: 'revisionReceived', revision: { number: 2, text: local.after }
  });
  assert.equal(accepted.state.draft, null);
  assert.equal(accepted.state.pendingChange, null);
  assert.deepEqual(accepted.effects, [{ type: 'persistDraft', draft: null }]);

  const later = transitionDocumentSession(drafted.state, {
    type: 'draftChanged', text: 'Xbcdef!'
  });
  const olderAck = transitionDocumentSession(later.state, {
    type: 'revisionReceived', revision: { number: 2, text: local.after }
  });
  assert.equal(readDocumentText(olderAck.state.draft?.text ?? ''), 'Xbcdef!');
  assert.notEqual(olderAck.state.draft, null);
}

// Pending acknowledgement is narrower than a later local draft. In particular,
// an awaiting save must keep and rebase the later lineage instead of treating
// the acknowledged older text as the current draft.
{
  const first = createTransactionEdit('abcdef', [{ from: 0, to: 1, insert: 'X' }]);
  const second = createTransactionEdit('Xbcdef', [{ from: 6, to: 6, insert: '!' }]);
  const initialLineage = createDocumentSession({
    documentId: 'file:///pending-lineage.md',
    revision: { number: 1, text: 'abcdef' },
    savedRevision: { revisionNumber: 1, text: 'abcdef' }
  });
  const firstDraft = transitionDocumentSession(initialLineage, {
    type: 'draftChanged', text: first.after, edit: first
  });
  const submitted = transitionDocumentSession(firstDraft.state, { type: 'submitDraft' });
  const laterDraft = transitionDocumentSession(submitted.state, {
    type: 'draftChanged', text: second.after, edit: second
  });
  const awaitingSave = transitionDocumentSession(laterDraft.state, { type: 'saveRequested' });
  const olderAcknowledged = transitionDocumentSession(awaitingSave.state, {
    type: 'revisionReceived', revision: { number: 2, text: first.after }
  });
  assert.equal(readDocumentText(olderAcknowledged.state.draft?.text ?? ''), 'Xbcdef!');
  assert.equal(readDocumentText(olderAcknowledged.state.draft?.edit?.before ?? ''), 'Xbcdef');
  assert.equal(readDocumentText(olderAcknowledged.state.draft?.edit?.after ?? ''), 'Xbcdef!');
  assert.equal(readDocumentText(olderAcknowledged.state.pendingChange?.text ?? ''), 'Xbcdef!');
  assert.equal(olderAcknowledged.state.savePhase, 'awaiting-change');
  assert.deepEqual(olderAcknowledged.effects.map(effect => effect.type), ['persistDraft', 'submitChange']);

  const acceptedWhileAwaiting = transitionDocumentSession(firstDraft.state, { type: 'submitDraft' });
  const saving = transitionDocumentSession(acceptedWhileAwaiting.state, { type: 'saveRequested' });
  const accepted = transitionDocumentSession(saving.state, {
    type: 'revisionReceived', revision: { number: 2, text: first.after }
  });
  assert.equal(accepted.state.draft, null);
  assert.equal(accepted.state.pendingChange, null);
  assert.equal(accepted.state.savePhase, 'saving');
  assert.deepEqual(accepted.effects.map(effect => effect.type), ['persistDraft', 'saveRevision']);
}

const initial = createDocumentSession({
  documentId: 'file:///notes.md',
  revision: { number: 3, text: 'accepted' },
  savedRevision: { revisionNumber: 2, text: 'saved' }
});
const unassociatedSavedRevision = createDocumentSession({
  documentId: 'file:///dirty.md',
  revision: { number: 3, text: 'dirty' },
  savedRevision: { revisionNumber: null, text: 'saved disk' }
});
assert.deepEqual(unassociatedSavedRevision.savedRevision, {
  revisionNumber: null,
  text: 'saved disk'
});
const drafted = transitionDocumentSession(initial, { type: 'draftChanged', text: 'draft' });
assert.deepEqual(drafted.state.draft, { baseRevision: 3, text: 'draft' });
assert.deepEqual(drafted.effects, [
  { type: 'persistDraft', draft: { baseRevision: 3, text: 'draft' } }
]);

const submitted = transitionDocumentSession(drafted.state, { type: 'submitDraft' });
assert.deepEqual(submitted.state.pendingChange, { baseRevision: 3, text: 'draft' });
assert.deepEqual(submitted.effects, [
  { type: 'submitChange', change: { baseRevision: 3, text: 'draft' } }
]);
const duplicateSubmission = transitionDocumentSession(submitted.state, { type: 'submitDraft' });
assert.equal(duplicateSubmission.state, submitted.state);
assert.deepEqual(duplicateSubmission.effects, []);

const unchangedDraft = transitionDocumentSession(initial, { type: 'draftChanged', text: 'accepted' });
assert.equal(unchangedDraft.state.draft, null);
assert.deepEqual(unchangedDraft.effects, []);

const editedAgain = transitionDocumentSession(submitted.state, { type: 'draftChanged', text: 'newer draft' });
const accepted = transitionDocumentSession(editedAgain.state, {
  type: 'revisionReceived',
  revision: { number: 4, text: 'draft' }
});
assert.deepEqual(accepted.state.revision, { number: 4, text: 'draft' });
assert.deepEqual(accepted.state.draft, { baseRevision: 4, text: 'newer draft' });
assert.deepEqual(accepted.state.pendingChange, { baseRevision: 4, text: 'newer draft' });
assert.deepEqual(accepted.effects, [
  { type: 'persistDraft', draft: { baseRevision: 4, text: 'newer draft' } },
  { type: 'submitChange', change: { baseRevision: 4, text: 'newer draft' } }
]);

const latestAccepted = transitionDocumentSession(accepted.state, {
  type: 'revisionReceived',
  revision: { number: 5, text: 'newer draft' }
});
assert.equal(latestAccepted.state.draft, null);
assert.equal(latestAccepted.state.pendingChange, null);
assert.deepEqual(latestAccepted.effects, [{ type: 'persistDraft', draft: null }]);

const duplicateAcceptance = transitionDocumentSession(latestAccepted.state, {
  type: 'revisionReceived',
  revision: { number: 5, text: 'newer draft' }
});
assert.equal(duplicateAcceptance.state, latestAccepted.state);
assert.deepEqual(duplicateAcceptance.effects, []);

const externalWithoutDraft = transitionDocumentSession(initial, {
  type: 'revisionReceived',
  revision: { number: 4, text: 'remote' }
});
assert.deepEqual(externalWithoutDraft.state.revision, { number: 4, text: 'remote' });
assert.deepEqual(externalWithoutDraft.effects, [
  { type: 'presentText', text: 'remote', source: 'revision' }
]);

const rebaseBase = createDocumentSession({
  documentId: 'file:///rebase.md',
  revision: { number: 1, text: 'one\ntwo' },
  savedRevision: { revisionNumber: 1, text: 'one\ntwo' }
});
const disjointDraft = transitionDocumentSession(rebaseBase, {
  type: 'draftChanged',
  text: 'one\ntwo\nlocal'
});
const disjointExternal = transitionDocumentSession(disjointDraft.state, {
  type: 'revisionReceived',
  revision: { number: 2, text: 'remote\none\ntwo' }
});
const rebasedDraft = { baseRevision: 2, text: 'remote\none\ntwo\nlocal' };
assert.deepEqual(disjointExternal.state.revision, { number: 2, text: 'remote\none\ntwo' });
assert.deepEqual(disjointExternal.state.draft, rebasedDraft);
assert.deepEqual(disjointExternal.state.pendingChange, rebasedDraft);
assert.deepEqual(disjointExternal.effects, [
  { type: 'persistDraft', draft: rebasedDraft },
  { type: 'presentText', text: rebasedDraft.text, source: 'rebased-draft' },
  { type: 'submitChange', change: rebasedDraft }
]);

const overlappingDraft = transitionDocumentSession(rebaseBase, {
  type: 'draftChanged',
  text: 'one\nlocal'
});
const overlappingExternal = transitionDocumentSession(overlappingDraft.state, {
  type: 'revisionReceived',
  revision: { number: 2, text: 'one\nremote' }
});
assert.equal(overlappingExternal.state.documentId, overlappingDraft.state.documentId);
assert.deepEqual(overlappingExternal.state.revision, overlappingDraft.state.revision);
const conflictingDraft = { ...overlappingDraft.state.draft!, conflictBaseText: rebaseBase.revision.text };
assert.deepEqual(overlappingExternal.state.draft, conflictingDraft);
assert.equal(overlappingDraft.state.draft?.conflictBaseText, undefined, 'conflict metadata must not mutate the previous state');
assert.equal(overlappingExternal.state.pendingChange, overlappingDraft.state.pendingChange);
assert.equal(overlappingExternal.state.savedRevision, overlappingDraft.state.savedRevision);
assert.equal(overlappingExternal.state.savePhase, overlappingDraft.state.savePhase);
assert.equal(overlappingExternal.state.savingRevision, overlappingDraft.state.savingRevision);
assert.deepEqual(overlappingExternal.effects, [{ type: 'persistDraft', draft: conflictingDraft }, { type: 'reportExternalConflict' }]);
const duplicateOverlappingExternal = transitionDocumentSession(overlappingExternal.state, {
  type: 'revisionReceived',
  revision: { number: 2, text: 'one\nremote' }
});
assert.equal(duplicateOverlappingExternal.state, overlappingExternal.state);
assert.deepEqual(duplicateOverlappingExternal.effects, []);

const newerOverlappingExternal = transitionDocumentSession(overlappingExternal.state, {
  type: 'revisionReceived',
  revision: { number: 3, text: 'one\nnewer remote' }
});
assert.deepEqual(newerOverlappingExternal.state.lastRejectedExternalRevision, {
  number: 3,
  text: 'one\nnewer remote'
});
assert.deepEqual(newerOverlappingExternal.effects, [{ type: 'persistDraft', draft: conflictingDraft }, { type: 'reportExternalConflict' }]);
const olderRejectedExternal = transitionDocumentSession(newerOverlappingExternal.state, {
  type: 'revisionReceived',
  revision: { number: 2, text: 'one\nremote' }
});
assert.equal(olderRejectedExternal.state, newerOverlappingExternal.state);
assert.deepEqual(olderRejectedExternal.effects, []);

const conflictDraftCleared = transitionDocumentSession(overlappingExternal.state, {
  type: 'draftChanged',
  text: 'one\ntwo'
});
assert.equal(conflictDraftCleared.state.lastRejectedExternalRevision, null);
const acceptedAfterConflict = transitionDocumentSession(conflictDraftCleared.state, {
  type: 'revisionReceived',
  revision: { number: 2, text: 'one\nremote' }
});
assert.deepEqual(acceptedAfterConflict.effects, [
  { type: 'presentText', text: 'one\nremote', source: 'revision' }
]);
assert.equal(acceptedAfterConflict.state.lastRejectedExternalRevision, null);

const disjointDraftAfterConflict = transitionDocumentSession(overlappingExternal.state, {
  type: 'draftChanged',
  text: 'one\ntwo\nlocal'
});
const rebasedAfterConflict = transitionDocumentSession(disjointDraftAfterConflict.state, {
  type: 'revisionReceived',
  revision: { number: 3, text: 'remote\none\ntwo' }
});
assert.equal(rebasedAfterConflict.state.lastRejectedExternalRevision, null);
assert.deepEqual(rebasedAfterConflict.effects, [
  {
    type: 'persistDraft',
    draft: { baseRevision: 3, text: 'remote\none\ntwo\nlocal' }
  },
  {
    type: 'presentText',
    text: 'remote\none\ntwo\nlocal',
    source: 'rebased-draft'
  },
  {
    type: 'submitChange',
    change: { baseRevision: 3, text: 'remote\none\ntwo\nlocal' }
  }
]);

const staleRevision = transitionDocumentSession(externalWithoutDraft.state, {
  type: 'revisionReceived',
  revision: { number: 3, text: 'stale' }
});
assert.equal(staleRevision.state, externalWithoutDraft.state);
assert.deepEqual(staleRevision.effects, []);

const contradictoryRevision = transitionDocumentSession(externalWithoutDraft.state, {
  type: 'revisionReceived',
  revision: { number: 4, text: 'contradiction' }
});
assert.equal(contradictoryRevision.state, externalWithoutDraft.state);
assert.deepEqual(contradictoryRevision.effects, [{ type: 'requestResync' }]);

const contradictoryDiscard = transitionDocumentSession(externalWithoutDraft.state, {
  type: 'reloadedFromDisk',
  revision: { number: 4, text: 'contradictory discard' }
});
assert.equal(contradictoryDiscard.state, externalWithoutDraft.state);
assert.deepEqual(contradictoryDiscard.effects, [{ type: 'requestResync' }]);

const saveQueued = transitionDocumentSession(submitted.state, { type: 'saveRequested' });
assert.equal(saveQueued.state.savePhase, 'awaiting-change');
assert.deepEqual(saveQueued.effects, []);
const saveReady = transitionDocumentSession(saveQueued.state, {
  type: 'revisionReceived',
  revision: { number: 4, text: 'draft' }
});
assert.equal(saveReady.state.savePhase, 'saving');
assert.deepEqual(saveReady.effects, [
  { type: 'persistDraft', draft: null },
  { type: 'saveRevision', revision: { number: 4, text: 'draft' } }
]);
const saveCompleted = transitionDocumentSession(saveReady.state, {
  type: 'saveCompleted',
  revision: { number: 4, text: 'draft' }
});
assert.equal(saveCompleted.state.savePhase, 'idle');
assert.deepEqual(saveCompleted.state.savedRevision, { revisionNumber: 4, text: 'draft' });
assert.deepEqual(saveCompleted.effects, []);

const immediateSave = transitionDocumentSession(initial, { type: 'saveRequested' });
assert.equal(immediateSave.state.savePhase, 'saving');
assert.deepEqual(immediateSave.effects, [
  { type: 'saveRevision', revision: { number: 3, text: 'accepted' } }
]);
const duplicateSaveRequest = transitionDocumentSession(immediateSave.state, { type: 'saveRequested' });
assert.equal(duplicateSaveRequest.state, immediateSave.state);
assert.deepEqual(duplicateSaveRequest.effects, []);
const unrelatedSaveCompletion = transitionDocumentSession(immediateSave.state, {
  type: 'saveCompleted',
  revision: { number: 4, text: 'unaccepted' }
});
assert.equal(unrelatedSaveCompletion.state, immediateSave.state);
assert.deepEqual(unrelatedSaveCompletion.effects, []);
const unrelatedSaveFailure = transitionDocumentSession(immediateSave.state, {
  type: 'saveFailed',
  revision: { number: 4, text: 'unaccepted' }
});
assert.equal(unrelatedSaveFailure.state, immediateSave.state);
const saveFailed = transitionDocumentSession(immediateSave.state, {
  type: 'saveFailed',
  revision: { number: 3, text: 'accepted' }
});
assert.equal(saveFailed.state.savePhase, 'idle');
assert.deepEqual(saveFailed.state.savedRevision, initial.savedRevision);

const saveAfterConflict = transitionDocumentSession(saveQueued.state, {
  type: 'revisionReceived',
  revision: { number: 4, text: 'external wins' }
});
assert.equal(saveAfterConflict.state.documentId, saveQueued.state.documentId);
assert.equal(saveAfterConflict.state.revision, saveQueued.state.revision);
const queuedConflictingDraft = { ...saveQueued.state.draft!, conflictBaseText: saveQueued.state.revision.text };
assert.deepEqual(saveAfterConflict.state.draft, queuedConflictingDraft);
assert.equal(saveAfterConflict.state.pendingChange, saveQueued.state.pendingChange);
assert.equal(saveAfterConflict.state.savedRevision, saveQueued.state.savedRevision);
assert.equal(saveAfterConflict.state.savePhase, saveQueued.state.savePhase);
assert.equal(saveAfterConflict.state.savingRevision, saveQueued.state.savingRevision);
assert.deepEqual(saveAfterConflict.effects, [{ type: 'persistDraft', draft: queuedConflictingDraft }, { type: 'reportExternalConflict' }]);
const acceptedPendingAfterConflict = transitionDocumentSession(saveAfterConflict.state, {
  type: 'revisionReceived',
  revision: { number: 5, text: 'draft' }
});
assert.equal(acceptedPendingAfterConflict.state.lastRejectedExternalRevision, null);
assert.deepEqual(acceptedPendingAfterConflict.effects, [
  { type: 'persistDraft', draft: null },
  { type: 'saveRevision', revision: { number: 5, text: 'draft' } }
]);

const discarded = transitionDocumentSession(editedAgain.state, {
  type: 'reloadedFromDisk',
  revision: { number: 4, text: 'saved disk' }
});
assert.deepEqual(discarded.state.revision, { number: 4, text: 'saved disk' });
assert.deepEqual(discarded.state.savedRevision, { revisionNumber: 4, text: 'saved disk' });
assert.equal(discarded.state.draft, null);
assert.equal(discarded.state.pendingChange, null);
assert.equal(discarded.state.savePhase, 'idle');
assert.deepEqual(discarded.effects, [
  {
    type: 'presentText',
    text: 'saved disk',
    source: 'disk-reload',
    onPresented: 'discard-draft-recovery'
  }
]);

const reloadedAfterConflict = transitionDocumentSession(overlappingExternal.state, {
  type: 'reloadedFromDisk',
  revision: { number: 2, text: 'latest disk' }
});
assert.equal(reloadedAfterConflict.state.lastRejectedExternalRevision, null);
const acceptedAfterReload = transitionDocumentSession(reloadedAfterConflict.state, {
  type: 'revisionReceived',
  revision: { number: 3, text: 'new external' }
});
assert.deepEqual(acceptedAfterReload.effects, [
  { type: 'presentText', text: 'new external', source: 'revision' }
]);

for (const base of ['', documentSnapshotFromString('')]) {
  const empty = createDocumentSession({ documentId: 'file:///empty.md', revision: { number: 1, text: base }, savedRevision: null });
  const local = transitionDocumentSession(empty, { type: 'draftChanged', text: 'local' }).state;
  const conflict = transitionDocumentSession(local, { type: 'revisionReceived', revision: { number: 2, text: 'remote' } }).state;
  assert.equal(conflict.draft?.conflictBaseText, base, 'an empty conflict base is still an explicit conflict');
  const save = transitionDocumentSession(conflict, { type: 'saveRequested' });
  assert.equal(save.state, conflict);
  assert.deepEqual(save.effects, [{ type: 'reportExternalConflict' }]);
  const submit = transitionDocumentSession(conflict, { type: 'submitDraft' });
  assert.equal(submit.state, conflict);
  assert.deepEqual(submit.effects, [], 'conflict protection must depend on presence, not truthiness');
}

// A stale transaction is described by ranges in its real pre-Host document.
// Replaying those ranges must preserve disjoint edits at both ends, rather
// than collapsing them to the one span between their first and last change.
assertMultiRangeRebase({
  label: 'separated-replacements',
  base: 'abcdef',
  host: 'abCdef',
  changes: [
    { from: 0, to: 1, insert: 'X' },
    { from: 5, to: 6, insert: 'Y' }
  ],
  expected: 'XbCdeY'
});

// Touching a Host range is not itself a conflict: a local insertion at the
// left edge stays before it and a deletion at the right edge stays after it.
assertMultiRangeRebase({
  label: 'adjacent-insert-delete',
  base: 'abcdef',
  host: 'abCdef',
  changes: [
    { from: 2, to: 2, insert: 'L' },
    { from: 3, to: 4, insert: '' }
  ],
  expected: 'abLCef'
});

// When a Host deletion collapses two distinct local boundaries to one point,
// their original transaction order remains observable.
assertMultiRangeRebase({
  label: 'collapsed-boundaries',
  base: 'abcdef',
  host: 'abef',
  changes: [
    { from: 2, to: 2, insert: 'L' },
    { from: 4, to: 4, insert: 'R' }
  ],
  expected: 'abLRef'
});

// A local insertion inside a Host-deleted range is covered, not merely
// adjacent. It must remain a terminal conflict in both arrival orders.
{
  const base = 'abcdef';
  const host = 'abef';
  const edit = createTransactionEdit(base, [{ from: 3, to: 3, insert: 'L' }]);
  for (const arrival of ['host-first', 'local-first'] as const) {
    let state = createDocumentSession({
      documentId: `file:///covered-range-${arrival}.md`,
      revision: { number: 1, text: base },
      savedRevision: { revisionNumber: 1, text: base }
    });
    if (arrival === 'host-first') {
      state = transitionDocumentSession(state, {
        type: 'revisionReceived', revision: { number: 2, text: host }
      }).state;
    }
    const local = transitionDocumentSession(state, {
      type: 'draftChanged', text: edit.after, edit
    });
    const conflict = arrival === 'host-first'
      ? local
      : transitionDocumentSession(local.state, {
        type: 'revisionReceived', revision: { number: 2, text: host }
      });
    assert.equal(readDocumentText(conflict.state.draft?.text ?? ''), 'abcLdef');
    assert.equal(readDocumentText(conflict.state.draft?.conflictBaseText ?? ''), base);
    assert.deepEqual(conflict.effects.map(effect => effect.type), [
      'persistDraft', 'reportExternalConflict'
    ]);
  }
}
// Native acknowledgement keeps its existing fast path: when a later draft
// has the same length, compare it only once while retaining the newer input.
{
  const snapshot = documentSnapshotFromString('new value');
  let reads = 0;
  const counted = {
    length: snapshot.length, sliceString: snapshot.sliceString.bind(snapshot),
    equals: snapshot.equals.bind(snapshot), replace: snapshot.replace.bind(snapshot),
    toString() { reads += 1; return snapshot.toString(); }
  };
  const state = {
    ...createDocumentSession({ documentId: 'file:///ack-budget.md', revision: { number: 1, text: 'base text' }, savedRevision: null }),
    draft: { baseRevision: 1, text: counted }, pendingChange: { baseRevision: 1, text: 'old value' },
    savePhase: 'awaiting-change' as const
  };
  const result = transitionDocumentSession(state, { type: 'revisionReceived', revision: { number: 2, text: 'old value' } });
  assert.equal(result.state.draft?.text, counted);
  assert.equal(result.state.savePhase, 'awaiting-change');
  assert.equal(reads, 1, 'native acknowledgement must not read the complete later Draft twice');
}

console.log('Document Session domain checks passed');
