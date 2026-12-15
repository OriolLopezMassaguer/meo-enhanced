import { selectInitialEditorMode, type InitialEditorMode } from '../application/largeDocumentPolicy';
import { hasOpeningFlowchart } from '../foundation/mermaidFlowchart';

/** Only speculate for a closed display near the initial Live viewport. */
export function shouldPrepareOpeningMath(text: string, persistedMode: InitialEditorMode | null,
  optimizationEnabled: boolean): boolean {
  return (persistedMode === null || persistedMode === 'live')
    && /(?:^|\n) {0,3}\$\$[^$]+\$\$/.test(text.slice(0, 4096))
    && selectInitialEditorMode({ text, persistedMode, optimizationEnabled }) === 'live';
}

export function openingMermaidHints(text: string, persistedMode: InitialEditorMode | null,
  optimizationEnabled: boolean) {
  // Only speculate near the opening. Scrolling, position restoration and
  // mode changes still request diagrams through the normal lazy loader.
  const preloadMermaid = persistedMode !== 'source' && shouldPreloadMermaid(text.slice(0, 128 * 1024))
    && selectInitialEditorMode({ text, persistedMode, optimizationEnabled }) !== 'source';
  return { preloadMermaid, prepareOpeningFlowchart: preloadMermaid && hasOpeningFlowchart(text, true) };
}

/** Fetch and compile the editor alongside the shell; construction stays lazy. */
export function webviewPreloadModules(preloadMermaid: boolean, prepareFlowchart = false): readonly string[] {
  return ['editor.js', ...(preloadMermaid ? ['mermaid/mermaidRuntime.js'] : []),
    ...(preloadMermaid && prepareFlowchart ? ['mermaid/loader.js'] : [])];
}

/** A conservative fetch hint, not a Markdown parser. Keep nested/unfinished fences warm. */
export function shouldPreloadMermaid(text: string): boolean {
  // Mentioning the library in prose or a URL does not require its large runtime.
  // Actual rendering and newly entered diagrams remain owned by the lazy loader.
  // Matching the last three fence characters also accepts longer fences without
  // quadratic backtracking on a long run of delimiters.
  return /(?:`{3}|~{3})[ \t]*mermaid\b/i.test(text);
}
