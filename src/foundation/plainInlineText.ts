import type { MarkdownConfig } from '@lezer/markdown';

// `{` stays a stop so CriticMarkup ({++ … ++}) reaches its own inline parser.
// Resume after every resolved token. A mail address or hard break can
// start before its delimiter. Cache that check for long, dense leaves.
const inlineSyntax = /[\\`&<*_\[\]!~^=$:{]|www\.|https?:\/\//g;
const delimiters = new Uint8Array(128);
for (const marker of '\\`&<*_[]!~^=$:{') delimiters[marker.charCodeAt(0)] = 1;
const ambiguous = new WeakMap<object, boolean>();
export const plainInlineText: MarkdownConfig = { parseInline: [{
  name: 'PlainInlineText', before: 'Escape',
  parse(context, next, position) {
    if (delimiters[next]) return -1;
    const text = context.text;
    const start = position - context.offset;
    // A single trailing character cannot save dispatches. The delimiter
    // discovery rule also inspects this position in its short probe.
    if (start + 1 === text.length) return -1;
    if (text.length <= 256) {
      // Most table cells and short prose runs need only one or two checks.
      // Cache allocation is more expensive than searching a small string.
      if (text.includes('@') || text.includes('  \n')) return -1;
    } else {
      let skip = ambiguous.get(context);
      if (skip === undefined) {
        skip = /@|  \n/.test(text);
        ambiguous.set(context, skip);
      }
      if (skip) return -1;
    }
    inlineSyntax.lastIndex = start;
    const marker = inlineSyntax.exec(text);
    return !marker ? context.end : marker.index === start ? -1 : context.offset + marker.index;
  }
}] };
