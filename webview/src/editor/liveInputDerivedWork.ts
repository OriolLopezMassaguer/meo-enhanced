import { Annotation, EditorState, Facet, StateEffect, StateField, Transaction, type Extension } from '@codemirror/state';
import { Decoration, EditorView, ViewPlugin, type DecorationSet } from '@codemirror/view';
import { syntaxTree } from '@codemirror/language';
import { mapStableLiveDecorations, updateLivePresentationRanges } from './liveWidgetPositions';

export type LiveInputDerivedWorkScheduler = {
  documentChanged(): void;
  cancelPending(): void;
  dispose(): void;
};

type LiveInputDerivedWorkSchedulerOptions = {
  requestFrame(callback: () => void): number;
  cancelFrame(frameId: number): void;
  apply(): void;
  reportError(error: unknown): void;
  /** Keep asynchronous foreground presentation ahead of a full-document rebuild. */
  shouldWaitForPresentation?(): boolean;
} & ({
  requestDeferred(callback: () => void, timeoutMs: number): number;
  cancelDeferred(taskId: number): void;
} | {
  requestDeferred?: never;
  cancelDeferred?: never;
});

const LARGE_DOCUMENT_DERIVED_WORK_DEADLINE_MS = 500;
// requestIdleCallback can run between operating-system key-repeat events. Give
// large documents a real quiet window first, otherwise one full decoration
// rebuild blocks later key events and makes characters arrive in batches.
const LARGE_DOCUMENT_INPUT_QUIET_MS = 120;
const LARGE_DOCUMENT_CONSUMER_SLICE_MS = 8;

/**
 * Coalesces derived presentation behind one observable primary-text frame.
 * Generation is private so stale frame callbacks cannot become a second owner.
 */
export function createLiveInputDerivedWorkScheduler(
  options: LiveInputDerivedWorkSchedulerOptions
): LiveInputDerivedWorkScheduler {
  let generation = 0;
  let frameId: number | null = null;
  let deferredId: number | null = null;
  let disposed = false;

  const cancelPendingFrame = (): void => {
    if (frameId === null) return;
    options.cancelFrame(frameId);
    frameId = null;
  };

  const cancelPendingDeferred = (): void => {
    if (deferredId === null) return;
    options.cancelDeferred?.(deferredId);
    deferredId = null;
  };

  const applyCurrentGeneration = (currentGeneration: number): void => {
    if (disposed || currentGeneration !== generation) return;
    if (options.shouldWaitForPresentation?.()) {
      frameId = options.requestFrame(() => {
        frameId = null;
        applyCurrentGeneration(currentGeneration);
      });
      return;
    }
    try {
      options.apply();
    } catch (error) {
      options.reportError(error);
    }
  };

  const scheduleDerivedFrame = (currentGeneration: number): void => {
    frameId = options.requestFrame(() => {
      frameId = null;
      if (disposed || currentGeneration !== generation) return;
      if (options.requestDeferred) {
        // Let the accepted text produce two consecutive painted frames before
        // an unbounded full-document refresh is allowed to enter browser idle.
        frameId = options.requestFrame(() => {
          frameId = null;
          if (disposed || currentGeneration !== generation) return;
          deferredId = options.requestDeferred(() => {
            deferredId = null;
            applyCurrentGeneration(currentGeneration);
          }, LARGE_DOCUMENT_DERIVED_WORK_DEADLINE_MS);
        });
        return;
      }
      applyCurrentGeneration(currentGeneration);
    });
  };

  return {
    documentChanged() {
      if (disposed) return;
      generation += 1;
      const currentGeneration = generation;
      cancelPendingFrame();
      cancelPendingDeferred();
      frameId = options.requestFrame(() => {
        frameId = null;
        if (disposed || currentGeneration !== generation) return;
        scheduleDerivedFrame(currentGeneration);
      });
    },
    cancelPending() {
      if (disposed) return;
      generation += 1;
      cancelPendingFrame();
      cancelPendingDeferred();
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      generation += 1;
      cancelPendingFrame();
      cancelPendingDeferred();
    }
  };
}

// `undefined` is CodeMirror's signal to remove a StateEffect. A literal true
// is the domain sentinel that keeps phase transitions present in transactions.
const deferLiveInputDerivedWorkEffect = StateEffect.define<true>();
const refreshLiveInputDerivedWorkEffect = StateEffect.define<true>();
const settleLiveInputDerivedWorkEffect = StateEffect.define<true>();
const cancelLiveInputDerivedWorkEffect = StateEffect.define<true>();
const supersedeLiveInputDerivedWorkEffect = StateEffect.define<true>();
const beginLiveInputCompositionEffect = StateEffect.define<true>();
const changeLiveInputCompositionEffect = StateEffect.define<true>();
const completeLiveInputCompositionEffect = StateEffect.define<true>();
const resumeLiveInputAcceptedWorkEffect = StateEffect.define<true>();
export const refreshLiveInputEditingPreviewEffect = StateEffect.define<true>();
/** Bounded editing results may follow painted input before global quiet-time work. */
export const liveInputEditingPreview = Facet.define<(state: EditorState) => boolean>();

/** Phase bookkeeping does not change the document's presentation choices. */
export function isLiveInputDerivedWorkBookkeeping(effect: StateEffect<unknown>): boolean {
  return [deferLiveInputDerivedWorkEffect, refreshLiveInputDerivedWorkEffect,
    settleLiveInputDerivedWorkEffect, cancelLiveInputDerivedWorkEffect,
    supersedeLiveInputDerivedWorkEffect, beginLiveInputCompositionEffect,
    changeLiveInputCompositionEffect, completeLiveInputCompositionEffect,
    resumeLiveInputAcceptedWorkEffect, refreshLiveInputEditingPreviewEffect].some(type => effect.is(type));
}

type LiveInputDerivedWorkPhase =
  | 'idle'
  | 'pending-input'
  | 'composing-with-pending'
  | 'composing-without-pending'
  | 'committed-refresh'
  | 'superseded'
  // Runtime destruction owns this terminal phase because a destroyed View
  // cannot safely dispatch another transaction into its StateField.
  | 'disposed';
type LiveInputDerivedWorkPhaseState = {
  readonly phase: LiveInputDerivedWorkPhase;
};

const idleLiveInputDerivedWorkPhase: LiveInputDerivedWorkPhaseState = Object.freeze({
  phase: 'idle'
});
type LiveInputDerivedWorkProvenance = 'automatic-normalization' | 'nested-input-projection';
const liveInputDerivedWorkProvenance = Annotation.define<LiveInputDerivedWorkProvenance>();
export const replaceLiveInputNestedDecorationEffect = StateEffect.define<{
  from: number;
  to: number;
  decoration: Decoration;
}>();
const liveInputDerivedWorkLargeDocumentFacet = Facet.define<boolean, boolean>({
  combine: (values) => values.some(Boolean)
});

/** Async producers keep their ownership outside the input scheduler. A refresh
 * consumes only the published revision; a renderer may also inspect its current
 * editing surface when the scheduler supplies the owning view. */
export const liveInputDerivedWorkReadiness = Facet.define<(state: EditorState, view?: EditorView) => boolean>();

export function isLiveInputDerivedWorkReady(state: EditorState, view?: EditorView): boolean {
  return state.facet(liveInputDerivedWorkReadiness).every(ready => ready(state, view));
}

export function usesLargeDocumentDerivedWorkBudget(state: EditorState): boolean {
  return state.facet(liveInputDerivedWorkLargeDocumentFacet);
}

export function markLiveInputDerivedWorkFollowUp(): Annotation<LiveInputDerivedWorkProvenance> {
  return liveInputDerivedWorkProvenance.of('automatic-normalization');
}

export function markLiveInputNestedProjection(): Annotation<LiveInputDerivedWorkProvenance> {
  return liveInputDerivedWorkProvenance.of('nested-input-projection');
}

export function replaceLiveInputNestedDecoration(
  from: number,
  to: number,
  decoration: Decoration
): StateEffect<unknown> {
  return replaceLiveInputNestedDecorationEffect.of({ from, to, decoration });
}

export function isLiveInputNestedProjection(transaction: Transaction): boolean {
  return transaction.annotation(liveInputDerivedWorkProvenance) === 'nested-input-projection';
}

export function supersedeLiveInputDerivedWork(): StateEffect<true> {
  return supersedeLiveInputDerivedWorkEffect.of(true);
}

const liveInputDerivedWorkPhaseField = StateField.define<LiveInputDerivedWorkPhaseState>({
  create: () => idleLiveInputDerivedWorkPhase,
  update(previous, transaction) {
    let next = previous;
    for (const effect of transaction.effects) {
      if (effect.is(refreshLiveInputDerivedWorkEffect)
      ) {
        next = { phase: 'committed-refresh' };
      } else if (effect.is(settleLiveInputDerivedWorkEffect)) {
        next = idleLiveInputDerivedWorkPhase;
      } else if (effect.is(cancelLiveInputDerivedWorkEffect)
        || effect.is(supersedeLiveInputDerivedWorkEffect)) {
        next = { phase: 'superseded' };
      } else if (effect.is(beginLiveInputCompositionEffect)) {
        next = {
          phase: next.phase === 'pending-input' || next.phase === 'composing-with-pending'
            ? 'composing-with-pending'
            : 'composing-without-pending'
        };
      } else if (effect.is(changeLiveInputCompositionEffect)) {
        next = { phase: 'composing-with-pending' };
      } else if (effect.is(completeLiveInputCompositionEffect)) {
        if (next.phase === 'composing-with-pending') {
          next = { phase: 'pending-input' };
        } else if (next.phase === 'composing-without-pending') {
          next = idleLiveInputDerivedWorkPhase;
        }
      } else if (effect.is(resumeLiveInputAcceptedWorkEffect)) {
        next = { phase: 'pending-input' };
      } else if (effect.is(deferLiveInputDerivedWorkEffect)) {
        next = {
          phase: next.phase === 'composing-with-pending' || next.phase === 'composing-without-pending'
            ? 'composing-with-pending'
            : 'pending-input'
        };
      }
    }
    return next;
  }
});

export function isLiveInputDerivedWorkRefresh(transaction: Transaction): boolean {
  return transaction.effects.some((effect) => effect.is(refreshLiveInputDerivedWorkEffect));
}

const mappedInputPresentations = new WeakSet<EditorState>();

/** Only the complete, syntax-proven plain-prose projection may provide this proof. */
export function markLiveInputPresentationMapped(state: EditorState): void {
  mappedInputPresentations.add(state);
}

export function hasMappedLiveInputPresentation(state: EditorState): boolean {
  return mappedInputPresentations.has(state);
}

/** A refresh still runs its consumers, but need not rebuild already mapped structure. */
export function isMappedLiveInputRefresh(transaction: Transaction): boolean {
  return isLiveInputDerivedWorkRefresh(transaction) && hasMappedLiveInputPresentation(transaction.startState)
    && !transaction.docChanged && !transaction.reconfigured && transaction.startState.selection.eq(transaction.state.selection)
    && transaction.effects.every(effect => effect.is(refreshLiveInputDerivedWorkEffect))
    && syntaxTree(transaction.startState) === syntaxTree(transaction.state);
}

export function shouldDeferLiveInputDerivedWork(transaction: Transaction): boolean {
  // Text consumers (Find, Git diff, conflict contents) must read the accepted
  // source even when its structural presentation was already mapped exactly.
  if (isLiveInputDerivedWorkRefresh(transaction)) return false;
  // Settling only retires an already applied generation. It must not rebuild
  // presentation a second time after accepted consumers finish.
  if (transaction.effects.some((effect) => effect.is(settleLiveInputDerivedWorkEffect))) return true;
  if (transaction.effects.some((effect) => effect.is(cancelLiveInputDerivedWorkEffect))) return true;
  if (transaction.effects.some((effect) => effect.is(supersedeLiveInputDerivedWorkEffect))) return false;
  const phase = transaction.state.field(liveInputDerivedWorkPhaseField, false)?.phase;
  return phase === 'pending-input'
    || phase === 'composing-with-pending'
    || phase === 'composing-without-pending';
}

/** Read-only input ownership check; observers must not schedule desired work. */
export function isLiveInputDerivedWorkPending(state: EditorState): boolean {
  const phase = state.field(liveInputDerivedWorkPhaseField, false)?.phase;
  return phase === 'pending-input'
    || phase === 'composing-with-pending'
    || phase === 'composing-without-pending';
}

/** Maps stable presentation while dropping only widgets that cover edited text. */
export function mapLiveInputDerivedDecorations(
  decorations: DecorationSet,
  transaction: Transaction
): DecorationSet {
  // An asynchronous Markdown result is not available in the input transaction.
  // Keep the accepted, bounded presentation provisionally, including distant
  // block heights. Rebase embedded source positions without certifying the old
  // semantics; the authoritative refresh still owns changed syntax/references.
  if (!decorations.size) return decorations;
  const mapped = mapStableLiveDecorations(decorations, transaction.changes, transaction.state)?.decorations
    ?? decorations.map(transaction.changes);
  if (!mapped.size) return mapped;
  const affected: Array<{ from: number; to: number }> = [];
  transaction.changes.iterChangedRanges((_fromA, _toA, fromB, toB) => {
    affected.push({ from: fromB, to: toB });
  });
  if (!affected.length) return mapped;
  // Filter the prepared layers once, even for Replace All. RangeSet may
  // revisit earlier positions in another layer, so use an ordered lookup.
  return updateLivePresentationRanges(mapped, {
    filterFrom: affected[0]!.from,
    filterTo: affected[affected.length - 1]!.to,
    filter: (from, to, decoration) => {
      if (!decoration.spec.widget) return true;
      let low = 0, high = affected.length;
      while (low < high) {
        const mid = (low + high) >>> 1;
        const range = affected[mid]!;
        // A deletion touches both endpoints. An insertion or replacement
        // removes a widget only when its new text overlaps the widget.
        if (range.to < from || (range.to === from && range.from !== range.to)) low = mid + 1;
        else high = mid;
      }
      const range = affected[low];
      return !range || (range.from === range.to ? range.from > to : range.from >= to);
    }
  });
}

function createCodeMirrorLiveInputDerivedWorkPlugin(view: EditorView) {
  type ConsumerRecordState = 'queued' | 'running' | 'settled' | 'cancelled';
  type ConsumerRecord = {
    operation: () => void;
    state: ConsumerRecordState;
  };
  type ConsumerGeneration = {
    state: 'accepting' | 'flushing' | 'settled' | 'cancelled';
    records: Map<object, ConsumerRecord>;
  };
  type FrameConsumerRecordState = 'scheduled-frame' | 'accepted-generation' | 'running';
  type FrameConsumerRecord = {
    operation: () => void;
    frameId: number | null;
    state: FrameConsumerRecordState;
  };

  let consumerGeneration: ConsumerGeneration | null = null;
  let settleGenerationToken = 0;
  let consumerFrameId: number | null = null;
  const immediateConsumers = new Set<object>();
  const runningFrameConsumers = new Set<object>();
  const frameConsumers = new Map<object, FrameConsumerRecord>();
  let disposed = false;
  let lastInputAt: number | null = null;
  let lastChangeWasInput = false;
  let previewFrameId: number | null = null;
  let previewTaskId: number | null = null;
  const hasEditingPreview = (): boolean => view.state.facet(liveInputEditingPreview).some(read => read(view.state));
  const cancelPreviewFrame = (): void => {
    if (previewFrameId !== null) window.cancelAnimationFrame(previewFrameId);
    if (previewTaskId !== null) window.clearTimeout(previewTaskId);
    previewFrameId = null;
    previewTaskId = null;
  };
  const scheduleEditingPreview = (): void => {
    if (previewFrameId !== null || previewTaskId !== null || disposed || !hasEditingPreview()
      || view.state.field(liveInputDerivedWorkPhaseField, false)?.phase !== 'pending-input') return;
    // Do not restart this checkpoint on every key: continuous typing must make
    // progress too. Each checkpoint reads the current state, never an old edit.
    previewFrameId = window.requestAnimationFrame(() => {
      previewFrameId = null;
      // Run after this paint opportunity instead of waiting for another frame.
      // On a busy renderer, that extra frame can postpone the first preview
      // through several more inputs before its render is even admitted.
      previewTaskId = window.setTimeout(() => {
        previewTaskId = null;
        const phase = view.state.field(liveInputDerivedWorkPhaseField, false)?.phase;
        if (!disposed && phase === 'pending-input' && hasEditingPreview()) {
          run(() => view.dispatch({ effects: refreshLiveInputEditingPreviewEffect.of(true) }));
        }
      }, 0);
    });
  };
  const remainingQuietTime = (delayMs: number): number => lastInputAt === null
    ? delayMs : Math.max(0, delayMs - (performance.now() - lastInputAt));
  // Keep a pressed widget button alive until its pointer gesture ends.
  // Primary input still commits; only the later full derived rebuild waits.
  const activePointers = new Set<number>();
  const pointerOwner = view.dom.ownerDocument.defaultView;
  const pointerListeners = new AbortController();
  const pointerOptions = { capture: true, signal: pointerListeners.signal };
  view.dom.addEventListener('pointerdown', (event) => {
    if (event.button === 0 && (event.buttons & 1) !== 0
      && event.target instanceof Element && event.target.closest('button')) {
      activePointers.add(event.pointerId);
    }
  }, pointerOptions);
  const endPointer = (event: PointerEvent): void => { activePointers.delete(event.pointerId); };
  pointerOwner?.addEventListener('pointerup', endPointer, pointerOptions);
  pointerOwner?.addEventListener('pointercancel', endPointer, pointerOptions);
  const clearPointers = (): void => { activePointers.clear(); };
  const reconcilePointer = (event: PointerEvent): void => {
    // A release outside the Webview may have no matching up or blur here.
    // Re-entry reports the current buttons, so it can retire that stale hold.
    if ((event.buttons & 1) === 0) activePointers.delete(event.pointerId);
  };
  pointerOwner?.addEventListener('pointermove', reconcilePointer, pointerOptions);
  pointerOwner?.addEventListener('pointerover', reconcilePointer, pointerOptions);
  pointerOwner?.addEventListener('blur', clearPointers, pointerOptions);
  pointerOwner?.addEventListener('pagehide', clearPointers, pointerOptions);
  view.dom.ownerDocument.addEventListener('visibilitychange', () => {
    if (view.dom.ownerDocument.hidden) clearPointers();
  }, pointerOptions);
  const reportError = (error: unknown): void => {
    console.error('[MEO live input] derived refresh failed', error);
  };
  const run = (operation: () => void): void => {
    try {
      operation();
    } catch (error) {
      reportError(error);
    }
  };
  const cancelConsumerGeneration = (): void => {
    settleGenerationToken += 1;
    if (consumerFrameId !== null) {
      window.cancelAnimationFrame(consumerFrameId);
      consumerFrameId = null;
    }
    const generation = consumerGeneration;
    if (!generation || generation.state === 'cancelled') return;
    generation.state = 'cancelled';
    for (const record of generation.records.values()) record.state = 'cancelled';
    generation.records.clear();
  };
  const cancelFrameConsumers = (): void => {
    for (const record of frameConsumers.values()) {
      if (record.frameId !== null) window.cancelAnimationFrame(record.frameId);
    }
    frameConsumers.clear();
    runningFrameConsumers.clear();
  };
  const closeConsumerGenerationAfterTransactionFailure = (error: unknown): unknown => {
    let failure = error;
    try {
      view.dispatch({
        effects: cancelLiveInputDerivedWorkEffect.of(true),
        annotations: Transaction.addToHistory.of(false)
      });
    } catch (cleanupError) {
      failure = new AggregateError(
        [error, cleanupError],
        'Live derived transaction and cleanup failed'
      );
    } finally {
      // The cancel transaction normally reaches the plugin update above. Keep
      // local closure unconditional so a second StateField failure cannot
      // retain records or a late observer checkpoint.
      cancelConsumerGeneration();
      cancelFrameConsumers();
    }
    return failure;
  };
  const queueConsumer = (
    generation: ConsumerGeneration,
    key: object,
    operation: () => void
  ): void => {
    const existing = generation.records.get(key);
    if (!existing) {
      generation.records.set(key, { operation, state: 'queued' });
      return;
    }
    if (existing.state === 'queued') existing.operation = operation;
    // A stable key already running or settled represents this generation's
    // invalidation. Recursive requests cannot create a retained ghost record.
  };
  const consumeFrameConsumer = (key: object, record: FrameConsumerRecord): void => {
    if (frameConsumers.get(key) !== record) return;
    frameConsumers.delete(key);
    record.state = 'running';
    runningFrameConsumers.add(key);
    try {
      record.operation();
    } finally {
      runningFrameConsumers.delete(key);
    }
  };
  const queueFrameConsumer = (
    generation: ConsumerGeneration,
    key: object,
    record: FrameConsumerRecord
  ): void => {
    if (record.frameId !== null) {
      window.cancelAnimationFrame(record.frameId);
      record.frameId = null;
    }
    record.state = 'accepted-generation';
    queueConsumer(generation, key, () => consumeFrameConsumer(key, record));
  };
  const adoptFrameConsumers = (): void => {
    if (frameConsumers.size === 0) return;
    const generation = currentConsumerGeneration();
    for (const [key, record] of frameConsumers) {
      queueFrameConsumer(generation, key, record);
    }
  };
  const startConsumerGeneration = (): ConsumerGeneration => {
    cancelConsumerGeneration();
    consumerGeneration = {
      state: 'accepting',
      records: new Map()
    };
    for (const [key, record] of frameConsumers) {
      queueFrameConsumer(consumerGeneration, key, record);
    }
    return consumerGeneration;
  };
  const currentConsumerGeneration = (): ConsumerGeneration => {
    if (!consumerGeneration || consumerGeneration.state === 'cancelled'
      || consumerGeneration.state === 'settled') {
      return startConsumerGeneration();
    }
    return consumerGeneration;
  };
  const drainConsumerGeneration = (generation: ConsumerGeneration): number => {
    let ran = 0;
    const started = largeDocument ? performance.now() : 0;
    generation.state = 'flushing';
    // Consumer keys are stable, caller-owned identities. Draining queued
    // records dynamically includes cross-key requests while each key can run
    // at most once, so same-key recursion cannot produce an infinite drain.
    while (generation === consumerGeneration && generation.state === 'flushing') {
      const next = [...generation.records.values()].find((record) => record.state === 'queued');
      if (!next) break;
      next.state = 'running';
      ran += 1;
      run(next.operation);
      if (generation === consumerGeneration && next.state === 'running') {
        next.state = 'settled';
      }
      // A consumer cannot be interrupted, but several consumers must not turn
      // one accepted update into an unbounded main-thread task.
      if (largeDocument && performance.now() - started >= LARGE_DOCUMENT_CONSUMER_SLICE_MS) break;
    }
    return ran;
  };
  const isCurrentConsumerGeneration = (generation: ConsumerGeneration): boolean => (
    generation === consumerGeneration && generation.state !== 'cancelled'
  );
  const scheduleConsumerCheckpoint = (
    generation: ConsumerGeneration,
    quietCandidate: boolean,
    afterPaint = false
  ): void => {
    const settleToken = settleGenerationToken += 1;
    if (consumerFrameId !== null) {
      window.cancelAnimationFrame(consumerFrameId);
      consumerFrameId = null;
    }
    // Each callback runs after observer delivery for the preceding drain.
    // A zero-work round becomes a quiet candidate and must survive one more
    // checkpoint before committed-refresh may settle.
    const checkpoint = () => {
      if (settleToken !== settleGenerationToken
        || disposed || isLiveInputDerivedWorkPending(view.state)
        || !isCurrentConsumerGeneration(generation)) return;
      const ran = drainConsumerGeneration(generation);
      if (!isCurrentConsumerGeneration(generation)) return;
      if (ran > 0) {
        scheduleConsumerCheckpoint(generation, false, largeDocument);
        return;
      }
      if (!quietCandidate) {
        scheduleConsumerCheckpoint(generation, true);
        return;
      }
      generation.state = 'settled';
      try {
        if (view.state.field(liveInputDerivedWorkPhaseField, false)?.phase === 'committed-refresh') {
          view.dispatch({
            effects: settleLiveInputDerivedWorkEffect.of(true),
            annotations: Transaction.addToHistory.of(false)
          });
        }
        scheduleOutstandingFrameConsumers();
      } catch (error) {
        reportError(closeConsumerGenerationAfterTransactionFailure(error));
      }
    };
    if (afterPaint) {
      // A single RAF still runs before layout/paint. A second RAF gives the
      // accepted text or previous batch an actual presentation opportunity.
      consumerFrameId = window.requestAnimationFrame(() => {
        if (settleToken !== settleGenerationToken || disposed) return;
        consumerFrameId = window.requestAnimationFrame(() => {
          consumerFrameId = null;
          checkpoint();
        });
      });
    } else queueMicrotask(checkpoint);
  };
  const flushConsumers = (): void => {
    if (disposed || isLiveInputDerivedWorkPending(view.state)) return;
    const generation = currentConsumerGeneration();
    if (largeDocument) {
      scheduleConsumerCheckpoint(generation, false, true);
      return;
    }
    const ran = drainConsumerGeneration(generation);
    scheduleConsumerCheckpoint(generation, ran === 0);
  };
  const requestConsumer = (key: object, operation: () => void): void => {
    if (disposed) return;
    const phase = view.state.field(liveInputDerivedWorkPhaseField, false)?.phase;
    if (isLiveInputDerivedWorkPending(view.state) || phase === 'committed-refresh') {
      queueConsumer(currentConsumerGeneration(), key, operation);
      return;
    }
    if (immediateConsumers.has(key)) return;
    immediateConsumers.add(key);
    try {
      run(operation);
    } finally {
      immediateConsumers.delete(key);
    }
  };
  const getDesiredFrameConsumer = (key: object, operation: () => void): FrameConsumerRecord => {
    const existing = frameConsumers.get(key);
    if (existing) {
      existing.operation = operation;
      return existing;
    }
    const record: FrameConsumerRecord = { operation, frameId: null, state: 'scheduled-frame' };
    frameConsumers.set(key, record);
    return record;
  };
  const scheduleFrameConsumer = (key: object, record: FrameConsumerRecord): void => {
    if (record.frameId !== null || disposed || frameConsumers.get(key) !== record) return;
    record.state = 'scheduled-frame';
    const frameId = window.requestAnimationFrame(() => {
      if (frameConsumers.get(key) !== record || record.frameId !== frameId) return;
      record.frameId = null;
      requestConsumer(key, () => consumeFrameConsumer(key, record));
    });
    record.frameId = frameId;
  };
  function scheduleOutstandingFrameConsumers(): void {
    if (disposed || isLiveInputDerivedWorkPending(view.state)
      || view.state.field(liveInputDerivedWorkPhaseField, false)?.phase === 'committed-refresh') return;
    for (const [key, record] of frameConsumers) {
      if (largeDocument) requestConsumerOnFrame(key, record.operation);
      else scheduleFrameConsumer(key, record);
    }
  }
  const requestConsumerOnFrame = (key: object, operation: () => void): void => {
    if (disposed || immediateConsumers.has(key) || runningFrameConsumers.has(key)) return;
    const record = getDesiredFrameConsumer(key, operation);
    const phase = view.state.field(liveInputDerivedWorkPhaseField, false)?.phase;
    if (isLiveInputDerivedWorkPending(view.state) || phase === 'committed-refresh') {
      queueFrameConsumer(currentConsumerGeneration(), key, record);
      return;
    }
    if (largeDocument) {
      const generation = currentConsumerGeneration();
      queueFrameConsumer(generation, key, record);
      if (consumerFrameId === null) scheduleConsumerCheckpoint(generation, false, true);
      return;
    }
    scheduleFrameConsumer(key, record);
  };
  const hasAcceptedConsumerWork = (): boolean => {
    const generation = consumerGeneration;
    return Boolean(generation && generation.state !== 'cancelled'
      && [...generation.records.values()].some((record) => record.state === 'queued'));
  };
  const hasAcceptedFrameDesired = (): boolean => (
    [...frameConsumers.values()].some((record) => record.state === 'accepted-generation')
  );
  let largeDocument = view.state.facet(liveInputDerivedWorkLargeDocumentFacet);
  const canRequestIdle = typeof window.requestIdleCallback === 'function';
  let nextDeferredTaskId = 1;
  const deferredTasks = new Map<number, {
    idleId: number | null;
    quietTimerId: number | null;
  }>();
  const requestLargeDocumentDeferred = (
    callback: () => void,
    timeoutMs: number
  ): number => {
    const taskId = nextDeferredTaskId++;
    const task = { idleId: null as number | null, quietTimerId: null as number | null };
    deferredTasks.set(taskId, task);
    // Painted text frames already consume part of the input quiet window.
    // Keep its deadline instead of adding the entire pause after those frames.
    task.quietTimerId = window.setTimeout(() => {
      task.quietTimerId = null;
      if (!deferredTasks.has(taskId)) return;
      const run = () => {
        if (!deferredTasks.delete(taskId)) return;
        callback();
      };
      task.idleId = canRequestIdle
        ? window.requestIdleCallback(run, { timeout: timeoutMs })
        : window.requestAnimationFrame(run);
    }, remainingQuietTime(LARGE_DOCUMENT_INPUT_QUIET_MS));
    return taskId;
  };
  const cancelLargeDocumentDeferred = (taskId: number): void => {
    const task = deferredTasks.get(taskId);
    if (!task) return;
    deferredTasks.delete(taskId);
    if (task.quietTimerId !== null) window.clearTimeout(task.quietTimerId);
    if (task.idleId !== null) {
      if (canRequestIdle) window.cancelIdleCallback(task.idleId);
      else window.cancelAnimationFrame(task.idleId);
    }
  };
  const schedulerOptions = {
    requestFrame: (callback: () => void) => window.requestAnimationFrame(() => callback()),
    cancelFrame: (frameId: number) => window.cancelAnimationFrame(frameId),
    // Renderer owners may yield while measuring. Rebuilding in those gaps can
    // turn a tiny split edit into a second-long wait.
    shouldWaitForPresentation: () => activePointers.size > 0
      || !isLiveInputDerivedWorkReady(view.state, view),
    apply() {
      try {
        view.dispatch({ effects: refreshLiveInputDerivedWorkEffect.of(true) });
      } catch (error) {
        throw closeConsumerGenerationAfterTransactionFailure(error);
      }
    },
    reportError
  };
  const createScheduler = () => largeDocument
    ? createLiveInputDerivedWorkScheduler({
      ...schedulerOptions,
      requestDeferred: requestLargeDocumentDeferred,
      cancelDeferred: cancelLargeDocumentDeferred
    })
    : createLiveInputDerivedWorkScheduler(schedulerOptions);
  let scheduler = createScheduler();
  return {
    remainingQuietTime,
    lastDocumentChangeWasInput: () => lastChangeWasInput,
    request(key: object, operation: () => void) {
      requestConsumer(key, operation);
    },
    requestOnFrame(key: object, operation: () => void) {
      requestConsumerOnFrame(key, operation);
    },
    completeComposition() {
      const phase = view.state.field(liveInputDerivedWorkPhaseField, false)?.phase;
      if (phase !== 'composing-with-pending' && phase !== 'composing-without-pending') return;
      adoptFrameConsumers();
      const resumeAcceptedWork = phase === 'composing-without-pending'
        && (hasAcceptedConsumerWork() || hasAcceptedFrameDesired());
      view.dispatch({
        effects: [
          completeLiveInputCompositionEffect.of(true),
          ...(resumeAcceptedWork ? [resumeLiveInputAcceptedWorkEffect.of(true)] : [])
        ],
        annotations: Transaction.addToHistory.of(false)
      });
    },
    update(update: { transactions: readonly Transaction[] }) {
      const nextLargeDocument = view.state.facet(liveInputDerivedWorkLargeDocumentFacet);
      if (nextLargeDocument !== largeDocument) {
        scheduler.dispose();
        largeDocument = nextLargeDocument;
        scheduler = createScheduler();
      }
      for (const transaction of update.transactions) {
        if (transaction.docChanged) {
          lastInputAt = performance.now();
          const provenance = transaction.annotation(liveInputDerivedWorkProvenance);
          if (provenance !== 'automatic-normalization') {
            lastChangeWasInput = provenance === 'nested-input-projection' || transaction.isUserEvent('input');
          }
        }
        const beginsComposition = transaction.effects.some((effect) => effect.is(beginLiveInputCompositionEffect));
        const changesComposition = transaction.effects.some((effect) => effect.is(changeLiveInputCompositionEffect));
        const completesComposition = transaction.effects.some((effect) => effect.is(completeLiveInputCompositionEffect));
        const defersInput = transaction.effects.some((effect) => effect.is(deferLiveInputDerivedWorkEffect));
        const resumesAcceptedWork = transaction.effects.some((effect) => effect.is(resumeLiveInputAcceptedWorkEffect));
        const supersedes = transaction.effects.some((effect) => effect.is(supersedeLiveInputDerivedWorkEffect));
        const cancels = transaction.effects.some((effect) => effect.is(cancelLiveInputDerivedWorkEffect));
        const refreshes = transaction.effects.some((effect) => effect.is(refreshLiveInputDerivedWorkEffect));

        if (beginsComposition || changesComposition) {
          scheduler.cancelPending();
          cancelPreviewFrame();
        }
        if (supersedes || cancels) {
          scheduler.cancelPending();
          cancelPreviewFrame();
          cancelConsumerGeneration();
          cancelFrameConsumers();
          continue;
        }
        if (changesComposition || defersInput) {
          startConsumerGeneration();
        } else if (beginsComposition) {
          adoptFrameConsumers();
        }
        if ((completesComposition || defersInput || resumesAcceptedWork)
          && transaction.state.field(liveInputDerivedWorkPhaseField, false)?.phase === 'pending-input') {
          scheduler.documentChanged();
          scheduleEditingPreview();
        }
        if (isLiveInputDerivedWorkPending(view.state) && syntaxTree(transaction.startState) !== syntaxTree(transaction.state)) scheduleEditingPreview();
        if (refreshes) {
          queueMicrotask(flushConsumers);
        }
      }
    },
    destroy() {
      disposed = true;
      pointerListeners.abort();
      activePointers.clear();
      scheduler.dispose();
      cancelPreviewFrame();
      for (const taskId of [...deferredTasks.keys()]) cancelLargeDocumentDeferred(taskId);
      cancelConsumerGeneration();
      cancelFrameConsumers();
      immediateConsumers.clear();
    }
  };
}

const codeMirrorLiveInputDerivedWorkPlugin = ViewPlugin.define(
  createCodeMirrorLiveInputDerivedWorkPlugin
);

/** Count rendering/paint waits toward the same accepted input quiet window. */
export function liveInputQuietDelay(view: EditorView, delayMs: number): number {
  return view.plugin(codeMirrorLiveInputDerivedWorkPlugin)?.remainingQuietTime(delayMs) ?? delayMs;
}

/** Read-only provenance; presentation-only refreshes do not retire the input. */
export function lastDocumentChangeWasInput(view: EditorView): boolean {
  return view.plugin(codeMirrorLiveInputDerivedWorkPlugin)?.lastDocumentChangeWasInput() ?? false;
}

export function beginLiveInputComposition(view: EditorView): void {
  if (!view.plugin(codeMirrorLiveInputDerivedWorkPlugin)) return;
  view.dispatch({
    effects: beginLiveInputCompositionEffect.of(true),
    annotations: Transaction.addToHistory.of(false)
  });
}

export function completeLiveInputComposition(view: EditorView): void {
  view.plugin(codeMirrorLiveInputDerivedWorkPlugin)?.completeComposition();
}

/**
 * The sole asynchronous derived-work entry for an Editor. A stable consumer key
 * coalesces repeated requests while the primary text frame owns presentation.
 */
export function requestLiveInputDerivedWork(
  view: EditorView,
  consumerKey: object,
  operation: () => void
): void {
  const plugin = view.plugin(codeMirrorLiveInputDerivedWorkPlugin);
  if (plugin) plugin.request(consumerKey, operation);
  else operation();
}

/**
 * Coalesces a stable consumer's latest invalidation through the Editor's frame
 * and input-generation currentness. Callers do not own a frame or generation.
 */
export function requestLiveInputDerivedWorkOnFrame(
  view: EditorView,
  consumerKey: object,
  operation: () => void
): void {
  const plugin = view.plugin(codeMirrorLiveInputDerivedWorkPlugin);
  if (plugin) plugin.requestOnFrame(consumerKey, operation);
  else window.requestAnimationFrame(operation);
}

function isHistoryTransaction(transaction: Transaction): boolean {
  const userEvent = transaction.annotation(Transaction.userEvent);
  return typeof userEvent === 'string'
    && (userEvent === 'undo' || userEvent === 'redo'
      || userEvent.startsWith('undo.') || userEvent.startsWith('redo.'));
}

export function liveInputDerivedWorkExtensions(options: { readonly largeDocument?: boolean } = {}): Extension[] {
  return [
    liveInputDerivedWorkLargeDocumentFacet.of(options.largeDocument === true),
    EditorState.transactionExtender.of((transaction) => {
      if (!transaction.docChanged) return null;
      const phase = transaction.startState.field(liveInputDerivedWorkPhaseField, false)?.phase ?? 'idle';
      const provenance = transaction.annotation(liveInputDerivedWorkProvenance);
      if (transaction.effects.some((effect) => effect.is(supersedeLiveInputDerivedWorkEffect))) {
        return null;
      }
      // Deletion and history accept text immediately, just like insertion. The
      // replacement revision's background facts must arrive before rebuilding
      // Live; an empty pending parse must never become a source-only frame.
      if ((isHistoryTransaction(transaction) || transaction.isUserEvent('delete'))
        && usesLargeDocumentDerivedWorkBudget(transaction.startState)) {
        return { effects: deferLiveInputDerivedWorkEffect.of(true) };
      }
      if (isHistoryTransaction(transaction) && phase !== 'idle') {
        return { effects: supersedeLiveInputDerivedWorkEffect.of(true) };
      }
      if (transaction.isUserEvent('input.type.compose')) {
        return { effects: changeLiveInputCompositionEffect.of(true) };
      }
      if (provenance !== undefined) {
        return { effects: deferLiveInputDerivedWorkEffect.of(true) };
      }
      if (phase === 'composing-with-pending' || phase === 'composing-without-pending') {
        return { effects: changeLiveInputCompositionEffect.of(true) };
      }
      if (transaction.isUserEvent('input')) {
        return { effects: deferLiveInputDerivedWorkEffect.of(true) };
      }
      if (phase === 'pending-input') {
        return { effects: supersedeLiveInputDerivedWorkEffect.of(true) };
      }
      return null;
    }),
    liveInputDerivedWorkPhaseField,
    codeMirrorLiveInputDerivedWorkPlugin
  ];
}
