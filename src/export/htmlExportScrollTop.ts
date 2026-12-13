const documentRightAnchor = 'anchor(--meo-export-reading-edge right, 0px)';

export const htmlExportScrollTopCss = `
#meo-export-root { anchor-name: --meo-export-reading-edge; }
button.meo-export-scroll-top {
  --meo-scroll-top-surface: var(--meo-bg, Canvas);
  --meo-scroll-top-ink: var(--meo-fg, CanvasText);
  --meo-scroll-top-size: 36px;
  position: fixed;
  right: max(16px, calc(var(--meo-scroll-top-document-inset, 0px) - var(--meo-scroll-top-size) - 12px));
  bottom: 18px;
  z-index: 41;
  display: grid;
  place-items: center;
  box-sizing: border-box;
  width: var(--meo-scroll-top-size);
  height: var(--meo-scroll-top-size);
  padding: 0;
  border: 1px solid color-mix(in srgb, var(--meo-scroll-top-ink) 25%, var(--meo-scroll-top-surface));
  border-radius: 50%;
  color: var(--meo-scroll-top-ink);
  background: var(--meo-scroll-top-surface);
  box-shadow: 0 2px 6px rgb(0 0 0 / 16%);
  cursor: pointer;
}
@supports (right: ${documentRightAnchor}) {
  button.meo-export-scroll-top { --meo-scroll-top-document-inset: ${documentRightAnchor}; }
}
button.meo-export-scroll-top[hidden] { display: none; }
button.meo-export-scroll-top:is(:hover, :focus-visible) {
  background: color-mix(in srgb, var(--meo-scroll-top-ink) 8%, var(--meo-scroll-top-surface));
}
button.meo-export-scroll-top:active {
  background: color-mix(in srgb, var(--meo-scroll-top-ink) 14%, var(--meo-scroll-top-surface));
}
button.meo-export-scroll-top:focus-visible { outline: 2px solid currentColor; outline-offset: 2px; }
button.meo-export-scroll-top svg { transform: translateY(1px); opacity: 0.8; }
@media print { button.meo-export-scroll-top { display: none; } }
`;

export const htmlExportScrollTopScript = `
/*
  Arrow Up To Line and optional Chevrons Left from Lucide 1.25.0, https://github.com/lucide-icons/lucide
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
  const button = document.querySelector('body > button.meo-export-scroll-top');
  const root = document.getElementById('meo-export-root');
  const usePositionFallback = !CSS.supports('right', '${documentRightAnchor}');
  const updateFallbackPosition = () => {
    if (!usePositionFallback || button.hidden) return;
    const inset = document.documentElement.clientWidth - root.getBoundingClientRect().right;
    button.style.setProperty('--meo-scroll-top-document-inset', inset + 'px');
  };
  if (usePositionFallback) {
    new ResizeObserver(updateFallbackPosition).observe(root);
    window.addEventListener('resize', updateFallbackPosition, { passive: true });
    const page = root.parentElement;
    if (page.hasAttribute('data-meo-contents')) {
      new MutationObserver(updateFallbackPosition).observe(page, {
        attributes: true, attributeFilter: ['data-meo-contents', 'style']
      });
    }
  }
  const sync = () => {
    const hidden = window.scrollY <= 0;
    if (button.hidden === hidden) return;
    button.hidden = hidden;
    updateFallbackPosition();
  };
  window.addEventListener('scroll', sync, { passive: true });
  window.addEventListener('pageshow', sync);
  button.addEventListener('click', () => {
    if (document.activeElement === button) root.focus({ preventScroll: true });
    window.scrollTo({ top: 0, behavior: 'instant' });
    sync();
  });
  sync();
})();`;
