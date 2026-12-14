/** Default flowcharts use the pinned DOM renderer and off-thread ELK layout.
 * Directives may select a different engine and must keep the normal lazy path. */
export function isDefaultFlowchart(source: string): boolean {
  return source.length <= 32_768 && /^\s*(?:flowchart|graph)\b/i.test(source) && !/%%\{/.test(source);
}

/** A bounded resource hint only. Never forward or render diagram source here. */
export function hasOpeningFlowchart(text: string, nearTop = false): boolean {
  const opening = /^ {0,3}(`{3,}|~{3,})[ \t]*mermaid[ \t]*\r?\n([\s\S]*?)^ {0,3}\1[ \t]*\r?$/im.exec(text.slice(0, 2048));
  if (!opening || !isDefaultFlowchart(opening[2]!)) return false;
  if (!nearTop || opening.index === 0) return true;
  // A small title or table can precede a visible diagram. Never start a
  // worker for an example inside another fence, HTML or a distant section.
  if (opening.index > 384) return false;
  const prefix = text.slice(0, opening.index).split(/\r?\n/);
  return prefix.length <= 9 && prefix.every(line => /^(?:\s*|#{1,6}[ \t]+[^<]*|\|[^<]*\|[ \t]*)$/.test(line));
}
