import { createElement, Ellipsis, FileCode2, type IconNode } from 'lucide';
import { getUiStrings, type UiLanguage } from '../application/uiLanguage';
import { CODE_COPY_FAILED_EVENT } from './codeBlockControls';

// Popovers stay inside the widget for event ownership and move to the browser's
// top layer for painting, including in scrolling CodeMirror lines and iframes.
const menuStyles = `
.meo-block-menu[popover] {
  position: fixed; inset: auto; margin: 0; box-sizing: border-box; padding: 4px; width: max-content;
  max-width: calc(100vw - 12px); max-height: calc(100vh - 12px); overflow: auto;
  --menu-surface: var(--meo-ui-surface-raised, var(--meo-bg, var(--meo-background, Canvas)));
  color: var(--meo-ui-text, var(--meo-fg, var(--meo-foreground, CanvasText)));
  background: var(--menu-surface);
  background-color: rgb(from var(--menu-surface) r g b / 1);
  border: 1px solid var(--meo-ui-border-float, color-mix(in srgb, currentColor 18%, transparent));
  border-radius: 8px; box-shadow: var(--meo-ui-shadow, 0 4px 16px #0002);
  font: 13px/1.4 var(--meo-ui-font-family, system-ui); text-align: left; text-indent: 0;
  white-space: nowrap; user-select: none; pointer-events: auto;
}
html body .meo-block-menu[popover] > [role=menuitem] {
  box-sizing: border-box; display: flex; position: static; justify-content: flex-start; align-items: center;
  width: 100%; height: 30px; gap: 9px; padding: 0 10px; border-radius: 5px; border: 0;
  font: inherit; color: inherit; background: transparent; cursor: pointer; outline: none;
}
html body .meo-block-menu[popover] > [role=menuitem][hidden] { display: none; }
.meo-block-menu [role=menuitem]::after { content: attr(aria-label); }
html body .meo-block-menu[popover] > [role=menuitem]:is(:hover,:focus-visible) {
  background: var(--meo-semantic-codeCopyHoverBackground, color-mix(in srgb, currentColor 10%, transparent));
}
html body .meo-block-menu[popover] > :is(:disabled,[aria-disabled=true]) { opacity: .45; cursor: default; }
html body :is(.meo-preview-code-actions,.meo-md-image-controls,.meo-code-block-actions,.meo-math-copy-actions,
  .meo-md-html-source-actions,.meo-mermaid-toolbar,.meo-latex-math-toolbar):has(> .meo-block-menu:popover-open) {
  opacity: 1; pointer-events: auto;
}`;

export function blockAction(owner: Document, icon: IconNode, label: string, run: () => void): HTMLElement {
  const item = owner.createElement('button');
  item.type = 'button';
  item.setAttribute('aria-label', label);
  item.append(owner.importNode(createElement(icon, { width: 15, height: 15, 'aria-hidden': 'true' }), true));
  item.addEventListener('click', event => {
    event.preventDefault(); event.stopPropagation();
    if (item.getAttribute('aria-disabled') !== 'true') run();
  });
  return item;
}

export function copyMarkdown(owner: Document, language: UiLanguage, read: () => string | null): HTMLElement {
  const item = blockAction(owner, FileCode2, getUiStrings(language).copyMarkdown, () => {
    const value = read();
    if (value !== null) void copyBlockText(value);
  });
  item.className = 'meo-copy-markdown-btn';
  return item;
}

export async function copyBlockText(text: string): Promise<void> {
  try { await navigator.clipboard.writeText(text); }
  catch { document.dispatchEvent(new Event(CODE_COPY_FAILED_EVENT)); }
}

export function reportBlockFailure(actions: HTMLElement, message: string): void {
  actions.querySelector(':scope > [role=status]')?.remove();
  const status = actions.ownerDocument.createElement('span');
  status.className = 'meo-preview-action-status';
  status.setAttribute('role', 'status');
  status.textContent = message;
  actions.append(status);
  setTimeout(() => status.remove(), 4000);
}

export function addBlockMenu(actions: HTMLElement, language: UiLanguage, items: HTMLElement[]): void {
  const owner = actions.ownerDocument;
  if (!owner.head.querySelector('style[data-meo-block-menu]')) {
    const style = owner.createElement('style');
    style.dataset.meoBlockMenu = '';
    style.textContent = menuStyles;
    owner.head.append(style);
  }
  const label = getUiStrings(language).moreBlockActions;
  const trigger = owner.createElement('button');
  trigger.type = 'button';
  trigger.className = actions.classList.contains('meo-md-image-controls')
    ? 'meo-block-more meo-visual-control-btn meo-md-image-control-btn' : 'meo-block-more meo-code-block-pill';
  trigger.dataset.tooltip = label;
  trigger.setAttribute('role', 'button');
  trigger.setAttribute('aria-label', label);
  trigger.setAttribute('aria-haspopup', 'menu');
  trigger.setAttribute('aria-expanded', 'false');
  trigger.append(owner.importNode(createElement(Ellipsis, { width: 16, height: 16, 'aria-hidden': 'true' }), true));
  const menu = owner.createElement('span');
  menu.className = 'meo-block-menu';
  menu.popover = 'auto';
  menu.setAttribute('role', 'menu');
  menu.setAttribute('aria-label', label);
  trigger.popoverTargetElement = menu;
  for (const item of items) {
    item.setAttribute('role', 'menuitem');
    item.tabIndex = -1;
    if (!item.dataset.tooltipCommand) item.removeAttribute('data-tooltip');
    menu.append(item);
  }
  actions.append(trigger, menu);
  const available = () => items.filter(item => !item.hidden && !item.matches(':disabled,[aria-disabled=true]'));
  const focus = (target?: HTMLElement) => target?.focus({ preventScroll: true });
  let events: AbortController | undefined;
  const close = () => { if (menu.matches(':popover-open')) menu.hidePopover(); };
  menu.addEventListener('beforetoggle', event => {
    const opening = (event as ToggleEvent).newState === 'open';
    trigger.setAttribute('aria-expanded', String(opening));
    events?.abort();
    if (!opening) return;
    events = new AbortController();
    const { signal } = events;
    owner.addEventListener('scroll', e => { if (e.target !== menu) close(); }, { capture: true, signal });
    owner.defaultView!.addEventListener('resize', close, { signal });
    owner.addEventListener('keydown', e => {
      if (e.key === 'Escape') {
        e.preventDefault(); e.stopPropagation();
        const restore = menu.contains(owner.activeElement);
        close();
        if (restore) focus(trigger);
      } else if (e.key === 'Tab') close();
    }, { capture: true, signal });
    const observer = new MutationObserver(() => { if (!menu.isConnected) events?.abort(); });
    observer.observe(owner.body, { childList: true, subtree: true });
    signal.addEventListener('abort', () => observer.disconnect());
  });
  const open = (keyboard: boolean) => {
    if (!menu.matches(':popover-open')) menu.showPopover();
    const rect = trigger.getBoundingClientRect();
    const { clientWidth, clientHeight } = owner.documentElement;
    const below = rect.bottom + 4;
    menu.style.left = Math.max(6, Math.min(rect.right - menu.offsetWidth, clientWidth - menu.offsetWidth - 6)) + 'px';
    const space = clientHeight - menu.offsetHeight - 6;
    const above = rect.top - menu.offsetHeight - 4;
    menu.style.top = Math.max(6, below <= space ? below : above >= 6 ? above : space) + 'px';
    if (keyboard) focus(available()[0]);
  };
  for (const type of ['pointerdown', 'mousedown']) actions.addEventListener(type, event => {
    event.preventDefault(); event.stopPropagation();
  });
  trigger.addEventListener('click', event => {
    event.preventDefault(); event.stopPropagation();
    if (menu.matches(':popover-open')) close();
    else open(event.detail === 0);
  });
  trigger.addEventListener('keydown', event => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault(); event.stopPropagation(); open(true);
      if (event.key === 'ArrowUp') focus(available().at(-1));
    }
  });
  menu.addEventListener('keydown', event => {
    const enabled = available();
    const index = enabled.indexOf(owner.activeElement as HTMLElement);
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp' || event.key === 'Home' || event.key === 'End') {
      event.preventDefault(); event.stopPropagation();
      focus(event.key === 'Home' ? enabled[0] : event.key === 'End' ? enabled.at(-1)
        : enabled[(index + (event.key === 'ArrowDown' ? 1 : -1) + enabled.length) % enabled.length]);
    } else if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault(); event.stopPropagation(); enabled[index]?.click();
    }
  }, true);
  menu.addEventListener('click', event => {
    const item = (event.target as Element).closest<HTMLElement>('[role=menuitem]');
    if (!item || !available().includes(item)) { event.stopPropagation(); return; }
    const restore = menu.contains(owner.activeElement);
    close();
    if (restore) focus(trigger);
  }, true);
}
