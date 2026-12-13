import { CircleCheck, createElement, Info } from 'lucide';

/** One passive status per editor. A newer result replaces the previous one. */
export function createEditorToast(surface: HTMLElement) {
  const status = document.createElement('div');
  status.className = 'meo-editor-toast';
  status.setAttribute('role', 'status');
  status.setAttribute('aria-atomic', 'true');
  surface.append(status);
  let timer: number | undefined;

  function clear() {
    window.clearTimeout(timer);
    status.replaceChildren();
    surface.removeEventListener('keydown', clear, true);
    surface.removeEventListener('pointerdown', clear, true);
  }

  return {
    show(message: string, kind: 'success' | 'info') {
      if (!status.isConnected) return;
      clear();
      const content = document.createElement('span');
      content.dataset.kind = kind;
      content.append(createElement(kind === 'success' ? CircleCheck : Info,
        { width: 16, height: 16, 'aria-hidden': 'true' }), document.createTextNode(message));
      status.append(content);
      surface.addEventListener('keydown', clear, true);
      surface.addEventListener('pointerdown', clear, true);
      timer = window.setTimeout(clear, 2000);
    },
    dispose() { clear(); status.remove(); }
  };
}
