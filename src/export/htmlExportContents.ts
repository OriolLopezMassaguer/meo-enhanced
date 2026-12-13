import type { UiLanguage } from '../foundation/uiLanguage';
import { getReadingUiStrings } from './readingUiLanguage';

const compactWidth = '620px';
const scriptingEnabled = '(scripting: enabled)';
const defaultContentsWidth = 268;
const minimumContentsWidth = 192;
const maximumContentsWidth = 416;
const contentsToggleTop = 15;
const contentsToggleSize = 24;
const contentsHeaderHeight = 52;
const contentsGripWidth = 12;
const contentsPage = '.meo-export-page[data-meo-contents]';
const openContentsPage = `${contentsPage}:not([data-meo-contents='closed'])`;
const contentsNav = `${contentsPage} > .meo-export-doc > .meo-export-toc`;
const contentsList = `${contentsNav} > .meo-export-toc-list`;
const contentsToggle = `${contentsPage} .meo-export-contents-toggle`;
const contentsResizer = '.meo-export-contents-resizer';
const contentsGrip = `${contentsPage} ${contentsResizer}`;

export const htmlExportContentsCss = `
@media screen and ${scriptingEnabled} {
  ${contentsPage} {
    --meo-contents-width: min(var(--meo-preferred-contents-width, ${defaultContentsWidth}px), clamp(${minimumContentsWidth}px, 40vw, ${maximumContentsWidth}px));
    --meo-contents-surface: var(--meo-bg, Canvas);
    --meo-contents-ink: color-mix(in srgb, var(--meo-fg, CanvasText) 78%, var(--meo-contents-surface));
    --meo-contents-accent: var(--meo-link, LinkText);
    --meo-contents-thumb: color-mix(in srgb, var(--meo-contents-ink) 25%, var(--meo-contents-surface));
    box-sizing: border-box;
  }
  @supports (color: light-dark(black, white)) {
    ${contentsPage} { --meo-contents-accent: light-dark(#235dc1, #8ab8ff); }
  }
  ${contentsPage} > .meo-export-doc { box-sizing: border-box; }
  ${contentsToggle} {
    position: fixed;
    z-index: 42;
    top: ${contentsToggleTop}px;
    left: 15px;
    display: grid;
    place-items: center;
    box-sizing: border-box;
    width: ${contentsToggleSize}px;
    height: ${contentsToggleSize}px;
    padding: 0;
    border: 0;
    border-radius: 4px;
    background: var(--meo-contents-surface);
    color: var(--meo-contents-ink);
    cursor: pointer;
    -webkit-tap-highlight-color: transparent;
  }
  ${contentsToggle}:is(:hover, :focus-visible) {
    color: var(--meo-contents-accent);
  }
  ${contentsToggle} svg {
    width: ${contentsToggleSize}px;
    height: ${contentsToggleSize}px;
  }
  .meo-export-page[data-meo-contents='open'] .meo-export-contents-open-icon,
  .meo-export-page[data-meo-contents='closed'] .meo-export-contents-close-icon { display: none; }
  ${contentsNav} {
    position: fixed;
    z-index: 40;
    inset: 0 auto 0 0;
    box-sizing: border-box;
    width: var(--meo-contents-width);
    margin: 0;
    padding: 0;
    border: 0;
    background: var(--meo-contents-surface);
    font-size: 0.875rem;
  }
  ${contentsNav} > .meo-export-toc-title { display: none; }
  ${contentsNav} .meo-export-toc-list {
    margin: 0;
    padding: 0;
    border: 0;
    list-style: none;
  }
  ${contentsNav} .meo-export-toc-list .meo-export-toc-list { padding-inline-start: 14px; }
  ${contentsNav} .meo-export-toc-item { margin: 0; }
  ${contentsList} {
    --meo-contents-visible-thumb: transparent;
    position: absolute;
    inset: ${contentsHeaderHeight}px 0 0;
    padding: 0 6px 18px;
    overflow-y: auto;
    overflow-x: hidden;
    overscroll-behavior: contain;
    scrollbar-gutter: stable;
    scrollbar-width: thin;
    scrollbar-color: var(--meo-contents-visible-thumb) transparent;
  }
  @supports selector(::-webkit-scrollbar) {
    ${contentsList} { scrollbar-width: auto; scrollbar-color: auto; }
    ${contentsList}::-webkit-scrollbar { width: 5px; }
    ${contentsList}::-webkit-scrollbar-track { background: transparent; }
    ${contentsList}::-webkit-scrollbar-thumb {
      min-height: 24px;
      border-radius: 999px;
      background: var(--meo-contents-visible-thumb);
    }
    ${contentsList}::-webkit-scrollbar-button { display: none; width: 0; height: 0; }
  }
  :where(${contentsNav}) a.meo-export-toc-link {
    display: block;
    padding: 4px 7px 4px 12px;
    line-height: 1.5;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
    text-decoration: none;
    color: var(--meo-contents-ink);
  }
  :where(${contentsNav}) a.meo-export-toc-link:where(:hover, :focus-visible, [aria-current='location']) {
    color: var(--meo-contents-accent);
  }
  :where(${contentsNav}) .meo-export-toc-link:hover { text-decoration: none; }
  ${contentsList} > .meo-export-toc-item > a,
  ${contentsNav} a[aria-current='location'] { font-weight: 650; }
  ${contentsToggle}:focus-visible,
  ${contentsNav} a:focus-visible,
  ${contentsGrip}:focus-visible {
    outline: 2px solid var(--meo-contents-accent);
    outline-offset: -2px;
  }
  ${contentsToggle}:focus-visible { outline-offset: 1px; }
  ${contentsGrip} {
    position: fixed;
    z-index: 41;
    inset: 50% auto auto var(--meo-contents-width);
    transform: translateY(-50%);
    display: grid;
    place-items: center;
    box-sizing: border-box;
    width: ${contentsGripWidth}px;
    height: 32px;
    border-radius: 6px;
    cursor: col-resize;
    touch-action: none;
  }
  ${contentsGrip}::before {
    content: '';
    width: 3px;
    height: 3px;
    border-radius: 50%;
    background: var(--meo-contents-ink);
    box-shadow: 0 -5px var(--meo-contents-ink), 0 5px var(--meo-contents-ink);
  }
  ${contentsNav}::after {
    content: '';
    position: absolute;
    inset: 0 auto 0 calc(100% + ${contentsGripWidth / 2}px);
    transform: translateX(-50%);
    width: 1px;
    background: color-mix(in srgb, var(--meo-contents-ink) 14%, var(--meo-contents-surface));
    pointer-events: none;
  }
  ${contentsNav}:has(+ ${contentsResizer}[data-dragging])::after { width: 4px; background: #316dca; }
  ${contentsPage}[data-meo-contents='closed'] > .meo-export-doc > :is(.meo-export-toc, ${contentsResizer}) {
    display: none;
  }
  @media (any-hover: hover) {
    ${contentsNav}:hover > .meo-export-toc-list,
    ${contentsPage}:has(.meo-export-contents-toggle:hover, .meo-export-contents-resizer:hover)
      > .meo-export-doc > .meo-export-toc > .meo-export-toc-list {
      --meo-contents-visible-thumb: var(--meo-contents-thumb);
    }
    ${openContentsPage}:has(> .meo-export-doc > :is(.meo-export-toc:hover, .meo-export-contents-toggle:hover,
      ${contentsResizer}:is(:hover, :focus-visible, [data-dragging]))) {
      --meo-contents-resize-opacity: 1;
      --meo-contents-resize-pointer: auto;
    }
    ${contentsGrip}, ${contentsNav}::after { opacity: var(--meo-contents-resize-opacity, 0); }
    ${contentsGrip} { pointer-events: var(--meo-contents-resize-pointer, none); }
    ${contentsNav}:has(+ ${contentsResizer}:hover)::after { width: 4px; background: #316dca; }
  }
}
@media screen and ${scriptingEnabled} and (width > ${compactWidth}) {
  /* Reserve the gutter during parsing; reveal the rows with their measured toggle. */
  .meo-export-page[data-meo-contents='auto'] > .meo-export-doc > .meo-export-toc > .meo-export-toc-list {
    visibility: hidden;
  }
  ${openContentsPage} {
    display: flex;
    align-items: flex-start;
  }
  /* Equal gutters center the article until the left gutter needs more room for the sidebar. */
  ${openContentsPage}::before,
  ${openContentsPage}::after {
    content: '';
    flex: 1 0 0;
  }
  ${openContentsPage}::before {
    min-width: calc(var(--meo-contents-width) + ${contentsGripWidth}px);
  }
  ${openContentsPage} > .meo-export-doc {
    min-width: 0;
    margin-inline: 0;
  }
}
@media screen and ${scriptingEnabled} and (max-width: ${compactWidth}) {
  html:has(${contentsPage}) { scroll-padding-top: ${contentsHeaderHeight}px; }
  ${contentsPage} { padding-top: ${contentsHeaderHeight}px; }
  ${contentsPage}:not([data-meo-contents='open']) > .meo-export-doc > .meo-export-toc { display: none; }
  @supports (color: light-dark(black, white)) {
    .meo-export-page[data-meo-contents='open'] {
      --meo-contents-surface: light-dark(var(--meo-bg, Canvas),
        color-mix(in srgb, var(--meo-bg, Canvas) 95%, var(--meo-fg, CanvasText)));
    }
  }
  ${contentsNav} {
    width: min(${defaultContentsWidth}px, 85vw);
    box-shadow: 13px 0 22px -10px rgb(16 25 40 / 35%);
    box-shadow: 13px 0 22px -10px light-dark(rgb(16 25 40 / 35%), rgb(0 0 0 / 76%));
  }
  ${contentsNav}::after { display: none; }
  ${contentsGrip} { display: none; }
}
@media print {
  .meo-export-contents-toggle, .meo-export-contents-resizer { display: none; }
  .meo-export-page[data-meo-contents] > .meo-export-doc > .meo-export-toc { display: block; }
}
`;

export function buildHtmlExportContentsScript(language: UiLanguage): string {
  const { showContents, hideContents, resizeContents } = getReadingUiStrings(language);
  return `
/*
  Chevrons Left from Lucide 1.25.0, https://github.com/lucide-icons/lucide
  Copyright (c) 2026 Lucide Icons and Contributors

  Permission to use, copy, modify, and/or distribute this software for any
  purpose with or without fee is hereby granted, provided that the above
  copyright notice and this permission notice appear in all copies.

  THE SOFTWARE IS PROVIDED "AS IS" AND THE AUTHOR DISCLAIMS ALL WARRANTIES
  WITH REGARD TO THIS SOFTWARE INCLUDING ALL IMPLIED WARRANTIES OF
  MERCHANTABILITY AND FITNESS. IN NO EVENT SHALL THE AUTHOR BE LIABLE FOR
  ANY SPECIAL, DIRECT, INDIRECT, OR CONSEQUENTIAL DAMAGES OR ANY DAMAGES
  WHATSOEVER RESULTING FROM LOSS OF USE, DATA OR PROFITS, WHETHER IN AN
  ACTION OF CONTRACT, NEGLIGENCE OR OTHER TORTIOUS ACTION, ARISING OUT OF
  OR IN CONNECTION WITH THE USE OR PERFORMANCE OF THIS SOFTWARE.
*/
(() => {
  if (!matchMedia('${scriptingEnabled}').matches) return;
  const main = document.getElementById('meo-export-root');
  const nav = main?.querySelector(':scope > nav.meo-export-toc');
  const scrollport = nav?.querySelector(':scope > .meo-export-toc-list');
  if (!scrollport) return;
  const page = main.parentElement;
  const labels = ${JSON.stringify({ showContents, hideContents, resizeContents })};
  const compact = matchMedia('(max-width: ${compactWidth})');
  const entries = Array.from(nav.querySelectorAll('a.meo-export-toc-link')).flatMap(link => {
    const target = document.getElementById(decodeURIComponent(link.hash.slice(1)));
    if (!target || !main.contains(target)) return [];
    link.title = link.textContent;
    return [{ link, target }];
  });
  if (!entries.length) return;

  let navId = 'meo-export-contents';
  while (document.getElementById(navId)) navId += '-';
  nav.id = navId;
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'meo-export-contents-toggle';
  button.innerHTML = '<svg class="meo-export-contents-close-icon" aria-hidden="true" focusable="false" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">'
    + '<path d="m11 17-5-5 5-5"></path><path d="m18 17-5-5 5-5"></path></svg>'
    + '<svg class="meo-export-contents-open-icon" aria-hidden="true" focusable="false" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">'
    + '<path d="M2 6h20M2 12h16M2 18h12"></path></svg>';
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
  let width = ${defaultContentsWidth};
  let activeLink;
  let requestedLink = entries.find(({ link }) => link.hash === location.hash)?.link;
  let requestedScrollTop;
  let visible = entries;
  let visibilityChanged = true;
  let frame = 0;
  const isOpen = () => compact.matches ? compactOpen : desktopOpen;
  const maxWidth = () => Math.max(${minimumContentsWidth}, Math.min(${maximumContentsWidth}, Math.floor(window.innerWidth * 0.4)));

  // Measure one character, not the full heading (which can wrap) or the first
  // directory target (which can be preceded by other article content).
  const firstLineCenter = () => {
    let first = grip.nextElementSibling;
    while (first && !first.getClientRects().length) first = first.nextElementSibling;
    if (!first) return 0;
    const walker = document.createTreeWalker(first, NodeFilter.SHOW_TEXT);
    const range = document.createRange();
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const start = node.data.search(/\\S/);
      if (start < 0) continue;
      range.setStart(node, start);
      range.setEnd(node, start + 1);
      const rect = range.getBoundingClientRect();
      if (rect.height) return rect.top + rect.height / 2 + window.scrollY;
    }
    return first.getBoundingClientRect().top + window.scrollY + ${contentsToggleSize / 2};
  };
  let startOffset;
  let appliedOffset = 0;
  const positionContents = (measure = false) => {
    if (measure) startOffset = undefined;
    startOffset ??= compact.matches ? 0 : firstLineCenter() - ${contentsToggleTop + contentsToggleSize / 2};
    const offset = Math.max(0, startOffset - Math.max(0, window.scrollY));
    if (offset === appliedOffset) return;
    appliedOffset = offset;
    button.style.top = (${contentsToggleTop} + offset) + 'px';
    scrollport.style.top = (${contentsHeaderHeight} + offset) + 'px';
  };
  const revealActiveLink = () => {
    if (!isOpen() || !activeLink) return;
    const item = activeLink.getBoundingClientRect();
    const panel = scrollport.getBoundingClientRect();
    if (item.top < panel.top) scrollport.scrollTop += item.top - panel.top;
    if (item.bottom > panel.bottom) scrollport.scrollTop += item.bottom - panel.bottom;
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
    positionContents();
    if (next === activeLink) return;
    activeLink?.removeAttribute('aria-current');
    activeLink = next;
    activeLink?.setAttribute('aria-current', 'location');
    revealActiveLink();
  };
  const scheduleCurrent = () => {
    if (!frame) frame = requestAnimationFrame(updateCurrent);
  };
  const layoutChanged = () => {
    startOffset = undefined;
    scheduleCurrent();
  };
  const requestCurrent = link => {
    requestedLink = link;
    requestedScrollTop = undefined;
    scheduleCurrent();
  };
  const updateVisibility = () => {
    visibilityChanged = true;
    layoutChanged();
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
  const updateResizeValues = () => {
    const max = maxWidth();
    grip.setAttribute('aria-valuemin', '${minimumContentsWidth}');
    grip.setAttribute('aria-valuemax', String(max));
    grip.setAttribute('aria-valuenow', String(Math.min(width, max)));
  };
  const renderOpen = () => {
    const open = isOpen();
    page.dataset.meoContents = open ? 'open' : 'closed';
    button.title = open ? labels.hideContents : labels.showContents;
    button.setAttribute('aria-label', button.title);
    button.setAttribute('aria-expanded', String(open));
    positionContents(true);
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
    width = Math.max(${minimumContentsWidth}, Math.min(maxWidth(), value));
    preserveReadingPoint(() => page.style.setProperty('--meo-preferred-contents-width', width + 'px'));
    updateResizeValues();
    layoutChanged();
  };
  let drag;
  let pendingWidth;
  let resizeFrame = 0;
  grip.addEventListener('pointerdown', event => {
    if (event.button !== 0 || drag) return;
    event.preventDefault();
    grip.setPointerCapture(event.pointerId);
    drag = { id: event.pointerId, start: event.clientX, width: Math.min(width, maxWidth()) };
    grip.setAttribute('data-dragging', '');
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
    if (drag?.id !== event.pointerId) return;
    drag = undefined;
    grip.removeAttribute('data-dragging');
  });
  grip.addEventListener('keydown', event => {
    const step = event.shiftKey ? 32 : 8;
    const current = Math.min(width, maxWidth());
    const values = { ArrowLeft: current - step, ArrowRight: current + step, Home: ${minimumContentsWidth}, End: maxWidth() };
    if (!Object.hasOwn(values, event.key)) return;
    event.preventDefault();
    applyWidth(values[event.key]);
  });

  window.addEventListener('scroll', scheduleCurrent, { passive: true });
  window.addEventListener('hashchange', () => requestCurrent(entries.find(({ link }) => link.hash === location.hash)?.link));
  window.addEventListener('resize', () => {
    updateResizeValues();
    updateVisibility();
  });
  main.addEventListener('toggle', updateVisibility, true);
  main.addEventListener('load', layoutChanged, true);
  document.fonts?.addEventListener('loadingdone', layoutChanged);
  // Resize notifications run after animation frames. Align the fixed controls
  // before the new article layout paints; neither changes the observed box.
  new ResizeObserver(() => {
    positionContents(true);
    scheduleCurrent();
  }).observe(main, { box: 'border-box' });
  updateResizeValues();
  renderOpen();
})();
`;
}
