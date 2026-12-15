import { readDocumentTextProjection } from '../application/documentTextProjection';
import type { Text } from '@codemirror/state';
import { lintMaxCharacters, lintMaxLines, validFix, type LintFix, type CheckPreference, type LintPreferences,
  type LintReport, type MarkdownlintEvent } from '../../../src/protocol/markdownlint';
import type { SerializedDiagnostic } from '../../../src/protocol/diagnostics';

type State = 'idle' | 'checking' | 'failed' | 'limited' | 'partial' | 'changed' | 'skipped';
type FixResult = 'applied' | 'unchanged' | 'stale' | 'blocked' | 'failed';
type Job = { saving?: boolean; doc: Text; controller: AbortController; promise: Promise<void> };

type ManualFix = Exclude<LintFix, 'onSave'>;
function ruleCounts(report: LintReport) {
  if (report.page) return report.page.counts;
  const counts: Record<string, number> = {};
  for (const { code } of report.lint) counts[code] = (counts[code] ?? 0) + 1;
  return counts;
}

// Count only confirmed decreases in selected rules across the whole document.
// Formatting can reveal new findings and move other matches between pages.
function confirmedFixes(targets: ManualFix, before: Record<string, number>, report: LintReport) {
  const after = ruleCounts(report);
  const selected = new Map<string, number>();
  for (const { code } of targets) selected.set(code, (selected.get(code) ?? 0) + 1);
  let resolved = 0;
  for (const [code, size] of selected) {
    resolved += Math.min(size, Math.max(0, (before[code] ?? 0) - (after[code] ?? 0)));
  }
  return resolved;
}

export function createMarkdownlint(options: {
  document(): Text | undefined;
  bounded(): boolean;
  prepare(): { text: string; applyText(next: string): boolean } | null;
  request(text: string, signal: AbortSignal, fix?: LintFix, page?: number): Promise<LintReport | null>;
  configure(change: CheckPreference): Promise<boolean>;
  applied?(count: number | undefined): void;
  changed(refresh: boolean): void;
}) {
  let prefs: LintPreferences = { run: 'off', fixOnSave: false, writing: false };
  let state: State = 'idle';
  let cached: { doc: Text; report: LintReport } | undefined;
  let pending: Job | undefined;
  let page = 0;
  let knownIssues = false;
  function remember(doc: Text, report: LintReport) {
    cached = { doc, report };
    page = report.page?.index ?? 0;
    knownIssues = report.lint.length > 0;
    state = report.partial ? 'partial' : 'idle';
  }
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
    if (tooLarge(doc) || prefs.run === 'manual' || prefs.run === 'onSave') return;
    if (bounded(doc) && prefs.run !== 'onType') return;
    // Automatic work never materializes a draft until typing has stopped.
    timer = setTimeout(() => { void check(false); }, bounded(doc) ? 1800 : initial ? 250 : 900);
  }
  function check(manual: boolean, force = false, targetPage = page,
    repair?: { targets: ManualFix; before: Record<string, number> }): Promise<void> {
    const doc = options.document();
    if (!enabled() || !doc || disposed) return Promise.resolve();
    if (pending?.doc === doc) return pending.promise;
    if (!force && current() && targetPage === page) return Promise.resolve();
    stop();
    if (tooLarge(doc)) {
      state = 'limited';
      options.changed(false);
      return Promise.resolve();
    }
    state = 'checking';
    options.changed(false);
    const controller = new AbortController();
    const promise = options.request(readDocumentTextProjection(doc), controller.signal, undefined, targetPage).then(report => {
      if (controller.signal.aborted || doc !== options.document()) return;
      if (report) remember(doc, report);
      else { cached = undefined; state = 'failed'; }
      if (repair) options.applied?.(report ? confirmedFixes(repair.targets, repair.before, report) : undefined);
      options.changed(!manual);
    }).finally(() => { if (pending?.controller === controller) pending = undefined; });
    pending = { doc, controller, promise };
    return promise;
  }

  let manualFix: Promise<FixResult> | undefined;
  let saveFix: Promise<void> | undefined;
  async function apply(fix: LintFix): Promise<FixResult> {
    const saving = fix === 'onSave';
    const doc = options.document();
    if (!enabled() || !doc || tooLarge(doc) || disposed || (saving && bounded(doc))) return 'blocked';
    if (!saving && (saveFix || !current() || !validFix(fix))) return 'stale';
    const draft = options.prepare();
    if (!draft) return 'blocked';
    if (options.document() !== doc) return 'stale';
    let outcome: FixResult = 'stale';
    stop();
    const controller = new AbortController();
    const timeout = saving ? setTimeout(() => controller.abort(), 400) : undefined;
    state = 'checking';
    options.changed(false);
    const promise = options.request(draft.text, controller.signal, fix, saving ? 0 : page).catch(() => null).then(report => {
      if (disposed || doc !== options.document() || controller !== pending?.controller) return;
      pending = undefined;
      if (saving && !prefs.fixOnSave) {
        const prior = current();
        state = !prior ? 'changed' : prior.partial ? 'partial' : 'idle';
      } else if (!report || controller.signal.aborted) {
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
            void check(false, true, page, { targets: fix, before: ruleCounts(report) });
          }
          return;
        }
      } else {
        outcome = 'unchanged';
        remember(doc, report);
      }
      options.changed(true);
    }).finally(() => clearTimeout(timeout));
    pending = { doc, controller, promise, saving };
    await promise;
    return outcome;
  }
  function fix(target: ManualFix) {
    return manualFix ??= apply(target).finally(() => { manualFix = undefined; });
  }
  return {
    get preferences() { return prefs; },
    get mode() { return prefs.run; },
    get state() { return state; },
    get page() { return current()?.page; },
    get hasFindings() { return knownIssues && state !== 'limited'; },
    get findings() { return current()?.lint ?? []; },
    merge(diagnostics: SerializedDiagnostic[]): SerializedDiagnostic[] {
      if (!enabled()) return diagnostics;
      return [...diagnostics.filter(item => item.source !== 'markdownlint'), ...this.findings];
    },
    configure: options.configure,
    accept(event: MarkdownlintEvent) {
      const changedMode = prefs.run !== event.run;
      const changedRules = JSON.stringify(prefs.rules ?? {}) !== JSON.stringify(event.rules ?? {});
      prefs = event;
      if (event.reason === 'settings' && !changedMode && !changedRules) {
        if (!event.fixOnSave && pending?.saving) pending.controller.abort();
        return;
      }
      if (event.reason === 'save') {
        if (enabled() && prefs.run !== 'manual') void check(false);
        return;
      }
      stop();
      cached = undefined;
      state = 'idle';
      page = 0; knownIssues = false;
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
      const clear = knownIssues || !!cached || !!pending;
      page = 0; knownIssues = false;
      schedule(true);
      if (clear) options.changed(false);
    },
    check: (manual: boolean, force = false) => check(manual, force),
    selectPage: (index: number) => check(false, true, index), fix,
    beforeSave() {
      // Never let an interactive repair consume the native save deadline.
      if (!enabled() || !prefs.fixOnSave || manualFix) return;
      return saveFix ??= apply('onSave').then(() => {}).finally(() => { saveFix = undefined; });
    },
    dispose() { disposed = true; stop(); cached = undefined; }
  };
}
