import { GFM, parser } from '@lezer/markdown';
import { scanHtmlTags } from '../foundation/htmlSyntax';
import { normalizeLinkDestination } from '../foundation/linkDestination';
import { markdownFrontmatterLineCount } from '../foundation/markdownFrontmatter';
import { plainInlineText } from '../foundation/plainInlineText';
import { collectWikiReferences, wikiImageMarkdownExtension } from '../foundation/wikiReference';

export interface DocumentReference {
  from: number;
  to: number;
  target: string;
  syntax: 'markdown' | 'html' | 'wiki';
  image: boolean;
}

const markdown = parser.configure([GFM, plainInlineText, wikiImageMarkdownExtension]);
const labelKey = (value: string) => value.toLowerCase().replace(/\s+/g, ' ').trim();

/** Keep offsets in the original Markdown. This runs only for an explicit check or export. */
export function documentReferences(text: string, { includeLiterals = true } = {}) {
  const references: DocumentReference[] = [];
  const literals: { from: number; to: number }[] = [];
  const anchors = new Set<string>();
  const footnotes = new Set<string>();
  const footnoteUses: { from: number; to: number; label: string }[] = [];
  const result = { references, literals, anchors, footnotes, footnoteUses };
  // All link, footnote, wiki and HTML sources require an opener. Writing
  // checks also need frontmatter, escapes and all forms of literal code.
  if (!text.includes('[') && !text.includes('<') && (!includeLiterals || !/[`~\\\t]|[ \r]{4}|---/.test(text))) {
    if (includeLiterals) literals.push({ from: 0, to: 0 });
    return result;
  }

  const lines = text.split('\n');
  const frontmatter = markdownFrontmatterLineCount(lines);
  const bodyStart = frontmatter ? Math.min(text.length, lines.slice(0, frontmatter).join('\n').length + 1) : 0;
  if (includeLiterals) literals.push({ from: 0, to: bodyStart });
  const body = text.slice(bodyStart);
  // Lezer consumes LF. Keep CRLF offsets intact, including blank lines that end HTML blocks.
  const tree = markdown.parse(body.replace(/\r(?=\n)/g, ' '));
  const used = new Map<string, boolean>();
  const definitions = new Map<string, DocumentReference>();
  const ignore = (from: number, to: number) => {
    if (includeLiterals) literals.push({ from: from + bodyStart, to: to + bodyStart });
  };
  let htmlLiteralDepth = 0, literalStart = 0;
  for (const wiki of collectWikiReferences(body, tree)) {
    const start = body.indexOf(wiki.target, wiki.from + (wiki.embed ? 3 : 2));
    if (start < 0 || start >= wiki.to) continue;
    references.push({ from: start + bodyStart, to: start + bodyStart + wiki.target.length,
      target: wiki.target, syntax: 'wiki', image: wiki.embed });
    ignore(wiki.from, wiki.to);
  }
  tree.iterate({ enter(node) {
    const { name, from, to } = node;
    if (/^(FencedCode|CodeBlock|InlineCode|CommentBlock|ProcessingInstruction|Autolink|Escape)$/.test(name)) {
      ignore(from, to); return false;
    }
    if (name === 'HTMLBlock' || name === 'HTMLTag') {
      ignore(from, to);
      const source = body.slice(from, to);
      for (const tag of scanHtmlTags(source)) {
        const literal = /^(?:code|kbd|pre|script|style|textarea)$/.test(tag.name);
        if (tag.closing) {
          if (literal && htmlLiteralDepth && --htmlLiteralDepth === 0) ignore(literalStart, from + tag.to);
          continue;
        }
        // The container can be a jump target even when its example content is ignored.
        const nested = htmlLiteralDepth > 0;
        if (literal && !tag.selfClosing && htmlLiteralDepth++ === 0) literalStart = from + tag.from;
        if (nested || tag.name === 'script' || tag.name === 'style') continue;
        const raw = source.slice(tag.from, tag.to);
        // Match every attribute, including quoted attributes containing a literal "src=".
        for (const attr of raw.matchAll(/\s([^\s/>=]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>]+))/g)) {
          const key = attr[1].toLowerCase(), value = attr[2] ?? attr[3] ?? attr[4];
          if (!value) continue;
          const target = value.replace(/&amp;/gi, '&');
          if (key === 'id' || key === 'name' && tag.name === 'a') { anchors.add(target); continue; }
          if (!(key === 'href' && tag.name === 'a' || key === 'poster' && tag.name === 'video'
            || key === 'src' && /^(?:img|audio|video|source|track)$/.test(tag.name))) continue;
          const start = bodyStart + from + tag.from + attr.index! + attr[0].length - value.length - (attr[4] ? 0 : 1);
          references.push({ from: start, to: start + value.length, syntax: 'html',
            target, image: tag.name === 'img' || key === 'poster' });
        }
      }
      return false;
    }
    if (htmlLiteralDepth) return false;
    if (name === 'LinkReference' || name === 'Link' || name === 'Image') {
      const source = body.slice(from, to);
      const label = node.node.getChild('LinkLabel');
      const destination = node.node.getChild('URL');
      if (name === 'LinkReference' && label && body.startsWith('[^', label.from)) {
        footnotes.add(labelKey(body.slice(label.from + 2, label.to - 1)));
        ignore(label.from, label.to); return false;
      }
      if (!destination) {
        const footnote = /^\[\^([^\]\n]+)\]$/.exec(source);
        if (footnote) {
          const key = labelKey(footnote[1]);
          if (body[to] === ':') footnotes.add(key);
          else footnoteUses.push({ from: bodyStart + from, to: bodyStart + to, label: key });
        } else {
          const key = labelKey(label && label.to > label.from + 2 ? body.slice(label.from + 1, label.to - 1)
            : source.replace(/^!?\[/, '').replace(/\](?:\[\])?$/, ''));
          used.set(key, name === 'Image' || !!used.get(key));
        }
        return;
      }
      const value = body.slice(destination.from, destination.to);
      const wrapped = value.startsWith('<') && value.endsWith('>');
      const ref: DocumentReference = {
        from: bodyStart + destination.from + Number(wrapped), to: bodyStart + destination.to - Number(wrapped),
        image: name === 'Image', syntax: 'markdown',
        target: normalizeLinkDestination(value.replace(/\\([()<># ])/g, '$1').replace(/&amp;/gi, '&'))
      };
      ignore(destination.from, destination.to);
      if (name === 'LinkReference' && label) {
        const key = labelKey(body.slice(label.from + 1, label.to - 1));
        if (!definitions.has(key)) definitions.set(key, ref);
      } else references.push(ref);
    }
  }});
  for (const [key, ref] of definitions) {
    if (used.has(key)) references.push({ ...ref, image: !!used.get(key) });
  }
  references.sort((a, b) => a.from - b.from);
  return result;
}

export function isLocalReference(target: string): boolean {
  return !!target && !/^(?:[?#]|[\\/]{2})/.test(target)
    && (!/^[a-z][a-z0-9+.-]*:/i.test(target) || /^(?:file:|[a-z]:[\\/])/i.test(target));
}
