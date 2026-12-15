export type SourceSelectionRequest = {
  readonly type: 'requestSourceSelection';
  readonly requestId: string;
};

export type SourceSelectionResponse = {
  readonly type: 'sourceSelectionResult';
  readonly requestId: string;
  readonly selection: SourceSelection | null;
};

export type SourceSelectionRange = {
  readonly start: { readonly line: number; readonly character: number };
  readonly end: { readonly line: number; readonly character: number };
};

export type SourceSelection = { readonly text: string; readonly source: SourceSelectionRange };

function isPosition(value: unknown): value is SourceSelectionRange['start'] {
  return typeof value === 'object' && value !== null
    && 'line' in value && typeof value.line === 'number' && Number.isSafeInteger(value.line) && value.line >= 0
    && 'character' in value && typeof value.character === 'number' && Number.isSafeInteger(value.character) && value.character >= 0;
}

function decodeSourceRange(value: unknown): SourceSelectionRange | null {
  if (typeof value !== 'object' || value === null || !('start' in value) || !isPosition(value.start)
    || !('end' in value) || !isPosition(value.end)
    || value.start.line > value.end.line
    || (value.start.line === value.end.line && value.start.character >= value.end.character)) return null;
  return { start: value.start, end: value.end };
}

export function decodeSourceSelectionRequest(value: unknown): SourceSelectionRequest | null {
  if (typeof value !== 'object' || value === null || !('type' in value)
    || value.type !== 'requestSourceSelection' || !('requestId' in value)
    || typeof value.requestId !== 'string' || !value.requestId) return null;
  return { type: value.type, requestId: value.requestId };
}

export function decodeSourceSelectionResponse(value: unknown): SourceSelectionResponse | null {
  if (typeof value !== 'object' || value === null || !('type' in value)
    || value.type !== 'sourceSelectionResult' || !('requestId' in value)
    || typeof value.requestId !== 'string' || !value.requestId || !('selection' in value)) return null;
  const { type, requestId, selection } = value;
  if (selection === null) return { type, requestId, selection };
  if (typeof selection !== 'object' || !('text' in selection) || typeof selection.text !== 'string' || !selection.text) return null;
  const source = 'source' in selection ? decodeSourceRange(selection.source) : null;
  return source ? { type, requestId, selection: { text: selection.text, source } } : null;
}
