import { documentBlocksFacet, isGraphBlockLanguage } from '../editor/documentBlocks';
import { createGraphDiagramWidget, type GraphDiagramWidget } from './graphDiagramWidget';
import { editorScrollIntoView } from '../editor/scrollEffects';
import { mapLiveWidgetPositions, liveWidgetPositionsIndependent, refreshLiveWidgetPreview, liveWidgetEditingPreview } from '../editor/liveWidgetPositions';
import { EditorSelection, MapMode, StateEffect, StateField, type ChangeDesc, type EditorState } from '@codemirror/state';
import { BlockType, Decoration, EditorView, ViewPlugin, WidgetType, type ViewUpdate } from '@codemirror/view';
import { createElement, Check, Pencil, Columns2, Rows2 } from 'lucide';
import { getUiStrings, type UiLanguage } from '../application/uiLanguage';
import {
  chooseMermaidEditingLayout,
  MERMAID_SIDE_MIN_WIDTH,
  type MermaidEditingLayout
} from '../editor/mermaidEditingLayout';
import { getMermaidDiagramPresentationFactory } from '../editor/mermaidDiagramPresentation';
import { UiLanguageSensitiveWidget, uiLanguageFacet } from '../editor/uiLanguage';
import { setLivePointerSelectionActiveEffect, sourcePresentationSelection } from '../editor/livePointerSelection';
import { supersedeLiveInputDerivedWork, isLiveInputDerivedWorkPending, isLiveInputDerivedWorkRefresh, liveInputDerivedWorkReadiness, usesLargeDocumentDerivedWorkBudget, liveInputQuietDelay, lastDocumentChangeWasInput } from '../editor/liveInputDerivedWork';
import { isCompleteMarkdownStructure } from '../editor/markdownStructure';
import { resolvedSyntaxTree, syntaxTreeChanged } from './markdownSyntax';
import { isExternalDocumentPresentation } from '../editor/externalDocumentPresentation';
import {
  createMermaidViewportState,
  type MermaidViewportState
} from './mermaidDiagram';
import { addBlockMenu, copyMarkdown } from './blockActions';
import { diagramExportAction } from './diagramExport';
import { createCopyCodeButton, createSelectAllCodeButton } from './codeBlockControls';
import { createRenderedBlockImageButton, renderedGraphImageRoot } from './renderedBlockImage';
import {
  applyLiveBlockIndent,
  liveBlockIndentKey,
  parseBlockLinePrefix,
  type LiveBlockIndentValue
} from './blockIndent';
import { getViewportController } from './viewportController';
import { boundedMermaidEditingSource, mermaidSourceAt, mermaidSourceForAnchor, selectMermaidSource } from './mermaidSource';
import { retainRenderedBlockModePointerFocus } from './renderedBlockModeControls';
import { focusRenderedBlockAction } from './renderedBlockActionFocus';
import { focusBlockReading, isBlockReading } from '../editor/blockInteraction';

export type MermaidBlockMode = 'preview' | 'edit';
type MermaidSearchReveal = { from: number; to: number } | null;
type MermaidEditingState = {
  activeAnchor: number | null;
  activeTo: number | null;
  layouts: Map<number, MermaidEditingLayout>;
  searchReveal: MermaidSearchReveal;
  viewports: Map<number, MermaidViewportState>;
  narrow: boolean;
  sideSpace: number;
};
export const setMermaidLayoutEffect = StateEffect.define<{ anchor: number; layout: MermaidEditingLayout }>();
export const setMermaidSearchRevealEffect = StateEffect.define<MermaidSearchReveal>();
const setMermaidNarrowEffect = StateEffect.define<boolean>();
const setMermaidSideSpaceEffect = StateEffect.define<{ anchor: number; height: number }>();

/** Includes adaptive layout receipts without exposing their state mutation API. */
export function isMermaidPresentationEffect(effect: StateEffect<unknown>): boolean {
  return effect.is(setMermaidLayoutEffect) || effect.is(setMermaidSearchRevealEffect)
    || effect.is(setMermaidNarrowEffect) || effect.is(setMermaidSideSpaceEffect);
}


const mermaidOpeningLineRegex = /^[ \t]{0,3}(?:`{3,}|~{3,})\s*mermaid\b/i;
export function isMermaidOpeningLine(lineText: string): boolean {
  return mermaidOpeningLineRegex.test(lineText);
}
function isMermaidAnchor(state: EditorState, anchor: number): boolean {
  if (!Number.isFinite(anchor) || anchor < 0 || anchor > state.doc.length) return false;
  const line = state.doc.lineAt(anchor);
  const language = /^[ \t]*(?:(?:[-+*]|\d+[.)])[ \t]+)?(?:`{3,}|~{3,})\s*(\S+)/.exec(
    parseBlockLinePrefix(line.text, state.tabSize).content)?.[1]?.toLowerCase();
  return line.from === anchor && isGraphBlockLanguage(state, language);
}

export const mermaidEditingStateField = StateField.define<MermaidEditingState>({
  create: () => ({
    activeAnchor: null,
    activeTo: null,
    layouts: new Map(),
    searchReveal: null,
    viewports: new Map(),
    narrow: false,
    sideSpace: 0
  }),
  update(value, transaction) {
    const pointerPresentationChanged = transaction.effects.some(effect => effect.is(setLivePointerSelectionActiveEffect));
    const syntaxPublished = syntaxTreeChanged(transaction) || isLiveInputDerivedWorkRefresh(transaction);
    if (!transaction.docChanged && !transaction.selection && !transaction.reconfigured
      && !pointerPresentationChanged && !syntaxPublished && !transaction.effects.some(isMermaidPresentationEffect)) return value;
    const layouts = new Map<number, MermaidEditingLayout>(),
      viewports = new Map<number, MermaidViewportState>();
    const mapped = (anchor: number): number | null => {
      if (!transaction.docChanged) return anchor;
      const line = transaction.startState.doc.lineAt(anchor),
        fence = anchor + line.text.search(/`{3,}|~{3,}/);
      const position = transaction.changes.mapPos(fence, 1, MapMode.TrackAfter);
      if (position === null) return null;
      const next = transaction.state.doc.lineAt(position).from;
      return isMermaidAnchor(transaction.state, next) ? next : null;
    };
    for (const [anchor, layout] of value.layouts) {
      const next = mapped(anchor);
      if (next !== null) layouts.set(next, layout);
    }
    for (const [anchor, viewport] of value.viewports) {
      const next = mapped(anchor);
      if (next !== null) viewports.set(next, viewport);
    }
    let searchReveal = value.searchReveal,
      narrow = value.narrow;
    if (searchReveal && transaction.docChanged)
      searchReveal = {
        from: transaction.changes.mapPos(searchReveal.from, 1),
        to: transaction.changes.mapPos(searchReveal.to, -1)
      };
    let revealing = false;
    for (const effect of transaction.effects) {
      if (effect.is(setMermaidLayoutEffect)) layouts.set(effect.value.anchor, effect.value.layout);
      if (effect.is(setMermaidNarrowEffect)) narrow = effect.value;
      if (effect.is(setMermaidSearchRevealEffect)) {
        searchReveal = effect.value;
        revealing = true;
      }
    }
    if (transaction.selection && !revealing) searchReveal = null;
    let activeAnchor = value.activeAnchor === null ? null : mapped(value.activeAnchor);
    let activeTo = activeAnchor === null || value.activeTo === null ? null
      : transaction.docChanged ? transaction.changes.mapPos(value.activeTo, -1) : value.activeTo;
    const previousActive = activeAnchor;
    if (transaction.selection || transaction.docChanged || pointerPresentationChanged || syntaxPublished) {
      // The source/canvas layout follows the same held selection as its
      // decorations. Native hit testing may already point below the block.
      const selection = sourcePresentationSelection(transaction.state).main;
      const touches = (source: ReturnType<typeof mermaidSourceAt>) =>
        source &&
        (selection.empty
          ? selection.head >= source.opening.from && selection.head <= source.closing.to
          : selection.from <= source.closing.to && selection.to >= source.opening.from);
      const active = activeAnchor === null ? null : mermaidSourceForAnchor(transaction.state, activeAnchor);
      // A partial outer parse cannot revoke an accepted editing range. Keep its
      // mapped interaction bounds while source/diagram work is in flight; the
      // completed syntax, a removed opening fence or an outside selection retires it.
      const pendingActive = !active && activeAnchor !== null && activeTo !== null
        && (selection.empty ? selection.head >= activeAnchor && selection.head <= activeTo
          : selection.from <= activeTo && selection.to >= activeAnchor)
        && !isCompleteMarkdownStructure(resolvedSyntaxTree(transaction.state, 0), transaction.state.doc.length);
      // A drag may cross other blocks or end outside the fence. Keep the chart
      // that owned this edit session while its source remains in the selection.
      if (touches(active)) activeTo = active!.closing.to;
      else if (!pendingActive) {
        const candidate =
          mermaidSourceAt(transaction.state, selection.head) ??
          (!selection.empty ? mermaidSourceAt(transaction.state, selection.anchor) : null);
        activeAnchor = touches(candidate) ? candidate!.anchor : null;
        activeTo = touches(candidate) ? candidate!.closing.to : null;
      }
    }
    let sideSpace = activeAnchor === previousActive ? value.sideSpace : 0;
    for (const effect of transaction.effects) {
      if (effect.is(setMermaidSideSpaceEffect) && effect.value.anchor === activeAnchor)
        sideSpace = effect.value.height;
    }
    return { activeAnchor, activeTo, layouts, viewports, searchReveal, narrow, sideSpace };
  }
});

/** A pending diagram delays source refresh only while that edit session owns
 * presentation. A completed navigation must not wait on the retired preview. */
export const mermaidEditingReadiness = liveInputDerivedWorkReadiness.of((state, view) => {
  const editing = state.field(mermaidEditingStateField, false), anchor = editing?.activeAnchor;
  if (!view || anchor == null) return true;
  const root = view.dom.querySelector<PreviewElement>(`.meo-mermaid-editing-preview[data-meo-mermaid-anchor="${anchor}"]`);
  if (!root) return true;
  if (root.dataset.meoMermaidRendering === 'true' || root.querySelector('[data-meo-mermaid-rendering="true"]')) return false;
  const preview = root.mermaidPreview;
  if (!preview || preview.sourceDoc === state.doc || editing?.activeTo == null || editing.activeTo - anchor > 32_768) return true;
  // Text changes before the local paint checkpoint installs DOM wait markers.
  // Do not let a document-wide rebuild enter that gap and compete with layout.
  // Unknown/changed fences remain the authoritative parser's responsibility.
  const current = boundedMermaidEditingSource(state, anchor, editing.activeTo);
  return !current || current.language !== root.dataset.meoGraphLanguage?.split(/\s+/)[0].toLowerCase()
    || current.source === preview.source;
});

export function getMermaidBlockViewport(state: EditorState, anchor: number): MermaidViewportState {
  const viewports = state.field(mermaidEditingStateField, false)?.viewports;
  let viewport = viewports?.get(anchor);
  if (!viewport) {
    viewport = createMermaidViewportState();
    viewports?.set(anchor, viewport);
  }
  return viewport;
}
export function getMermaidBlockMode(
  state: EditorState,
  anchor: number,
  blockTo: number
) {
  const value = state.field(mermaidEditingStateField, false),
    searchReveal = value?.searchReveal;
  const editing = !isBlockReading(state, anchor, blockTo) && (
    sourcePresentationSelection(state).ranges.some((range) =>
      range.empty
        ? range.head >= anchor && range.head <= blockTo
        : range.from <= blockTo && range.to >= anchor
    ) || Boolean(searchReveal && searchReveal.from <= blockTo && searchReveal.to >= anchor));
  const mode: MermaidBlockMode = editing ? 'edit' : 'preview';
  const ownsSide = value?.activeAnchor === anchor;
  const layout: MermaidEditingLayout =
    !value?.narrow && ownsSide ? (value?.layouts.get(anchor) ?? 'stacked') : 'stacked';
  return {
    manual: mode,
    decision: { effectiveMode: mode },
    layout,
    searchReveal: searchReveal ?? null,
    sideSpace: ownsSide ? (value?.sideSpace ?? 0) : 0
  };
}
function activeMermaidSource(state: EditorState) {
  const editing = state.field(mermaidEditingStateField, false), anchor = editing?.activeAnchor;
  return anchor == null ? null : (editing?.activeTo != null ? boundedMermaidEditingSource(state, anchor, editing.activeTo) : null)
    ?? mermaidSourceForAnchor(state, anchor);
}
function currentGraphRange(state: EditorState, anchor: number) {
  const source = mermaidSourceForAnchor(state, anchor);
  if (source) return { anchor, from: source.opening.from, to: source.closing.to };
  const editing = state.field(mermaidEditingStateField, false);
  // A command can arrive immediately after undo, before the Worker publishes syntax.
  // Closing an already accepted session needs its mapped bounds, not a fresh parse.
  return editing?.activeAnchor === anchor && editing.activeTo !== null && isMermaidAnchor(state, anchor)
    && !isCompleteMarkdownStructure(resolvedSyntaxTree(state, 0), state.doc.length)
    ? { anchor, from: anchor, to: editing.activeTo } : null;
}
function blockMode(view: EditorView, anchor: number) {
  const source = mermaidSourceForAnchor(view.state, anchor);
  if (source) return getMermaidBlockMode(view.state, anchor, source.closing.to);
  const editing = view.state.field(mermaidEditingStateField, false);
  // The interaction owner keeps mapped bounds while the next syntax is pending.
  // Buttons must describe that accepted layout, not a temporary stacked default.
  return editing?.activeAnchor === anchor && editing.activeTo !== null
    && !isCompleteMarkdownStructure(resolvedSyntaxTree(view.state, 0), view.state.doc.length)
    ? getMermaidBlockMode(view.state, anchor, editing.activeTo) : null;
}
function chartFor(view: EditorView, anchor: number): HTMLElement | null {
  const line = view.state.doc.lineAt(anchor).number;
  return view.dom.querySelector<HTMLElement>(
    `.meo-rendered-block-preview[data-meo-rendered-block-start-line="${line}"] .meo-mermaid-block, ` +
      `.meo-mermaid-editing-preview[data-meo-mermaid-anchor="${anchor}"] .meo-mermaid-block`
  );
}
function initialLayout(view: EditorView, anchor: number): MermaidEditingLayout {
  const source = mermaidSourceForAnchor(view.state, anchor);
  if (!source) return 'stacked';
  const width = view.dom.clientWidth,
    height = view.scrollDOM.clientHeight;
  const box = chartFor(view, anchor)?.querySelector<SVGSVGElement>('svg')?.viewBox.baseVal;
  const diagram = box && box.width > 0 && box.height > 0 ? { width: box.width, height: box.height } : null;
  const lineHeight = parseFloat(getComputedStyle(view.contentDOM).lineHeight) || 22;
  const columns = Math.max(20, Math.floor((width - 80) / (lineHeight * 0.45)));
  const sourceRows = source.source
    .split('\n')
    .reduce((rows, line) => rows + Math.max(1, Math.ceil(line.length / columns)), 0);
  return chooseMermaidEditingLayout({ width, height, diagram, sourceRows, lineHeight });
}
export function focusMermaidEditingOffset(
  view: EditorView,
  anchor: number,
  offset: number,
  isCurrent = () => true
): boolean {
  if (!isCurrent()) return false;
  const source = mermaidSourceForAnchor(view.state, anchor);
  if (!source) return false;
  const layouts = view.state.field(mermaidEditingStateField).layouts;
  const effects = layouts.has(anchor)
    ? []
    : [setMermaidLayoutEffect.of({ anchor, layout: initialLayout(view, anchor) })];
  const position = Math.max(source.opening.from, Math.min(source.closing.to, source.lines[0]!.from + offset));
  view.dispatch({
    selection: EditorSelection.cursor(position),
    effects: [...effects, supersedeLiveInputDerivedWork()]
  });
  view.focus();
  return true;
}
function setMermaidEditingMode(view: EditorView, anchor: number, editing: boolean, isCurrent: () => boolean): void {
  const range = currentGraphRange(view.state, anchor);
  if (!range || !isCurrent()) return;
  if (!editing) {
    focusBlockReading(view, { kind: 'mermaid', from: range.from, to: range.to },
      [setMermaidSearchRevealEffect.of(null), supersedeLiveInputDerivedWork()]);
    return;
  }
  const controller = getViewportController(view);
  const resolveToolbar = () => view.dom.querySelector<HTMLElement>(
    `.meo-mermaid-toolbar[data-meo-block-from="${anchor}"]:not([data-meo-floating])`
  );
  const toolbar = resolveToolbar(), rect = toolbar?.getBoundingClientRect();
  // Caret scroll margins reserve room for a future sticky header even while
  // this original header is visible. Block-head visibility uses painted bounds.
  const bounds = view.scrollDOM.getBoundingClientRect();
  const mutate = () => focusMermaidEditingOffset(view, anchor, 0, isCurrent);
  // Both directions use the original header, never the caret or sticky copy.
  // Fix the target before changing mode so layout settlement cannot re-decide it.
  const visible = rect && rect.height > 0 && rect.top >= bounds.top && rect.bottom <= bounds.bottom;
  const top = visible ? rect.top : bounds.top + 8;
  if (controller) {
    controller.retainElementTopWhileMutation(toolbar, resolveToolbar, mutate, isCurrent, { position: anchor, top });
    return;
  }
  mutate();
  if (!visible && isCurrent()) {
    view.dispatch({ effects: editorScrollIntoView(anchor, { y: 'start', yMargin: 8 }) });
  }
}
export function finishMermaidEditing(view: EditorView): boolean {
  if (!view.dom.classList.contains('meo-mode-live') || view.composing || view.state.selection.ranges.length !== 1) return false;
  const source = activeMermaidSource(view.state) ?? mermaidSourceAt(view.state);
  const anchor = source?.anchor ?? view.state.field(mermaidEditingStateField, false)?.activeAnchor;
  const range = anchor == null ? null : currentGraphRange(view.state, anchor);
  if (!range || blockMode(view, range.anchor)?.manual !== 'edit') return false;
  const selection = view.state.selection.main;
  if (selection.from < range.from || selection.to > range.to) return false;
  const isCurrent = getViewportController(view)?.beginNavigationReveal() ?? (() => true);
  setMermaidEditingMode(view, range.anchor, false, isCurrent);
  return true;
}
function toggleLayout(view: EditorView, anchor: number): void {
  const current = blockMode(view, anchor);
  if (!current) return;
  const controller = getViewportController(view);
  const mutate = () =>
    view.dispatch({
      effects: setMermaidLayoutEffect.of({
        anchor,
        layout: current.layout === 'stacked' ? 'side-by-side' : 'stacked'
      })
    });
  if (controller) controller.preservePositionWhileMutation(anchor, mutate);
  else mutate();
}

function updateMermaidLayoutButton(button: HTMLButtonElement, view: EditorView, narrow: boolean): void {
  const anchor = Number(button.closest<HTMLElement>('[data-meo-mermaid-anchor]')?.dataset.meoMermaidAnchor);
  const strings = getUiStrings(view.state.facet(uiLanguageFacet));
  const side = blockMode(view, anchor)?.layout === 'side-by-side';
  const caption = side ? strings.mermaidStackedAction : strings.mermaidSideBySideAction;
  if (button.textContent !== caption) {
    const label = button.ownerDocument.createElement('span');
    label.className = 'meo-mermaid-layout-caption';
    label.textContent = caption;
    button.replaceChildren(
      createElement(side ? Rows2 : Columns2, { width: 15, height: 15, 'aria-hidden': 'true' }),
      label
    );
  }
  const label = narrow ? strings.mermaidNarrowLayout : side ? strings.mermaidStacked : strings.mermaidSideBySide;
  if (button.disabled !== narrow) button.disabled = narrow;
  if (button.getAttribute('aria-label') !== label) button.setAttribute('aria-label', label);
  if (button.dataset.tooltip !== label) button.dataset.tooltip = label;
  if (button.dataset.tooltipLiveUpdate !== 'true') button.dataset.tooltipLiveUpdate = 'true';
}

class MermaidToolbarWidget extends UiLanguageSensitiveWidget {
  [mapLiveWidgetPositions](changes: ChangeDesc, state: EditorState): WidgetType {
    const anchor = changes.mapPos(this.anchor, 1), blockTo = changes.mapPos(this.blockTo, -1);
    const line = state.doc.lineAt(anchor).number;
    return anchor === this.anchor && blockTo === this.blockTo && line === this.lineNumber ? this
      : new MermaidToolbarWidget(anchor, line, this.mode, this.codeContent, blockTo, this.floating, this.language);
  }
  constructor(
    readonly anchor: number,
    readonly lineNumber: number,
    readonly mode: MermaidBlockMode,
    readonly codeContent: string,
    readonly blockTo: number,
    readonly floating = false,
    readonly language: UiLanguage = 'en'
  ) {
    super();
  }
  eq(other: WidgetType): boolean {
    return (
      other instanceof MermaidToolbarWidget &&
      this.hasSameUiLanguageEpoch(other) &&
      other.anchor === this.anchor &&
      other.mode === this.mode &&
      other.language === this.language &&
      other.codeContent === this.codeContent &&
      other.blockTo === this.blockTo
    );
  }
  toDOM(view: EditorView): HTMLElement {
    const toolbar = view.dom.ownerDocument.createElement('span');
    toolbar.className = 'meo-mermaid-toolbar';
    toolbar.dataset.meoBlockFrom = String(this.anchor);
    if (this.floating) toolbar.dataset.meoFloating = 'true';
    toolbar.setAttribute('role', 'group');
    toolbar.addEventListener('pointerdown', (event) => {
      event.preventDefault();
      event.stopPropagation();
    });
    const anchor = () => {
      const current = Number(toolbar.dataset.meoBlockFrom);
      return isMermaidAnchor(view.state, current) ? current : null;
    };
    const language = view.state.facet(uiLanguageFacet);
    const mode = document.createElement('button');
    mode.type = 'button';
    mode.className = 'meo-mermaid-mode-btn';
    retainRenderedBlockModePointerFocus(mode);
    mode.addEventListener('click', (event) => {
      event.preventDefault();
      event.stopPropagation();
      const current = anchor();
      if (current === null) return;
      const isCurrent = getViewportController(view)?.beginNavigationReveal() ?? (() => true);
      const closing = blockMode(view, current)?.manual === 'edit';
      setMermaidEditingMode(view, current, !closing, isCurrent);
    });
    const select = createSelectAllCodeButton(() => {
      const current = anchor();
      if (current !== null) selectMermaidSource(view, current);
    }, language);
    const currentImageRoot = () => {
      const current = anchor();
      if (current === null) return null;
      const owner = chartFor(view, current);
      const chart = owner && renderedGraphImageRoot(owner);
      return chart &&
        !chart.querySelector('.meo-mermaid-error-badge') &&
        chart.querySelector('svg')
        ? chart
        : null;
    };
    const image = createRenderedBlockImageButton(
      () => {
        const chart = currentImageRoot();
        return chart && !chart.closest('[data-meo-mermaid-rendering="true"]') ? chart : null;
      },
      language,
      toolbar.ownerDocument,
      () => !!currentImageRoot()?.closest('[data-meo-mermaid-rendering="true"]')
    );
    image.classList.add('meo-code-block-pill');
    const copy = createCopyCodeButton(() => {
      const current = anchor();
      return current === null ? null : (mermaidSourceForAnchor(view.state, current)?.source ?? null);
    }, language);
    toolbar.append(mode);
    const save = diagramExportAction(toolbar, language, currentImageRoot);
    const markdown = copyMarkdown(toolbar.ownerDocument, language, () => {
      const current = anchor();
      const block = current === null ? null : mermaidSourceForAnchor(view.state, current);
      return block ? view.state.doc.sliceString(block.opening.from, block.closing.to) : null;
    });
    addBlockMenu(toolbar, language, [image, copy, markdown, select, save]);
    toolbar.querySelector('.meo-block-menu')!.addEventListener('beforetoggle', () => {
      save.setAttribute('aria-disabled', image.getAttribute('aria-disabled') ?? 'true');
    });
    this.updateDOM(toolbar, view);
    return toolbar;
  }
  updateDOM(toolbar: HTMLElement, view: EditorView): boolean {
    if (toolbar.dataset.meoUiLanguage && toolbar.dataset.meoUiLanguage !== view.state.facet(uiLanguageFacet))
      return false;
    const strings = getUiStrings(view.state.facet(uiLanguageFacet));
    toolbar.dataset.meoBlockFrom = String(this.anchor);
    toolbar.dataset.meoBlockTo = String(this.blockTo);
    toolbar.dataset.meoMermaidMode = this.mode;
    toolbar.dataset.meoUiLanguage = view.state.facet(uiLanguageFacet);
    const language = mermaidSourceForAnchor(view.state, this.anchor)?.language;
    const controlsLabel = strings.mermaidBlockControls(this.lineNumber);
    toolbar.setAttribute('aria-label', language && language.toLowerCase() !== 'mermaid'
      ? controlsLabel.replace('Mermaid', language) : controlsLabel);
    const editing = this.mode === 'edit',
      mode = toolbar.querySelector<HTMLButtonElement>('.meo-mermaid-mode-btn')!;
    const label = editing ? strings.hideMermaidSource : strings.editMermaidSource;
    if (mode.getAttribute('aria-label') !== label) {
      mode.replaceChildren(createElement(editing ? Check : Pencil, { width: 15, height: 15, 'aria-hidden': 'true' }));
      mode.setAttribute('aria-label', label);
      mode.dataset.tooltip = label;
      mode.dataset.tooltipLiveUpdate = 'true';
    }
    toolbar.querySelector<HTMLElement>('.meo-select-all-code-btn')!.hidden = !editing;
    return true;
  }
  ignoreEvent(): boolean {
    return true;
  }
}
export function createMermaidToolbarWidget(
  anchor: number,
  lineNumber: number,
  mode: MermaidBlockMode,
  codeContent: string,
  blockTo: number,
  language: UiLanguage = 'en'
): WidgetType {
  return new MermaidToolbarWidget(anchor, lineNumber, mode, codeContent, blockTo, false, language);
}
export function createFloatingMermaidToolbarWidget(
  anchor: number,
  lineNumber: number,
  mode: MermaidBlockMode,
  codeContent: string,
  blockTo: number,
  language: UiLanguage = 'en'
): WidgetType {
  return new MermaidToolbarWidget(anchor, lineNumber, mode, codeContent, blockTo, true, language);
}
export function addMermaidToolbar(
  builder: any[],
  position: number,
  anchor: number,
  line: number,
  mode: MermaidBlockMode,
  source: string,
  to: number,
  language: UiLanguage
): void {
  builder.push(
    Decoration.widget({
      widget: createMermaidToolbarWidget(anchor, line, mode, source, to, language),
      side: 1
    }).range(position)
  );
}

type PreviewElement = HTMLElement & {
  mermaidPreview?: { widget: GraphDiagramWidget; timer?: number; waiting?: object; lastUpdateAt?: number; sourceDoc?: EditorState['doc']; source: string; startLine: number; endLine: number; viewport: MermaidViewportState };
};
/** The same preview action is used in document flow and opaque floating chrome. */
export function createMermaidPreviewHeading(view: EditorView, anchor: number): HTMLElement {
  const label = document.createElement('div');
  label.className = 'meo-native-source-preview-label';
  label.dataset.meoMermaidAnchor = String(anchor);
  const title = document.createElement('span');
  title.textContent = getUiStrings(view.state.facet(uiLanguageFacet)).preview;
  const layout = document.createElement('button');
  layout.type = 'button';
  layout.className = 'meo-mermaid-layout-btn';
  layout.addEventListener('pointerdown', (event) => {
    event.preventDefault();
    event.stopPropagation();
  });
  layout.addEventListener('click', (event) => {
    event.preventDefault();
    event.stopPropagation();
    const current = Number(label.dataset.meoMermaidAnchor);
    if (!isMermaidAnchor(view.state, current) || layout.disabled) return;
    toggleLayout(view, current);
    if (event.detail === 0) {
      const focusNext = () => {
        const floating = blockMode(view, current)?.layout === 'side-by-side'
          ? view.dom.querySelector<HTMLButtonElement>('.meo-block-sticky-header:not([hidden]) .meo-mermaid-layout-btn') : null;
        const next = floating ?? view.dom.querySelector<HTMLButtonElement>(
          `.meo-mermaid-editing-preview[data-meo-mermaid-anchor="${current}"] .meo-mermaid-layout-btn`
        );
        if (next) focusRenderedBlockAction(next, false);
        return !!next;
      };
      requestAnimationFrame(() => {
        if (focusNext() || blockMode(view, current)?.manual !== 'edit') return;
        // Long stacked source can leave its new preview virtualized below the viewport.
        const source = mermaidSourceForAnchor(view.state, current);
        if (!source) return;
        const controller = getViewportController(view);
        if (controller) {
          const isCurrent = controller.beginNavigationReveal();
          controller.revealPosition(source.closing.from, { y: 'start', yMargin: 40 }, isCurrent);
          void controller.whenPresentationSettled(1000, isCurrent).then(() => {
            if (isCurrent()) focusNext();
          });
        } else {
          view.dispatch({ effects: editorScrollIntoView(source.closing.from, { y: 'start', yMargin: 40 }) });
          requestAnimationFrame(focusNext);
        }
      });
    }
  });
  label.append(title, layout);
  updateMermaidLayoutButton(layout, view,
    view.state.field(mermaidEditingStateField).narrow || view.dom.clientWidth < MERMAID_SIDE_MIN_WIDTH);
  return label;
}

export class MermaidSourcePreviewWidget extends UiLanguageSensitiveWidget {
  get [liveWidgetEditingPreview](): boolean { return this.source.length <= 32_768; }
  [refreshLiveWidgetPreview](state: EditorState): WidgetType {
    const editing = state.field(mermaidEditingStateField, false);
    if (editing?.activeAnchor !== this.anchor || editing.activeTo === null || editing.activeTo - this.anchor > 32_768) return this;
    const source = boundedMermaidEditingSource(state, this.anchor, editing.activeTo);
    return !source || source.language !== this.graphLanguage.split(/\s+/)[0].toLowerCase() || source.source === this.source ? this : new MermaidSourcePreviewWidget(this.anchor, source.source,
      source.opening.number, source.closing.number, this.indent, this.language, this.viewport, this.graphLanguage);
  }
  [mapLiveWidgetPositions](changes: ChangeDesc, state: EditorState): WidgetType {
    const anchor = changes.mapPos(this.anchor, 1), startLine = state.doc.lineAt(anchor).number;
    return anchor === this.anchor && startLine === this.startLine ? this
      : new MermaidSourcePreviewWidget(anchor, this.source, startLine, this.endLine + startLine - this.startLine,
        this.indent, this.language, this.viewport, this.graphLanguage);
  }
  constructor(
    readonly anchor: number,
    readonly source: string,
    readonly startLine: number,
    readonly endLine: number,
    readonly indent: LiveBlockIndentValue,
    readonly language: UiLanguage,
    readonly viewport: MermaidViewportState,
    readonly graphLanguage = 'mermaid'
  ) {
    super();
  }
  eq(other: WidgetType): boolean {
    return (
      other instanceof MermaidSourcePreviewWidget &&
      this.hasSameUiLanguageEpoch(other) &&
      this.anchor === other.anchor &&
      this.source === other.source &&
      this.graphLanguage === other.graphLanguage &&
      this.viewport === other.viewport &&
      this.language === other.language &&
      liveBlockIndentKey(this.indent) === liveBlockIndentKey(other.indent)
    );
  }
  toDOM(view: EditorView): HTMLElement {
    const root = document.createElement('div') as PreviewElement;
    root.className = 'meo-mermaid-editing-preview';
    root.contentEditable = 'false';
    root.dataset.meoMermaidAnchor = String(this.anchor);
    root.dataset.meoUiLanguage = view.state.facet(uiLanguageFacet);
    root.dataset.meoGraphLanguage = this.graphLanguage;
    applyLiveBlockIndent(root, this.indent);
    const label = createMermaidPreviewHeading(view, this.anchor);
    const widget = createGraphDiagramWidget(this.source, this.startLine, this.endLine, {
      presentationFactory: getMermaidDiagramPresentationFactory(view.state),
      viewportState: this.viewport,
      editingPreview: true,
      uiLanguage: view.state.facet(uiLanguageFacet)
    }, (() => {
      const language = mermaidSourceForAnchor(view.state, this.anchor)?.language;
      const port = view.state.facet(documentBlocksFacet);
      return language && port?.supports(language) ? { language, port } : undefined;
    })());
    root.append(label, widget.toDOM(view));
    root.mermaidPreview = { widget, source: this.source, sourceDoc: view.state.doc, startLine: this.startLine, endLine: this.endLine, viewport: this.viewport };
    return root;
  }
  updateDOM(root: PreviewElement, view: EditorView): boolean {
    if (root.dataset.meoUiLanguage !== view.state.facet(uiLanguageFacet) || root.dataset.meoGraphLanguage !== this.graphLanguage) return false;
    const preview = root.mermaidPreview;
    // Replacing the entire fenced block creates a new camera, even at the same position.
    if (!preview || preview.viewport !== this.viewport) return false;
    preview.startLine = this.startLine;
    preview.endLine = this.endLine;
    preview.widget.startLine = this.startLine;
    preview.widget.endLine = this.endLine;
    root.dataset.meoMermaidAnchor = String(this.anchor);
    root.querySelector<HTMLElement>('.meo-native-source-preview-label')!.dataset.meoMermaidAnchor = String(this.anchor);
    updateMermaidLayoutButton(root.querySelector<HTMLButtonElement>('.meo-mermaid-layout-btn')!, view,
      view.state.field(mermaidEditingStateField).narrow || view.dom.clientWidth < MERMAID_SIDE_MIN_WIDTH);
    if (view.composing) return true;
    const large = usesLargeDocumentDerivedWorkBudget(view.state), pending = isLiveInputDerivedWorkPending(view.state);
    if (preview.waiting && !lastDocumentChangeWasInput(view)) preview.waiting = undefined;
    if (preview.source === this.source && !(preview.timer !== undefined && large && !pending)) {
      if (preview.timer === undefined && !preview.waiting) preview.widget.updateSource(this.source, this.startLine, this.endLine);
      return true;
    }
    preview.source = this.source;
    preview.sourceDoc = view.state.doc;
    root.dataset.meoMermaidRendering = 'true';
    if (preview.waiting) return true;
    if (preview.timer !== undefined) {
      if (!large || pending) return true;
      clearTimeout(preview.timer);
    }
    // Keep single edits prompt, but cap repeated diagram layout during typing.
    // Later input replaces the desired source without moving this deadline.
    const now = performance.now();
    const throttle = large && pending && preview.lastUpdateAt !== undefined && now >= preview.lastUpdateAt
      ? Math.max(0, 120 - (now - preview.lastUpdateAt)) : 0;
    const flush = (): void => {
      if (root.mermaidPreview !== preview || !root.isConnected) return;
      if (view.composing) {
        delete root.dataset.meoMermaidRendering;
        return;
      }
      const inFlight = lastDocumentChangeWasInput(view) ? preview.widget.waitForPendingPresentation() : null;
      if (inFlight) {
        const waiting = preview.waiting = {};
        void inFlight.then(() => {
          if (root.mermaidPreview !== preview || preview.waiting !== waiting || !root.isConnected) return;
          preview.waiting = undefined;
          flush();
        });
        return;
      }
      if (preview.sourceDoc !== view.state.doc) {
        // A newer input may still be waiting for its syntax publication. Never
        // spend a diagram layout on the superseded source captured by a timer.
        const editing = view.state.field(mermaidEditingStateField, false);
        const anchor = Number(root.dataset.meoMermaidAnchor);
        const current = editing?.activeAnchor === anchor && editing.activeTo !== null && editing.activeTo - anchor <= 32_768
          ? boundedMermaidEditingSource(view.state, anchor, editing.activeTo) : null;
        if (!current || current.language !== this.graphLanguage.split(/\s+/)[0].toLowerCase()) {
          delete root.dataset.meoMermaidRendering;
          return;
        }
        preview.source = current.source;
        preview.sourceDoc = view.state.doc;
        preview.startLine = current.opening.number;
        preview.endLine = current.closing.number;
      }
      preview.lastUpdateAt = performance.now();
      preview.widget.updateSource(preview.source, preview.startLine, preview.endLine);
      delete root.dataset.meoMermaidRendering;
    };
    preview.timer = window.setTimeout(() => { preview.timer = undefined; flush(); },
      Math.max(throttle, !large || pending ? liveInputQuietDelay(view, 80) : 0));
    return true;
  }
  destroy(root: PreviewElement): void {
    clearTimeout(root.mermaidPreview?.timer);
    root.mermaidPreview?.widget.destroy();
    delete root.mermaidPreview;
  }
  ignoreEvent(): boolean {
    return true;
  }
}

/** Only reserves the height missing below short source; it never owns input. */
export class MermaidSideSpaceWidget extends WidgetType {
  readonly [liveWidgetPositionsIndependent] = true;
  [mapLiveWidgetPositions](): WidgetType { return this; }
  constructor(
    readonly height: number,
    readonly indent: LiveBlockIndentValue
  ) {
    super();
  }
  eq(other: WidgetType): boolean {
    return (
      other instanceof MermaidSideSpaceWidget &&
      other.height === this.height &&
      liveBlockIndentKey(other.indent) === liveBlockIndentKey(this.indent)
    );
  }
  get estimatedHeight(): number {
    return this.height;
  }
  toDOM(): HTMLElement {
    const root = document.createElement('div');
    root.className = 'meo-mermaid-side-space';
    root.style.height = this.height + 'px';
    root.contentEditable = 'false';
    applyLiveBlockIndent(root, this.indent);
    return root;
  }
  ignoreEvent(): boolean {
    return true;
  }
}

function mermaidTextBlockAt(view: EditorView, position: number) {
  const line = view.lineBlockAt(position),
    parts = line.type;
  return typeof parts === 'number'
    ? line
    : (parts.find((part) => part.type === BlockType.Text && part.from <= position && part.to >= position) ??
        line);
}

/** The native source stays in document flow. Only its derived canvas is placed beside it. */
class MermaidInlinePreview {
  private anchor: number | null = null;
  private panel: HTMLElement | null = null;
  private preview: PreviewElement | null = null;
  private presenter: MermaidSourcePreviewWidget | null = null;
  private sourceShare = 40;
  private minimumPreviewWidth = 280;
  private bounds = { left: 0, width: 1, minShare: 30, maxShare: 65 };
  private disposed = false;
  constructor(private readonly view: EditorView) {
    this.schedule();
  }
  update(update: ViewUpdate): void {
    if (update.transactions.some(isExternalDocumentPresentation)) this.anchor = null;
    else if (this.anchor !== null) this.anchor = update.changes.mapPos(this.anchor, 1);
    if (
      update.docChanged ||
      update.selectionSet ||
      update.viewportChanged ||
      update.geometryChanged ||
      update.transactions.some((transaction) => transaction.effects.length)
    )
      this.schedule();
  }
  private schedule(): void {
    if (this.disposed) return;
    this.view.requestMeasure({
      key: this,
      read: () => this.measure(),
      write: (result) => {
        if (!this.disposed) this.draw(result);
      }
    });
  }
  private measure() {
    const view = this.view;
    const source = activeMermaidSource(view.state);
    const editing = view.state.field(mermaidEditingStateField);
    // The interaction owner retains mapped bounds while the Worker is pending.
    // Missing syntax must not discard an already accepted diagram or its camera.
    const retaining = !source && !!this.panel && this.anchor !== null && editing.activeAnchor === this.anchor
      && editing.activeTo !== null && editing.activeTo > this.anchor
      && !isCompleteMarkdownStructure(resolvedSyntaxTree(view.state, 0), view.state.doc.length);
    const bounds = source ?? (retaining ? { anchor: this.anchor!, opening: view.state.doc.lineAt(this.anchor!),
      closing: view.state.doc.lineAt(Math.max(this.anchor!, editing.activeTo! - 1)) } : null);
    const mode = bounds && getMermaidBlockMode(view.state, bounds.anchor, bounds.closing.to);
    const position = bounds && Math.max(bounds.opening.from, Math.min(bounds.closing.to, view.state.selection.main.head));
    const node = position == null ? null : view.domAtPos(position).node;
    const row = view.dom.querySelector<HTMLElement>('.meo-mermaid-inline-source,.meo-mermaid-side-space')
      ?? (node instanceof Element ? node : node?.parentElement)?.closest<HTMLElement>('.cm-line');
    const block = row?.getBoundingClientRect();
    const blockWidth = block ? block.width / view.scaleX : 0;
    const heading = bounds && view.dom.querySelector<HTMLElement>(
      `.meo-mermaid-editing-preview[data-meo-mermaid-anchor="${bounds.anchor}"] .meo-native-source-preview-label`
    );
    const toolbar = bounds && view.dom.querySelector<HTMLElement>(`.meo-mermaid-toolbar[data-meo-block-from="${bounds.anchor}"]`);
    const actionsWidth = toolbar ? toolbar.getBoundingClientRect().width / view.scaleX : 100;
    if (heading) {
      const [title, action] = Array.from(heading.children);
      if (title && action) this.minimumPreviewWidth = Math.ceil(
        (title.getBoundingClientRect().width + action.getBoundingClientRect().width) / view.scaleX
        + actionsWidth + 40
      );
    }
    const narrow = view.dom.clientWidth < MERMAID_SIDE_MIN_WIDTH
      || !!blockWidth && blockWidth < this.minimumPreviewWidth + 200;
    if (!bounds || mode?.manual !== 'edit' || mode.layout !== 'side-by-side' || narrow)
      return { narrow, source: null, retaining: false, anchor: null, geometry: null };
    if (!block) return { narrow, source, retaining, anchor: bounds.anchor, geometry: null };
    const minShare = Math.max(30, 200 / blockWidth * 100);
    const maxShare = Math.min(65, (1 - this.minimumPreviewWidth / blockWidth) * 100);
    const sourceShare = Math.max(minShare, Math.min(maxShare, this.sourceShare));
    const first = mermaidTextBlockAt(view, bounds.opening.from);
    const last = mermaidTextBlockAt(view, bounds.closing.from);
    const sourceHeight = Math.max(view.defaultLineHeight, last.bottom - first.top);
    // The scroller already excludes editor chrome; the canvas includes its own heading.
    const viewportHeight = Math.max(160, view.scrollDOM.clientHeight);
    const space = Math.ceil(Math.max(0, Math.min(480, viewportHeight) - sourceHeight));
    const scroller = view.scrollDOM.getBoundingClientRect();
    // DOM rectangles include CSS scaling; CodeMirror block heights use editor pixels.
    const width = blockWidth * (1 - sourceShare / 100);
    return {
      narrow,
      source,
      retaining,
      anchor: bounds.anchor,
      geometry: {
        top: (view.documentTop - scroller.top) / view.scaleY + first.top + view.scrollDOM.scrollTop,
        left: (block.right - scroller.left) / view.scaleX + view.scrollDOM.scrollLeft - width,
        width,
        height: sourceHeight + space,
        canvasHeight: Math.min(sourceHeight + space, viewportHeight),
        space,
        blockLeft: block.left,
        blockWidth: block.width,
        minShare, maxShare, sourceShare, actionsWidth
      }
    };
  }
  private draw({ narrow, source, retaining, anchor, geometry }: ReturnType<MermaidInlinePreview['measure']>): void {
    const view = this.view,
      strings = getUiStrings(view.state.facet(uiLanguageFacet));
    for (const button of view.dom.querySelectorAll<HTMLButtonElement>('.meo-mermaid-layout-btn')) {
      updateMermaidLayoutButton(button, view, narrow);
    }
    if (narrow !== view.state.field(mermaidEditingStateField).narrow) {
      queueMicrotask(() => {
        if (!this.disposed) view.dispatch({ effects: setMermaidNarrowEffect.of(narrow) });
      });
      return;
    }
    if (!source && !retaining) {
      this.clear();
      return;
    }
    if (!geometry) {
      if (this.panel && !retaining) this.panel.hidden = true;
      return;
    }
    const next = source && new MermaidSourcePreviewWidget(
      source.anchor,
      source.source,
      source.opening.number,
      source.closing.number,
      0,
      view.state.facet(uiLanguageFacet),
      getMermaidBlockViewport(view.state, source.anchor), source.language
    );
    let replacing = false;
    if (
      next && (!this.panel ||
      this.panel.dataset.meoMermaidAnchor !== String(anchor) ||
      !this.preview ||
      !next.updateDOM(this.preview, view))
    ) {
      replacing = true;
      this.clear();
      this.panel = document.createElement('aside');
      this.panel.className = 'meo-mermaid-inline-preview';
      this.panel.setAttribute('aria-label', strings.mermaidCurrentPreview);
      this.panel.dataset.meoMermaidAnchor = String(anchor);
      this.preview = next.toDOM(view) as PreviewElement;
      const separator = document.createElement('div');
      separator.className = 'meo-mermaid-inline-separator';
      separator.tabIndex = 0;
      separator.setAttribute('role', 'separator');
      separator.setAttribute('aria-orientation', 'vertical');
      separator.setAttribute('aria-label', strings.mermaidResizePreview);
      separator.addEventListener('pointerdown', (event) => {
        event.preventDefault();
        separator.setPointerCapture(event.pointerId);
      });
      separator.addEventListener('pointermove', (event) => {
        if (separator.hasPointerCapture(event.pointerId))
          this.setShare(((event.clientX - this.bounds.left) / this.bounds.width) * 100);
      });
      separator.addEventListener('pointerup', (event) => {
        if (separator.hasPointerCapture(event.pointerId)) separator.releasePointerCapture(event.pointerId);
      });
      separator.addEventListener('keydown', (event) => {
        if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
        event.preventDefault();
        event.stopPropagation();
        const visibleShare = Math.max(this.bounds.minShare, Math.min(this.bounds.maxShare, this.sourceShare));
        this.setShare(visibleShare + (event.key === 'ArrowLeft' ? -5 : 5));
      });
      this.panel.append(this.preview, separator);
      view.scrollDOM.append(this.panel);
    }
    if (!this.panel || !this.preview) return;
    if (next) this.presenter = next;
    this.anchor = anchor;
    this.panel.hidden = false;
    this.bounds = { left: geometry.blockLeft, width: geometry.blockWidth, minShare: geometry.minShare, maxShare: geometry.maxShare };
    const separator = this.panel.querySelector('[role="separator"]')!;
    separator.setAttribute('aria-valuemin', String(Math.round(geometry.minShare)));
    separator.setAttribute('aria-valuemax', String(Math.round(geometry.maxShare)));
    separator.setAttribute('aria-valuenow', String(Math.round(geometry.sourceShare)));
    view.dom.style.setProperty('--meo-mermaid-preview-share', String(1 - geometry.sourceShare / 100));
    this.panel.style.setProperty('--meo-mermaid-actions-width', geometry.actionsWidth + 'px');
    const { top, left, width, height, canvasHeight, space } = geometry;
    Object.assign(this.panel.style, {
      top: top + 'px',
      left: left + 'px',
      width: width + 'px',
      height: height + 'px'
    });
    this.preview!.style.height = canvasHeight + 'px';
    if (replacing) this.schedule();
    if (view.state.field(mermaidEditingStateField).sideSpace !== space)
      queueMicrotask(() => {
        if (!this.disposed && this.anchor === anchor && view.state.field(mermaidEditingStateField).activeAnchor === anchor)
          view.dispatch({
            effects: setMermaidSideSpaceEffect.of({ anchor: anchor!, height: space })
          });
      });
  }
  private setShare(share: number): void {
    this.sourceShare = Math.max(this.bounds.minShare, Math.min(this.bounds.maxShare, share));
    this.schedule();
  }
  private clear(): void {
    if (!this.panel) return;
    if (this.preview) this.presenter?.destroy(this.preview);
    this.panel.remove();
    this.panel = this.preview = null;
    this.presenter = null;
    this.anchor = null;
    this.view.requestMeasure();
  }
  destroy(): void {
    this.disposed = true;
    this.clear();
    this.view.dom.style.removeProperty('--meo-mermaid-preview-share');
  }
}
export const mermaidInlinePreviewExtension = ViewPlugin.fromClass(MermaidInlinePreview);
