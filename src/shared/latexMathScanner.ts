export type LatexMathMode = 'inline' | 'display';

export type LatexMathRange = {
  from: number;
  to: number;
  mode: LatexMathMode;
  content: string;
  raw: string;
  fencedDisplay?: boolean;
};

export type LatexMathScanOptions = {
  /** Opt-in LaTeX delimiters; ordinary Markdown keeps its backslash escapes. */
  latexDelimiters?: boolean;
  /** Half-open input ranges whose contents do not participate in delimiter matching. */
  excludedRanges?: ReadonlyArray<Readonly<{ from: number; to: number }>>;
  /** Editing adapters may retain an empty fenced block; reading surfaces leave it unrendered. */
  includeEmptyDisplay?: boolean;
};

function isEscaped(text: string, index: number): boolean {
  let slashCount = 0;
  for (let cursor = index - 1; cursor >= 0 && text[cursor] === '\\'; cursor -= 1) {
    slashCount += 1;
  }
  return slashCount % 2 === 1;
}

function isWhitespace(character: string | undefined): boolean {
  return character === ' ' || character === '\t' || character === '\n' || character === '\r';
}

// Adjacent square and round groups are valid TeX even when they look like a link.
const INLINE_MATH_MARKDOWN_STRUCTURE_MARKERS = Object.freeze(['**', '__', '~~', '`', '![']);
const INLINE_MATH_PROSE_LENGTH_LIMIT = 120;
const INLINE_MATH_TEX_COMMAND_RE = /\\[A-Za-z]+/;
const INLINE_MATH_TEX_SYMBOL_RE = /[_^{}]/;

function shouldRejectInlineMathCandidate(content: string): boolean {
  const trimmed = content.trim();
  if (!trimmed) {
    return true;
  }
  if (INLINE_MATH_MARKDOWN_STRUCTURE_MARKERS.some((marker) => content.includes(marker))) {
    return true;
  }
  const hasTexCue = INLINE_MATH_TEX_COMMAND_RE.test(content) || INLINE_MATH_TEX_SYMBOL_RE.test(content);
  if (!hasTexCue && trimmed.length > INLINE_MATH_PROSE_LENGTH_LIMIT) {
    return true;
  }
  if (!hasTexCue && (content.match(/\b[A-Za-z]{3,}\b/g)?.length ?? 0) >= 2) {
    return true;
  }
  return false;
}

type SourceRange = { from: number; to: number };

function normalizeExcludedRanges(
  ranges: ReadonlyArray<Readonly<SourceRange>>
): SourceRange[] {
  const sorted = ranges
    .filter((range) => Number.isFinite(range.from) && Number.isFinite(range.to) && range.to > range.from)
    .map((range) => ({ from: range.from, to: range.to }))
    .sort((left, right) => left.from - right.from || left.to - right.to);
  const normalized: SourceRange[] = [];
  for (const range of sorted) {
    const previous = normalized.at(-1);
    if (!previous || range.from > previous.to) {
      normalized.push(range);
    } else if (range.to > previous.to) {
      previous.to = range.to;
    }
  }
  return normalized;
}

function excludedRangeAt(ranges: ReadonlyArray<SourceRange>, index: number): SourceRange | null {
  let low = 0;
  let high = ranges.length - 1;
  while (low <= high) {
    const middle = (low + high) >>> 1;
    const range = ranges[middle];
    if (index < range.from) {
      high = middle - 1;
    } else if (index >= range.to) {
      low = middle + 1;
    } else {
      return range;
    }
  }
  return null;
}

function findInlineMathClose(text: string, start: number, excludedRanges: ReadonlyArray<SourceRange>, closer = '$'): number {
  let braceLevel = 0;
  for (let index = start; index < text.length; index += 1) {
    const excluded = excludedRangeAt(excludedRanges, index);
    if (excluded) {
      index = excluded.to - 1;
      continue;
    }
    const character = text[index];
    if (character === '\n' || character === '\r') {
      return -1;
    }
    // Escape pairs are advanced together below, so this is an unescaped slash.
    if (closer !== '$' && character === '\\') {
      if (text.startsWith(closer, index) && braceLevel === 0) return index;
      if (text.startsWith('\\(', index) || text.startsWith('\\[', index)) return -1;
    }
    if (closer === '$' && character === '$' && !isEscaped(text, index) && braceLevel === 0) {
      if (text[index - 1] === '$' || text[index + 1] === '$') return -1;
      return index;
    }
    if (character === '\\') {
      index += 1;
    } else if (character === '{') {
      braceLevel += 1;
    } else if (character === '}' && braceLevel > 0) {
      braceLevel -= 1;
    }
  }
  return -1;
}

function findDisplayMathClose(text: string, start: number, excludedRanges: ReadonlyArray<SourceRange>, closer = '$$'): number {
  let braceLevel = 0;
  for (let index = start; index < text.length - 1; index += 1) {
    const excluded = excludedRangeAt(excludedRanges, index);
    if (excluded) {
      index = excluded.to - 1;
      continue;
    }
    const character = text[index];
    if (character === '\n' || character === '\r') return -1;
    if (text.startsWith(closer, index) && !isEscaped(text, index)) {
      if (closer === '$$' && (text[index - 1] === '$' || text[index + 2] === '$')) return -1;
      if (braceLevel === 0) return index;
    }
    if (closer !== '$$' && text.startsWith('\\[', index) && !isEscaped(text, index)) return -1;
    if (character === '\\') {
      index += 1;
    } else if (character === '{') {
      braceLevel += 1;
    } else if (character === '}' && braceLevel > 0) {
      braceLevel -= 1;
    }
  }
  return -1;
}

/** Finds a standalone $$ closer or the first Markdown boundary after bodyFrom.
 * openingPrefix is the original opener's quote/list prefix. `to` is the closer's
 * dollar offset when closed, otherwise the boundary line's start (or EOF). */
export function findFencedDisplayMathEnd(text: string, bodyFrom: number, openingPrefix: string, closer = '$$'): { to: number; closed: boolean } {
  const quoteDepth = openingPrefix.match(/>/g)?.length ?? 0;
  const listMarker = /(?:[-+*]|\d+[.)])[ \t]+$/.exec(openingPrefix);
  let prefixPayload = openingPrefix;
  for (let depth = 0; depth < quoteDepth; depth++) prefixPayload = prefixPayload.replace(/^[ \t]*>[ \t]?/, '');
  const continuationIndent = listMarker
    ? prefixPayload.length : 0;
  for (let start = bodyFrom; start < text.length;) {
    const newline = text.indexOf('\n', start);
    const end = newline < 0 ? text.length : newline;
    const line = text.slice(start, end);
    let offset = 0;
    for (let depth = 0; depth < quoteDepth; depth++) {
      const prefix = /^[ \t]*>[ \t]?/.exec(line.slice(offset));
      if (!prefix) { if (line.trim()) return { to: start, closed: false }; break; }
      offset += prefix[0].length;
    }
    const payload = line.slice(offset);
    if (payload.trim()) {
      if (continuationIndent && (/^[ \t]*/.exec(payload)?.[0].length ?? 0) < continuationIndent) return { to: start, closed: false };
      if (payload.trim() === closer) return { to: start + offset + payload.indexOf(closer), closed: true };
      // Do not hide headings, code fences, container exits or another display formula.
      if (/^[ \t]*(?:#{1,6}(?:[ \t]|$)|`{3,}|~{3,}|\$\$)/.test(payload)
        || /^[ \t]*(?:>[ \t]*|(?:[-+*]|\d+[.)])[ \t]+)\$\$/.test(payload)
        || closer !== '$$' && /^[ \t]*(?:(?:>[ \t]*|(?:[-+*]|\d+[.)])[ \t]+))*\\\[/.test(payload)) return { to: start, closed: false };
    }
    if (newline < 0) break;
    start = newline + 1;
  }
  return { to: text.length, closed: false };
}

type LatexMathCandidate = {
  range: LatexMathRange | null;
  nextOpen: number;
};

function scanLatexMathCandidateAt(
  text: string,
  open: number,
  excludedRanges: ReadonlyArray<SourceRange>,
  includeEmptyDisplay = false,
  latexDelimiters = false
): LatexMathCandidate {
  const excluded = excludedRangeAt(excludedRanges, open);
  if (excluded) {
    return { range: null, nextOpen: excluded.to };
  }
  const bracket = latexDelimiters && text[open] === '\\' && (text[open + 1] === '(' || text[open + 1] === '[');
  if ((!bracket && text[open] !== '$') || isEscaped(text, open)) {
    return { range: null, nextOpen: open + 1 };
  }
  if (!bracket && text[open - 1] === '$') return { range: null, nextOpen: open + 1 };
  if (!bracket && text[open + 1] === '$' && text[open + 2] === '$') {
    let end = open + 3;
    while (text[end] === '$') end++;
    return { range: null, nextOpen: end };
  }
  if (text[open + 1] === '$' || bracket && text[open + 1] === '[') {
    const closer = bracket ? '\\]' : '$$';
    const openLineStart = text.lastIndexOf('\n', Math.max(0, open - 1)) + 1;
    const openLineEnd = text.indexOf('\n', open + 2);
    const openingPrefix = text.slice(openLineStart, open);
    const standaloneOpen = /^[ \t]*(?:>[ \t]*)*(?:(?:[-+*]|\d+[.)])[ \t]+)?$/.test(openingPrefix)
      && openLineEnd >= 0 && !text.slice(open + 2, openLineEnd).trim();
    const end = standaloneOpen ? findFencedDisplayMathEnd(text, openLineEnd + 1, openingPrefix, closer) : null;
    const close = end ? (end.closed ? end.to : -1) : findDisplayMathClose(text, open + 2, excludedRanges, closer);
    if (close <= open + 2) {
      return { range: null, nextOpen: open + 2 };
    }
    const rawContent = text.slice(open + 2, close);
    let content = rawContent.trim();
    const closeLineStart = text.lastIndexOf('\n', Math.max(0, close - 1)) + 1;
    const closeLineEnd = text.indexOf('\n', close + 2);
    const closingPrefix = text.slice(closeLineStart, close);
    const quoteDepth = openingPrefix.match(/>/g)?.length ?? 0;
    let fencedDisplay = /^[ \t]*(?:>[ \t]*)*(?:(?:[-+*]|\d+[.)])[ \t]+)?$/.test(openingPrefix)
      && !text.slice(open + 2, openLineEnd < 0 ? text.length : openLineEnd).trim()
      && /^[ \t]*(?:>[ \t]*)*$/.test(closingPrefix)
      && (closingPrefix.match(/>/g)?.length ?? 0) === quoteDepth
      && !text.slice(close + 2, closeLineEnd < 0 ? text.length : closeLineEnd).trim();
    if (fencedDisplay && quoteDepth) {
      content = rawContent.split('\n').map(line => {
        let value = line;
        for (let depth = 0; depth < quoteDepth; depth++) {
          const prefix = /^[ \t]*>[ \t]*/.exec(value)?.[0];
          if (!prefix) { if (value.trim()) fencedDisplay = false; break; }
          value = value.slice(prefix.length);
        }
        return value;
      }).join('\n').trim();
    }
    if (!content && (!includeEmptyDisplay || !fencedDisplay)) return { range: null, nextOpen: close + 2 };
    if ((rawContent.includes('\n') || rawContent.includes('\r')) && !fencedDisplay) {
      return { range: null, nextOpen: close + 2 };
    }
    return {
      range: {
        from: open,
        to: close + 2,
        mode: 'display',
        content,
        raw: text.slice(open, close + 2),
        fencedDisplay
      },
      nextOpen: close + 2
    };
  }
  if (bracket) {
    const close = findInlineMathClose(text, open + 2, excludedRanges, '\\)');
    if (close < 0) return { range: null, nextOpen: open + 2 };
    const content = text.slice(open + 2, close).trim();
    return { range: content ? { from: open, to: close + 2, mode: 'inline', content,
      raw: text.slice(open, close + 2) } : null, nextOpen: close + 2 };
  }
  if (!text[open + 1] || isWhitespace(text[open + 1])) {
    return { range: null, nextOpen: open + 1 };
  }
  const close = findInlineMathClose(text, open + 1, excludedRanges);
  if (close <= open + 1 || isWhitespace(text[close - 1]) || /[0-9]/.test(text[close + 1] ?? '')) {
    return { range: null, nextOpen: open + 1 };
  }
  const content = text.slice(open + 1, close);
  if (shouldRejectInlineMathCandidate(content)) {
    return { range: null, nextOpen: open + 1 };
  }
  return {
    range: {
      from: open,
      to: close + 1,
      mode: 'inline',
      content,
      raw: text.slice(open, close + 1)
    },
    nextOpen: close + 1
  };
}

/** Returns the LaTeX range that starts exactly at `index`, if any. */
export function scanLatexMathAt(
  text: string,
  index: number,
  options: LatexMathScanOptions = {}
): LatexMathRange | null {
  if (!text || index < 0 || index >= text.length) {
    return null;
  }
  return scanLatexMathCandidateAt(
    text,
    index,
    normalizeExcludedRanges(options.excludedRanges ?? []),
    options.includeEmptyDisplay,
    options.latexDelimiters
  ).range;
}

/**
 * Scans LaTeX ranges in source order. Returned positions are relative to `text`;
 * malformed or non-math dollar-delimited prose is left unrecognized.
 */
export function scanLatexMath(text: string, options: LatexMathScanOptions = {}): LatexMathRange[] {
  const excludedRanges = normalizeExcludedRanges(options.excludedRanges ?? []);
  const ranges: LatexMathRange[] = [];
  // Advance one native search cursor, including on backslash-heavy documents.
  const openings = options.latexDelimiters ? /[$\\]/g : /\$/g;
  for (let match; (match = openings.exec(text));) {
    const open = match.index;
    const candidate = scanLatexMathCandidateAt(text, open, excludedRanges, options.includeEmptyDisplay, options.latexDelimiters);
    if (candidate.range) {
      ranges.push(candidate.range);
    }
    openings.lastIndex = candidate.nextOpen;
  }
  return ranges;
}

/** Source positions use the actual wrapper, rather than inferring it from display mode. */
export function mathDelimiterLength(range: Pick<LatexMathRange, 'raw' | 'mode'>): number {
  return range.mode === 'display' || range.raw.startsWith('\\(') ? 2 : 1;
}
