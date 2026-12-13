import type { PreviewCodeSource } from '../../../src/foundation/previewDocument';

const markdown = new WeakMap<Document, string>();

/** Read the accepted revision on demand, without adding raw HTML to the exported document. */
export function previewMarkdown(block: HTMLElement): string | null {
  const text = markdown.get(block.ownerDocument);
  const start = Number(block.dataset.sourceLine);
  let end = Number(block.dataset.sourceEndLine ?? start);
  if (!text || !Number.isInteger(start) || !Number.isInteger(end) || start < 1 || end < start) return null;
  let from = 0;
  for (let line = 1; line < start; line++) {
    from = text.indexOf('\n', from) + 1;
    if (!from) return null;
  }
  if (block.dataset.meoCodePart === 'start') {
    const code = block.querySelector('pre > code');
    const source = code && previewCodeSource(code);
    // The first DOM band has only a portion of the fence. Count the full payload
    // without allocating an array of lines for a very large block.
    if (source) {
      end = start + 2;
      for (let i = source.source.indexOf('\n'); i !== -1; i = source.source.indexOf('\n', i + 1)) end++;
    }
  }
  let to = from - 1;
  for (let line = start; line <= end; line++) {
    to = text.indexOf('\n', to + 1);
    if (to === -1) { to = text.length; break; }
  }
  return text.slice(from, to).replace(/\r$/, '');
}

const documents = new WeakMap<Document, Map<string, PreviewCodeSource>>();
const retained = new WeakMap<Element, PreviewCodeSource>();

export function previewCodeSource(code: Element, sourceDocument = code.ownerDocument): PreviewCodeSource | undefined {
  const id = code.closest<HTMLElement>('[data-meo-code-id]')?.dataset.meoCodeId;
  if (!id) return undefined;
  const previous = retained.get(code);
  if (previous?.id === id) return previous;
  const source = documents.get(sourceDocument)?.get(id);
  if (source) retained.set(code, source);
  return source;
}

/** Old themed nodes retain their context while an edited fence waits for tokens. */
export function setPreviewCodeSources(document: Document, sources: readonly PreviewCodeSource[] = [], text = ''): void {
  markdown.set(document, text);
  for (const code of document.querySelectorAll('code.hljs')) previewCodeSource(code);
  documents.set(document, new Map(sources.map(source => [source.id, source])));
}
