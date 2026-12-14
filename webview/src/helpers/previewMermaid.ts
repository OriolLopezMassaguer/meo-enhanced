import { syncPreviewRenderedActions } from './previewBlockActions';
import { readingPreparationRange, readingResourceDistance } from '../application/readingWindow';
import type { EditorAppearance } from '../../../src/protocol/editorCommands';
import { getGithubMermaidConfig } from '../../../src/preview/githubMermaid';
import { getMermaidColorVariables, getMermaidPalette } from '../../../src/shared/mermaidPalette';
import { mermaidLabelThemeCss } from '../../../src/shared/mermaidLabelStyles';
import { getPreviewMermaidResourceIndex, getPreviewViewportResources, hasBoundedPreviewResources, previewMermaidBlockIndex } from './previewViewportResources';
import type { PreviewDocumentChunk } from '../../../src/foundation/previewDocument';

type PreviewAppearance = Exclude<EditorAppearance, 'auto'>;
import {
  MermaidDiagramResourceUnavailableError,
  type MermaidDiagramRenderResources
} from '../application/mermaidDiagramRenderResources';
import {
  loadMermaidRuntime,
  renderMermaidSvgInDocument,
  isDisplayMathDiagram,
  normalizeMermaidDiagramText,
  restoreMermaidEditorTheme,
  canPrepareMermaidWhileScrolling
} from './mermaidDiagram';

const PREVIEW_MERMAID_CACHE_LIMIT = 100;
const PREVIEW_MERMAID_BATCH_SIZE = 2;
const previewMermaidSvgCache = new Map<string, string>();

function isNearPreviewViewport(block: HTMLElement, frameDocument: Document): boolean {
  if (!hasBoundedPreviewResources(frameDocument)) return true;
  const height = frameDocument.defaultView?.innerHeight ?? 0;
  const bounds = block.getBoundingClientRect();
  const band = readingPreparationRange(0, height);
  return bounds.height > 0 && bounds.bottom >= band.from && bounds.top <= band.to;
}

type PreviewMermaidPalette = ReturnType<typeof getMermaidPalette> & { background: string };
type PreviewMermaidPaletteSnapshot = {
  document: Document;
  styles: ChildNode | null;
  colors: string;
  palette: PreviewMermaidPalette;
};
type PreviewMermaidContext = {
  appearance: PreviewAppearance; preset: string; revision: string;
  palette: PreviewMermaidPalette; fontFamily?: string; themeKey: string;
};
type PreparedDiagram = { block: HTMLElement; source: string; svg: string };
type PreviewMermaidCommit = (mutate: () => void, elements?: readonly HTMLElement[]) => void | Promise<void>;
export type PreviewMermaidWarmupSource = { readonly documentIndex: number; readonly source: string };
type PreviewMermaidReading = {
  isPointerActive(): boolean;
  afterGesture(document: Document, operation: () => void): void;
  readWarmupSources(document: Document, isCurrent: () => boolean): Promise<readonly PreviewMermaidWarmupSource[]>;
};

/** Read existing indexed resources and a few unmounted chunks, without adding
 * their DOM to the reading surface or maintaining another document model. */
export function readPreviewMermaidWarmupSources(document: Document, chunks: readonly PreviewDocumentChunk[]): readonly PreviewMermaidWarmupSource[] {
  const height = document.defaultView?.innerHeight ?? 0;
  const sources = new Map<string, PreviewMermaidWarmupSource>();
  const add = (element: HTMLElement, documentIndex: number) => {
    const encoded = element.dataset.sourceB64 ?? '';
    if (encoded.length > 48_000) return;
    const source = decodeBase64Utf8(encoded);
    if (source && source.length <= 32_768) sources.set(`${documentIndex}:${source}`, { documentIndex, source });
  };
  const nearby = (getPreviewViewportResources(document, 'mermaid-cache') ?? []).map(element => ({ element,
    distance: readingResourceDistance(element.getBoundingClientRect(), 0, height) })).sort((a, b) => a.distance - b.distance);
  for (const { element } of nearby.slice(0, 16)) {
    const index = getPreviewMermaidResourceIndex(document, element);
    if (index !== undefined) add(element, index);
  }
  for (const chunk of chunks.slice(0, 4)) {
    if (!chunk.hasMermaid || chunk.html.length > 196_608) continue;
    const template = document.createElement('template'); template.innerHTML = chunk.html;
    const blocks = template.content.querySelectorAll<HTMLElement>('.meo-export-mermaid[data-source-b64]');
    for (let local = 0; local < Math.min(blocks.length, 16); local++) add(blocks[local]!, previewMermaidBlockIndex(chunk.index, local));
  }
  return [...sources.values()];
}

function previewMermaidContext(frameDocument: Document, appearance: PreviewAppearance, palette: PreviewMermaidPalette): PreviewMermaidContext {
  const { meoPreviewPreset: preset = 'default', meoPreviewPresetRevision: revision = '',
    meoPreviewRenderer: renderer } = frameDocument.documentElement.dataset;
  // Measure with the font already used in the Webview, where Mermaid lays
  // out its SVG. A first system-font lookup here can block native scrolling.
  const fontFamily = renderer === 'github-readme' || preset === 'github-readme'
    ? undefined : getComputedStyle(document.body).fontFamily || undefined;
  return { appearance, preset, revision, palette, fontFamily, themeKey: JSON.stringify([palette, fontFamily]) };
}

function pendingNearbyMermaidBlocks(document: Document, context: PreviewMermaidContext) {
  const height = document.defaultView?.innerHeight ?? 0;
  return (getPreviewViewportResources(document, 'mermaid')
    ?? Array.from(document.querySelectorAll<HTMLElement>('.meo-export-mermaid[data-source-b64]')))
    .filter(block => !block.classList.contains('is-rendered')
      || block.dataset.meoPreviewMermaidAppearance !== context.appearance
      || (block.dataset.meoPreviewMermaidPreset ?? 'default') !== context.preset
      || (block.dataset.meoPreviewMermaidPresetRevision ?? '') !== context.revision
      || block.dataset.meoPreviewMermaidTheme !== context.themeKey)
    .map((block, index) => ({ block, documentIndex: getPreviewMermaidResourceIndex(document, block) ?? index }))
    .filter(({ block }) => isNearPreviewViewport(block, document))
    .map(entry => ({ ...entry, distance: readingResourceDistance(entry.block.getBoundingClientRect(), 0, height) }))
    .sort((left, right) => left.distance - right.distance);
}

function previewMermaidCacheKey(context: PreviewMermaidContext, index: number, source: string): string {
  return [context.preset, context.revision, context.appearance, context.themeKey, `block:${index}`, source].join('\n');
}

async function commitPreviewMermaidResults(document: Document, context: PreviewMermaidContext,
  ready: readonly PreparedDiagram[], errors: readonly HTMLElement[], onRendered: (() => void) | undefined,
  isCurrent: () => boolean, commit: PreviewMermaidCommit): Promise<void> {
  if (!isCurrent() || (!ready.length && !errors.length)) return;
  await commit(() => {
    if (!isCurrent()) return;
    for (const { block, source, svg } of ready) {
      if (!block.isConnected) continue;
      block.classList.toggle('is-math', isDisplayMathDiagram(source));
      block.classList.add('is-rendered'); block.classList.remove('is-error');
      delete block.dataset.meoPreviewMermaidPending;
      block.dataset.meoPreviewMermaidAppearance = context.appearance;
      block.dataset.meoPreviewMermaidPreset = context.preset;
      block.dataset.meoPreviewMermaidPresetRevision = context.revision;
      block.dataset.meoPreviewMermaidTheme = context.themeKey;
      const copyActions = block.querySelector(':scope > .meo-preview-code-actions');
      const languageLabel = block.querySelector(':scope > .meo-export-code-language-label');
      block.innerHTML = `<div class="meo-export-mermaid-svg">${svg}</div>`;
      if (languageLabel) block.prepend(languageLabel);
      if (copyActions) block.append(copyActions);
    }
    for (const block of errors) { block.classList.add('is-error'); delete block.dataset.meoPreviewMermaidPending; }
    syncPreviewRenderedActions(document); onRendered?.();
  }, [...ready.map(entry => entry.block), ...errors]);
}

/** Cached SVGs use no mutable Mermaid engine state. Their existing reading
 * owner still admits every bounded DOM batch and retires stale completions. */
async function tryRenderCachedMermaidBlocks(document: Document, context: PreviewMermaidContext,
  onRendered: (() => void) | undefined, isCurrent: () => boolean, commit: PreviewMermaidCommit, isInteracting: () => boolean
): Promise<boolean> {
  const blocks = pendingNearbyMermaidBlocks(document, context), ready: PreparedDiagram[] = [];
  let allCached = true;
  for (const { block, documentIndex } of blocks) {
    const source = decodeBase64Utf8(block.dataset.sourceB64 ?? '');
    const key = previewMermaidCacheKey(context, documentIndex, source), svg = previewMermaidSvgCache.get(key);
    // A cold neighbour must not hold an already prepared SVG behind layout.
    // Remaining cold work still uses the original visible-first engine path.
    if (!svg) { allCached = false; continue; }
    cachePreviewMermaidSvg(key, svg); ready.push({ block, source, svg });
  }
  const size = hasBoundedPreviewResources(document) ? PREVIEW_MERMAID_BATCH_SIZE : Math.max(1, ready.length);
  for (let index = 0; index < ready.length && isCurrent(); index += size) {
    if (!await waitForPreviewGesture(document, isCurrent, isInteracting)) return true;
    await commitPreviewMermaidResults(document, context, ready.slice(index, index + size), [], onRendered, isCurrent, commit);
  }
  // Cancellation must not fall through to cold work after an awaited commit.
  return !isCurrent() || allCached;
}

export function createPreviewMermaidRenderer(
  resources: MermaidDiagramRenderResources,
  reportError: (error: unknown) => void = () => undefined,
  isInteracting: () => boolean = () => false,
  reading?: PreviewMermaidReading
) {
  let activeGroup: ReturnType<MermaidDiagramRenderResources['acquireGroup']> | null = null;
  let latestRenderGeneration = 0;
  let yieldingToLive = false;
  let renderTail: Promise<void> = Promise.resolve();
  let paletteSnapshot: PreviewMermaidPaletteSnapshot | null = null;
  let active: { document: Document; key: string; styles: ChildNode | null; current(): boolean;
    promise: Promise<void>; followup?: () => Promise<void> } | null = null;

  const render = (
    frameDocument: Document,
    appearance: PreviewAppearance,
    onDiagramRendered?: () => void,
    isCurrent: () => boolean = () => true,
    commit: PreviewMermaidCommit = (mutate) => mutate()
  ): Promise<void> => {
    if (yieldingToLive) return Promise.resolve();
    const preset = frameDocument.documentElement.dataset.meoPreviewPreset ?? 'default';
    const revision = frameDocument.documentElement.dataset.meoPreviewPresetRevision ?? '';
    const contextKey = JSON.stringify([appearance, preset, revision]);
    const styles = frameDocument.querySelector?.('style[data-meo-preview-styles]')?.firstChild ?? null;
    if (active?.document === frameDocument && active.key === contextKey && active.styles === styles && active.current()) {
      active.followup = () => render(frameDocument, appearance, onDiagramRendered, isCurrent, commit);
      return active.promise;
    }
    const renderGeneration = latestRenderGeneration + 1;
    latestRenderGeneration = renderGeneration;
    activeGroup?.end();
    const readContext = () => {
      const snapshot = readPreviewMermaidPalette(frameDocument, appearance, styles, paletteSnapshot);
      paletteSnapshot = snapshot;
      return previewMermaidContext(frameDocument, appearance, snapshot.palette);
    };
    // Keep this preflight lazy: a cold block needs no palette/style probes.
    // A preserved SVG can outlive a theme change with the same appearance.
    let themeKey: string | undefined;
    const hasPendingBlocks = (getPreviewViewportResources(frameDocument, 'mermaid') ?? Array.from(frameDocument.querySelectorAll<HTMLElement>(
      '.meo-export-mermaid[data-source-b64]'
    ))).some((block) => isNearPreviewViewport(block, frameDocument) && (
      !block.classList.contains('is-rendered')
      || block.dataset.meoPreviewMermaidAppearance !== appearance
      || (block.dataset.meoPreviewMermaidPreset ?? 'default') !== preset
      || (block.dataset.meoPreviewMermaidPresetRevision ?? '') !== revision
      || block.dataset.meoPreviewMermaidTheme !== (themeKey ??= readContext().themeKey)
    ));
    if (!hasPendingBlocks && !(reading && hasBoundedPreviewResources(frameDocument))) return Promise.resolve();
    const requestIsCurrent = () => renderGeneration === latestRenderGeneration && isCurrent();
    const report = (error: unknown) => { if (!(error instanceof MermaidDiagramResourceUnavailableError)) reportError(error); };
    const scheduled = renderTail.catch(() => undefined).then(async () => {
      const cachedBlocked = reading?.isPointerActive ?? isInteracting;
      if (!await waitForPreviewGesture(frameDocument, requestIsCurrent, cachedBlocked)) return;
      const cachedOnly = !hasPendingBlocks || previewMermaidSvgCache.size > 0 && await tryRenderCachedMermaidBlocks(
        frameDocument, readContext(), onDiagramRendered, requestIsCurrent, commit, cachedBlocked
      );
      if (cachedOnly && !reading) return;
      // Recheck the request and gesture before acquiring the cold engine.
      if (!await waitForPreviewGesture(frameDocument, requestIsCurrent, cachedBlocked)) return;
      const withThemeLease = async (operation: () => Promise<void>, priority: 'high' | 'normal') => {
        const group = resources.acquireGroup();
        activeGroup = group;
        try {
          await group.runExclusive(async () => {
            if (!requestIsCurrent()) return;
            try { await operation(); }
            finally { await restoreMermaidEditorTheme(); }
          }, priority);
        } finally {
          group.end();
          if (activeGroup === group) activeGroup = null;
        }
      };
      // Visible demand finishes before speculative chunk reads, and never
      // holds the shared Mermaid engine while waiting for the data window.
      if (!cachedOnly) await withThemeLease(() => renderMermaidBlocks(frameDocument, readContext(),
        onDiagramRendered, requestIsCurrent, commit, isInteracting, cachedBlocked), 'high');
      if (!reading || !hasBoundedPreviewResources(frameDocument) || !requestIsCurrent() || cachedBlocked()) return;
      const context = readContext();
      const warmup = (await reading.readWarmupSources(frameDocument, () => requestIsCurrent() && !cachedBlocked()))
        .filter(({ documentIndex, source }) => source.length <= 32_768
          && (!isInteracting() || canPrepareMermaidWhileScrolling(source))
          && !previewMermaidSvgCache.has(previewMermaidCacheKey(context, documentIndex, source))).slice(0, 2);
      if (!warmup.length || !requestIsCurrent() || cachedBlocked()) return;
      await withThemeLease(async () => {
        const mermaid = await loadMermaidRuntime();
        if (!await waitForPreviewGesture(frameDocument, requestIsCurrent, cachedBlocked)) return;
        initializePreviewMermaid(mermaid, frameDocument, context);
        for (const { documentIndex, source } of warmup) {
          await new Promise<void>(resolve => setTimeout(resolve, 0));
          if (!await waitForPreviewGesture(frameDocument, requestIsCurrent, cachedBlocked)) return;
          if (isInteracting() && !canPrepareMermaidWhileScrolling(source)) continue;
          const key = previewMermaidCacheKey(context, documentIndex, source);
          if (previewMermaidSvgCache.has(key)) continue;
          try {
            const svg = await renderMermaidSvgInDocument(mermaid, `meo-preview-warm-${Date.now()}-${documentIndex}`,
              normalizeMermaidDiagramText(source), frameDocument);
            if (!requestIsCurrent()) return;
            if (svg) cachePreviewMermaidSvg(key, svg);
          } catch { /* Visible demand retains the existing error presentation. */ }
        }
      }, 'normal');
    }).catch(report);
    const request: NonNullable<typeof active> = { document: frameDocument, key: contextKey, styles, current: requestIsCurrent, promise: scheduled };
    active = request;
    const settled = scheduled.finally(() => {
      if (active !== request) return;
      active = null;
      if (!requestIsCurrent()) return;
      // Unsupported engines remain pending without occupying the engine lease
      // or a scroll polling loop. New nearby safe work may still join.
      if (isInteracting() && reading && pendingNearbyMermaidBlocks(frameDocument,
        readContext()).some(({ block }) =>
        !canPrepareMermaidWhileScrolling(decodeBase64Utf8(block.dataset.sourceB64 ?? '')))) {
        reading.afterGesture(frameDocument, () => {
          if (requestIsCurrent()) void render(frameDocument, appearance, onDiagramRendered, isCurrent, commit);
        });
      }
      return request.followup?.();
    });
    request.promise = settled;
    renderTail = scheduled;
    return settled;
  };

  return {
    render,
    setYieldingToLive(value: boolean): boolean {
      if (yieldingToLive === value) return false;
      yieldingToLive = value;
      // The shared engine cannot switch themes mid-render. Invalidate the
      // batch at its existing checkpoints and let the active lease unwind.
      if (value) latestRenderGeneration++;
      return true;
    },
    dispose() {
      latestRenderGeneration += 1;
      activeGroup?.end();
      activeGroup = null;
      active = null;
      paletteSnapshot = null;
    }
  };
}

/** A queued or in-flight batch can outlive the gesture check that scheduled it.
 * Retire obsolete work promptly, and leave the UI thread to native dragging. */
async function waitForPreviewGesture(document: Document, isCurrent: () => boolean, isInteracting: () => boolean): Promise<boolean> {
  while (isCurrent() && hasBoundedPreviewResources(document) && isInteracting())
    await new Promise<void>(resolve => setTimeout(resolve, 50));
  return isCurrent();
}

async function renderMermaidBlocks(
  frameDocument: Document,
  context: PreviewMermaidContext,
  onDiagramRendered: (() => void) | undefined,
  isCurrent: () => boolean,
  commit: PreviewMermaidCommit,
  isInteracting: () => boolean,
  isPointerActive: () => boolean
): Promise<void> {
  if (!isCurrent()) return;
  syncPreviewRenderedActions(frameDocument);
  const blocks = pendingNearbyMermaidBlocks(frameDocument, context).filter(({ block }) => !isInteracting()
    || canPrepareMermaidWhileScrolling(decodeBase64Utf8(block.dataset.sourceB64 ?? '')));
  if (blocks.length === 0) return;

  const mermaid = await loadMermaidRuntime();
  if (!await waitForPreviewGesture(frameDocument, isCurrent, isPointerActive)) return;
  initializePreviewMermaid(mermaid, frameDocument, context);

  let renderIndex = 0;
  const prepared: PreparedDiagram[] = [];
  const failed: HTMLElement[] = [];
  const commitPrepared = async () => {
    if (!isCurrent() || prepared.length + failed.length === 0) return;
    // The reading owner may admit this result in a later frame. Keep an
    // immutable batch until acceptance, and settle only after its DOM commit.
    const ready = prepared.splice(0), errors = failed.splice(0);
    await commitPreviewMermaidResults(frameDocument, context, ready, errors, onDiagramRendered, isCurrent, commit);
  };
  for (const { block, documentIndex } of blocks) {
    // Mermaid's promises can resolve in one task. Let input and paint run
    // between diagrams while retaining the exclusive theme lease.
    await new Promise<void>(resolve => setTimeout(resolve, 0));
    if (!await waitForPreviewGesture(frameDocument, isCurrent, isPointerActive)) return;
    if (!isNearPreviewViewport(block, frameDocument)) continue;
    const source = decodeBase64Utf8(block.dataset.sourceB64 ?? '');
    if (!source) continue;
    if (isInteracting() && !canPrepareMermaidWhileScrolling(source)) continue;

    const cacheKey = previewMermaidCacheKey(context, documentIndex, source);

    try {
      const cachedSvg = previewMermaidSvgCache.get(cacheKey);
      const normalizedSource = normalizeMermaidDiagramText(source);
      const svg = cachedSvg
        ? cachedSvg
        : await renderMermaidSvgInDocument(
            mermaid,
            `meo-preview-mermaid-${Date.now()}-${renderIndex += 1}`,
            normalizedSource,
            frameDocument
          );
      if (!isCurrent()) return;
      if (!svg) continue;

      cachePreviewMermaidSvg(cacheKey, svg);
      prepared.push({ block, source, svg });
    } catch {
      failed.push(block);
    }
    if (hasBoundedPreviewResources(frameDocument) && prepared.length + failed.length >= PREVIEW_MERMAID_BATCH_SIZE) {
      if (!await waitForPreviewGesture(frameDocument, isCurrent, isPointerActive)) return;
      await commitPrepared();
    }
  }
  if (await waitForPreviewGesture(frameDocument, isCurrent, isPointerActive)) await commitPrepared();
}

function initializePreviewMermaid(mermaid: Awaited<ReturnType<typeof loadMermaidRuntime>>, document: Document,
  { appearance, preset, palette, fontFamily }: PreviewMermaidContext): void {
  const github = document.documentElement.dataset.meoPreviewRenderer === 'github-readme' || preset === 'github-readme';
  mermaid.initialize(github ? getGithubMermaidConfig(appearance === 'dark') : {
    startOnLoad: false, securityLevel: 'strict', theme: 'base', look: 'classic', fontFamily,
    themeVariables: { ...getMermaidColorVariables(palette),
      sequenceNumberColor: appearance === 'dark' ? palette.chartTextColor : '#ffffff',
      ...Object.fromEntries(palette.chartColors.map((color, index) => [`pie${index + 1}`, color])),
      pieOpacity: 1, fontFamily, darkMode: appearance === 'dark' },
    htmlLabels: true, markdownAutoWrap: true, flowchart: { htmlLabels: true },
    themeCSS: mermaidLabelThemeCss,
    legacyMathML: true, forceLegacyMathML: true
  });
}

function readPreviewMermaidPalette(
  frameDocument: Document,
  appearance: PreviewAppearance,
  styles: ChildNode | null,
  previous: PreviewMermaidPaletteSnapshot | null
): PreviewMermaidPaletteSnapshot {
  const palette = getMermaidPalette(appearance === 'dark');
  const view = frameDocument.defaultView;
  const rootStyles = view?.getComputedStyle(frameDocument.documentElement);
  const bodyStyles = view?.getComputedStyle(frameDocument.body);
  const values = new Map<string, string>();
  const readInputs = (name: string, fallback: string) => {
    const value = rootStyles?.getPropertyValue(name).trim() || fallback;
    values.set(name, value);
    return value;
  };
  const background = appearance === 'dark' ? '#20252b' : '#ffffff';
  const inputs = mapPreviewMermaidColors(palette, background, readInputs);
  // Read current values so media rules and live custom-property changes
  // invalidate the cache even when the accepted stylesheet node is retained.
  const colors = JSON.stringify([appearance, bodyStyles?.color, bodyStyles?.colorScheme,
    view?.matchMedia('(forced-colors: active)').matches, inputs]);
  if (previous?.document === frameDocument && previous.styles === styles && previous.colors === colors) return previous;

  const probes = new Map<string, HTMLSpanElement>();
  const fragment = frameDocument.createDocumentFragment();
  for (const [name, value] of values) {
    const probe = frameDocument.createElement('span');
    probe.style.cssText = 'position:fixed;left:0;top:0;visibility:hidden;pointer-events:none';
    probe.style.color = value;
    fragment.append(probe);
    probes.set(name, probe);
  }
  // Resolve all browser-dependent colors in the same style/layout pass.
  frameDocument.body.append(fragment);
  try {
    const resolved = mapPreviewMermaidColors(palette, background, (name, fallback) =>
      normalizeMermaidColor(view?.getComputedStyle(probes.get(name)!).color || fallback, fallback));
    return { document: frameDocument, styles, colors, palette: resolved };
  } finally {
    for (const probe of probes.values()) probe.remove();
  }
}

function mapPreviewMermaidColors(palette: ReturnType<typeof getMermaidPalette>, background: string,
  readColor: (name: string, fallback: string) => string): PreviewMermaidPalette {
  return {
    ...palette,
    background: readColor('--meo-mermaid-background', background),
    nodeBackground: readColor('--meo-mermaid-node-background', palette.nodeBackground),
    secondaryBackground: readColor('--meo-mermaid-secondary-background', palette.secondaryBackground),
    tertiaryBackground: readColor('--meo-mermaid-tertiary-background', palette.tertiaryBackground),
    clusterBackground: readColor('--meo-mermaid-cluster-background', palette.clusterBackground),
    foreground: readColor('--meo-mermaid-foreground', palette.foreground),
    border: readColor('--meo-mermaid-border', palette.border),
    line: readColor('--meo-mermaid-line', palette.line),
    chartColors: palette.chartColors.map((color, index) => readColor(`--meo-mermaid-chart-${index + 1}`, color)),
    chartTextColor: readColor('--meo-mermaid-chart-text', palette.chartTextColor)
  };
}

function normalizeMermaidColor(value: string, fallback: string): string {
  const srgb = /^color\(srgb\s+([\d.]+)\s+([\d.]+)\s+([\d.]+)(?:\s*\/\s*([\d.]+))?\)$/i.exec(value);
  if (!srgb) return value;
  const channels = srgb.slice(1, 4).map((channel) => Math.round(Number(channel) * 255));
  if (channels.some((channel) => !Number.isFinite(channel))) return fallback;
  const alpha = srgb[4] === undefined ? 1 : Number(srgb[4]);
  return alpha >= 1
    ? `rgb(${channels.join(', ')})`
    : `rgba(${channels.join(', ')}, ${Number.isFinite(alpha) ? alpha : 1})`;
}

function cachePreviewMermaidSvg(cacheKey: string, svg: string): void {
  previewMermaidSvgCache.delete(cacheKey);
  previewMermaidSvgCache.set(cacheKey, svg);
  if (previewMermaidSvgCache.size <= PREVIEW_MERMAID_CACHE_LIMIT) return;
  const oldestKey = previewMermaidSvgCache.keys().next().value;
  if (oldestKey) previewMermaidSvgCache.delete(oldestKey);
}

function decodeBase64Utf8(value: string): string {
  try {
    const binary = window.atob(value);
    return new TextDecoder().decode(Uint8Array.from(binary, (character) => character.charCodeAt(0)));
  } catch {
    return '';
  }
}
