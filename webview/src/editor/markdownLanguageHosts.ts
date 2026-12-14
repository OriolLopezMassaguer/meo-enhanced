import { TreeBuffer, type Tree } from '@lezer/common';
import type { ChangeDesc } from '@codemirror/state';
import type { MarkdownLanguageViewport } from './markdownStructure';

const hostNames = new Set(['FencedCode', 'CodeBlock', 'HTMLBlock', 'HTMLTag', 'CommentBlock']);
const hostRanges = new WeakMap<Tree, readonly MarkdownLanguageViewport[]>();

/** Relative ranges belong to immutable branches and survive incremental reuse. */
export function markdownLanguageHostRanges(tree: Tree | TreeBuffer): readonly { from: number; to: number }[] {
  const cached = !(tree instanceof TreeBuffer) && hostRanges.get(tree);
  if (cached) return cached;
  const ranges: { from: number; to: number }[] = [];
  appendHosts(tree, 0, ranges);
  if (!(tree instanceof TreeBuffer)) hostRanges.set(tree, ranges);
  return ranges;
}

// Accumulate directly into the enclosing group. Only substantial branches
// need their own relative array for reuse across subsequent edits.
function appendHosts(tree: Tree | TreeBuffer, base: number, ranges: MarkdownLanguageViewport[]): void {
  if (tree instanceof TreeBuffer) {
    for (let index = 0; index < tree.buffer.length;) {
      if (hostNames.has(tree.set.types[tree.buffer[index]!]!.name)) {
        ranges.push({ from: base + tree.buffer[index + 1]!, to: base + tree.buffer[index + 2]! });
        index = tree.buffer[index + 3]!;
      } else index += 4;
    }
  } else if (hostNames.has(tree.type.name)) ranges.push({ from: base, to: base + tree.length });
  else for (let index = 0; index < tree.children.length; index++) {
    const child = tree.children[index]!, offset = base + tree.positions[index]!;
    if (child instanceof TreeBuffer || child.length < 8192) {
      appendHosts(child, offset, ranges);
      continue;
    }
    for (const range of markdownLanguageHostRanges(child)) {
      ranges.push({ from: range.from + offset, to: range.to + offset });
    }
  }
}

type LanguageHosts = Readonly<Float64Array> | readonly MarkdownLanguageViewport[];
function isPacked(hosts: LanguageHosts): hosts is Readonly<Float64Array> {
  return hosts instanceof Float64Array;
}

/** The outermost hosts are sorted and disjoint. Only a host straddling a
 * viewport edge can expand it. Touching an endpoint leaves that edge alone. */
export function expandMarkdownLanguageViewport(
  hosts: LanguageHosts,
  viewport: MarkdownLanguageViewport
): MarkdownLanguageViewport {
  const packed = isPacked(hosts);
  function edge(position: number, right: boolean): number {
    let low = 0, high = packed ? hosts.length / 2 : hosts.length;
    while (low < high) {
      const mid = (low + high) >>> 1;
      const from = packed ? hosts[mid * 2]! : hosts[mid]!.from;
      if (from >= position) { high = mid; continue; }
      const to = packed ? hosts[mid * 2 + 1]! : hosts[mid]!.to;
      if (to <= position) low = mid + 1;
      else return right ? to : from;
    }
    return position;
  }
  return { from: edge(viewport.from, false), to: edge(viewport.to, true) };
}

/** One small transferable index keeps global discovery off the editing thread. */
export function encodeMarkdownLanguageHosts(tree: Tree): Float64Array {
  const ranges = markdownLanguageHostRanges(tree);
  const packed = new Float64Array(ranges.length * 2);
  for (let index = 0; index < ranges.length; index++) {
    packed[index * 2] = ranges[index]!.from;
    packed[index * 2 + 1] = ranges[index]!.to;
  }
  return packed;
}

/** The worker's plain-paragraph projection excludes HTML in the changed
 * paragraph and proves unchanged syntax outside it, including every host. */
export function mapUnchangedLanguageHosts(previous: Float64Array, changes: ChangeDesc): Float64Array {
  const result = new Float64Array(previous.length);
  for (let i = 0; i < previous.length; i += 2) {
    result[i] = changes.mapPos(previous[i]!, 1);
    result[i + 1] = changes.mapPos(previous[i + 1]!, -1);
  }
  return result;
}

export function validateMarkdownLanguageHosts(value: unknown, length: number): asserts value is Float64Array {
  if (!(value instanceof Float64Array) || value.length % 2 !== 0 || value.length > length * 2) {
    throw new Error('Invalid Markdown language hosts');
  }
  let previousTo = 0;
  for (let index = 0; index < value.length; index += 2) {
    const from = value[index]!, to = value[index + 1]!;
    if (!Number.isSafeInteger(from) || !Number.isSafeInteger(to) || from < previousTo || to <= from || to > length) {
      throw new Error('Invalid Markdown language hosts');
    }
    previousTo = to;
  }
}
