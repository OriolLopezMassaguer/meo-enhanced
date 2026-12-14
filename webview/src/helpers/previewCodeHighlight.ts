import {
  getShikiThemeMeta,
  getShikiTokens,
  getShikiThemeVersion,
  requestShikiTokens,
  resolveShikiLang
} from './shikiHighlighter';
import { projectShikiTokenLines, type ShikiPresentationRun } from '../../../src/shared/shikiTokenPresentation';
import { getPreviewViewportResources } from './previewViewportResources';
import { previewCodeSource } from './previewCodeSource';
import { readingPreparationRange, readingResourceDistance } from '../application/readingWindow';

const FONT_STYLE_ITALIC = 1;
const FONT_STYLE_BOLD = 2;
const FONT_STYLE_UNDERLINE = 4;

/** Read geometry before token writes; wrapped rows need their actual heights. */
export function previewCodeReadingBand(lines: readonly HTMLElement[], height: number): readonly [number, number] {
  // Keep ordinary fences atomic, including a short fence straddling the band.
  if (lines.length <= 240) return [0, lines.length];
  const band = readingPreparationRange(0, height);
  let low = 0, high = lines.length;
  while (low < high) {
    const middle = (low + high) >>> 1;
    if (lines[middle]!.getBoundingClientRect().bottom < band.from) low = middle + 1;
    else high = middle;
  }
  const from = low;
  high = lines.length;
  while (low < high) {
    const middle = (low + high) >>> 1;
    if (lines[middle]!.getBoundingClientRect().top <= band.to) low = middle + 1;
    else high = middle;
  }
  return [from, low];
}

function applyTokenStyle(element: HTMLElement, run: ShikiPresentationRun): void {
  // Shiki has already resolved the active VS Code TextMate theme at token
  // scope precision. Reclassifying it here loses theme-specific distinctions.
  element.style.color = run.color ?? 'var(--meo-code-fg)';
  const fontStyle = run.fontStyle ?? 0;
  if (fontStyle & FONT_STYLE_ITALIC) element.style.fontStyle = 'italic';
  if (fontStyle & FONT_STYLE_BOLD) element.style.fontWeight = 'bold';
  if (fontStyle & FONT_STYLE_UNDERLINE) element.style.textDecoration = 'underline';
}

function getHighlightRequest(code: HTMLElement, sourceDocument = code.ownerDocument): {
  readonly language: string;
  readonly source: string;
  readonly sources: readonly HTMLElement[];
  readonly offset: number;
  readonly version: string;
} | null {
  const languageClass = Array.from(code.classList).find((name) => name.startsWith('language-'));
  const language = resolveShikiLang(languageClass?.slice('language-'.length));
  if (!language) return null;
  const sources = Array.from(code.querySelectorAll<HTMLElement>('.meo-export-code-line-source'));
  if (sources.length === 0) return null;
  const context = previewCodeSource(code, sourceDocument);
  return {
    language,
    source: context?.source ?? sources.map((line) => line.textContent ?? '').join('\n'),
    sources,
    offset: context ? Number(code.closest<HTMLElement>('[data-meo-code-offset]')?.dataset.meoCodeOffset ?? 0) : 0,
    version: String(getShikiThemeVersion('preview')) + (context ? ':' + context.id : '')
  };
}

/** Returns false only after scheduling tokens needed for an atomic visible update. */
export function isPreviewCodeHighlightReady(root: ParentNode, isCurrent: () => boolean = () => true, sourceDocument?: Document): boolean {
  let ready = true;
  for (const code of root.querySelectorAll<HTMLElement>('code.hljs')) {
    const request = getHighlightRequest(code, sourceDocument);
    if (!request || getShikiTokens(request.language, request.source, 'preview', request.offset + request.sources.length)) continue;
    requestShikiTokens(request.language, request.source, 'preview', isCurrent);
    ready = false;
  }
  return ready;
}

/** A token cache hit may precede the frame that installs the visible rows. */
export function openingCodeRowsPending(code: HTMLElement, visible: (element: Element) => boolean): boolean {
  if (!visible(code)) return false;
  const request = getHighlightRequest(code);
  return !!request && request.sources.some(row => row.dataset.meoShiki !== request.version && visible(row));
}

/** Whether a block has themed reading rows to preserve during an atomic update. */
export function hasAppliedPreviewCodeHighlight(root: ParentNode): boolean {
  const requests = Array.from(root.querySelectorAll<HTMLElement>('code.hljs'))
    .map(code => getHighlightRequest(code))
    .filter((request): request is NonNullable<ReturnType<typeof getHighlightRequest>> => request !== null);
  if (requests.length === 0) return false;
  return requests.every(request => request.sources.some(source => source.dataset.meoShiki === request.version));
}

type PreviewCodeHighlightBudget = {
  readonly maxBlocks: number;
  readonly onPending: (codes: readonly HTMLElement[]) => void;
  readonly canUpdate?: (code: HTMLElement) => boolean;
};

/** Read the candidate band and start token requests before admitting a viewport mutation. */
export function preparePreviewCodeHighlight(frameDocument: Document, nearViewportOnly = false, isCurrent: () => boolean = () => true,
  budget?: PreviewCodeHighlightBudget) {
  if (!isCurrent()) return null;
  const theme = getShikiThemeVersion('preview');
  const nearby = nearViewportOnly ? getPreviewViewportResources(frameDocument, 'code') : undefined;
  const codes = nearby ?? Array.from(frameDocument.querySelectorAll<HTMLElement>('code.hljs'));
  const height = nearViewportOnly ? frameDocument.documentElement.clientHeight : 0;
  const band = readingPreparationRange(0, height);
  // Read the whole candidate band before token DOM writes can invalidate layout.
  const candidates = nearViewportOnly ? codes.map(code => ({ code, bounds: code.getBoundingClientRect() }))
    .filter(({ bounds }) => bounds.bottom >= band.from && bounds.top <= band.to)
    .sort((left, right) => readingResourceDistance(left.bounds, 0, height) - readingResourceDistance(right.bounds, 0, height))
    .map(({ code }) => code) : codes;
  const requests = candidates.flatMap(code => {
    const request = getHighlightRequest(code);
    if (!request) return [];
    const [from, to] = nearViewportOnly ? previewCodeReadingBand(request.sources, height) : [0, request.sources.length];
    return [{ ...request, code, from, to }];
  });
  const prepared: Array<(typeof requests)[number] & { lines: NonNullable<ReturnType<typeof getShikiTokens>> }> = [];
  const pending: HTMLElement[] = [];
  for (const request of requests) {
    const { language, source, sources, from, to, offset, version, code } = request;
    if (sources.slice(from, to).every((sourceElement) => sourceElement.dataset.meoShiki === version)) continue;
    const lines = getShikiTokens(language, source, 'preview', offset + to);
    if (!lines) {
      requestShikiTokens(language, source, 'preview', isCurrent);
      continue;
    }
    if (budget && (prepared.length >= budget.maxBlocks || budget.canUpdate?.(code) === false)) { pending.push(code); continue; }
    prepared.push({ ...request, lines });
  }
  if (pending.length) budget?.onPending(pending);
  if (!prepared.length) return null;

  const current = () => isCurrent() && getShikiThemeVersion('preview') === theme;
  return {
    ready: () => !current() || prepared.some(({ code }) => !code.isConnected || budget?.canUpdate?.(code) !== false),
    apply(): boolean {
      if (!current()) return false;
      let changed = false;
      const deferred: HTMLElement[] = [];
      for (const { code, source, sources, from, to, offset, version, lines } of prepared) {
        if (!code.isConnected) continue;
        if (budget?.canUpdate?.(code) === false) { deferred.push(code); continue; }
        // Retain the preceding bracket context and allocate runs only for the
        // reading band. A cached full-fence projection duplicates token arrays.
        const projectedLines = frameDocument.documentElement.dataset.meoPreviewBracketColoring === 'false'
          ? lines.slice(from + offset, to + offset) : projectShikiTokenLines(lines, getShikiThemeMeta('preview'), { from: from + offset, to: to + offset });
        for (let lineIndex = from; lineIndex < to; lineIndex++) {
          const sourceElement = sources[lineIndex]!;
          if (!sourceElement.isConnected || sourceElement.dataset.meoShiki === version) continue;
          const fragment = frameDocument.createDocumentFragment();
          for (const run of projectedLines[lineIndex - from] ?? []) {
            const span = frameDocument.createElement('span');
            applyTokenStyle(span, run);
            span.textContent = run.content;
            fragment.append(span);
          }
          // Keep blank rows selectable when replacing server-rendered tokens.
          if (fragment.textContent === '' && (source.length > 0 || sourceElement.querySelector('br'))) fragment.append(frameDocument.createElement('br'));
          sourceElement.replaceChildren(fragment);
          sourceElement.dataset.meoShiki = version;
          changed = true;
        }
      }
      if (deferred.length) budget?.onPending(deferred);
      return changed;
    }
  };
}

/** Projects exact Shiki tokens and reports whether it replaced reading-row DOM. */
export function applyPreviewCodeHighlight(frameDocument: Document, nearViewportOnly = false, isCurrent?: () => boolean,
  budget?: PreviewCodeHighlightBudget): boolean {
  return preparePreviewCodeHighlight(frameDocument, nearViewportOnly, isCurrent, budget)?.apply() ?? false;
}
