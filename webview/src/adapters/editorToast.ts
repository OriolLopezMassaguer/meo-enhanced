import { CircleCheck, createElement, Info, TriangleAlert } from 'lucide';

const icons = { success: CircleCheck, info: Info, warning: TriangleAlert };

/** One passive status per editor. A newer result replaces the previous one. */
export function createEditorToast(
  surface: HTMLElement,
  applyPalette: (card: HTMLElement, kind: keyof typeof icons, dialog: HTMLDialogElement | null) => void
) {
  const status = document.createElement('div');
  status.className = 'meo-editor-toast';
  status.setAttribute('role', 'status');
  status.setAttribute('aria-atomic', 'true');
  surface.append(status);
  let timer: number | undefined;
  let owner: HTMLElement = surface;

  function clear() {
    if (timer === undefined) return;
    window.clearTimeout(timer);
    timer = undefined;
    status.replaceChildren();
    owner.removeEventListener('keydown', clear, true);
    owner.removeEventListener('pointerdown', clear, true);
    owner.removeEventListener('close', clear);
    if (owner !== surface) {
      owner = surface;
      surface.append(status);
    }
  }

  return {
    clear,
    show(message: string, kind: keyof typeof icons, host?: HTMLElement | null) {
      if (!status.isConnected) return;
      clear();
      const dialog = host instanceof HTMLDialogElement ? host : null;
      if (host && (!dialog || dialog.open)) {
        owner = host;
        owner.append(status);
        dialog?.addEventListener('close', clear);
      }
      const duration = kind === 'warning' ? 3000 : 2000;
      const content = document.createElement('span');
      content.dataset.kind = kind;
      applyPalette(content, kind, dialog?.open ? dialog : null);
      content.style.setProperty('--meo-toast-duration', `${duration}ms`);
      content.append(createElement(icons[kind],
        { width: 18, height: 18, 'aria-hidden': 'true' }), document.createTextNode(message));
      status.append(content);
      owner.addEventListener('keydown', clear, true);
      owner.addEventListener('pointerdown', clear, true);
      timer = window.setTimeout(clear, duration);
    },
    dispose() { clear(); status.remove(); }
  };
}
