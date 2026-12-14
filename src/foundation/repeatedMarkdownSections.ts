import { TreeFragment, type Tree } from '@lezer/common';
import { repeatedTextCandidate } from './repeatedText';

export function rootHeading(tree: Tree, at: number): boolean {
  let node = tree.resolve(at, 1);
  while (node.parent && node.parent.name !== 'Document') node = node.parent;
  return node.from === at && node.name.startsWith('ATXHeading');
}

/** Generated reports can contain many verbatim copies of a large section.
 * Offer the same incremental parser exact unchanged spans, never concatenate
 * independently parsed trees. A sample only nominates a period. Both ends
 * have to parse as top-level headings and every reused code unit must match.
 * Document-wide references and rendered blocks still use the final tree. */
export function periodicMarkdownFragments(text: string, parsePrefix: (length: number) => Tree): readonly TreeFragment[] | undefined {
  const candidate = repeatedTextCandidate(text);
  if (!candidate) return;
  const { start, period } = candidate;
  const heading = text.indexOf('\n\n#', start);
  if (heading < 0 || heading >= start + period) return [];
  const from = heading + 2, to = from + period;
  const span = text.slice(from - 2, to);
  let end = to;
  while (text.startsWith(span, end - 2)) end += period;
  if (end - from < text.length / 2) return [];
  const tree = parsePrefix(Math.min(text.length, to + 4096));
  if (!rootHeading(tree, from) || !rootHeading(tree, to)) return [];
  const fragments = [new TreeFragment(0, to - 1, tree, 0, false, true)];
  for (let pos = to; pos < end; pos += period) {
    fragments.push(new TreeFragment(pos - 1, pos + period - 1, tree, from - pos, true, true));
  }
  return fragments;
}
