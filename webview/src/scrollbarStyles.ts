// Use opaque neutrals so text colors and content under the thumb cannot tint it.
// Only move the palette on mid-tone backgrounds that would swallow the resting gray.
export function scrollbarColors(backgroundGray: number, highContrast: boolean) {
  const dark = backgroundGray < 118;
  if (highContrast) {
    const ink = dark ? '#fff' : '#000';
    return { rest: ink, hover: ink, active: ink };
  }
  const rest = dark ? Math.max(104, backgroundGray + 48) : Math.min(170, backgroundGray - 48);
  const step = dark ? 30 : -30;
  const gray = (level: number) => `rgb(${level} ${level} ${level})`;
  return { rest: gray(rest), hover: gray(rest + step), active: gray(rest + 2 * step) };
}

// The editor, preview iframe and contributed blocks have separate style trees.
// Inherit the nearest surface's geometry, including on local horizontal scrollers.
const documentBar = `
  --meo-bar-width: var(--meo-document-bar-width, 18px);
  --meo-bar-height: 14px;
  --meo-rest-inset: 6px;
  --meo-hover-inset: 3px;
  --meo-thumb-size: 5px;
  --meo-thumb-hover-size: 12px;
  --meo-bar-rest: var(--meo-scrollbar-thumb);
  --meo-bar-hover: var(--meo-scrollbar-thumb-hover);
  --meo-bar-active: var(--meo-scrollbar-thumb-active);
`;

// Both transparent edges are draggable. Expand on both sides of the
// vertical document thumb, keeping its edges on whole CSS pixels.
export const nativeScrollbarStyles = `
@media not (forced-colors: active) {
  /* The Webview host sets scrollbar-color on html. A non-auto inherited
     value makes Chromium ignore the entire WebKit scrollbar skin. */
  :root { scrollbar-color: auto; }
  ::-webkit-scrollbar { width: var(--meo-bar-width); height: var(--meo-bar-height); }
  ::-webkit-scrollbar-button { display: none; }
  ::-webkit-scrollbar-corner, ::-webkit-scrollbar-track { background: transparent; }
  /* The tint follows the expanded thumb, not the wider native hit area. */
  ::-webkit-scrollbar-track:vertical {
    border-right: var(--meo-hover-inset) solid transparent;
    --track-offset: calc(-1 * var(--meo-thumb-hover-size)) 0;
  }
  ::-webkit-scrollbar-track:horizontal { --track-offset: 0 calc(-1 * var(--meo-thumb-hover-size)); }
  ::-webkit-scrollbar-track:hover, ::-webkit-scrollbar-track:active {
    box-shadow: inset var(--track-offset) color-mix(in srgb, var(--meo-bar-rest) 16%, transparent);
  }
  ::-webkit-scrollbar-thumb {
    --visible-size: var(--meo-thumb-size);
    --inset: var(--meo-rest-inset);
    --radius: 1px;
    --outer: calc(var(--trim) + var(--radius));
    background: var(--meo-bar-rest) padding-box;
    border: 0 solid transparent;
    border-radius: var(--radius);
  }
  ::-webkit-scrollbar-thumb:vertical {
    --trim: calc(var(--meo-bar-width) - var(--visible-size) - var(--inset));
    --right-radius: calc(var(--radius) + var(--inset));
    min-height: 28px;
    border-left-width: var(--trim);
    border-right-width: var(--inset);
    border-radius: var(--outer) var(--right-radius) var(--right-radius) var(--outer) / var(--radius);
  }
  ::-webkit-scrollbar-thumb:horizontal {
    --trim: calc(var(--meo-bar-height) - var(--visible-size));
    min-width: 28px;
    border-top-width: var(--trim);
    border-radius: var(--radius) / var(--outer) var(--outer) var(--radius) var(--radius);
  }
  ::-webkit-scrollbar-thumb:hover, ::-webkit-scrollbar-thumb:active {
    --visible-size: var(--meo-thumb-hover-size);
    --inset: var(--meo-hover-inset);
    background-color: var(--meo-bar-hover);
  }
  ::-webkit-scrollbar-thumb:active { background-color: var(--meo-bar-active); }
}
`;

const editorScrollbarStyles = `
:root, dialog, [role="menu"], [role="listbox"], .cm-tooltip, .meo-input-suggestions, [data-meo-scrollbar="ui"] {
  --meo-bar-width: 10px;
  --meo-bar-height: 10px;
  --meo-rest-inset: 0px;
  --meo-hover-inset: 0px;
  --meo-thumb-size: 3px;
  --meo-thumb-hover-size: 8px;
  --meo-bar-rest: var(--meo-ui-scrollbar);
  --meo-bar-hover: var(--meo-ui-scrollbar-hover);
  --meo-bar-active: var(--meo-ui-scrollbar-active);
}
.cm-scroller, .mm-view-canvas, .outline-content, .meo-check-list, [data-meo-scrollbar="document"] {
  ${documentBar}
}
.outline-content {
  --meo-scrollbar-thumb: var(--meo-outline-scrollbar-thumb);
  --meo-scrollbar-thumb-hover: var(--meo-outline-scrollbar-thumb-hover);
  --meo-scrollbar-thumb-active: var(--meo-outline-scrollbar-thumb-active);
}
.meo-check-list {
  --meo-scrollbar-thumb: var(--meo-ui-scrollbar);
  --meo-scrollbar-thumb-hover: var(--meo-ui-scrollbar-hover);
  --meo-scrollbar-thumb-active: var(--meo-ui-scrollbar-active);
}
${nativeScrollbarStyles}
`;

export const previewScrollbarStyles = `
html {
  ${documentBar}
}
${nativeScrollbarStyles}
/* The iframe gutter must cover the host, even with an opposite-theme preset. */
@media not (forced-colors: active) {
  html::-webkit-scrollbar, body::-webkit-scrollbar { height: 0; }
  html::-webkit-scrollbar-track, body::-webkit-scrollbar-track { background-color: var(--meo-bg); }
}
`;

export function installEditorScrollbars(): void {
  if (document.getElementById('meo-scrollbar-styles')) return;
  const style = document.createElement('style');
  style.id = 'meo-scrollbar-styles';
  style.textContent = editorScrollbarStyles;
  document.head.append(style);
}
