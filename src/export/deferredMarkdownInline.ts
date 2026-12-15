import type MarkdownIt from 'markdown-it';
import { tableRowRanges } from './markdownTableBands';

type CoreState = Parameters<MarkdownIt['core']['process']>[0];
type CoreRule = (state: CoreState) => void;

// A rectangular pipe table ending at a blank line has no definitions, HTML
// context or continuation outside its rows. Keep only its bounds until the
// reader requests it. Ambiguous or large tables use the usual parser/bands.
function deferSmallTables(md: MarkdownIt, root: CoreState, blockRules: CoreRule[]) {
  md.block.ruler.before('table', 'meo-windowed-table', (state, first, end, silent) => {
    if (silent || state.tokens !== root.tokens || state.level || first + 2 >= end
      || state.src.charCodeAt(state.bMarks[first]!) !== 124) return false;
    const start = state.bMarks[first]!;
    const delimiter = state.src.slice(state.bMarks[first + 1], state.eMarks[first + 1]);
    if (delimiter.length > 2048 || !/^\|(?:[ \t]*:?-+:?[ \t]*\|)+$/.test(delimiter)) return false;
    const columns = delimiter.split('|').length - 2;
    if (columns > 64) return false;
    let line = first, characters = 0;
    for (; line < end && !state.isEmpty(line); line++) {
      if (line === first + 1) continue;
      if (line - first >= 128 || state.eMarks[line]! - start > 32_768) return false;
      const row = state.src.slice(state.bMarks[line], state.eMarks[line]);
      if (!row.startsWith('|') || !row.endsWith('|') || /[\\<]|!\[/.test(row)) return false;
      const cells = row.split('|');
      if (cells.length !== columns + 2) return false;
      for (let i = 1; i <= columns; i++) characters += cells[i]!.trim().length;
    }
    if (line < first + 3) return false;
    const node = state.push('meo_deferred_table', 'table', 0);
    node.map = [first, line];
    node.meta = { start, end: state.eMarks[line - 1], characters };
    state.line = line;
    return true;
  });
  return (node: CoreState['tokens'][number]) => {
    // Replay the same block and cell rules on the bounded source. References
    // belong to the full document, and source positions use its line numbers.
    const local = new md.core.State(root.src.slice(node.meta.start, node.meta.end), md, root.env);
    for (const rule of blockRules) rule(local);
    const offset = node.map![0];
    for (const token of local.tokens) if (token.map) {
      token.map[0] += offset;
      token.map[1] += offset;
    }
    return local.tokens;
  };
}

/** Keep the document's block/reference context, while preparing inline content
 * only for requested roots. Each root retains the original inline rule order.
 * Headings need global IDs; contextual HTML roots need early children so
 * containers spanning roots can be partitioned without changing semantics. */
export function prepareDeferredMarkdownInline(md: MarkdownIt, source: string, environment: object,
  anchors: { all: CoreRule; positions: CoreRule; headings: CoreRule }, generatedFootnoteTags: ReadonlySet<string>
) {
  const marker: CoreRule = () => {};
  md.core.ruler.before('inline', 'meo-windowed-inline-boundary', marker);
  const rules = md.core.ruler.getRules('');
  const boundary = rules.indexOf(marker);
  if (boundary < 0) throw new Error('Markdown inline preparation boundary missing');
  const state = new md.core.State(source, md, environment);
  const blockRules = rules.slice(0, boundary);
  const expand = source.length >= 64_000 ? deferSmallTables(md, state, blockRules) : undefined;
  for (const rule of blockRules) rule(state);
  const tokens = state.tokens;
  const inlineRules = rules.slice(boundary + 1).filter(rule => rule !== anchors.all);
  // Groups partition the token stream. Store each boundary once, without
  // an object per paragraph or an additional reverse index for every token.
  const boundaries = [0];
  let from = 0, depth = 0;
  for (let index = 0; index < tokens.length; index++) {
    depth += tokens[index]!.nesting;
    if (depth !== 0 && index + 1 !== tokens.length) continue;
    const table = tableRowRanges(tokens, from, index + 1);
    if (table) {
      boundaries.push(table.bodyOpen + 1);
      for (const row of table.rows) boundaries.push(row.to);
    }
    boundaries.push(index + 1);
    from = index + 1;
  }
  const ready = new Uint8Array(boundaries.length - 1);
  const prepare = (index: number) => {
    if (ready[index]) return;
    const start = boundaries[index]!, end = boundaries[index + 1]!;
    const local = new md.core.State(state.src, md, environment);
    const first = tokens[start]!;
    const table = expand && first.type === 'meo_deferred_table' ? expand(first) : undefined;
    local.tokens = table ? table.slice() : tokens.slice(start, end);
    for (const rule of inlineRules) rule(local);
    // Source attributes belong to rendered groups. Keep them after task/list
    // attributes, as in the eager renderer, without allocating them offscreen.
    anchors.positions(local);
    // These rules transform children/attributes, retaining the parsed roots.
    // A future root-rewriting plugin must join the global block phase instead.
    if (local.tokens.length !== (table?.length ?? end - start)
      || local.tokens.some((node, offset) => node !== (table ? table[offset] : tokens[start + offset]))) {
      throw new Error('Inline Markdown rules changed document roots');
    }
    if (table) first.meta.tokens = table;
    ready[index] = 1;
  };
  if (expand) md.renderer.rules.meo_deferred_table = (nodes, index, options, env, renderer) =>
    renderer.render(nodes[index]!.meta.tokens, options, env);
  const contextualHtml = (content: string) => {
    if (!content.includes('<')) return false;
    // Generated references are balanced within one inline source. The block
    // partitioner still requests these children when continuing an existing
    // HTML context. Leave all other HTML conservative.
    const independent = generatedFootnoteTags.size === 0 ? content : content.replace(
      /(<sup class="footnote-ref">)(<a href="[^"]*" id="fnref-\d+(?:-\d+)?">)\[?\d+\]?<\/a><\/sup>/g,
      (reference, sup: string, link: string) => generatedFootnoteTags.has(sup) && generatedFootnoteTags.has(link) ? '' : reference
    );
    return /<(?!br[ \t]*\/?>)/i.test(independent);
  };
  for (let index = 0; index < ready.length; index++) {
    for (let cursor = boundaries[index]!; cursor < boundaries[index + 1]!; cursor++) {
      const node = tokens[cursor]!;
      if (node.type === 'heading_open' || node.type === 'inline' && contextualHtml(node.content)) {
        prepare(index);
        break;
      }
    }
  }
  anchors.headings(state);
  return {
    tokens,
    prepareRange(start: number, end: number) {
      if (start >= end) return;
      // A requested band may start or finish inside a containing group.
      let low = 0, high = ready.length;
      while (low < high) {
        const middle = (low + high) >>> 1;
        if (boundaries[middle + 1]! <= start) low = middle + 1;
        else high = middle;
      }
      for (let index = low; index < ready.length && boundaries[index]! < end; index++) prepare(index);
    },
    prepareAll() { for (let index = 0; index < ready.length; index++) prepare(index); }
  };
}
