// markdown-it also replaces every LF with LF. Large, already normalized
// documents can avoid rebuilding the entire string for each block pass.
export function normalizeMarkdownInput(state: { src: string }): void {
  state.src = state.src.replace(/\r\n?/g, '\n').replace(/\0/g, '\uFFFD');
}

export type SourceMappedMarkdown = {
  markdown: string;
  sourceLines: number[];
  /** When supplied, the exact CRLF/LF split of this revision. Never mutate it during repair. */
  readonly lines?: readonly string[];
};

export function sliceSourceMappedMarkdown(
  source: SourceMappedMarkdown,
  startLineIndex: number
): SourceMappedMarkdown {
  return {
    markdown: (source.lines ?? source.markdown.split(/\r?\n/)).slice(startLineIndex).join('\n'),
    sourceLines: source.sourceLines.slice(startLineIndex)
  };
}
