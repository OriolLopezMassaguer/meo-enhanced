// Bound expansion independently of the claimed length on both sides of
// the Webview/worker boundary. All offsets are UTF-16 code units.
export const maxRepeatedLength = 128 * 1024 * 1024;

export type OpeningTextBytes = { bytes: ArrayBuffer; encoding: 'utf-8' | 'utf-16le'; repeat?: unknown };

export function decodeOpeningText({ bytes, encoding, repeat }: OpeningTextBytes, textLength: number): string {
  if (!(bytes instanceof ArrayBuffer) || (encoding !== 'utf-8' && encoding !== 'utf-16le')
    || (encoding === 'utf-16le' && (repeat !== undefined || bytes.byteLength !== textLength * 2))) {
    throw new Error('Invalid opening text encoding');
  }
  const text = new TextDecoder(encoding, { fatal: true, ignoreBOM: true }).decode(bytes);
  if (repeat === undefined) {
    if (text.length !== textLength) throw new Error('Invalid opening text length');
    return text;
  }
  if (!repeat || typeof repeat !== 'object' || !('start' in repeat && 'period' in repeat && 'count' in repeat)) {
    throw new Error('Missing opening text span');
  }
  const { start, period, count } = repeat;
  if (typeof start !== 'number' || typeof period !== 'number' || typeof count !== 'number'
    || ![start, period, count].every(Number.isSafeInteger) || start < 0 || period < 8192
    || start + period > text.length || count < 2 || count > 128
    || text.length + period * (count - 1) !== textLength || textLength > maxRepeatedLength) {
    throw new Error('Invalid opening text span');
  }
  return text.slice(0, start) + text.slice(start, start + period).repeat(count) + text.slice(start + period);
}

/** A sample nominates a period in generated reports. Only exact comparisons
 * authorize reuse. Boundaries and offsets are in UTF-16 code units. */
export function repeatedTextCandidate(text: string) {
  if (text.length < 1_000_000) return;
  const anchor = text.length >>> 2;
  const next = text.indexOf(text.slice(anchor, anchor + 4096), anchor + 1);
  const period = next - anchor;
  if (period < 8192 || period > anchor) return;
  let start = anchor;
  const sample = text.slice(anchor, next);
  while (start >= period && text.startsWith(sample, start - period)) start -= period;
  if (start <= 2 * period && text.startsWith(sample, next)) return { start, period };
}

/** A single contiguous run large enough to amortize the scan and split. */
export function repeatedTextRun(text: string) {
  if (text.length < 4_194_304) return;
  const candidate = repeatedTextCandidate(text);
  if (!candidate) return;
  const { start, period } = candidate;
  const sample = text.slice(start, start + period);
  let end = start + period;
  while (text.startsWith(sample, end)) end += period;
  if (end - start - period >= text.length / 2) return { start, period, count: (end - start) / period };
}
