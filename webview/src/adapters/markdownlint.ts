import { readDocumentTextProjection } from '../application/documentTextProjection';
import type { Text } from '@codemirror/state';
import { lintMaxCharacters, lintMaxLines, validFix, type LintFix, type CheckPreference, type LintPreferences,
  type LintReport, type MarkdownlintEvent } from '../../../src/protocol/markdownlint';
import type { SerializedDiagnostic } from '../../../src/protocol/diagnostics';

type State = 'idle' | 'checking' | 'failed' | 'limited' | 'partial' | 'changed' | 'skipped';
type FixResult = 'applied' | 'unchanged' | 'stale' | 'blocked' | 'failed';
type Job = { doc: Text; controller: AbortController; promise: Promise<void> };

export function createMarkdownlint(options: {
  document(): Text | undefined;
  bounded(): boolean;
  prepare(): { text: string; applyText(next: string): boolean } | null;
  request(text: string, signal: AbortSignal, fix?: LintFix): Promise<LintReport | null>;
  configure(change: CheckPreference): Promise<boolean>;
  applied?(count: number): void;
  changed(refresh: boolean): void;
}) {
  let prefs: LintPreferences = { run: 'off', fixOnSave: false, writing: false };
  let state: State = 'idle';
  let cached: { doc: Text; report: LintReport } | undefined;
  let pending: Job | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let disposed = false;
  const enabled = () => prefs.run !== 'off';
  const current = () => cached?.doc === options.document() ? cached?.report : undefined;
  const tooLarge = (doc: Text) => doc.length > lintMaxCharacters || doc.lines > lintMaxLines;
  const bounded = (doc: Text) => options.bounded() || doc.length > 75_000 || doc.lines > 2000;
  function stop() {
    clearTimeout(timer);
    pending?.controller.abort();
    pending = undefined;
  }
  function schedule(initial: boolean) {
    if (!enabled() || disposed) return;
    stop();
    cached = undefined;
    const doc = options.document();
    if (!doc) return;
    state = tooLarge(doc) ? 'limited' : 'changed';
    if (tooLarge(doc) || prefs.run === 'manual' || prefs.run === 'onSave' && !initial) return;
    if (bounded(doc) && prefs.run !== 'onType') return;
    // Automatic work never materializes a draft until typing has stopped.
    timer = setTimeout(() => { void check(false); }, bounded(doc) ? 1800 : initial ? 250 : 900);
  }
  function check(manual: boolean, force = false): Promise<void> {
    const doc = options.document();
    if (!enabled() || !doc || disposed) return Promise.resolve();
    if (pending?.doc === doc) return pending.promise;
    if (!force && current()) return Promise.resolve();
    stop();
    if (tooLarge(doc)) {
      state = 'limited';
      options.changed(false);
      return Promise.resolve();
    }
    state = 'checking';
    options.changed(false);
    const controller = new AbortController();
    const promise = options.request(readDocumentTextProjection(doc), controller.signal).then(report => {
      if (controller.signal.aborted || doc !== options.document()) return;
      cached = report ? { doc, report } : undefined;
      state = !report ? 'failed' : report.partial ? 'partial' : 'idle';
      options.changed(!manual);
    }).finally(() => { if (pending?.controller === controller) pending = undefined; });
    pending = { doc, controller, promise };
    return promise;
  }

  let fixing: Promise<FixResult> | undefined;
  async function apply(fix: LintFix): Promise<FixResult> {
    const saving = fix === 'onSave';
    const doc = options.document();
    if (!enabled() || !doc || tooLarge(doc) || disposed || (saving && bounded(doc))) return 'blocked';
    if (!saving && (!current() || !validFix(fix))) return 'stale';
    const draft = options.prepare();
    if (!draft) return 'blocked';
    if (options.document() !== doc) return 'stale';
    let outcome: FixResult = 'stale';
    stop();
    const controller = new AbortController();
    const timeout = saving ? setTimeout(() => controller.abort(), 400) : undefined;
    state = 'checking';
    options.changed(false);
    const promise = options.request(draft.text, controller.signal, fix).catch(() => null).then(report => {
      if (disposed || doc !== options.document() || controller !== pending?.controller) return;
      pending = undefined;
      if (!report || controller.signal.aborted) {
        outcome = 'failed';
        state = saving ? 'skipped' : 'failed';
      } else if (report.fixed !== undefined && report.fixed !== draft.text) {
        if (!draft.applyText(report.fixed)) {
          outcome = 'blocked';
          state = 'changed';
        } else {
          outcome = 'applied';
          cached = undefined;
          if (!saving) {
            options.applied?.(fix.length);
            void check(false, true);
          }
          return;
        }
      } else {
        outcome = 'unchanged';
        cached = { doc, report };
        state = report.partial ? 'partial' : 'idle';
      }
      options.changed(true);
    }).finally(() => clearTimeout(timeout));
    pending = { doc, controller, promise };
    await promise;
    return outcome;
  }
  function fix(target: LintFix) {
    return fixing ??= apply(target).finally(() => { fixing = undefined; });
  }
  return {
    get preferences() { return prefs; },
    get mode() { return prefs.run; },
    get state() { return state; },
    get findings() { return current()?.lint ?? []; },
    merge(diagnostics: SerializedDiagnostic[]): SerializedDiagnostic[] {
      if (!enabled()) return diagnostics;
      return [...diagnostics.filter(item => item.source !== 'markdownlint'), ...this.findings];
    },
    configure: options.configure,
    accept(event: MarkdownlintEvent) {
      const changedMode = prefs.run !== event.run;
      prefs = event;
      if (event.reason === 'settings' && !changedMode) return;
      if (event.reason === 'save') {
        if (enabled() && prefs.run !== 'manual') void check(false);
        return;
      }
      stop();
      cached = undefined;
      state = 'idle';
      schedule(true);
      options.changed(true);
    },
    edited() {
      if (!enabled()) return;
      const clear = !!cached || !!pending;
      schedule(false);
      // A CodeMirror update listener cannot dispatch another transaction synchronously.
      if (clear) queueMicrotask(() => { if (!disposed) options.changed(false); });
    },
    mounted() {
      const clear = !!cached || !!pending;
      schedule(true);
      if (clear) options.changed(false);
    },
    check, fix,
    beforeSave() {
      if (enabled() && prefs.fixOnSave) return fix('onSave').then(() => {});
    },
    dispose() { disposed = true; stop(); cached = undefined; }
  };
}
