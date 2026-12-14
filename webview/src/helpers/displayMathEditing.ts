import { addBlockMenu, copyMarkdown } from './blockActions';
import { ChangeSet, EditorSelection, Facet, StateField, Transaction, type EditorState } from '@codemirror/state';
import type { EditorView } from '@codemirror/view';
import { isolateHistory } from '@codemirror/commands';
import { renderLatexMathToHtml } from './math';
import { readFencedDisplayMathRanges, getDisplayMathCopySource, getDisplayMathSource, type DocumentMathRange } from './displayMathBlocks';
import { markdownStructureAvailable } from '../editor/markdownStructure';
import { prepareBackgroundMarkdownPresentation } from '../editor/backgroundMarkdownStructure';
import { createCopyCodeButton, createSelectAllCodeButton } from './codeBlockControls';
import { createRenderedBlockImageButton } from './renderedBlockImage';
import { uiLanguageFacet } from '../editor/uiLanguage';
import { isLiveInputDerivedWorkRefresh, isMappedLiveInputRefresh, shouldDeferLiveInputDerivedWork, usesLargeDocumentDerivedWorkBudget } from '../editor/liveInputDerivedWork';
import { getLivePresentationBand, livePresentationBandChanged } from './liveViewportPresentation';
import { sourcePresentationSelection } from '../editor/livePointerSelection';
import { formatLatexSource } from '../editor/latexFormatting';
import { createSourceFormatButton, type SourceFormatOutcome } from '../editor/sourceFormatButton';
import { getUiStrings } from '../application/uiLanguage';
import { getViewportController } from './viewportController';
import { isBlockReading } from '../editor/blockInteraction';
import { insertLiteralSourceNewline } from '../editor/indentedCodeEditing';

/** The existing presentation owner supplies mapped bounds, without publishing
 * its bounded editing projection as document syntax. */
export const displayMathPresentationRange = Facet.define<
  (state: EditorState, position: number) => DocumentMathRange | null,
  ((state: EditorState, position: number) => DocumentMathRange | null) | null
>({ combine: values => values.at(-1) ?? null });

function currentDisplayMathRange(state: EditorState, position: number) {
  if (!markdownStructureAvailable(state)) return state.facet(displayMathPresentationRange)?.(state, position) ?? null;
  return readFencedDisplayMathRanges(state).find(range => position >= state.doc.lineAt(range.from).from && position <= range.to) ?? null;
}

function activeMathSource(state: EditorState) {
  if (state.readOnly || state.selection.ranges.length !== 1) return null;
  const selection = state.selection.main;
  const candidate = currentDisplayMathRange(state, selection.from);
  const range = candidate && selection.to <= candidate.to ? candidate : null;
  const body = range && getDisplayMathCopySource(state, range);
  const source = range && getDisplayMathSource(state, range);
  return range && body && source ? { range, body, prefix: source.prefix } : null;
}

export function canFormatDisplayMathSource(state: EditorState): boolean { return !!activeMathSource(state); }

export async function formatActiveDisplayMathSource(view: EditorView, isCurrent: () => boolean = () => true): Promise<SourceFormatOutcome> {
  const active = activeMathSource(view.state);
  if (!active) return 'unavailable';
  const { doc, selection } = view.state, { body, prefix } = active;
  // Map between the document (with container prefixes) and the formatter's bare body.
  const raw = doc.sliceString(body.from, body.to);
  const unprefix = (text: string) => text.split('\n').map((line, index) => index && line.startsWith(prefix) ? line.slice(prefix.length) : line).join('\n');
  if (unprefix(raw) !== body.text) return 'boundary';
  const original = [selection.main.anchor, selection.main.head];
  const offsets = original.map(position => unprefix(raw.slice(0, Math.max(0, Math.min(raw.length, position - body.from)))).length);
  try {
    const result = await formatLatexSource(body.text, offsets);
    if (!isCurrent() || !view.dom.isConnected || view.state.readOnly || view.state.doc !== doc || !view.state.selection.eq(selection)) return 'changed';
    if (result.kind === 'boundary' || result.kind === 'invalid') return result.kind;
    const html = renderLatexMathToHtml(body.text, 'display');
    if (!html || html.includes('class="katex-error"')) return 'unsupported';
    if (result.kind === 'unchanged') return result.kind;
    if (renderLatexMathToHtml(result.source, 'display') !== html) return 'unsafe';
    const position = (offset: number) => body.from + offset + (body.text.slice(0, offset).split('\n').length - 1) * prefix.length;
    const changes = ChangeSet.of(result.edits.map(edit => ({ from: position(edit.from), to: position(edit.to),
      insert: edit.insert.replaceAll('\n', '\n' + prefix) })), doc.length);
    const mapped = original.map(offset => changes.mapPos(offset, 1));
    const mutate = () => view.dispatch({ changes,
      selection: EditorSelection.single(mapped[0], mapped[1]), annotations: isolateHistory.of('full'), userEvent: 'input.format' });
    const viewport = getViewportController(view);
    if (viewport) viewport.preservePositionWhileMutation(active.range.from, mutate);
    else mutate();
    return result.kind;
  } catch { return 'invalid'; }
}

/** Formula editing belongs to the document selection, including both delimiters. */
export function isDisplayMathEditing(state: EditorState, startLine: number, endLine: number): boolean {
  return isDisplayMathEditingAt(state, state.doc.line(startLine).from, state.doc.line(endLine).to);
}

/** Bounds span complete source lines, including both fence lines. A nonempty
 * selection ending exactly at the opening line belongs to the preceding line. */
export function isDisplayMathEditingAt(state: EditorState, from: number, to: number): boolean {
  return sourcePresentationSelection(state).ranges.some(range =>
    range.from <= to && (range.empty ? range.to >= from : range.to > from)) && !isBlockReading(state, from, to);
}

type ValidResult = { from: number; to: number; html: string };
const awaitingInitialMath: readonly ValidResult[] = [];

function mapValidResults(previous: readonly ValidResult[], transaction: Transaction): ValidResult[] {
  return previous.filter(result => {
    let deleted = false;
    transaction.changes.iterChangedRanges((from, to) => {
      if (from <= result.from && to >= result.to) deleted = true;
    });
    return !deleted;
  }).map(result => ({ ...result, from: transaction.changes.mapPos(result.from, 1), to: transaction.changes.mapPos(result.to, -1) }));
}

function collectValidResults(state: EditorState, previous: readonly ValidResult[], transaction?: Transaction): readonly ValidResult[] {
  // A placeholder tree cannot distinguish formulas from literal code. The
  // opening section owns its local math until the worker supplies this revision.
  // Keep capturing valid intermediate edits to already-known formulas.
  if (!previous.length && !prepareBackgroundMarkdownPresentation(state)) return awaitingInitialMath;
  const ranges = readFencedDisplayMathRanges(state);
  if (!ranges.length) return [];
  const mapped = transaction ? mapValidResults(previous, transaction) : previous;
  const band = getLivePresentationBand(state);
  const current = ranges.filter(range => !band || range.to >= band.from && range.from <= band.to
    || state.selection.ranges.some(selection => selection.head <= range.to && selection.head >= range.from));
  let results: ValidResult[] = [];
  if (band && mapped.length) {
    const candidates = new Set(current.map(range => `${range.from}:${range.to}`));
    const remaining = new Set(ranges.map(range => `${range.from}:${range.to}`));
    results = mapped.filter(result => remaining.has(`${result.from}:${result.to}`)
      && !candidates.has(`${result.from}:${result.to}`));
  }
  for (const range of current) {
    if (!range.content.trim()) continue;
    const html = renderLatexMathToHtml(range.content, 'display');
    const valid = html && !html.includes('class="katex-error"') ? html : mapped.find(result => result.from === range.from && result.to === range.to)?.html;
    if (valid) results.push({ from: range.from, to: range.to, html: valid });
  }
  let bytes = results.reduce((sum, result) => sum + result.html.length * 2 + 64, 0);
  let first = 0;
  while (bytes > 2 * 1024 * 1024 && first < results.length - 1) {
    bytes -= results[first++]!.html.length * 2 + 64;
  }
  return first ? results.slice(first) : results;
}

// Retain a valid result across incomplete input, but never carry it to a replaced block.
export const displayMathResultField = StateField.define<readonly ValidResult[]>({
  create: state => collectValidResults(state, []),
  update(value, transaction) {
    if (value === awaitingInitialMath) return collectValidResults(transaction.state, value);
    // Reconfiguration creates the field before updating it. With unchanged
    // text and selection, the new result already covers this presentation.
    if (transaction.reconfigured && !transaction.docChanged && !transaction.selection
      && !transaction.startState.field(displayMathResultField, false)) return value;
    const largeDocument = usesLargeDocumentDerivedWorkBudget(transaction.state);
    if (largeDocument && !transaction.docChanged && shouldDeferLiveInputDerivedWork(transaction)) return value;
    if (largeDocument && isMappedLiveInputRefresh(transaction)) return value;
    if (largeDocument && isLiveInputDerivedWorkRefresh(transaction)) return collectValidResults(transaction.state, value);
    if (!transaction.docChanged) return largeDocument && (livePresentationBandChanged(transaction) || transaction.selection)
      ? collectValidResults(transaction.state, value) : value;
    if (largeDocument && shouldDeferLiveInputDerivedWork(transaction)) {
      let touchesKnownFormula = false;
      transaction.changes.iterChangedRanges((from, to) => {
        if (value.some(result => from <= result.to && to >= result.from)) touchesKnownFormula = true;
      });
      // Ordinary prose edits only map the last valid formula positions. Edits
      // inside a known formula still capture every valid intermediate result.
      if (!touchesKnownFormula) return mapValidResults(value, transaction);
    }
    return collectValidResults(transaction.state, value, transaction);
  }
});

export function getPreviousDisplayMathResult(state: EditorState, from: number, to: number): string | undefined {
  return state.field(displayMathResultField, false)?.find(result => result.from === from && result.to === to)?.html;
}

export function selectedDisplayMathBody(state: EditorState) {
  const selection = state.selection.main;
  const candidate = currentDisplayMathRange(state, selection.from);
  const range = candidate && selection.from >= state.doc.lineAt(candidate.from).to + 1
    && selection.to < state.doc.lineAt(candidate.to - 1).from ? candidate : null;
  if (!range) return null;
  const source = getDisplayMathSource(state, range);
  return source ? { first: source.first.number, last: source.last.number, prefix: source.prefix } : null;
}

/** Literal LaTeX paste retains Markdown containers without treating TeX as prose. */
export function displayMathPasteText(view: EditorView, text: string): string | null {
  if (!view.dom.classList.contains('meo-mode-live')) return null;
  const body = selectedDisplayMathBody(view.state);
  return body ? text.replace(/\r\n?/g, '\n').replaceAll('\n', '\n' + body.prefix) : null;
}

export function indentDisplayMathSource(view: EditorView, outdent: boolean): boolean {
  if (!view.dom.classList.contains('meo-mode-live') || view.state.selection.ranges.length !== 1 || view.state.readOnly) return false;
  const body = selectedDisplayMathBody(view.state);
  if (!body) return false;
  const selection = view.state.selection.main;
  const first = Math.max(body.first, view.state.doc.lineAt(selection.from).number);
  const last = Math.min(body.last, view.state.doc.lineAt(selection.empty ? selection.to : selection.to - 1).number);
  const changes = [];
  for (let number = first; number <= last; number++) {
    const line = view.state.doc.line(number);
    const from = line.from + (line.text.startsWith(body.prefix) ? body.prefix.length : 0);
    const remove = outdent ? /^(?: {1,2}|\t)/.exec(view.state.doc.sliceString(from, line.to))?.[0].length ?? 0 : 0;
    changes.push({ from, to: from + remove, insert: outdent ? '' : '  ' });
  }
  view.dispatch({ changes, annotations: Transaction.userEvent.of('input.indent') });
  return true;
}

/** TeX operators and Markdown containers are literal while editing the body. */
export function insertDisplayMathNewline(view: EditorView): boolean {
  if (view.state.readOnly || view.state.selection.ranges.length !== 1) return false;
  const body = selectedDisplayMathBody(view.state);
  if (!body) return false;
  return insertLiteralSourceNewline(view, body.prefix);
}

type MathActionsElement = HTMLSpanElement & { disposeMathActions?: () => void };
export function createDisplayMathActions(view: EditorView, anchor: () => number, sourceVisible: boolean): MathActionsElement {
  const ownerDocument = view.dom.ownerDocument;
  const actions = ownerDocument.createElement('span') as MathActionsElement;
  actions.className = 'meo-math-copy-actions';
  actions.contentEditable = 'false';
  const body = () => {
    const range = currentDisplayMathRange(view.state, anchor());
    return range && view.state.doc.lineAt(range.from).from === anchor() ? getDisplayMathCopySource(view.state, range) : null;
  };
  const language = view.state.facet(uiLanguageFacet);
  const select = createSelectAllCodeButton(() => {
    const source = body();
    if (!source) return;
    view.dispatch({ selection: { anchor: source.from, head: source.to }, scrollIntoView: true });
    view.focus();
  }, language, ownerDocument);
  const copy = createCopyCodeButton(() => {
    const source = body();
    if (!source) return '';
    return source.text;
  }, language, ownerDocument);
  const image = createRenderedBlockImageButton(() => {
    const block = view.dom.querySelector<HTMLElement>(`.meo-md-math-fenced-display[data-meo-math-anchor="${anchor()}"]`);
    if (!block || block.dataset.meoMathStale === 'true' || block.querySelector('.katex-error')) return null;
    return block.querySelector('.katex-display') ? block : null;
  }, language, ownerDocument);
  image.classList.add('meo-code-block-pill');
  for (const type of ['pointerdown', 'mousedown']) actions.addEventListener(type, event => {
    event.preventDefault(); event.stopPropagation();
  });
  const items: HTMLElement[] = [image];
  if (sourceVisible) {
    const control = createSourceFormatButton(view, `math:${anchor()}`, () => view.state.doc, ownerDocument, () => {
      const strings = getUiStrings(view.state.facet(uiLanguageFacet));
      return { idle: strings.formatBlock, busy: strings.formattingMath, formatted: strings.formattedMath,
        'formatted-protected': strings.mathFormattedProtected, unchanged: strings.mathFormatUnchanged,
        boundary: strings.mathFormatBoundary, unsafe: strings.mathFormatUnsafe, unsupported: strings.mathFormatUnsupported,
        invalid: strings.mathFormatInvalid, changed: strings.htmlFormatChanged, unavailable: strings.mathFormatUnavailable };
    }, current => formatActiveDisplayMathSource(view, current));
    control.button.classList.add('meo-format-math-btn');
    actions.disposeMathActions = control.dispose;
    items.push(select, control.button);
  }
  actions.append(copy);
  addBlockMenu(actions, language, [...items,
    copyMarkdown(ownerDocument, language, () => {
      const range = currentDisplayMathRange(view.state, anchor());
      return range ? view.state.doc.sliceString(range.from, range.to) : null;
    })]);
  return actions;
}
