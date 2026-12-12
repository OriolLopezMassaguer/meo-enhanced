import MarkdownIt from 'markdown-it';
import { blankMarkdownFrontmatter } from '../foundation/markdownFrontmatter';
import { markdownHeadingCandidates } from './markdownHeadingCandidates';

let parser: MarkdownIt | undefined;

/** Use the Preview heading text and document-order anchor allocation for links and checks. */
export function currentMarkdownHeadings(text: string) {
  // ATX headings require '#', Setext underlines require '-' or '='.
  if (text.length > 2_000_000 || !text.includes('#') && !text.includes('-') && !text.includes('=')) return [];
  parser ??= new MarkdownIt({ html: true });
  const tokens = parser.parse(blankMarkdownFrontmatter(text), {});
  const headings = tokens.flatMap((token, index) => {
    if (token.type !== 'heading_open') return [];
    const inline = tokens[index + 1];
    const label = (inline.children ?? []).map(child => ['text', 'code_inline', 'image'].includes(child.type) ? child.content
      : ['softbreak', 'hardbreak'].includes(child.type) ? ' ' : '').join('').replace(/\s+/g, ' ').trim();
    return [{ text: label, source: inline.content, line: (token.map?.[0] ?? 0) + 1, level: Number(token.tag.slice(1)) }];
  });
  return markdownHeadingCandidates(headings).map((heading, index) => ({ ...heading, level: headings[index].level }));
}
