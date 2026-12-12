import type { EditorView } from '@codemirror/view';

type ModifierPointerEvent = Pick<MouseEvent, 'altKey' | 'ctrlKey' | 'metaKey' | 'shiftKey'>;
export type LinkPointer = Pick<MouseEvent, 'target' | 'clientX' | 'clientY'>;

export function isPrimaryModifierPointerClick(event: ModifierPointerEvent): boolean {
  if (event.altKey || event.shiftKey) {
    return false;
  }
  return event.metaKey || event.ctrlKey;
}

/** Observe modifier changes even when another control has keyboard focus. */
export function bindEditableLinkHover(
  view: EditorView,
  linkAtPointer: (event: LinkPointer, view: EditorView) => string,
  signal: AbortSignal
) {
  const { dom, contentDOM } = view;
  const ownerWindow = dom.ownerDocument.defaultView;
  let hover: { x: number; y: number } | null = null;
  let hoveringLink = false;

  function setLinkCursor(active: boolean) {
    if (hoveringLink === active) return;
    hoveringLink = active;
    dom.style.cursor = contentDOM.style.cursor = active ? 'pointer' : '';
    dom.classList.toggle('meo-link-modifier-hover', active);
  }
  function resetLinkHover() {
    hover = null;
    setLinkCursor(false);
  }
  function onModifierChange(event: KeyboardEvent) {
    if (event.key !== 'Control' && event.key !== 'Meta' && event.key !== 'Alt' && event.key !== 'Shift') return;
    if (!hover || !isPrimaryModifierPointerClick(event)) return setLinkCursor(false);
    const target = dom.ownerDocument.elementFromPoint(hover.x, hover.y);
    setLinkCursor(Boolean(target && contentDOM.contains(target) && linkAtPointer({
      target, clientX: hover.x, clientY: hover.y
    }, view)));
  }

  dom.addEventListener('pointermove', event => {
    if (!(event.target instanceof Node) || !contentDOM.contains(event.target)) return resetLinkHover();
    hover = { x: event.clientX, y: event.clientY };
    setLinkCursor(isPrimaryModifierPointerClick(event) && Boolean(linkAtPointer(event, view)));
  }, { capture: true, signal });
  dom.addEventListener('pointerleave', resetLinkHover, { signal });
  ownerWindow?.addEventListener('keydown', onModifierChange, { capture: true, signal });
  ownerWindow?.addEventListener('keyup', onModifierChange, { capture: true, signal });

  return resetLinkHover;
}
