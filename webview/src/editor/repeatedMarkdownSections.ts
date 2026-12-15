import { DocInput } from '@codemirror/language';
import type { Text } from '@codemirror/state';
import { TreeFragment, type Parser } from '@lezer/common';
import { periodicMarkdownFragments, rootHeading } from '../../../src/foundation/repeatedMarkdownSections';

export function repeatedMarkdownSections(parser: Parser, doc: Text, text: string): readonly TreeFragment[] {
  return periodicMarkdownFragments(text, length => parser.parse(new DocInput(doc.slice(0, length))))
    ?? recurringSections(parser, doc, text);
}

/** A report may reuse long sections at irregular offsets. Index only a small
 * prefix and compare complete sections, including the blank lines. Avoid a
 * second parse altogether when there is too little duplication to save work. */
function recurringSections(parser: Parser, doc: Text, text: string): readonly TreeFragment[] {
  if (text.length < 4_194_304) return [];
  const limit = Math.min(text.length >>> 4, 2_097_152);
  const index = new Map<string, number>();
  const matches: { from: number; to: number; original: number }[] = [];
  let start = -1, covered = 0;
  for (const heading of text.matchAll(/\n\n#{1,6}[ \t]/g)) {
    const end = heading.index + 2;
    if (start >= 0 && end - start >= 512) {
      const section = text.slice(start, end);
      if (end <= limit) index.set(section, start);
      else if (start >= limit) {
        const original = index.get(section);
        if (original !== undefined) {
          matches.push({ from: start, to: end, original });
          covered += end - start;
        }
      }
    }
    if (end > limit && !index.size) return [];
    start = end;
  }
  if (covered < text.length / 4) return [];
  const tree = parser.parse(new DocInput(doc.slice(0, limit + 4096)));
  const boundaries = new Map<number, boolean>();
  function checked(at: number) {
    if (!boundaries.has(at)) boundaries.set(at, rootHeading(tree, at));
    return boundaries.get(at);
  }
  // Only offer verified blocks. At each destination the parser still owns
  // the surrounding context (e.g. a heading inside a fence is opaque).
  const fragments: TreeFragment[] = [];
  for (const { from, to, original } of matches) {
    if (checked(original) && checked(original + (to - from))) {
      fragments.push(new TreeFragment(from - 1, to - 1, tree, original - from, true, true));
    }
  }
  return fragments;
}
