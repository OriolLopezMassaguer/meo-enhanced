const attemptKey = 'meoMermaidRuntimeLoadAttempt';
type OpeningModule = { default?: unknown; prepareOpeningFlowchart?: () => void };
let opening: { url: string; promise: Promise<OpeningModule> } | undefined;

// Reuse the actual bootstrap promise. Re-importing even an evaluated URL
// can queue its resolution behind the editor's first layout and font loads.
export function importMermaidRuntime(url: string): Promise<OpeningModule> {
  return opening?.url === url ? opening.promise : import(url);
}

function loadAttempt(): number {
  const attempt = Number(document.documentElement.dataset[attemptKey] ?? '0');
  return Number.isSafeInteger(attempt) && attempt >= 0 ? attempt : 0;
}

export function nextMermaidRuntimeLoadUrl(source: string): string {
  const attempt = loadAttempt();
  if (!attempt) return source;
  return `${source}${source.includes('?') ? '&' : '?'}meoMermaidLoadAttempt=${attempt}`;
}

export function abandonMermaidRuntimeLoadAttempt(): void {
  document.documentElement.dataset[attemptKey] = String(loadAttempt() + 1);
}

export function preloadElkSource(moduleSrc: string): void {
  if (document.head.querySelector('link[data-meo-elk-preload]')) return;
  const link = document.createElement('link');
  link.dataset.meoElkPreload = '';
  link.rel = 'preload';
  link.as = 'script';
  link.crossOrigin = 'anonymous';
  link.href = new URL('elk-worker-source.js', new URL(moduleSrc, document.baseURI)).href;
  link.addEventListener('error', () => link.remove(), { once: true });
  document.head.appendChild(link);
}

/** Load only packaged code while the Host transfers the document. Native
 * module identity shares this import with the renderer. Only the renderer
 * may install the runtime, initialize the theme or submit diagram content. */
export function prepareOpeningFlowchart(): void {
  const moduleSrc = document.body.dataset.meoMermaidModuleSrc;
  if (!moduleSrc || !document.documentElement.hasAttribute('data-meo-prepare-flowchart')) return;
  preloadElkSource(moduleSrc);
  const url = nextMermaidRuntimeLoadUrl(moduleSrc);
  const promise = importMermaidRuntime(url);
  opening = { url, promise };
  void promise.then(module => {
    if (nextMermaidRuntimeLoadUrl(moduleSrc) === url) module.prepareOpeningFlowchart?.();
  }).catch(() => {
    // Rejected module imports are cached by URL. Leave the renderer a fresh
    // attempt without invalidating a newer request after cancellation.
    if (nextMermaidRuntimeLoadUrl(moduleSrc) === url) abandonMermaidRuntimeLoadAttempt();
  });
}
