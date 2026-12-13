/** Capture a panel resize drag, including movement over the preview iframe. */
export function bindPanelResize(
  handle: HTMLElement,
  axis: 'x' | 'y',
  bodyClass: string,
  begin: () => (delta: number) => void,
  end: () => void
) {
  handle.setAttribute('role', 'separator');
  handle.setAttribute('aria-orientation', axis === 'x' ? 'vertical' : 'horizontal');
  let activePointer: number | undefined;
  let move: ((delta: number) => void) | undefined;
  let start = 0;
  const coordinate = (event: PointerEvent) => axis === 'x' ? event.clientX : event.clientY;
  const finish = (event?: PointerEvent) => {
    if (activePointer === undefined || (event && event.pointerId !== activePointer)) return;
    const id = activePointer;
    activePointer = undefined;
    move = undefined;
    if (handle.hasPointerCapture(id)) handle.releasePointerCapture(id);
    document.body.classList.remove(bodyClass);
    end();
  };
  handle.addEventListener('pointerdown', event => {
    if (event.button !== 0 || !event.isPrimary || activePointer !== undefined) return;
    event.preventDefault();
    handle.setPointerCapture(event.pointerId);
    activePointer = event.pointerId;
    start = coordinate(event);
    move = begin();
    document.body.classList.add(bodyClass);
  });
  handle.addEventListener('pointermove', event => {
    if (event.pointerId === activePointer) move?.(coordinate(event) - start);
  });
  for (const type of ['pointerup', 'pointercancel', 'lostpointercapture'] as const) {
    handle.addEventListener(type, finish);
  }
  handle.addEventListener('wheel', event => {
    event.preventDefault();
    event.stopPropagation();
  }, { passive: false });
  return finish;
}
