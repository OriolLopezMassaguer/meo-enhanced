import type { EditorView } from '@codemirror/view';
import { bindEditableLinkHover, type LinkPointer } from './linkGesture';
import { tablePasteLimitEvent } from './tableClipboard';

type WidgetInteractions = {
  linkAtPointer(event: LinkPointer, view: EditorView): string;
  openLinkIfModifierClick(event: PointerEvent, view: EditorView): boolean;
  openHref(href: string, view: EditorView): void;
  setTableInteractionActive(active: boolean, owner?: HTMLElement | null): void;
  onTablePasteLimit?: () => void;
  onTableSelectionChange(): void;
  onNativeHtmlPointerDown(): void;
};

/** Widgets may filter CodeMirror events. Keep their DOM and window listeners scoped to one view. */
export function bindEditorWidgetInteractions(view: EditorView, actions: WidgetInteractions) {
  const lifetime = new AbortController();
  const { signal } = lifetime;
  const { dom } = view;
  let selectionQueued = false;
  const resetLinkHover = bindEditableLinkHover(view, actions.linkAtPointer, signal);
  dom.addEventListener('pointerdown', event => {
    if (event.button === 0 && event.target instanceof HTMLTextAreaElement && event.target.closest('.meo-md-html-table-shell')) {
      actions.openLinkIfModifierClick(event, view);
    }
  }, { capture: true, signal });
  dom.addEventListener('meo-table-interaction', event => {
    const detail: unknown = event instanceof CustomEvent ? event.detail : null;
    const active = Boolean(detail && typeof detail === 'object' && 'active' in detail && detail.active);
    const owner = detail && typeof detail === 'object' && 'owner' in detail && detail.owner instanceof HTMLElement
      ? detail.owner : null;
    if (active) actions.setTableInteractionActive(true, owner);
    // Widget disposal may occur during a CodeMirror DOM update. The editor checks
    // that the releasing widget still owns the interaction when this runs.
    else queueMicrotask(() => { if (!signal.aborted) actions.setTableInteractionActive(false, owner); });
  }, { signal });
  if (actions.onTablePasteLimit) dom.addEventListener(tablePasteLimitEvent, actions.onTablePasteLimit, { signal });
  dom.addEventListener('meo-open-link', event => {
    const detail: unknown = event instanceof CustomEvent ? event.detail : null;
    const href = detail && typeof detail === 'object' && 'href' in detail ? detail.href : null;
    if (typeof href === 'string' && href) actions.openHref(href, view);
  }, { signal });
  dom.addEventListener('meo-activate-image', event => {
    const detail: unknown = event instanceof CustomEvent ? event.detail : null;
    const from = detail && typeof detail === 'object' && 'from' in detail ? detail.from : null;
    if (typeof from !== 'number' || !Number.isInteger(from)) return;
    actions.setTableInteractionActive(false);
    const anchor = Math.max(0, Math.min(from + 1, view.state.doc.length));
    view.dispatch({ selection: { anchor } });
    view.focus();
  }, { signal });
  dom.addEventListener('meo-table-selection-change', () => {
    if (selectionQueued) return;
    selectionQueued = true;
    // Read the final selection once, even if no selection transaction follows.
    queueMicrotask(() => {
      selectionQueued = false;
      if (!signal.aborted) actions.onTableSelectionChange();
    });
  }, { signal });
  dom.addEventListener('pointerdown', event => {
    if (event.target instanceof Element && event.target.closest('.meo-md-html-content')) actions.onNativeHtmlPointerDown();
  }, { capture: true, signal });

  return {
    resetLinkHover,
    dispose() {
      lifetime.abort();
      resetLinkHover();
    }
  };
}
