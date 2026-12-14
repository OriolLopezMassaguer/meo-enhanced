/** A standalone inline destination needs no reference definitions further
 * down the document. The normal image renderer still resolves and validates it. */
export function isOpeningImageLine(line: string): boolean {
  return /^!\[[^\[\]\\<>\r\n]*\]\([^()\s\[\]\\<>]+\)$/.test(line);
}

// A top-level heading after a blank line gives the initial reading band a
// stable end. Exclude references and author styles that need the whole file.
// Both requests use the same Host renderer, sanitization and preset.
export function openingPreviewSection(text: string): string | undefined {
  if (text.length < 1_000_000 || text.startsWith('---\n') || /<style\b/i.test(text)) return;
  const lines = text.slice(0, 32_768).split('\n', 193);
  let fence = '', math = false;
  for (let i = 0; i < lines.length - 1; i++) {
    const line = lines[i]!;
    if (fence) {
      if (line.trim().startsWith(fence) && !line.trim().split(fence[0]!).join('')) fence = '';
      continue;
    }
    const mark = /^ {0,3}(`{3,}|~{3,})/.exec(line);
    if (mark) { fence = mark[1]!; continue; }
    if (/^\s*\$\$\s*$/.test(line)) { math = !math; continue; }
    if (math) continue;
    if (i >= 96 && lines[i - 1] === '' && /^#{1,6}\s/.test(line)) return lines.slice(0, i).join('\n');
    if (isOpeningImageLine(line)) continue;
    if (/<(?!a\s+id="[^"]+"><\/a>|\/a>)|!\[|\[\^|\[\[|\\\[|^<<<<<<<|\](?!\()/.test(line)) return;
  }
}
