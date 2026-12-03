export const htmlExportScrollTopCss = `
button.meo-export-scroll-top {
  --meo-scroll-top-surface: var(--meo-bg, Canvas);
  --meo-scroll-top-ink: var(--meo-fg, CanvasText);
  position: fixed;
  right: 16px;
  bottom: 18px;
  z-index: 41;
  display: grid;
  place-items: center;
  box-sizing: border-box;
  width: 36px;
  height: 36px;
  padding: 0;
  border: 1px solid color-mix(in srgb, var(--meo-scroll-top-ink) 25%, var(--meo-scroll-top-surface));
  border-radius: 50%;
  color: var(--meo-scroll-top-ink);
  background: var(--meo-scroll-top-surface);
  box-shadow: 0 2px 6px rgb(0 0 0 / 16%);
  cursor: pointer;
}
button.meo-export-scroll-top[hidden] { display: none; }
button.meo-export-scroll-top:is(:hover, :focus-visible) {
  background: color-mix(in srgb, var(--meo-scroll-top-ink) 8%, var(--meo-scroll-top-surface));
}
button.meo-export-scroll-top:active {
  background: color-mix(in srgb, var(--meo-scroll-top-ink) 14%, var(--meo-scroll-top-surface));
}
button.meo-export-scroll-top:focus-visible { outline: 2px solid currentColor; outline-offset: 2px; }
button.meo-export-scroll-top svg { opacity: 0.72; }
@media print { button.meo-export-scroll-top { display: none; } }
`;

export const htmlExportScrollTopScript = `
(() => {
  const button = document.querySelector('body > button.meo-export-scroll-top');
  const root = document.getElementById('meo-export-root');
  const sync = () => {
    const hidden = window.scrollY <= 0;
    if (button.hidden !== hidden) button.hidden = hidden;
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
