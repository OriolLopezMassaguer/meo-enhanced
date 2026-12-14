import type { PreviewDocumentOperation, PreviewDocumentResult, PreviewDocumentPosition,
  PreviewDocumentBlock, PreviewDocumentChunk, PreviewDocumentManifest } from '../foundation/previewDocument';
import { decodeRequestResult, type RequestResult } from './requestResult';

export type PreviewDocumentRequest = Readonly<{ type: 'requestPreviewDocument'; requestId: string;
  documentId: string; operation: PreviewDocumentOperation }>;
export type PreviewDocumentResponse = Readonly<{ type: 'previewDocumentResult'; requestId: string;
  documentId: string; result: RequestResult<PreviewDocumentResult> }>;

const record = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === 'object';
const integer = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
const id = (value: unknown): value is string => typeof value === 'string' && value.length > 0 && value.length <= 256;
const position = (value: unknown): value is PreviewDocumentPosition => record(value) && integer(value.block) && integer(value.offset);
const chunk = (value: unknown): value is PreviewDocumentChunk => record(value) && integer(value.index)
  && typeof value.html === 'string' && typeof value.hasMermaid === 'boolean';

// Large manifests cross two boundaries (render worker -> Host -> Webview).
// Keep the Host out of the per-block allocation path. Row order is the block
// index. Relocated footnotes retain their exact, potentially disjoint ranges.
const rowBytes = 16;
type PackedBlocks = {
  rows: ArrayBuffer;
  kinds: string[];
  ranges: [number, NonNullable<PreviewDocumentBlock['sourceRanges']>][];
};
export type PreviewManifestPayload = Omit<PreviewDocumentManifest, 'blocks'> & {
  blocks: PreviewDocumentManifest['blocks'] | PackedBlocks;
};

export function encodePreviewDocumentManifest(document: PreviewDocumentManifest): PreviewManifestPayload {
  if (document.blocks.length < 4096) return document;
  const rows = new DataView(new ArrayBuffer(rowBytes * document.blocks.length));
  const kinds = new Map<string, number>(), ranges: PackedBlocks['ranges'] = [];
  for (const [index, block] of document.blocks.entries()) {
    const { sourceLine, sourceEndLine, sourceCharacters, kind, mayHaveResources, sourceRanges } = block;
    if (index !== block.index || !integer(sourceLine) || !integer(sourceEndLine) || !integer(sourceCharacters)
      || Math.max(sourceLine, sourceEndLine, sourceCharacters) > 0xffffffff) return document;
    if (!kinds.has(kind)) kinds.set(kind, kinds.size);
    const offset = index * rowBytes;
    rows.setUint32(offset, sourceLine, true);
    rows.setUint32(offset + 4, sourceEndLine, true);
    rows.setUint32(offset + 8, sourceCharacters, true);
    rows.setUint32(offset + 12, kinds.get(kind)! * 4 + (mayHaveResources === undefined ? 0 : mayHaveResources ? 1 : 2), true);
    if (sourceRanges) ranges.push([index, sourceRanges]);
  }
  return { ...document, blocks: { rows: rows.buffer, kinds: [...kinds.keys()], ranges } };
}

function unpackBlocks(value: Record<string, unknown>) {
  const { rows, kinds, ranges } = value;
  if (!(rows instanceof ArrayBuffer) || rows.byteLength % rowBytes !== 0
    || !Array.isArray(kinds) || !kinds.every(kind => typeof kind === 'string') || !Array.isArray(ranges)) return null;
  const data = new DataView(rows);
  const blocks: PreviewDocumentBlock[] = [];
  for (let offset = 0; offset < data.byteLength; offset += rowBytes) {
    const tag = data.getUint32(offset + 12, true), flag = tag & 3, kind = kinds[tag >>> 2];
    if (flag === 3 || typeof kind !== 'string') return null;
    blocks.push({ index: blocks.length, sourceLine: data.getUint32(offset, true),
      sourceEndLine: data.getUint32(offset + 4, true), kind, sourceCharacters: data.getUint32(offset + 8, true),
      ...(flag ? { mayHaveResources: flag === 1 } : {}) });
  }
  for (const pair of ranges) {
    if (!Array.isArray(pair) || pair.length !== 2 || !integer(pair[0]) || !Array.isArray(pair[1])) return null;
    const block = blocks[pair[0]];
    if (!block || block.sourceRanges) return null;
    blocks[pair[0]] = { ...block, sourceRanges: pair[1] };
  }
  return blocks;
}

export function decodePreviewDocumentManifest(value: unknown): PreviewDocumentManifest | null {
  if (record(value) && !Array.isArray(value.blocks) && record(value.blocks)) {
    value = { ...value, blocks: unpackBlocks(value.blocks) };
  }
  if (!record(value) || !id(value.id) || !integer(value.anchorLine) || value.anchorLine < 1
    || !Array.isArray(value.blocks) || !Array.isArray(value.chunks)
    || !value.chunks.every(chunk) || !Array.isArray(value.headings)) return null;
  const blockCount = value.blocks.length;
  if (value.codeSources !== undefined && (!Array.isArray(value.codeSources) || !value.codeSources.every(source =>
    record(source) && id(source.id) && typeof source.language === 'string' && typeof source.source === 'string')
    || new Set(value.codeSources.map(source => source.id)).size !== value.codeSources.length)) return null;
  if (!value.blocks.every((block, index) => record(block) && block.index === index && integer(block.sourceLine)
    && block.sourceLine >= 1 && integer(block.sourceEndLine) && block.sourceEndLine >= block.sourceLine
    && integer(block.sourceCharacters) && typeof block.kind === 'string'
    && (block.mayHaveResources === undefined || typeof block.mayHaveResources === 'boolean')
    && (block.sourceRanges === undefined || Array.isArray(block.sourceRanges) && block.sourceRanges.every(range =>
      record(range) && integer(range.start) && range.start >= 1 && integer(range.end) && range.end >= range.start)))
    || !value.headings.every(heading => record(heading) && typeof heading.text === 'string' && typeof heading.id === 'string'
      && integer(heading.line) && integer(heading.level) && heading.level >= 1 && heading.level <= 6)
    || value.chunks.some(block => block.index >= blockCount)) return null;
  return value as unknown as PreviewDocumentManifest;
}

export function decodePreviewDocumentRequest(value: unknown): PreviewDocumentRequest | null {
  if (!record(value) || value.type !== 'requestPreviewDocument' || !id(value.requestId) || !id(value.documentId)
    || !record(value.operation)) return null;
  const op = value.operation;
  let operation: PreviewDocumentOperation;
  if (op.kind === 'blocks' && Array.isArray(op.indices) && op.indices.length <= 128 && op.indices.every(integer)) {
    operation = { kind: 'blocks', indices: op.indices };
  } else if (op.kind === 'locate' && ((integer(op.sourceLine) && op.sourceLine >= 1) || typeof op.anchor === 'string')) {
    operation = { kind: 'locate', ...(typeof op.anchor === 'string' ? { anchor: op.anchor } : { sourceLine: op.sourceLine as number }) };
  } else if (op.kind === 'search' && typeof op.query === 'string' && typeof op.caseSensitive === 'boolean'
    && (op.includeBlockCounts === undefined || typeof op.includeBlockCounts === 'boolean')
    && typeof op.wholeWord === 'boolean' && (op.selectIndex === undefined || integer(op.selectIndex))
    && (op.anchor === undefined || record(op.anchor) && integer(op.anchor.line) && integer(op.anchor.occurrence))) {
    operation = { kind: 'search', query: op.query, caseSensitive: op.caseSensitive, wholeWord: op.wholeWord,
      ...(typeof op.includeBlockCounts === 'boolean' ? { includeBlockCounts: op.includeBlockCounts } : {}),
      ...(op.selectIndex === undefined ? {} : { selectIndex: op.selectIndex as number }) };
    if (record(op.anchor)) operation = { ...operation, anchor: { line: op.anchor.line as number, occurrence: op.anchor.occurrence as number } };
  } else if (op.kind === 'copy' && position(op.from) && position(op.to)) operation = { kind: 'copy', from: op.from, to: op.to };
  else return null;
  return { type: 'requestPreviewDocument', requestId: value.requestId, documentId: value.documentId, operation };
}

export function decodePreviewDocumentResponse(value: unknown): PreviewDocumentResponse | null {
  if (!record(value) || value.type !== 'previewDocumentResult' || !id(value.requestId) || !id(value.documentId)) return null;
  const result = decodeRequestResult(value.result, (candidate): PreviewDocumentResult | null => {
    if (!record(candidate)) return null;
    if (candidate.kind === 'blocks' && Array.isArray(candidate.chunks) && candidate.chunks.every(chunk)) {
      return { kind: 'blocks', chunks: candidate.chunks };
    }
    if (candidate.kind === 'locate' && (candidate.block === null || integer(candidate.block))) {
      return { kind: 'locate', block: candidate.block };
    }
    if (candidate.kind === 'copy' && typeof candidate.text === 'string' && typeof candidate.html === 'string') {
      return { kind: 'copy', text: candidate.text, html: candidate.html };
    }
    if (candidate.kind === 'search' && integer(candidate.total) && Array.isArray(candidate.blocks)
      && candidate.blocks.every(entry => Array.isArray(entry) && entry.length === 2 && entry.every(integer))
      && (candidate.active === null || record(candidate.active) && integer(candidate.active.block) && integer(candidate.active.offset)
        && integer(candidate.active.end) && integer(candidate.active.line) && integer(candidate.active.occurrence) && integer(candidate.active.index))) {
      return candidate as unknown as Extract<PreviewDocumentResult, { kind: 'search' }>;
    }
    return null;
  });
  return result === null ? null : { type: 'previewDocumentResult', requestId: value.requestId, documentId: value.documentId, result };
}
