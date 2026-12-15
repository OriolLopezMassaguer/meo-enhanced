import type { InlineContext, MarkdownConfig, MarkdownParser } from '@lezer/markdown';
import { matchInlineHtmlCode } from '../../../src/shared/htmlPolicy';
import { scanMathInInlineContext } from './math';

/** Consume complete literal spans before their contents reach the delimiter stack.
 * Earlier Escape/InlineCode and the native link parser still own their scopes. */
export const htmlCodeLiteralSyntaxExtension: MarkdownConfig = {
  defineNodes: ['InlineHTMLCode'],
  parseInline: [{
    name: 'HTMLCodeLiteral', before: 'HTMLTag',
    parse(context, next, pos) {
      const from = pos - context.offset;
      if (next !== 60) return -1;
      const code = matchInlineHtmlCode(context.text, from);
      if (!code) return -1;
      const contentFrom = code.contentFrom + context.offset, contentTo = code.contentTo + context.offset;
      const to = code.to + context.offset;
      return context.addElement(context.elt('InlineHTMLCode', pos, to, [
        context.elt('HTMLTag', pos, contentFrom),
        context.elt('CodeText', contentFrom, contentTo),
        context.elt('HTMLTag', contentTo, to)
      ]));
    }
  }]
};

/** A harmless prose prefix keeps standalone cell/tag text in an inline scope. */
export function collectInlineMathExcludedRanges(parser: MarkdownParser, text: string): { from: number; to: number }[] {
  // Inline code, HTML, links and GFM autolinks all require at least one
  // of these markers. Plain TeX need not run a second Markdown parser.
  if (!/[`<\[\]@:]|www\./i.test(text)) return [];
  const ranges: { from: number; to: number }[] = [];
  parser.parse(`x ${text}`).iterate({ enter(node) {
    if (/^(?:InlineCode|InlineHTMLCode|HTMLTag|Comment|CommentBlock|Autolink|Link|URL|LinkTitle|LinkLabel)$/.test(node.name)) {
      ranges.push({ from: Math.max(0, node.from - 2), to: node.to - 2 });
      if (node.name !== 'Link') return false;
    }
  } });
  return ranges;
}

export function createMathLiteralSyntaxExtension(parser: MarkdownParser, latexDelimiters = false): MarkdownConfig {
  const excludedByContext = new WeakMap<InlineContext, { from: number; to: number }[]>();
  function matchAt(context: InlineContext, index: number) {
    let excluded = excludedByContext.get(context);
    if (!excluded) {
      // A literal can hide a closer only if it starts after the opener.
      // For a complete, simple dollar span this avoids a second parse of
      // the whole paragraph. Code, links, GFM autolinks and HTML need it.
      if (context.text[index] === '$' && context.text[index + 1] !== '$') {
        const simple = scanMathInInlineContext(context.text, index, [], latexDelimiters);
        if (simple && !/[`<\[\]@:'"()\r\n]|www\./i.test(simple.math.raw)) return simple;
      }
      excluded = collectInlineMathExcludedRanges(parser, context.text);
      excludedByContext.set(context, excluded);
    }
    return scanMathInInlineContext(context.text, index, excluded, latexDelimiters);
  }
  return { defineNodes: ['InlineMath', 'InlineMathExcluded'], parseInline: [{
    name: 'MathLiteral', before: 'Escape',
    parse(context, next, pos) {
      const index = pos - context.offset;
      if (next !== 36 && !(latexDelimiters && next === 92
        && (context.text[index + 1] === '(' || context.text[index + 1] === '['))) return -1;
      const match = matchAt(context, index);
      if (!match) return -1;
      return context.addElement(context.elt('InlineMath', pos, match.math.to + context.offset, match.children.map(range =>
        context.elt('InlineMathExcluded', context.offset + range.from, context.offset + range.to))));
    }
  }] };
}
