import type { UiLanguage } from '../foundation/uiLanguage';
import { getReadingUiStrings } from './readingUiLanguage';

const compactWidth = '48rem';

export const htmlExportContentsCss = `
@media screen {
  .meo-export-page[data-meo-contents] {
    --meo-contents-width: 256px;
    box-sizing: border-box;
  }
  .meo-export-page[data-meo-contents] > .meo-export-doc { box-sizing: border-box; }
  .meo-export-page[data-meo-contents] .meo-export-contents-toggle {
    position: fixed;
    z-index: 42;
    top: 0.65rem;
    left: 0.75rem;
    padding: 0.32em 0.65em;
    border: 1px solid var(--meo-border, currentColor);
    border-radius: 4px;
    background: var(--meo-bg, Canvas);
    color: var(--meo-fg, CanvasText);
    font: inherit;
    font-size: 0.875rem;
    line-height: 1.45;
    cursor: pointer;
  }
  .meo-export-page[data-meo-contents] > .meo-export-doc > .meo-export-toc {
    position: fixed;
    z-index: 40;
    inset: 3.2rem auto 0 0;
    box-sizing: border-box;
    width: var(--meo-contents-width);
    margin: 0;
    padding: 0.8rem 1.1rem 1.5rem;
    border: 0;
    border-right: 1px solid var(--meo-border, color-mix(in srgb, currentColor 28%, transparent));
    background: var(--meo-bg, Canvas);
    color: var(--meo-fg, CanvasText);
    overflow: auto;
    overscroll-behavior: contain;
    scrollbar-gutter: stable;
  }
  .meo-export-page[data-meo-contents='closed'] > .meo-export-doc > .meo-export-toc,
  .meo-export-page[data-meo-contents='closed'] .meo-export-contents-resizer { display: none; }
  .meo-export-page[data-meo-contents] .meo-export-contents-resizer {
    position: fixed;
    z-index: 41;
    inset: 0 auto 0 calc(var(--meo-contents-width) - 4px);
    width: 8px;
    cursor: col-resize;
    touch-action: none;
  }
  .meo-export-page[data-meo-contents] .meo-export-contents-resizer:is(:hover, :focus-visible, :active) {
    background: color-mix(in srgb, var(--meo-link, LinkText) 25%, transparent);
  }
  .meo-export-page[data-meo-contents] .meo-export-toc-link[aria-current='location'] {
    font-weight: 700;
    text-decoration: underline;
    text-underline-offset: 0.2em;
  }
}
@media screen and (width > ${compactWidth}) {
  .meo-export-page[data-meo-contents='open'] { padding-left: var(--meo-contents-width); }
}
@media screen and (max-width: ${compactWidth}) {
  html:has(.meo-export-page[data-meo-contents]) { scroll-padding-top: 3.4rem; }
  .meo-export-page[data-meo-contents] { padding-top: 3.4rem; }
  .meo-export-page[data-meo-contents]::before {
    content: '';
    position: fixed;
    z-index: 39;
    inset: 0 0 auto;
    height: 3.2rem;
    background: var(--meo-bg, Canvas);
    border-bottom: 1px solid var(--meo-border, color-mix(in srgb, currentColor 28%, transparent));
  }
  .meo-export-page[data-meo-contents] > .meo-export-doc > .meo-export-toc {
    width: min(19rem, 85vw);
    box-shadow: 4px 0 16px #0003;
  }
  .meo-export-page[data-meo-contents] .meo-export-contents-resizer { display: none; }
}
@media print {
  .meo-export-contents-toggle, .meo-export-contents-resizer { display: none; }
  .meo-export-page[data-meo-contents] > .meo-export-doc > .meo-export-toc { display: block; }
}
`;

export function buildHtmlExportContentsScript(language: UiLanguage): string {
  const { showContents, hideContents, resizeContents } = getReadingUiStrings(language);
  return `
(() => {
  const main = document.getElementById('meo-export-root');
  const nav = main?.querySelector(':scope > nav.meo-export-toc');
  if (!nav) return;
  const page = main.parentElement;
  const labels = ${JSON.stringify({ showContents, hideContents, resizeContents })};
  const compact = matchMedia('(max-width: ${compactWidth})');
  const entries = Array.from(nav.querySelectorAll('a.meo-export-toc-link')).flatMap(link => {
    const target = document.getElementById(decodeURIComponent(link.hash.slice(1)));
    return target && main.contains(target) ? [{ link, target }] : [];
  });
  if (!entries.length) return;

  let navId = 'meo-export-contents';
  while (document.getElementById(navId)) navId += '-';
  nav.id = navId;
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'meo-export-contents-toggle';
  button.setAttribute('aria-controls', navId);
  const grip = document.createElement('div');
  grip.className = 'meo-export-contents-resizer';
  grip.tabIndex = 0;
  grip.setAttribute('role', 'separator');
  grip.setAttribute('aria-orientation', 'vertical');
  grip.setAttribute('aria-label', labels.resizeContents);
  grip.setAttribute('aria-controls', navId);
  nav.before(button);
  nav.after(grip);

  let desktopOpen = true;
  let compactOpen = false;
  let width = 256;
  let activeLink;
  let requestedLink = entries.find(({ link }) => link.hash === location.hash)?.link;
  let requestedScrollTop;
  let visible = entries;
  let visibilityChanged = true;
  let frame = 0;
  const isOpen = () => compact.matches ? compactOpen : desktopOpen;
  const maxWidth = () => Math.max(192, Math.min(416, Math.floor(document.documentElement.clientWidth * 0.4)));

  const revealActiveLink = () => {
    if (!isOpen() || !activeLink) return;
    const item = activeLink.getBoundingClientRect();
    const panel = nav.getBoundingClientRect();
    if (item.top < panel.top) nav.scrollTop += item.top - panel.top;
    if (item.bottom > panel.bottom) nav.scrollTop += item.bottom - panel.bottom;
  };
  const updateCurrent = () => {
    frame = 0;
    if (visibilityChanged) {
      visibilityChanged = false;
      visible = entries.filter(({ target }) => target.getClientRects().length > 0);
    }
    // Read the live geometry of only the headings needed for this search.
    // Images, fonts and diagrams may have shifted the document since the last frame.
    const readingLine = compact.matches
      ? (parseFloat(getComputedStyle(document.documentElement).scrollPaddingTop) || 0) + 16
      : 16;
    let low = 0;
    let high = visible.length;
    while (low < high) {
      const middle = (low + high) >>> 1;
      if (visible[middle].target.getBoundingClientRect().top <= readingLine) low = middle + 1;
      else high = middle;
    }
    const scroll = document.scrollingElement;
    const atEnd = scroll.scrollTop > 0 && scroll.scrollHeight - scroll.clientHeight - scroll.scrollTop <= 1;
    if (requestedLink) {
      requestedScrollTop ??= scroll.scrollTop;
      if (Math.abs(scroll.scrollTop - requestedScrollTop) > 1) requestedLink = undefined;
    }
    const firstVisible = visible[0]?.target.getBoundingClientRect().top < scroll.clientHeight ? visible[0] : undefined;
    const next = requestedLink ?? (atEnd ? visible.at(-1) : visible[low - 1] ?? firstVisible)?.link;
    if (next === activeLink) return;
    activeLink?.removeAttribute('aria-current');
    activeLink = next;
    activeLink?.setAttribute('aria-current', 'location');
    revealActiveLink();
  };
  const scheduleCurrent = () => {
    if (!frame) frame = requestAnimationFrame(updateCurrent);
  };
  const requestCurrent = link => {
    requestedLink = link;
    requestedScrollTop = undefined;
    scheduleCurrent();
  };
  const updateVisibility = () => {
    visibilityChanged = true;
    scheduleCurrent();
  };
  const preserveReadingPoint = change => {
    if (!window.scrollY) {
      change();
      return;
    }
    const bounds = main.getBoundingClientRect();
    const probe = document.elementFromPoint(bounds.left + bounds.width / 2, 20);
    const anchor = probe?.closest('p, h1, h2, h3, h4, h5, h6, li, pre, table, figure, .meo-export-mermaid, .meo-export-math-display');
    const top = anchor && main.contains(anchor) ? anchor.getBoundingClientRect().top : undefined;
    change();
    if (top !== undefined) window.scrollBy({ top: anchor.getBoundingClientRect().top - top, behavior: 'instant' });
  };
  const renderWidth = () => {
    const max = maxWidth();
    const usedWidth = Math.min(width, max);
    page.style.setProperty('--meo-contents-width', usedWidth + 'px');
    grip.setAttribute('aria-valuemin', '192');
    grip.setAttribute('aria-valuemax', String(max));
    grip.setAttribute('aria-valuenow', String(usedWidth));
  };
  const renderOpen = () => {
    const open = isOpen();
    page.dataset.meoContents = open ? 'open' : 'closed';
    button.textContent = open ? labels.hideContents : labels.showContents;
    button.setAttribute('aria-expanded', String(open));
    if (open) revealActiveLink();
    scheduleCurrent();
  };
  const setOpen = open => {
    if (compact.matches) {
      compactOpen = open;
      renderOpen();
    } else {
      desktopOpen = open;
      preserveReadingPoint(renderOpen);
    }
  };
  button.addEventListener('click', () => {
    setOpen(!isOpen());
    if (compact.matches && compactOpen) (activeLink ?? entries[0].link).focus({ preventScroll: true });
  });
  nav.addEventListener('click', event => {
    if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    const link = event.target.closest('a.meo-export-toc-link');
    if (!link) return;
    requestCurrent(link);
    if (compact.matches) {
      setOpen(false);
      button.focus({ preventScroll: true });
    }
  });
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && compact.matches && compactOpen) {
      setOpen(false);
      button.focus({ preventScroll: true });
    }
  });
  document.addEventListener('pointerdown', event => {
    if (compact.matches && compactOpen && !nav.contains(event.target) && !button.contains(event.target)) setOpen(false);
  });
  compact.addEventListener('change', () => {
    if (nav.contains(document.activeElement) || document.activeElement === grip) button.focus({ preventScroll: true });
    compactOpen = false;
    renderOpen();
    updateVisibility();
  });

  const applyWidth = value => {
    width = Math.max(192, Math.min(maxWidth(), value));
    preserveReadingPoint(renderWidth);
    scheduleCurrent();
  };
  let drag;
  let pendingWidth;
  let resizeFrame = 0;
  grip.addEventListener('pointerdown', event => {
    if (event.button !== 0 || drag) return;
    grip.setPointerCapture(event.pointerId);
    drag = { id: event.pointerId, start: event.clientX, width: Math.min(width, maxWidth()) };
  });
  grip.addEventListener('pointermove', event => {
    if (drag?.id !== event.pointerId) return;
    pendingWidth = drag.width + event.clientX - drag.start;
    if (resizeFrame) return;
    resizeFrame = requestAnimationFrame(() => {
      resizeFrame = 0;
      if (!compact.matches) applyWidth(pendingWidth);
    });
  });
  grip.addEventListener('lostpointercapture', event => {
    if (drag?.id === event.pointerId) drag = undefined;
  });
  grip.addEventListener('keydown', event => {
    const step = event.shiftKey ? 32 : 8;
    const current = Math.min(width, maxWidth());
    const values = { ArrowLeft: current - step, ArrowRight: current + step, Home: 192, End: maxWidth() };
    if (!Object.hasOwn(values, event.key)) return;
    event.preventDefault();
    applyWidth(values[event.key]);
  });

  window.addEventListener('scroll', scheduleCurrent, { passive: true });
  window.addEventListener('hashchange', () => requestCurrent(entries.find(({ link }) => link.hash === location.hash)?.link));
  window.addEventListener('resize', () => {
    renderWidth();
    updateVisibility();
  });
  main.addEventListener('toggle', updateVisibility, true);
  main.addEventListener('load', scheduleCurrent, true);
  document.fonts?.addEventListener('loadingdone', scheduleCurrent);
  new ResizeObserver(scheduleCurrent).observe(main);
  renderWidth();
  renderOpen();
})();
`;
}
