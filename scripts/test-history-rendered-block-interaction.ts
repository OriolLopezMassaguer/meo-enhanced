import {
  HISTORY_RENDERED_BLOCK_ASYNC_BOUNDARIES,
  HistoryRenderedBlockInteractionError,
  runHistoryRenderedBlockInteraction,
  type HistoryRenderedBlockAsyncBoundary,
  type HistoryRenderedBlockInteractionAdapter
} from './history-rendered-block-interaction';

type Handle = { readonly id: number };

const calls: string[] = [];
const adapter: HistoryRenderedBlockInteractionAdapter<Handle> = {
  isCurrent: async () => true,
  settleScroll: async () => 'settled',
  isTargetSettled: async () => false,
  acquireCurrentHandle: async () => {
    calls.push('acquire');
    return { id: calls.filter((call) => call === 'acquire').length };
  },
  validateCurrentHandle: async (handle) => {
    calls.push(`validate:${handle.id}`);
    return { x: handle.id, y: handle.id };
  },
  preparePointerDown: async () => { calls.push('prepare-down'); },
  deliverPointerDown: async () => { calls.push('down'); },
  preparePointerUp: async () => { calls.push('prepare-up'); },
  deliverPointerUp: async () => { calls.push('up'); },
  settleTarget: async () => { calls.push('settle-target'); },
  disposeSupersededHandle: async () => { calls.push('dispose-superseded'); },
  disposeHandle: async () => { calls.push('dispose-handle'); },
  moveToSafeReleaseTarget: async () => { calls.push('safe-target'); },
  cancelPointer: async () => { calls.push('cancel-pointer'); },
  disposeSafeReleaseTarget: async () => { calls.push('dispose-safe-target'); },
  openObserver: async () => ({
    cleanup: async () => { calls.push('observer-cleanup'); },
    snapshot: async () => ({ events: [], registrations: 0, cleaned: true, sentinelRejected: true }),
    verifySentinel: async () => true
  })
};

const result = await runHistoryRenderedBlockInteraction({
  kind: 'mermaid',
  lineNumber: 9,
  targetMode: 'split'
}, adapter);

if (result.status !== 'completed') throw new Error(`Expected completed interaction, got ${result.status}`);
const expected = [
  'acquire', 'validate:1', 'prepare-down', 'acquire', 'dispose-superseded',
  'validate:2', 'down', 'prepare-up', 'validate:2', 'up', 'settle-target',
  'dispose-handle', 'observer-cleanup'
];
if (JSON.stringify(calls) !== JSON.stringify(expected)) {
  throw new Error(`Unexpected interaction ordering: ${JSON.stringify(calls)}`);
}
console.log('history rendered-block interaction module first tracer passed');

type PrimaryStage = HistoryRenderedBlockAsyncBoundary;
type CleanupOp =
  | 'safeReleaseMove'
  | 'cancelPointer'
  | 'safeTargetDispose'
  | 'animationCancel'
  | 'supersededHandleDispose'
  | 'initialHandleDispose'
  | 'currentHandleDispose'
  | 'observerCleanup'
  | 'observerSentinel'
  | 'observerSnapshot';
type PhysicalPointer = 'notPressed' | 'pressed' | 'released' | 'unknown';
type FixtureOptions = {
  readonly replacement?: 0 | 1 | 2;
  readonly noOp?: boolean;
  readonly unsupported?: boolean;
  readonly primaryFailure?: PrimaryStage;
  readonly cleanupFailures?: readonly CleanupOp[];
  readonly cleanupValues?: Readonly<Partial<Record<CleanupOp, unknown>>>;
  readonly sameNodeMoves?: boolean;
  readonly scroll?: Promise<'settled' | 'unsupported'>;
  readonly disposedAfter?: PrimaryStage;
};

/** The deterministic Adapter records the Module's public effects by identity. */
function fixture(options: FixtureOptions = {}) {
  const trace: string[] = [];
  const stageTrace: PrimaryStage[] = [];
  const cleanupCounts = new Map<CleanupOp, number>();
  const disposeCounts = new Map<number, number>();
  const activeHandles = new Set<typeof first>();
  const observed = { old: 0, replacement: 0, document: 0, registries: 0, cleanup: 0 };
  const first = { id: 1 };
  const replacement = { id: 2 };
  const modeCalls: Array<'preview' | 'split' | 'source'> = [];
  let acquires = 0;
  let secondAcquireCompleted = false;
  let physicalPointer: PhysicalPointer = 'notPressed';
  let current = true;
  const foregroundTrace: PrimaryStage[] = [];
  const completeForeground = (stage: PrimaryStage) => {
    stageTrace.push(stage);
    foregroundTrace.push(stage);
    if (options.primaryFailure === stage) throw new Error(`synthetic ${stage}`);
    if (options.disposedAfter === stage) current = false;
  };
  const failCleanup = (operation: CleanupOp) => {
    cleanupCounts.set(operation, (cleanupCounts.get(operation) ?? 0) + 1);
    trace.push(`cleanup:${operation}`);
    if (Object.hasOwn(options.cleanupValues ?? {}, operation)) throw options.cleanupValues![operation];
    if (options.cleanupFailures?.includes(operation)) throw new Error(`synthetic cleanup ${operation}`);
  };
  const adapter: HistoryRenderedBlockInteractionAdapter<typeof first> = {
    isCurrent: async () => current,
    settleScroll: async () => {
      trace.push('scroll');
      completeForeground('scroll');
      const result = options.scroll ? await options.scroll : options.unsupported ? 'unsupported' : 'settled';
      return result;
    },
    isTargetSettled: async () => { completeForeground('targetInspection'); return Boolean(options.noOp); },
    acquireCurrentHandle: async () => {
      trace.push('acquire');
      const stage = acquires++ === 0 ? 'acquire1' : 'reacquire2';
      completeForeground(stage);
      if (stage === 'reacquire2') secondAcquireCompleted = true;
      const handle = stage === 'acquire1' || options.replacement === 0 ? first : replacement;
      activeHandles.add(handle);
      return handle;
    },
    validateCurrentHandle: async (handle, phase) => {
      trace.push(`validate:${handle.id}:${phase}`);
      if (phase === 'pointerdown' && handle.id === 2 && options.replacement === 2) {
        throw new Error('synthetic continuous replacement');
      }
      const stage = phase === 'pointerup'
        ? 'upValidate'
        : secondAcquireCompleted ? 'downValidate' : 'initialValidate';
      completeForeground(stage);
      const point = phase === 'pointerup' && options.sameNodeMoves ? { x: 20, y: 20 } : { x: 10, y: 10 };
      return point;
    },
    preparePointerDown: async () => { trace.push('prepare-down'); completeForeground('prepareDown'); },
    deliverPointerDown: async () => {
      trace.push('down');
      completeForeground('deliverDown');
      physicalPointer = 'pressed';
    },
    afterPointerDown: async () => { trace.push('after-down'); completeForeground('afterPointerDown'); },
    preparePointerUp: async () => { trace.push('prepare-up'); completeForeground('prepareUp'); },
    deliverPointerUp: async () => {
      trace.push('up');
      completeForeground('deliverUp');
      physicalPointer = 'released';
    },
    settleTarget: async (interaction) => { trace.push(`settle:${interaction.targetMode}`); modeCalls.push(interaction.targetMode); completeForeground('settleTarget'); },
    disposeSupersededHandle: async (handle) => {
      trace.push(`dispose-superseded:${handle.id}`);
      completeForeground('supersededHandleDispose');
      disposeCounts.set(handle.id, (disposeCounts.get(handle.id) ?? 0) + 1);
      failCleanup('supersededHandleDispose');
      activeHandles.delete(handle);
    },
    disposeHandle: async (handle) => {
      trace.push(`dispose-handle:${handle.id}`);
      disposeCounts.set(handle.id, (disposeCounts.get(handle.id) ?? 0) + 1);
      failCleanup(secondAcquireCompleted ? 'currentHandleDispose' : 'initialHandleDispose');
      activeHandles.delete(handle);
    },
    moveToSafeReleaseTarget: async () => {
      trace.push('safe-target');
      try {
        failCleanup('safeReleaseMove');
      } catch (error) {
        physicalPointer = 'unknown';
        throw error;
      }
    },
    cancelPointer: async () => {
      trace.push('cancel-pointer');
      try {
        failCleanup('cancelPointer');
      } catch (error) {
        physicalPointer = 'unknown';
        throw error;
      }
      physicalPointer = 'released';
    },
    disposeSafeReleaseTarget: async () => { trace.push('dispose-safe-target'); failCleanup('safeTargetDispose'); },
    cancelAnimation: async () => { failCleanup('animationCancel'); },
    openObserver: async () => {
      completeForeground('observerOpening');
      observed.registries += 1;
      observed.old += 1;
      observed.replacement += 1;
      observed.document += 1;
      return {
        cleanup: async () => {
          observed.cleanup += 1;
          observed.registries -= 1;
          failCleanup('observerCleanup');
        },
        snapshot: async () => {
          failCleanup('observerSnapshot');
          return {
            events: ['old:pointerdown', 'replacement:pointerup', 'document:click'],
            registrations: observed.registries,
            cleaned: observed.cleanup > 0,
            sentinelRejected: observed.cleanup > 0
          };
        },
        verifySentinel: async () => {
          failCleanup('observerSentinel');
          return observed.cleanup > 0;
        }
      };
    }
  };
  return {
    adapter, trace, stageTrace, cleanupCounts, disposeCounts, activeHandles, observed, modeCalls,
    foregroundTrace, physicalPointer: () => physicalPointer
  };
}

function check(value: unknown, message: string): asserts value {
  if (!value) throw new Error(message);
}

async function expectInteractionFailure(action: () => Promise<unknown>) {
  try {
    await action();
  } catch (error) {
    return error;
  }
  throw new Error('expected interaction failure');
}

function cleanupCount(subject: ReturnType<typeof fixture>, operation: CleanupOp) {
  return subject.cleanupCounts.get(operation) ?? 0;
}

function assertTerminal(
  subject: ReturnType<typeof fixture>,
  activeIds: readonly number[] = [],
  pointer: PhysicalPointer = 'released',
  observerCleanup = 1
) {
  check(
    subject.observed.registries === 0 && subject.observed.cleanup === observerCleanup,
    `observer registry terminal state differs: ${JSON.stringify(subject.observed)}`
  );
  for (const [handle, count] of subject.disposeCounts) {
    check(count <= 1, `handle ${handle} was disposed more than once`);
  }
  const actualActive = [...subject.activeHandles].map((handle) => handle.id).sort((left, right) => left - right);
  check(JSON.stringify(actualActive) === JSON.stringify([...activeIds].sort((left, right) => left - right)), `active handle terminal state differs: ${JSON.stringify(actualActive)}`);
  check(subject.physicalPointer() === pointer, `physical pointer terminal state differs: ${subject.physicalPointer()}`);
}

function assertCleanupTrace(subject: ReturnType<typeof fixture>, expected: readonly CleanupOp[]) {
  const actual = subject.trace
    .filter((entry) => entry.startsWith('cleanup:'))
    .map((entry) => entry.slice('cleanup:'.length));
  check(JSON.stringify(actual) === JSON.stringify(expected), `cleanup operation order differs: ${JSON.stringify(actual)}`);
}

function assertAggregateSequence(error: unknown, expected: readonly string[]) {
  check(error instanceof AggregateError, 'expected aggregate error');
  const actual = error.errors.map((entry) => {
    if (entry instanceof Error) return `${entry.message} cause=${String(entry.cause)}`;
    return String(entry);
  });
  check(actual.length === expected.length, `aggregate length differs: ${JSON.stringify(actual)}`);
  for (const [index, fragment] of expected.entries()) {
    check(actual[index].includes(fragment), `aggregate entry ${index} differs: ${actual[index]}`);
  }
}

const matrix: Array<[string, () => Promise<void>]> = [
  ['0 replacement keeps one current handle', async () => {
    const subject = fixture({ replacement: 0 });
    const result = await runHistoryRenderedBlockInteraction({ kind: 'math', lineNumber: 1, targetMode: 'preview' }, subject.adapter);
    check(result.status === 'completed', 'zero replacement did not complete');
    check(!subject.trace.some((entry) => entry.startsWith('dispose-superseded')), 'same handle was disposed as superseded');
    assertTerminal(subject);
  }],
  ['one replacement reacquires before down', async () => {
    const subject = fixture({ replacement: 1 });
    await runHistoryRenderedBlockInteraction({ kind: 'mermaid', lineNumber: 2, targetMode: 'split' }, subject.adapter);
    check(subject.trace.indexOf('dispose-superseded:1') < subject.trace.indexOf('down'), 'old handle survived to pointerdown');
    check(subject.trace.includes('validate:2:pointerdown'), 'replacement was not current before pointerdown');
  }],
  ['continuous replacement rejects without retry', async () => {
    const subject = fixture({ replacement: 2 });
    const error = await expectInteractionFailure(() => runHistoryRenderedBlockInteraction({ kind: 'math', lineNumber: 3, targetMode: 'source' }, subject.adapter));
    check(error instanceof Error && String(error).includes('continuous replacement'), 'continuous replacement was not primary');
    check(subject.trace.filter((entry) => entry === 'acquire').length === 2, 'replacement retried acquisition');
    assertTerminal(subject, [], 'notPressed');
  }],
  ['second acquire failure disposes the first handle exactly once', async () => {
    const subject = fixture({ primaryFailure: 'reacquire2' });
    const error = await expectInteractionFailure(() => runHistoryRenderedBlockInteraction({ kind: 'math', lineNumber: 3, targetMode: 'source' }, subject.adapter));
    check(String(error).includes('synthetic reacquire2'), 'second acquire failure was not primary');
    check(subject.trace.filter((entry) => entry === 'dispose-handle:1').length === 1, 'first handle leaked or was double-disposed after second acquire failure');
    assertTerminal(subject, [], 'notPressed');
  }],
  ['same-node movement recomputes pointerup hit target', async () => {
    const subject = fixture({ replacement: 0, sameNodeMoves: true });
    await runHistoryRenderedBlockInteraction({ kind: 'mermaid', lineNumber: 4, targetMode: 'source' }, subject.adapter);
    check(subject.trace.includes('validate:1:pointerup'), 'same node was not checked at pointerup');
  }],
  ['every explicit target mode settles from every initial mode', async () => {
    for (const initial of ['preview', 'split', 'source'] as const) {
      for (const targetMode of ['preview', 'split', 'source'] as const) {
        const subject = fixture();
        await runHistoryRenderedBlockInteraction({ kind: initial === 'preview' ? 'mermaid' : 'math', lineNumber: 5, targetMode }, subject.adapter);
        check(subject.modeCalls[0] === targetMode, `${initial} -> ${targetMode} did not use exact target mode`);
      }
    }
  }],
  ['no-op and unsupported scroll do not acquire a control', async () => {
    for (const options of [{ noOp: true }, { unsupported: true }]) {
      const subject = fixture(options);
      const result = await runHistoryRenderedBlockInteraction({ kind: 'mermaid', lineNumber: 6, targetMode: 'preview' }, subject.adapter);
      check(result.status === (options.noOp ? 'noop' : 'unsupported'), 'no-op status changed');
      check(!subject.trace.includes('acquire'), 'no-op acquired a pointer target');
    }
  }],
  ['pending scroll blocks acquisition and scroll errors preserve cleanup order', async () => {
    let release!: (value: 'settled') => void;
    const subject = fixture({ scroll: new Promise<'settled'>((resolve) => { release = resolve; }) });
    const pending = runHistoryRenderedBlockInteraction({ kind: 'math', lineNumber: 7, targetMode: 'split' }, subject.adapter);
    await Promise.resolve();
    check(!subject.trace.includes('acquire'), 'pending scroll acquired before settlement');
    release('settled');
    await pending;
    const failed = fixture({ primaryFailure: 'scroll' });
    const error = await expectInteractionFailure(() => runHistoryRenderedBlockInteraction({ kind: 'math', lineNumber: 8, targetMode: 'split' }, failed.adapter));
    check(error instanceof Error && String(error).includes('synthetic scroll'), 'scroll error was changed');
  }],
  ['legacy validate disposal trace is red while the unified foreground guard matrix closes every await boundary', async () => {
    const legacy = fixture({ disposedAfter: 'initialValidate' });
    const intent = { kind: 'mermaid' as const, lineNumber: 17, targetMode: 'split' as const };
    const observer = await legacy.adapter.openObserver!(intent);
    const handle = await legacy.adapter.acquireCurrentHandle(intent);
    const point = await legacy.adapter.validateCurrentHandle(handle, 'pointerdown');
    // This is the retained old-model red trace: without the common guard,
    // prepare-down is still sent after validation made the generation stale.
    await legacy.adapter.preparePointerDown(point);
    check(legacy.foregroundTrace.join(',').endsWith('initialValidate,prepareDown'), 'legacy validate-dispose trace did not reach the old false green');
    await legacy.adapter.disposeHandle(handle);
    await observer.cleanup();
    assertTerminal(legacy, [], 'notPressed');

    const legacyTransfer = fixture({ disposedAfter: 'supersededHandleDispose', replacement: 1 });
    const transferObserver = await legacyTransfer.adapter.openObserver!(intent);
    const oldHandle = await legacyTransfer.adapter.acquireCurrentHandle(intent);
    const oldPoint = await legacyTransfer.adapter.validateCurrentHandle(oldHandle, 'pointerdown');
    await legacyTransfer.adapter.preparePointerDown(oldPoint);
    const newHandle = await legacyTransfer.adapter.acquireCurrentHandle(intent);
    await legacyTransfer.adapter.disposeSupersededHandle(oldHandle);
    await legacyTransfer.adapter.validateCurrentHandle(newHandle, 'pointerdown');
    check(
      legacyTransfer.foregroundTrace.join(',').endsWith('supersededHandleDispose,downValidate'),
      'legacy superseded-dispose trace did not reach the old false green'
    );
    await legacyTransfer.adapter.disposeHandle(newHandle);
    await transferObserver.cleanup();
    assertTerminal(legacyTransfer, [], 'notPressed');

    const foregroundStages = HISTORY_RENDERED_BLOCK_ASYNC_BOUNDARIES;
    const safeReleaseStages = new Set<PrimaryStage>(['deliverDown', 'afterPointerDown', 'prepareUp', 'upValidate']);
    const observerlessStages = new Set<PrimaryStage>(['scroll', 'targetInspection']);
    for (const disposedAfter of foregroundStages) {
      const subject = fixture({ disposedAfter, replacement: 1 });
      const error = await expectInteractionFailure(() => runHistoryRenderedBlockInteraction(
        { kind: 'math', lineNumber: 18, targetMode: 'source' }, subject.adapter
      ));
      check(String(error).includes(`disposed after ${disposedAfter}`), `${disposedAfter} disposal was not primary`);
      const index = foregroundStages.indexOf(disposedAfter);
      check(
        JSON.stringify(subject.foregroundTrace) === JSON.stringify(foregroundStages.slice(0, index + 1)),
        `${disposedAfter} allowed a later foreground operation: ${JSON.stringify(subject.foregroundTrace)}`
      );
      const pointer: PhysicalPointer = safeReleaseStages.has(disposedAfter)
        ? 'released'
        : ['deliverUp', 'settleTarget'].includes(disposedAfter) ? 'released' : 'notPressed';
      const releaseCount = safeReleaseStages.has(disposedAfter) ? 1 : 0;
      check(cleanupCount(subject, 'cancelPointer') === releaseCount, `${disposedAfter} safe-release count differs`);
      check(cleanupCount(subject, 'safeTargetDispose') === releaseCount, `${disposedAfter} safe target terminal differs`);
      assertTerminal(subject, [], pointer, observerlessStages.has(disposedAfter) ? 0 : 1);
    }
  }],
  ['table-driven primary stages preserve ownership and physical pointer safety', async () => {
    const releaseStages = new Set<PrimaryStage>(['afterPointerDown', 'prepareUp', 'upValidate', 'deliverUp']);
    const stages: readonly PrimaryStage[] = [
      'acquire1', 'initialValidate', 'prepareDown', 'reacquire2', 'downValidate',
      'deliverDown', 'afterPointerDown', 'prepareUp', 'upValidate', 'deliverUp', 'settleTarget'
    ];
    for (const primaryFailure of stages) {
      const subject = fixture({ primaryFailure, replacement: 1 });
      const error = await expectInteractionFailure(() => runHistoryRenderedBlockInteraction({ kind: 'mermaid', lineNumber: 9, targetMode: 'preview' }, subject.adapter));
      check(String(error).includes(`synthetic ${primaryFailure}`), `${primaryFailure} did not remain primary`);
      check(subject.stageTrace.includes(primaryFailure), `${primaryFailure} was not hit by the table`);
      const expectedRelease = releaseStages.has(primaryFailure) ? 1 : 0;
      check(cleanupCount(subject, 'cancelPointer') === expectedRelease, `${primaryFailure} safe cancel state differs`);
      check(cleanupCount(subject, 'safeTargetDispose') === expectedRelease, `${primaryFailure} safe target disposal differs`);
      const expectedPointer: PhysicalPointer = releaseStages.has(primaryFailure)
        ? 'released'
        : primaryFailure === 'settleTarget' ? 'released' : 'notPressed';
      assertTerminal(subject, [], expectedPointer);
    }
  }],
  ['pointer release ownership begins only after successful down delivery', async () => {
    const beforeDown = fixture({ primaryFailure: 'deliverDown', replacement: 1 });
    const beforeDownError = await expectInteractionFailure(() => runHistoryRenderedBlockInteraction(
      { kind: 'math', lineNumber: 19, targetMode: 'split' }, beforeDown.adapter
    ));
    check(beforeDownError instanceof AggregateError && beforeDownError.errors.length === 1, 'down-before primary gained a cleanup error');
    check(String(beforeDownError.errors[0]).includes('synthetic deliverDown'), 'down-before failure stopped being the sole primary');
    check(!beforeDown.trace.includes('cancel-pointer'), 'down-before primary emitted a public release gesture');
    assertTerminal(beforeDown, [], 'notPressed');

    const afterDown = fixture({ primaryFailure: 'afterPointerDown', replacement: 1 });
    const afterDownError = await expectInteractionFailure(() => runHistoryRenderedBlockInteraction(
      { kind: 'mermaid', lineNumber: 20, targetMode: 'source' }, afterDown.adapter
    ));
    check(String(afterDownError).includes('synthetic afterPointerDown'), 'later primary was not preserved');
    check(afterDown.trace.filter((entry) => entry === 'cancel-pointer').length === 1, 'successful down was not released exactly once after a later primary');
    assertTerminal(afterDown);
  }],
  ['every cleanup operation remains ordered and observable under a single fault', async () => {
    const releaseOps: readonly CleanupOp[] = ['safeReleaseMove', 'cancelPointer', 'safeTargetDispose'];
    const currentOps: readonly CleanupOp[] = ['animationCancel', 'supersededHandleDispose', 'currentHandleDispose', 'observerCleanup', 'observerSentinel', 'observerSnapshot'];
    for (const operation of [...releaseOps, ...currentOps]) {
      const subject = fixture({ primaryFailure: 'upValidate', replacement: 1, cleanupFailures: [operation] });
      const error = await expectInteractionFailure(() => runHistoryRenderedBlockInteraction({ kind: 'math', lineNumber: 10, targetMode: 'source' }, subject.adapter));
      check(error instanceof HistoryRenderedBlockInteractionError && error.hasPrimary, `${operation} changed cleanup-only fault into another result`);
      check(String(error.errors[0]).includes('synthetic upValidate'), `${operation} masked the primary failure`);
      check(cleanupCount(subject, operation) === 1, `${operation} was not attempted exactly once`);
      const expectedPointer: PhysicalPointer = operation === 'safeReleaseMove' || operation === 'cancelPointer'
        ? 'unknown'
        : 'released';
      const expectedActive = operation === 'supersededHandleDispose' ? [1]
        : operation === 'currentHandleDispose' ? [2] : [];
      assertTerminal(subject, expectedActive, expectedPointer);
    }
    const initial = fixture({ primaryFailure: 'reacquire2', cleanupFailures: ['initialHandleDispose'] });
    const initialError = await expectInteractionFailure(() => runHistoryRenderedBlockInteraction({ kind: 'math', lineNumber: 11, targetMode: 'source' }, initial.adapter));
    check(initialError instanceof AggregateError && String(initialError.errors[0]).includes('synthetic reacquire2'), 'initial disposal masked its primary');
    check(cleanupCount(initial, 'initialHandleDispose') === 1, 'initial handle disposal was not attempted exactly once');
    assertTerminal(initial, [1], 'notPressed');
  }],
  ['multiple and falsy cleanup faults preserve primary-first and continue later cleanup', async () => {
    const subject = fixture({
      primaryFailure: 'upValidate',
      replacement: 1,
      cleanupFailures: ['safeReleaseMove', 'safeTargetDispose', 'currentHandleDispose', 'observerCleanup', 'observerSentinel'],
      cleanupValues: { observerSnapshot: undefined }
    });
    const error = await expectInteractionFailure(() => runHistoryRenderedBlockInteraction({ kind: 'math', lineNumber: 12, targetMode: 'source' }, subject.adapter));
    check(error instanceof HistoryRenderedBlockInteractionError && error.hasPrimary, 'combined cleanup faults lost the primary state');
    assertAggregateSequence(error, [
      'synthetic upValidate', 'safeReleaseMove', 'safeTargetDispose', 'handleDispose',
      'observerCleanup', 'observerSentinel', 'observerEvidence'
    ]);
    assertCleanupTrace(subject, [
      'supersededHandleDispose', 'safeReleaseMove', 'safeTargetDispose', 'animationCancel',
      'currentHandleDispose', 'observerCleanup', 'observerSentinel', 'observerSnapshot'
    ]);
    for (const operation of ['safeReleaseMove', 'safeTargetDispose', 'currentHandleDispose', 'observerCleanup', 'observerSentinel', 'observerSnapshot'] as const) {
      check(cleanupCount(subject, operation) === 1, `${operation} was skipped after an earlier cleanup fault`);
    }
    assertTerminal(subject, [2], 'unknown');
    for (const falsy of [undefined, null, 0, false, ''] as const) {
      const falsySubject = fixture({ primaryFailure: 'upValidate', cleanupValues: { currentHandleDispose: falsy } });
      const falsyError = await expectInteractionFailure(() => runHistoryRenderedBlockInteraction({ kind: 'math', lineNumber: 13, targetMode: 'source' }, falsySubject.adapter));
      check(falsyError instanceof AggregateError && falsyError.errors.length === 2, `falsy cleanup ${String(falsy)} was swallowed`);
      check(String(falsyError.errors[0]).includes('synthetic upValidate'), 'falsy cleanup displaced primary');
      assertTerminal(falsySubject, [2]);
    }
  }],
  ['cleanup-only aggregate retains all later cleanup work without a primary', async () => {
    const subject = fixture({
      replacement: 1,
      cleanupFailures: ['supersededHandleDispose', 'currentHandleDispose', 'observerCleanup', 'observerSentinel', 'observerSnapshot']
    });
    const error = await expectInteractionFailure(() => runHistoryRenderedBlockInteraction({ kind: 'mermaid', lineNumber: 14, targetMode: 'split' }, subject.adapter));
    check(error instanceof HistoryRenderedBlockInteractionError && !error.hasPrimary, 'cleanup-only aggregate incorrectly has a primary');
    assertAggregateSequence(error, [
      'supersededHandleDispose', 'handleDispose', 'observerCleanup', 'observerSentinel', 'observerEvidence'
    ]);
    assertCleanupTrace(subject, [
      'supersededHandleDispose', 'animationCancel', 'currentHandleDispose', 'observerCleanup',
      'observerSentinel', 'observerSnapshot'
    ]);
    for (const operation of ['supersededHandleDispose', 'currentHandleDispose', 'observerCleanup', 'observerSentinel', 'observerSnapshot'] as const) {
      check(cleanupCount(subject, operation) === 1, `${operation} did not run after another cleanup fault`);
    }
    assertTerminal(subject, [1, 2]);
  }],
  ['mutation guards require safe cancel after pointerup validation and primary-first disposal errors', async () => {
    const safeCancel = fixture({ primaryFailure: 'upValidate' });
    await expectInteractionFailure(() => runHistoryRenderedBlockInteraction({ kind: 'math', lineNumber: 15, targetMode: 'preview' }, safeCancel.adapter));
    check(cleanupCount(safeCancel, 'cancelPointer') === 1, 'removing safe cancel after validate-up would stay green');
    const primaryFirst = fixture({ primaryFailure: 'upValidate', cleanupFailures: ['currentHandleDispose'] });
    const error = await expectInteractionFailure(() => runHistoryRenderedBlockInteraction({ kind: 'math', lineNumber: 16, targetMode: 'preview' }, primaryFirst.adapter));
    check(error instanceof AggregateError && String(error.errors[0]).includes('synthetic upValidate'), 'removing primary-first aggregation would stay green');
    assertTerminal(primaryFirst, [2]);
  }]
];

const failures: string[] = [];
for (const [name, test] of matrix) {
  try {
    await test();
  } catch (error) {
    failures.push(`${name}: ${String(error)}`);
  }
}
if (failures.length) throw new Error(`history rendered-block interaction matrix failed:\n${failures.join('\n')}`);
console.log('history rendered-block interaction deterministic matrix passed');
