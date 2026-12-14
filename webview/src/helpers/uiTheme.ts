import { installEditorScrollbars, scrollbarColors } from '../scrollbarStyles';
import { darkCssVariableOverrides } from '../themes/editorDarkTheme';
import { lightCssVariableOverrides } from '../themes/editorLightTheme';
import { defaultUiColors } from '../themes/defaultUiColors';
import type { UiColorOverrides } from '../../../src/foundation/uiColors';

export const contentVariable = (name: string): string => name.replace('--vscode-', '--meo-content-');

/** Freeze existing document colors independently of native UI tokens. */
export function contentColor(value: string): string {
  return value.replace(/--vscode-[\w-]+/g, name => name !== '--vscode-editor-background' && name in darkCssVariableOverrides ? contentVariable(name) : name);
}

type Rgb = readonly [number, number, number];
const black: Rgb = [0, 0, 0];
const white: Rgb = [255, 255, 255];
const rgb = (value: Rgb): string => `rgb(${value.join(' ')})`;
const linear = (channel: number): number => {
  const value = channel / 255;
  return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
};
const luminance = (value: Rgb): number => 0.2126 * linear(value[0]) + 0.7152 * linear(value[1]) + 0.0722 * linear(value[2]);
const contrast = (first: Rgb, second: Rgb): number => (Math.max(luminance(first), luminance(second)) + 0.05) / (Math.min(luminance(first), luminance(second)) + 0.05);
const neutral = (value: Rgb): Rgb => {
  const light = luminance(value);
  const channel = Math.round(255 * (light <= 0.0031308 ? light * 12.92 : 1.055 * light ** (1 / 2.4) - 0.055));
  return [channel, channel, channel];
};

// CSS Color 4 conversion matrices (sRGB D65 <-> OKLab via XYZ), as used by
// Chromium for color-mix(in oklab) and oklch(); derived colors are computed
// here instead of round-tripping hundreds of strings through style and canvas.
type Vector = readonly [number, number, number];
type Matrix = readonly [Vector, Vector, Vector];
const multiply = (m: Matrix, v: Vector): Vector => [
  m[0][0] * v[0] + m[0][1] * v[1] + m[0][2] * v[2],
  m[1][0] * v[0] + m[1][1] * v[1] + m[1][2] * v[2],
  m[2][0] * v[0] + m[2][1] * v[1] + m[2][2] * v[2]
];
const linearSrgbToXyz: Matrix = [
  [506752 / 1228815, 87881 / 245763, 12673 / 70218],
  [87098 / 409605, 175762 / 245763, 12673 / 175545],
  [7918 / 409605, 87881 / 737289, 1001167 / 1053270]
];
const xyzToLinearSrgb: Matrix = [
  [12831 / 3959, -329 / 214, -1974 / 3959],
  [-851781 / 878810, 1648619 / 878810, 36519 / 878810],
  [705 / 12673, -2585 / 12673, 705 / 667]
];
const xyzToLms: Matrix = [
  [0.8190224379967030, 0.3619062600528904, -0.1288737815209879],
  [0.0329836539323885, 0.9292868615863434, 0.0361446663506424],
  [0.0481771893596242, 0.2642395317527308, 0.6335478284694309]
];
const lmsToOklab: Matrix = [
  [0.2104542683093140, 0.7936177747023054, -0.0040720430116193],
  [1.9779985324311684, -2.4285922420485799, 0.4505937095649109],
  [0.0259040424655478, 0.7827717124575296, -0.8086757549230774]
];
const oklabToLms: Matrix = [
  [1, 0.3963377773761749, 0.2158037573099136],
  [1, -0.1055613458156586, -0.0638541728258133],
  [1, -0.0894841775298119, -1.2914855480194092]
];
const lmsToXyz: Matrix = [
  [1.2268798758459243, -0.5578149944602171, 0.2813910456659647],
  [-0.0405757452148008, 1.1122868032803170, -0.0717110580655164],
  [-0.0763729366746601, -0.4214933324022432, 1.5869240198367816]
];
const toOklab = (value: Rgb): Vector => {
  const lms = multiply(xyzToLms, multiply(linearSrgbToXyz, [linear(value[0]), linear(value[1]), linear(value[2])]));
  return multiply(lmsToOklab, [Math.cbrt(lms[0]), Math.cbrt(lms[1]), Math.cbrt(lms[2])]);
};
const gamma = (channel: number): number => {
  const magnitude = Math.abs(channel);
  return Math.sign(channel) * (magnitude <= 0.0031308 ? magnitude * 12.92 : 1.055 * magnitude ** (1 / 2.4) - 0.055);
};
// Painting an out-of-gamut color clips each sRGB channel, which is what the
// canvas readback this replaces observed.
const quantize = (channel: number): number => Math.round(Math.min(1, Math.max(0, gamma(channel))) * 255);
const fromOklab = (lab: Vector): Rgb => {
  const lms = multiply(oklabToLms, lab);
  const srgb = multiply(xyzToLinearSrgb, multiply(lmsToXyz, [lms[0] ** 3, lms[1] ** 3, lms[2] ** 3]));
  return [quantize(srgb[0]), quantize(srgb[1]), quantize(srgb[2])];
};
const mixOklab = (first: Rgb, second: Rgb, amount: number): Rgb => {
  const from = toOklab(first), to = toOklab(second), keep = 1 - amount;
  return fromOklab([from[0] * keep + to[0] * amount, from[1] * keep + to[1] * amount, from[2] * keep + to[2] * amount]);
};
const mixSrgb = (first: Rgb, second: Rgb, amount: number): Rgb => {
  const keep = 1 - amount;
  return [Math.round(first[0] * keep + second[0] * amount), Math.round(first[1] * keep + second[1] * amount), Math.round(first[2] * keep + second[2] * amount)];
};
/** oklch(from <value> calc(l + lightness) calc(c * chroma) h) with the lightness clamp of oklch().
 * Returns null for near-gray origins: Chromium 150 keeps their hue while Chromium 158 treats it as
 * powerless below 0.02 chroma, so only the running engine can resolve them consistently. */
const shiftOklch = (value: Rgb, lightness: number, chroma: number): Rgb | null => {
  const [l, a, b] = toOklab(value);
  const originChroma = Math.hypot(a, b);
  if (originChroma < 0.025) return null;
  const hue = Math.atan2(b, a);
  return fromOklab([Math.min(1, Math.max(0, l + lightness)), originChroma * chroma * Math.cos(hue), originChroma * chroma * Math.sin(hue)]);
};
const opaqueRgbPattern = /^rgb\((\d+), (\d+), (\d+)\)$/;

const footnoteTintPercent = 12;
/** The link color is already opaque sRGB. Match the premultiplied 8-bit
 * canvas round trip for its translucent tint without starting a canvas on
 * every cold open. Native CSS colors still use the browser probe below. */
export function footnoteLinkSurface(link: Rgb, background: Rgb): Rgb {
  const alphaByte = Math.round(255 * footnoteTintPercent / 100);
  const alpha = alphaByte / 255;
  const channel = (index: 0 | 1 | 2) => {
    const value = Math.round(Math.round(link[index] * alpha) / alpha);
    return Math.round(value * alpha + background[index] * (1 - alpha));
  };
  return [channel(0), channel(1), channel(2)];
}

// The cache is only a projection of resolved inputs, never theme state. Theme
// events invalidate it by changing the key; mode switches reuse the same roles.
let paletteCache: { key: string; roles: Record<string, string>; documentRoles: Record<string, string> } | undefined;

function createColorTools(appearance: 'light' | 'dark') {
  const probe = document.createElement('span');
  probe.style.cssText = 'position:absolute;visibility:hidden;pointer-events:none';
  document.body.appendChild(probe);
  // Let the browser resolve native CSS values (variables, keywords, other color
  // spaces). Opaque legacy results are exact integers; anything else is painted
  // into a one-pixel canvas so alpha and gamut mapping stay the browser's.
  let context: CanvasRenderingContext2D | undefined;
  const paint = (computed: string): Uint8ClampedArray => {
    if (!context) {
      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = 1;
      context = canvas.getContext('2d', { willReadFrequently: true })!;
    }
    context.clearRect(0, 0, 1, 1);
    context.fillStyle = computed;
    context.fillRect(0, 0, 1, 1);
    return context.getImageData(0, 0, 1, 1).data;
  };
  const sample = (value: string, underlay: Rgb = appearance === 'light' ? white : black): Rgb => {
    probe.style.color = value;
    const computed = getComputedStyle(probe).color;
    const opaque = opaqueRgbPattern.exec(computed);
    if (opaque) return [Number(opaque[1]), Number(opaque[2]), Number(opaque[3])];
    const pixel = paint(computed);
    const alpha = pixel[3]! / 255;
    const channel = (index: number): number => Math.round(pixel[index]! * alpha + underlay[index]! * (1 - alpha));
    return [channel(0), channel(1), channel(2)];
  };
  const mix = CSS.supports('color', 'color-mix(in oklab, black, white)') ? mixOklab : mixSrgb;
  const minimumContrast = (value: Rgb, surfaces: readonly Rgb[]): number => Math.min(...surfaces.map(surface => contrast(value, surface)));
  const endpoint = (surfaces: readonly Rgb[]): Rgb => minimumContrast(black, surfaces) >= minimumContrast(white, surfaces) ? black : white;
  const fit = (value: Rgb, surfaces: readonly Rgb[], target: number): Rgb => {
    if (minimumContrast(value, surfaces) >= target) return value;
    const end = endpoint(surfaces);
    if (minimumContrast(end, surfaces) < target) return end;
    let lower = 0, upper = 1;
    for (let step = 0; step < 12; step += 1) {
      const middle = (lower + upper) / 2;
      if (minimumContrast(mix(value, end, middle), surfaces) >= target) upper = middle;
      else lower = middle;
    }
    return mix(value, end, upper);
  };
  return { sample, mix, minimumContrast, endpoint, fit, dispose: () => probe.remove() };
}

export function applyUiTheme(appearance: 'light' | 'dark', matchesHost: boolean, overrides: UiColorOverrides = {}): void {
  installEditorScrollbars();
  const style = document.documentElement.style;
  const fallback = appearance === 'light' ? lightCssVariableOverrides : darkCssVariableOverrides;
  const defaults = defaultUiColors[appearance];
  const color = (id: string, legacy: string): string => matchesHost ? `var(--vscode-${id.replace(/\./g, '-')}, ${legacy})` : legacy;
  const highContrast = matchesHost && (document.body.classList.contains('vscode-high-contrast')
    || document.body.classList.contains('vscode-high-contrast-light'));
  document.documentElement.dataset.meoUiContrast = highContrast ? 'high' : 'normal';
  document.documentElement.dataset.meoUiColorSource = matchesHost ? 'vscode' : 'default';
  const custom = highContrast ? {} : overrides;
  const caret = custom.caret ?? color('editorCursor.foreground', color('editor.foreground', defaults.caret));
  const { sample, mix, minimumContrast, endpoint, fit, dispose } = createColorTools(appearance);
  const read = (id: string, legacy: string, underlay?: Rgb): Rgb => sample(color(id, legacy), underlay);

  try {
    const documentSurface = custom.documentBackground ? sample(custom.documentBackground) : read('editor.background', defaults.documentBackground);
    // Document and UI carriers are independent. Color previews update CSS only,
    // leaving native Source tokens and document parsing untouched.
    style.setProperty('--meo-background', rgb(documentSurface));
    style.setProperty('--meo-caret-color', caret);
    // Keep the theme's alpha in the editor and give the HEX picker an opaque swatch.
    style.setProperty('--meo-ui-caret', rgb(sample(caret, documentSurface)));
    const nativeSurface = custom.surface ? sample(custom.surface) : read('editorWidget.background', defaults.surface, documentSurface);
    // Large UI areas share the toolbar's low-chroma family. Native menu fills
    // can have an unrelated, strong tint and are not another default input.
    const surface = highContrast || custom.surface ? nativeSurface : mix(nativeSurface, neutral(nativeSurface), 0.30);
    const foreground = custom.text ? sample(custom.text) : neutral(read('foreground', defaults.text, surface));
    const accent = custom.accent ? sample(custom.accent) : read('button.background', defaults.accent, surface);
    const success = custom.success ? sample(custom.success) : read('testing.iconPassed', defaults.success, surface);
    const warning = custom.warning ? sample(custom.warning) : read('editorWarning.foreground', defaults.warning, surface);
    const danger = custom.danger ? sample(custom.danger) : read('errorForeground', defaults.danger, surface);
    const contentSurface = sample(`var(--meo-background, ${rgb(documentSurface)})`, documentSurface);
    const documentInk = sample('var(--meo-token-foreground-color, var(--meo-content-editor-foreground))', contentSurface);
    const documentDark = luminance(contentSurface) < 0.18;
    const documentTint = documentDark ? white : black;
    // A perceptible floor also covers pure black, where a small OKLab mix alone
    // is almost invisible. Limit the shift when the existing ink is readable.
    const documentLayer = (amount: number, floor: number): Rgb => {
      let layer = fit(mix(contentSurface, documentTint, amount), [contentSurface], floor);
      if (contrast(documentInk, contentSurface) >= 4.55 && contrast(documentInk, layer) < 4.55) {
        // Keep the strongest readable layer; halving can make a stronger
        // requested background weaker than its previous, readable value.
        let lower = 0, upper = 1;
        for (let step = 0; step < 8; step += 1) {
          const middle = (lower + upper) / 2;
          if (contrast(documentInk, mix(contentSurface, layer, middle)) >= 4.55) lower = middle;
          else upper = middle;
        }
        layer = mix(contentSurface, layer, lower);
      }
      return highContrast ? contentSurface : layer;
    };
    // Match the pre-migration Live distinction, not its fixed RGB values:
    // inline/body was ~1.79 in dark mode and ~1.23 in light mode.
    const inlineSurface = documentLayer(0, documentDark ? 1.80 : 1.23);
    const blockReference = documentLayer(documentDark ? 0.10 : 0.055, 1.12);
    // Keep 75%/60% of the preview reference's OKLab shift. Its 1.12 floor
    // belongs to the reference only; reapplying it would undo the softer fill.
    let blockSurface = mix(contentSurface, blockReference, documentDark ? 0.75 : 0.60);
    const codeInk = sample('var(--meo-code-palette-foreground, var(--meo-token-foreground-color))', contentSurface);
    const codeComment = sample('var(--meo-code-palette-comment, var(--meo-token-comment-color))', contentSurface);
    const codeCarrier = sample('var(--meo-code-palette-background, var(--meo-content-editor-background))', contentSurface);
    const codeReadable = (carrier: Rgb) => contrast(codeInk, carrier) >= Math.min(4.5, contrast(codeInk, codeCarrier))
      && contrast(codeComment, carrier) >= Math.min(3, contrast(codeComment, codeCarrier));
    let pairedCodeSurface = false;
    if (!highContrast) {
      for (let step = 0; step < 8 && !codeReadable(blockSurface); step += 1) {
        const closer = mix(blockSurface, contentSurface, 0.5);
        if (closer.every((channel, index) => channel === blockSurface[index])) break;
        blockSurface = closer;
      }
      if (!codeReadable(blockSurface)) {
        // Rounding can stop the mix just short of the readable document color.
        pairedCodeSurface = !codeReadable(contentSurface);
        blockSurface = pairedCodeSurface ? codeCarrier : contentSurface;
      }
    }
    document.documentElement.dataset.meoDocumentCodeSurface = pairedCodeSurface ? 'paired' : 'derived';
    // Legacy header/stripe fills were ~1.09/1.05 against the document. Derive
    // this separately so a code-token readability fallback cannot erase them.
    const tableSurface = documentLayer(0, documentDark ? 1.09 : 1.05);
    document.documentElement.dataset.meoDocumentContrast = contrast(documentInk, contentSurface) < 4.5
      || documentDark !== (appearance === 'dark') ? 'low' : 'normal';
    // Matches start from the final heading ink. Keep it unchanged when readable,
    // otherwise apply only the existing contrast correction for the menu carrier.
    const contentInput = (kind: 'heading' | 'link', fallbackColor: string): Rgb => highContrast
      ? read('textLink.foreground', fallbackColor, contentSurface)
      : sample(`var(--meo-content-${kind}-input, ${color('textLink.foreground', fallbackColor)})`, contentSurface);
    const textEmphasis = custom.textEmphasis ? sample(custom.textEmphasis) : contentInput('heading', defaults.textEmphasis);
    const link = custom.link ? sample(custom.link) : contentInput('link', defaults.link);
    const footnoteBackground = `color-mix(in srgb, ${rgb(link)} ${footnoteTintPercent}%, transparent)`;
    const contentSurfaces = [contentSurface, inlineSurface, tableSurface];
    const linkSurfaces = [...contentSurfaces, footnoteLinkSurface(link, contentSurface)];
    const tint = endpoint([surface]);
    // All ordinary surfaces must admit one shared neutral foreground. Near
    // middle luminance, a fixed hover mix can otherwise cross that boundary.
    const compatibleSurface = (value: Rgb): Rgb => fit(value, [tint], 4.55);
    const raised = highContrast ? surface : compatibleSurface(mix(surface, tint, appearance === 'light' ? 0.015 : 0.04));
    const nativeFocus = highContrast ? read('focusBorder', rgb(accent), surface) : undefined;
    const nativeBorder = highContrast ? read('contrastBorder', color('widget.border', rgb(tint)), raised) : undefined;
    const nativeActiveBorder = highContrast ? read('contrastActiveBorder', color('focusBorder', rgb(accent)), raised) : undefined;
    const nativeSelection = highContrast ? read('list.activeSelectionBackground', rgb(raised), raised) : undefined;
    const nativeSelectionText = highContrast ? read('list.activeSelectionForeground', rgb(foreground), nativeSelection) : undefined;
    const key = JSON.stringify([appearance, highContrast, surface, raised, foreground, accent, success, warning, danger, !!custom.success, !!custom.warning, !!custom.danger, textEmphasis, link, contentSurfaces, linkSurfaces, documentInk, blockSurface,
      nativeFocus, nativeBorder, nativeActiveBorder, nativeSelection, nativeSelectionText]);

    if (paletteCache?.key !== key) {
      const hover = highContrast ? raised : compatibleSurface(mix(raised, tint, appearance === 'light' ? 0.04 : 0.08));
      // A brief press needs a stronger fill than hover, including when high
      // contrast keeps hover on the base surface and press outlines are absent.
      const pressed = compatibleSurface(mix(raised, tint, appearance === 'light' ? 0.14 : 0.22));
      const selected = nativeSelection ?? compatibleSurface(mix(raised, tint, appearance === 'light' ? 0.10 : 0.17));
      const field = highContrast ? raised : compatibleSurface(mix(raised, appearance === 'light' ? white : black, appearance === 'light' ? 0.30 : 0.08));
      const track = highContrast ? surface : compatibleSurface(mix(surface, tint, appearance === 'light' ? 0.12 : 0.17));
      const surfaces = [surface, raised, field, hover, pressed, track, ...(highContrast ? [] : [selected])];
      const text = fit(foreground, surfaces, 4.55);
      // Gray selection surfaces can lift both text levels to the same minimum.
      // A stronger label restores hierarchy without reducing detail readability.
      const strongText = highContrast ? text : fit(text, surfaces, 7);
      const muted = highContrast ? text : fit(mix(text, neutral(raised), 0.34), surfaces, 4.55);
      const inputSurfaces = [surface, raised, field];
      const placeholderFloor = highContrast ? Math.min(7, minimumContrast(text, inputSurfaces)) : 4.55;
      const placeholder = fit(mix(text, neutral(field), 0.43), inputSurfaces, placeholderFloor);
      // One-pixel dividers need more contrast on dark surfaces. Use the actual
      // panel luminance, since a custom surface may differ from the host mode.
      const separator = nativeBorder ?? fit(raised, [raised], tint === white ? 1.5 : 1.17);
      const floatBorder = nativeBorder ?? fit(mix(raised, tint, appearance === 'light' ? 0.20 : 0.19), [surface, raised], 1.3);
      const controlBorder = nativeBorder ?? fit(mix(raised, tint, appearance === 'light' ? 0.35 : 0.30), [surface, raised, field], 3.05);
      const accentHover = fit(mix(accent, endpoint([accent]), appearance === 'light' ? 0.08 : 0.06), [endpoint([accent])], 4.55);
      const onAccent = fit(endpoint([accent, accentHover]), [accent, accentHover], 4.55);
      const accentText = fit(accent, surfaces, 4.55);
      const feedbackAction = fit(highContrast ? link : sample(appearance === 'light' ? '#0069CC' : '#58A6FF'), [raised, hover, pressed], 4.55);
      const selectedText = fit(custom.text ? text : neutral(nativeSelectionText ?? text), [selected], 4.55);
      const contentEmphasis = fit(textEmphasis, contentSurfaces, 4.55);
      // Preserve semantic hue/chroma when raising contrast. Mixing toward white
      // makes status colors pastel, especially on dark selected surfaces.
      const vividSemantics = !highContrast && CSS.supports('color', 'oklch(from red l calc(c * 1.4) h)');
      // Status labels use ordinary fields and hover carriers, not segmented
      // tracks. The selected comparison warning is an icon (3:1 contrast).
      const semanticSurfaces = [surface, raised, field, hover];
      const semanticColor = (value: Rgb, overridden?: string, carriers: readonly Rgb[] = semanticSurfaces): Rgb => {
        if (!vividSemantics || overridden) return fit(value, surfaces, 4.55);
        const vivid = shiftOklch(value, 0, 1.4) ?? sample(`oklch(from ${rgb(value)} l calc(c * 1.4) h)`);
        if (minimumContrast(vivid, carriers) >= 4.55) return vivid;
        const end = endpoint(carriers);
        if (minimumContrast(end, carriers) < 4.55) return end;
        const shift = (amount: number) => shiftOklch(value, end === white ? amount : -amount, 1.4)
          ?? sample(`oklch(from ${rgb(value)} calc(l + ${end === white ? amount : -amount}) calc(c * 1.4) h)`);
        let lower = 0, upper = 1;
        for (let step = 0; step < 12; step += 1) {
          const middle = (lower + upper) / 2;
          if (minimumContrast(shift(middle), carriers) >= 4.55) upper = middle;
          else lower = middle;
        }
        // A saturated hue can still miss the target at the lightness limit.
        return fit(shift(upper), carriers, 4.55);
      };
      const roles: Record<string, string> = Object.fromEntries(Object.entries({
        surface, 'document-background': documentSurface, 'surface-raised': raised, 'surface-field': field, 'surface-hover': hover,
        'surface-pressed': pressed, 'surface-selected': selected, 'segmented-track': track,
        text, 'text-strong': strongText, 'text-muted': muted, 'text-placeholder': placeholder,
        'text-muted-on-raised': highContrast ? text : fit(mix(muted, raised, 0.26), [raised], 4.55),
        'text-disabled': mix(text, neutral(raised), 0.55),
        'text-selected': selectedText, separator, 'border-float': floatBorder, 'border-control': controlBorder,
        focus: nativeFocus ?? fit(accent, [surface, raised, field], 3.05),
        'selection-border': nativeActiveBorder ?? selected,
        accent, 'accent-hover': accentHover, 'on-accent': onAccent, 'accent-text': accentText,
        'feedback-action': feedbackAction,
        'text-emphasis': fit(contentEmphasis, highContrast ? [raised, hover] : [raised, hover, selected], 4.55),
        'text-emphasis-content': contentEmphasis,
        link: fit(link, linkSurfaces, 4.55),
        'text-emphasis-selected': fit(contentEmphasis, [selected], 4.55),
        success: semanticColor(success, custom.success), warning: semanticColor(warning, custom.warning), danger: semanticColor(danger, custom.danger),
        'success-emphasis': semanticColor(success, custom.success, [surface, raised, hover]),
        'danger-emphasis': semanticColor(danger, custom.danger, [surface, raised, hover])
      }).map(([role, value]) => [role, rgb(value)]));
      roles['link-background'] = footnoteBackground;
      roles.shadow = appearance === 'light' ? '0 4px 12px rgb(0 0 0 / 14%)' : '0 4px 14px rgb(0 0 0 / 38%)';
      roles.scrim = appearance === 'light' ? 'rgb(0 0 0 / 28%)' : 'rgb(0 0 0 / 45%)';
      const uiBar = scrollbarColors(neutral(surface)[0], highContrast);
      roles.scrollbar = uiBar.rest;
      roles['scrollbar-hover'] = uiBar.hover;
      roles['scrollbar-active'] = uiBar.active;
      const documentSurfaces = [contentSurface, inlineSurface, blockSurface, tableSurface];
      const documentLine = nativeBorder ?? fit(mix(contentSurface, documentTint, 0.06), [contentSurface, blockSurface, tableSurface], 1.4);
      const blockBorder = nativeBorder ?? fit(documentLine, [blockSurface, contentSurface], documentDark ? 1.75 : 1.65);
      const blockHover = highContrast ? blockSurface : mix(blockSurface, documentTint, documentDark ? 0.07 : 0.04);
      const blockPressed = highContrast ? blockSurface : mix(blockSurface, documentTint, documentDark ? 0.11 : 0.07);
      const actionSurfaces = [blockSurface, blockHover, blockPressed];
      const actionText = fit(neutral(documentInk), actionSurfaces, 4.55);
      const softenLightActions = appearance === 'light' && !highContrast;
      // Resting light controls sit on the block itself. Hover/pressed carriers
      // have their own stronger foreground and should not constrain this tone.
      const actionMuted = fit(mix(actionText, blockSurface, softenLightActions ? 0.50 : 0.22), softenLightActions ? [blockSurface] : actionSurfaces, softenLightActions ? 3.55 : 4.55);
      const actionHover = fit(mix(actionText, endpoint(actionSurfaces), 0.82), actionSurfaces, 4.55);
      const documentRoles = Object.fromEntries(Object.entries({
        inline: inlineSurface, block: blockSurface, table: tableSurface, separator: documentLine,
        'inline-border': nativeBorder ?? mix(documentLine, inlineSurface, 0.65),
        'block-border': blockBorder,
        'kbd-border': documentDark ? blockBorder : documentLine,
        'border-control': nativeBorder ?? fit(documentLine, documentSurfaces, 3.05),
        focus: nativeFocus ?? fit(accent, [...documentSurfaces, blockHover, blockPressed], 3.05),
        'block-hover': blockHover, 'block-pressed': blockPressed,
        'action-text': actionMuted, 'action-hover-text': actionHover,
        'active-line': highContrast ? contentSurface : mix(contentSurface, documentTint, documentDark ? 0.06 : 0.025)
      }).map(([role, value]) => [role, rgb(value)]));
      // Source and Live can sit on a document background opposite to the UI.
      const bar = scrollbarColors(neutral(contentSurface)[0], highContrast);
      documentRoles['scrollbar-thumb'] = bar.rest;
      documentRoles['scrollbar-thumb-hover'] = bar.hover;
      documentRoles['scrollbar-thumb-active'] = bar.active;
      paletteCache = { key, roles, documentRoles };
    }
    for (const [role, value] of Object.entries(paletteCache.roles)) style.setProperty('--meo-ui-' + role, value);
    for (const [role, value] of Object.entries(paletteCache.documentRoles)) style.setProperty('--meo-document-' + role, value);
    // Existing Live consumers share the resolved roles. Store final values so
    // the export style environment can carry them without browser-only vars.
    for (const [property, role] of Object.entries({
      'code-background': 'block', 'inset-background': 'inline', 'inline-code-background': 'inline',
      'active-line-bg': 'active-line', 'code-block-active-line-bg': 'block-hover',
      'code-action-foreground': 'action-text', 'code-action-hover-foreground': 'action-hover-text',
      'semantic-codeBlockBackground': 'block', 'semantic-codeBlockActiveLineBackground': 'block-hover',
      'semantic-inlineCodeBackground': 'inline',
      'semantic-imageBackground': 'block', 'semantic-imageBorder': 'separator',
      'semantic-frontmatterPillBackground': 'inline', 'semantic-tableHeaderBackground': 'table',
      'semantic-tableBorder': 'separator', 'semantic-horizontalRule': 'separator',
      'semantic-blockquoteBorder': 'separator', 'semantic-listGuide': 'separator', 'semantic-kbdBorder': 'kbd-border',
      'semantic-codeCopyForeground': 'action-text', 'semantic-codeCopyHoverForeground': 'action-hover-text',
      'semantic-codeLanguageLabelForeground': 'action-text',
      'semantic-codeCopyHoverBackground': 'block-hover'
    })) style.setProperty('--meo-' + property, paletteCache.documentRoles[role]!);
  } finally {
    dispose();
  }
  for (const id of ['font-family', 'editor-font-family']) style.setProperty('--meo-ui-' + id, `var(--vscode-${id})`);
  // Notifications keep their existing component contract, backed by the same
  // roles as menus and controls rather than a second native color mapping.
  for (const [property, role] of Object.entries({
    'notice-surface': 'surface-raised', 'notice-foreground': 'text', 'notice-action-surface': 'accent',
    'notice-action-foreground': 'on-accent', 'notice-action-hover-surface': 'accent-hover',
    'notice-info': 'accent-text', 'notice-warning': 'warning', 'notice-error': 'danger',
    'fixed-baseline-active-background': 'surface-selected', 'fixed-baseline-active-foreground': 'text-selected',
    'fixed-baseline-standby-foreground': 'text-muted'
  })) style.setProperty('--meo-' + property, `var(--meo-ui-${role})`);
  // Source chrome and document navigation retain their native content palette.
  style.setProperty('--meo-outline-foreground', color('editor.foreground', fallback['--vscode-editor-foreground']));
  style.setProperty('--meo-high-contrast-selection', color('editor.selectionBackground', 'Highlight'));
  style.setProperty('--meo-high-contrast-selection-foreground', color('editor.selectionForeground', 'HighlightText'));
  for (const [name, id, legacy] of [
    ['selection', 'editor.selectionBackground', fallback['--vscode-editor-selectionBackground']],
    ['inactive-selection', 'editor.inactiveSelectionBackground', fallback['--vscode-editor-selectionBackground']],
    ['line', 'editor.lineHighlightBackground', matchesHost ? 'transparent' : 'var(--meo-document-active-line)'],
    ['line-border', 'editor.lineHighlightBorder', 'transparent'],
    ['line-number', 'editorLineNumber.foreground', fallback['--vscode-editorLineNumber-foreground']],
    ['active-line-number', 'editorLineNumber.activeForeground', fallback['--vscode-editor-foreground']]
  ] as const) style.setProperty('--meo-source-' + name, color(id, legacy));
}

/** Resolve the toast against its actual host, including previews with an independent theme. */
export function applyToastPalette(card: HTMLElement, background: string, icon: 'success' | 'warning' | 'accent-text'): void {
  const { sample, endpoint, fit, dispose } = createColorTools('dark');
  try {
    const dark = luminance(sample(background)) < 0.18;
    const highContrast = document.documentElement.dataset.meoUiContrast === 'high';
    const panel: Rgb = dark ? (highContrast ? black : [56, 58, 62]) : white;
    const ink = highContrast ? endpoint([panel]) : mixSrgb(panel, endpoint([panel]), dark ? 0.975 : 0.86);
    const border = highContrast ? ink : mixSrgb(panel, ink, 0.23);
    const iconColor = fit(sample(`var(--meo-ui-${icon})`), [panel], highContrast ? 7 : 4.55);
    card.style.setProperty('--meo-ui-toast-surface', rgb(panel));
    card.style.setProperty('--meo-ui-toast-text', rgb(ink));
    card.style.setProperty('--meo-ui-toast-icon', rgb(iconColor));
    card.style.setProperty('--meo-ui-toast-border', rgb(border));
    card.style.setProperty('--meo-ui-toast-shadow', `0 5px 16px rgb(0 0 0 / ${dark ? 50 : 16}%), 0 1px 3px rgb(0 0 0 / 8%)`);
  } finally {
    dispose();
  }
}

export function previewScrollbarColors(background: string, highContrast: boolean) {
  const opaque = opaqueRgbPattern.exec(background);
  if (opaque) {
    return scrollbarColors(neutral([Number(opaque[1]), Number(opaque[2]), Number(opaque[3])])[0], highContrast);
  }
  const { sample, dispose } = createColorTools('dark');
  try {
    return scrollbarColors(neutral(sample(background))[0], highContrast);
  } finally {
    dispose();
  }
}

export interface DocumentSurfacePaletteInput {
  background: string;
  foreground: string;
}
export type OutlinePaletteInput = DocumentSurfacePaletteInput;

const outlinePaletteKeys = new WeakMap<HTMLElement, string>();

/** Derive navigation colors against its adjacent document, preserving shared emphasis and contrast rules. */
export function applyOutlinePalette(sidebar: HTMLElement, input: OutlinePaletteInput): void {
  applyDocumentSurfacePalette(sidebar, input, '--meo-outline-');
  sidebar.dataset.outlineContrast = document.documentElement.dataset.meoUiContrast === 'high' ? 'high' : 'normal';
}

/** Shared readable document roles for optional views; toolbar roles remain independent. */
export function applyDocumentViewPalette(surface: HTMLElement, input: DocumentSurfacePaletteInput): void {
  applyDocumentSurfacePalette(surface, input, '--meo-view-');
}

function applyDocumentSurfacePalette(sidebar: HTMLElement, input: DocumentSurfacePaletteInput, prefix: string): void {
  const rootStyles = getComputedStyle(document.documentElement);
  const highContrast = document.documentElement.dataset.meoUiContrast === 'high';
  const inputs = Object.fromEntries(['text-emphasis-content', 'focus', 'danger', 'border-control'].map(role =>
    [role, rootStyles.getPropertyValue('--meo-ui-' + role).trim()]));
  const key = JSON.stringify([prefix, input, highContrast, inputs]);
  if (outlinePaletteKeys.get(sidebar) === key) return;
  const { sample, mix, fit, dispose } = createColorTools('dark');
  try {
    const background = sample(input.background);
    const dark = luminance(background) < 0.18;
    const ink = sample(input.foreground, background);
    const hover = highContrast ? background : mix(background, ink, 0.08);
    const visible = highContrast ? background : mix(background, ink, 0.05);
    const surfaces = [background, hover, visible];
    const text = fit(ink, surfaces, 4.55);
    const group = mix(background, ink, 0.14);
    const roles = {
      background, foreground: text,
      'group-background': group, 'group-foreground': fit(ink, [group], 4.55),
      'muted-foreground': fit(mix(text, background, 0.30), surfaces, 4.55),
      'hover-background': hover, 'visible-background': visible,
      emphasis: fit(sample(inputs['text-emphasis-content'] || rgb(text), background), surfaces, 4.55),
      border: highContrast ? fit(sample(inputs['border-control'] || rgb(text), background), [background], 3.05)
        : mix(background, text, 0.20),
      focus: fit(sample(inputs.focus || rgb(text), background), surfaces, 3.05),
      danger: fit(sample(inputs.danger || rgb(text), background), surfaces, 4.55)
    };
    for (const [role, value] of Object.entries(roles)) sidebar.style.setProperty(prefix + role, rgb(value));
    const bar = scrollbarColors(neutral(background)[0], highContrast);
    sidebar.style.setProperty(prefix + 'scrollbar-thumb', bar.rest);
    sidebar.style.setProperty(prefix + 'scrollbar-thumb-hover', bar.hover);
    sidebar.style.setProperty(prefix + 'scrollbar-thumb-active', bar.active);
    sidebar.style.setProperty(prefix + 'shadow', `0 8px 28px rgb(0 0 0 / ${dark ? 45 : 16}%)`);
    sidebar.style.colorScheme = dark ? 'dark' : 'light';
    outlinePaletteKeys.set(sidebar, key);
  } finally {
    dispose();
  }
}
