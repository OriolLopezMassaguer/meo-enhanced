import type { MarkdownConfig } from '@lezer/markdown';

// Plain text has no inline nodes. Reject the entire shortcut on any delimiter,
// hard break, or possible GFM autolink, leaving resolution to the full grammar.
const inlineSyntax = /[\\`&<*_\[\]!~^=$:@]|www\.|  \n/;
export const plainInlineText: MarkdownConfig = { parseInline: [{
  name: 'PlainInlineText', before: 'Escape',
  parse(context, _next, position) {
    if (position !== context.offset || context.text.length < 16 || inlineSyntax.test(context.text)) return -1;
    return context.end;
  }
}] };
