import { createElement, Copy, Check, TextCursorInput } from 'lucide';
import { getUiStrings, type UiLanguage } from '../application/uiLanguage';

export const CODE_COPY_FAILED_EVENT = 'meo-code-copy-failed';

/** Pass the target document for iframe controls so events and tooltips share its DOM realm. */
export function createCopyCodeButton(
  codeContent: string | (() => string | null),
  language: UiLanguage,
  ownerDocument: Document = document
): HTMLSpanElement {
  const strings = getUiStrings(language);
  const button = ownerDocument.createElement('span');
  button.className = 'meo-code-block-pill meo-copy-code-btn';
  button.setAttribute('aria-label', strings.copyCode);
  button.dataset.tooltip = strings.copyCode;
  button.setAttribute('role', 'button');
  button.setAttribute('tabindex', '0');
  const updateIcon = (copied: boolean) => {
    button.replaceChildren(ownerDocument.importNode(createElement(copied ? Check : Copy, {
      width: 15, height: 15, 'aria-hidden': 'true'
    }), true));
    button.classList.toggle('copied', copied);
  };
  updateIcon(false);
  let feedbackTimeout: ReturnType<typeof setTimeout> | undefined;
  let copyAttempt = 0;

  const copy = async (event: Event) => {
    event.preventDefault();
    event.stopPropagation();
    const attempt = ++copyAttempt;
    try {
      const content = typeof codeContent === 'function' ? codeContent() : codeContent;
      // Keep the clipboard unchanged while source discovery is pending.
      if (content === null) return;
      clearTimeout(feedbackTimeout);
      updateIcon(false);
      await navigator.clipboard.writeText(content);
      if (attempt !== copyAttempt) return;
      updateIcon(true);
      feedbackTimeout = setTimeout(() => updateIcon(false), 2000);
    } catch {
      // Live and Preview share the editor document even when the button lives in an iframe.
      if (attempt === copyAttempt && button.isConnected) document.dispatchEvent(new Event(CODE_COPY_FAILED_EVENT));
    }
  };

  button.addEventListener('click', copy);
  button.addEventListener('keydown', async (event: KeyboardEvent) => {
    if (event.key === 'Enter' || event.key === ' ') {
      await copy(event);
    }
  });

  return button;
}

export function createSelectAllCodeButton(onSelectAll: () => void, language: UiLanguage, ownerDocument: Document = document): HTMLSpanElement {
  const strings = getUiStrings(language);
  const button = ownerDocument.createElement('span');
  button.className = 'meo-code-block-pill meo-select-all-code-btn';
  button.setAttribute('aria-label', strings.selectAllCode);
  button.dataset.tooltip = strings.selectAllCode;
  button.setAttribute('role', 'button');
  button.setAttribute('tabindex', '0');
  button.appendChild(ownerDocument.importNode(createElement(TextCursorInput, { width: 15, height: 15, 'aria-hidden': 'true' }), true));

  const selectAll = (event: Event) => {
    event.preventDefault();
    event.stopPropagation();
    onSelectAll();
  };

  button.addEventListener('click', selectAll);
  button.addEventListener('keydown', (event: KeyboardEvent) => {
    if (event.key === 'Enter' || event.key === ' ') {
      selectAll(event);
    }
  });

  return button;
}
