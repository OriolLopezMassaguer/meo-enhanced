import type { MarkdownTreeTransfer } from './markdownTreeTransfer';
import type { OpeningTextBytes } from '../../../src/foundation/repeatedText';
import type { ParsedFootnotes, MarkdownPresentationContext, MarkdownCodeFence } from '../../../src/foundation/markdownDocumentContext';

export type MarkdownParseRequest = { readonly id: number; readonly base: number; readonly tabSize: number; readonly blocks: boolean; readonly latexDelimiters?: boolean } & (
  | { readonly text: string; readonly changes?: never; readonly binary?: never }
  | { readonly binary: OpeningTextBytes; readonly textLength: number; readonly changes?: never; readonly text?: never }
  | { readonly changes: unknown; readonly text?: never; readonly binary?: never }
);
type SourceContextReceipt =
  | { readonly footnotes: ParsedFootnotes; readonly code: readonly MarkdownCodeFence[]; readonly projectedFrom?: never }
  | { readonly projectedFrom: number; readonly footnotes?: never; readonly code?: never };
type BlockPayload = Omit<MarkdownPresentationContext, 'literals'> & {
  readonly literals: MarkdownPresentationContext['literals'] | Uint32Array;
};
type PresentationContextReceipt =
  | { readonly value: BlockPayload; readonly projectedFrom?: never }
  | { readonly projectedFrom: number; readonly value?: never };

export type MarkdownParseResponse = { readonly id: number } & (
  | { readonly kind: 'syntax'; readonly grammar: string; readonly length: number; readonly tree: MarkdownTreeTransfer;
      readonly languageHosts: Float64Array;
      readonly tabSize: number; readonly error?: never } & SourceContextReceipt
  | { readonly kind: 'blocks'; readonly tabSize: number; readonly error?: never } & PresentationContextReceipt
  | { readonly error: string; readonly tree?: never }
);

/** Avoid structured-cloning one object per URL and code span. Keep the
 * original objects in the worker for later coordinate projections. */
export function encodeBlockPayload(context: MarkdownPresentationContext): BlockPayload {
  const { literals } = context;
  if (literals.length < 4096 || literals.some(range => range.htmlCode !== undefined || range.script !== undefined)) return context;
  const pairs = new Uint32Array(literals.length * 2);
  for (let i = 0; i < literals.length; ++i) {
    const { from, to } = literals[i]!;
    if ((from >>> 0) !== from || (to >>> 0) !== to) return context;
    pairs[2 * i] = from;
    pairs[2 * i + 1] = to;
  }
  return { ...context, literals: pairs };
}

export function decodeBlockPayload(value: BlockPayload, length: number): MarkdownPresentationContext {
  const pairs = value.literals;
  if (Array.isArray(pairs)) return { ...value, literals: pairs };
  if (!(pairs instanceof Uint32Array) || pairs.length % 2) throw new Error('Invalid Markdown literal packet');
  const literals: MarkdownPresentationContext['literals'] = new Array(pairs.length / 2);
  let previous = 0;
  for (let i = 0; i < pairs.length; i += 2) {
    const from = pairs[i]!, to = pairs[i + 1]!;
    if (from < previous || to < from || to > length) throw new Error('Invalid Markdown literal range');
    literals[i / 2] = { from, to };
    previous = from;
  }
  return { ...value, literals };
}
