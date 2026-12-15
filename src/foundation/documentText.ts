/**
 * Canonical logical text shared by Draft, Revision and presentation identities.
 * Adapters retain responsibility for the Host document's physical line endings.
 */
export const normalizeDocumentText = (text: string): string => (
  // CodeMirror already emits LF. Keep this common path out of the regexp
  // engine on every Draft/Revision receipt; physical CRLF still enters below.
  text.includes('\r') ? text.replace(/\r\n?/g, '\n') : text
);

function preceding(sorted: readonly number[], target: number): number {
  let first = 0, last = sorted.length;
  while (first < last) {
    const middle = first + Math.floor((last - first) / 2);
    if (sorted[middle]! < target) first = middle + 1;
    else last = middle;
  }
  return first;
}

/** Reverse mapping for a batch of Host ranges, including offsets inside CRLF. */
export function createNormalizedOffsetMapper(text: string): (documentOffset: number) => number {
  const lineFeeds: number[] = [];
  for (let at = text.indexOf('\r\n'); at >= 0; at = text.indexOf('\r\n', at + 2)) {
    lineFeeds.push(at + 1);
  }
  return offset => {
    const target = Math.max(0, Math.min(offset, text.length));
    return target - preceding(lineFeeds, target);
  };
}

/** Map logical LF offsets onto a single immutable Host text snapshot. */
export function createDocumentOffsetMapper(text: string): (normalizedOffset: number) => number {
  const crlfOffsets: number[] = [];
  let nextCrlf = text.indexOf('\r\n');
  return normalizedOffset => {
    const target = Number.isFinite(normalizedOffset) ? Math.max(0, Math.ceil(normalizedOffset)) : text.length;
    // An edit near the start need not index later line endings. The same
    // index also serves the out-of-order offsets of a large batch.
    while (nextCrlf >= 0 && nextCrlf - crlfOffsets.length < target) {
      crlfOffsets.push(nextCrlf - crlfOffsets.length);
      nextCrlf = text.indexOf('\r\n', nextCrlf + 2);
    }
    // The offset on a newline maps to its CR. Only earlier CRLF pairs
    // increase the physical offset. A standalone CR occupies one unit.
    return Math.min(text.length, target + preceding(crlfOffsets, target));
  };
}

/** One bounded UTF-16 replacement, preserving complete surrogate pairs. */
export function createDocumentTextReplacement(previousText: string, nextText: string): {
  readonly from: number; readonly to: number; readonly insert: string;
} {
  let from = 0;
  const commonLength = Math.min(previousText.length, nextText.length);
  // Keep equal megabyte prefixes/suffixes inside the engine's string compare.
  // Scalar scans cover only the unequal edge chunks, not the whole document.
  const chunkSize = 4096;
  while (from + chunkSize <= commonLength
    && previousText.slice(from, from + chunkSize) === nextText.slice(from, from + chunkSize)) from += chunkSize;
  while (from < commonLength && previousText.charCodeAt(from) === nextText.charCodeAt(from)) from += 1;
  let previousTo = previousText.length;
  let nextTo = nextText.length;
  while (previousTo - from >= chunkSize && nextTo - from >= chunkSize
    && previousText.slice(previousTo - chunkSize, previousTo) === nextText.slice(nextTo - chunkSize, nextTo)) {
    previousTo -= chunkSize;
    nextTo -= chunkSize;
  }
  while (previousTo > from && nextTo > from
    && previousText.charCodeAt(previousTo - 1) === nextText.charCodeAt(nextTo - 1)) {
    previousTo -= 1;
    nextTo -= 1;
  }
  if (splitsSurrogatePair(previousText, from) || splitsSurrogatePair(nextText, from)) from -= 1;
  if (splitsSurrogatePair(previousText, previousTo) || splitsSurrogatePair(nextText, nextTo)) {
    previousTo += 1;
    nextTo += 1;
  }
  return { from, to: previousTo, insert: nextText.slice(from, nextTo) };
}

function splitsSurrogatePair(text: string, offset: number): boolean {
  const before = text.charCodeAt(offset - 1);
  const after = text.charCodeAt(offset);
  return before >= 0xd800 && before <= 0xdbff && after >= 0xdc00 && after <= 0xdfff;
}
