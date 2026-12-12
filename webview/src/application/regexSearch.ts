export interface SearchSnapshot {
  readonly key: unknown;
  readonly selection: unknown;
  readonly length: number;
  read(): string;
}

export interface RegexMatch {
  start: number;
  end: number;
  captures: (string | undefined)[];
  groups?: Record<string, string | undefined>;
  insert?: string;
}

export type RegexResult = { matches: RegexMatch[] } | { error: 'invalid' | 'limit' | 'timeout' | 'unavailable' };
export type PreparedRegex = { key: unknown; matches: RegexMatch[] };

// Serialized into a disposable worker. Do not close over imports or run a user
// pattern on the editor thread. matchAll advances empty matches by code point.
export function collectRegexMatches(request: { text: string; query: string; caseSensitive: boolean }): RegexResult {
  try {
    const expression = new RegExp(request.query, request.caseSensitive ? 'gmu' : 'gimu');
    const matches: RegexMatch[] = [];
    let remainingChars = 4_000_000, remainingGroups = 160_000;
    for (const entry of request.text.matchAll(expression)) {
      remainingGroups -= entry.length;
      for (const capture of entry) remainingChars -= capture?.length ?? 0;
      if (entry.groups) {
        for (const name of Object.keys(entry.groups)) remainingChars -= name.length;
      }
      if (matches.length >= 20_000 || remainingChars < 0 || remainingGroups < 0) return { error: 'limit' };
      matches.push({ start: entry.index!, end: entry.index! + entry[0].length, captures: Array.from(entry), groups: entry.groups });
    }
    return { matches };
  } catch {
    return { error: 'invalid' };
  }
}

// Expand only the bounded capture references. Document prefixes and suffixes
// are deliberately literal, so a short template cannot multiply a whole file.
export function prepareRegexReplacements(index: PreparedRegex, template: string): PreparedRegex | null {
  const matches: RegexMatch[] = [];
  let remaining = 4_000_000;
  if (template.length > 16_384 || template.length * index.matches.length > 8_000_000) return null;
  for (const match of index.matches) {
    const { captures, groups } = match;
    let cursor = 0, insert = '';
    for (const token of template.matchAll(/\$(\$|&|\d{1,2}|<[^>$<]*>)/g)) {
      const key = token[1]!;
      let value = token[0];
      if (key === '$') value = '$';
      else if (key === '&') value = captures[0]!;
      else if (key.startsWith('<') && groups) {
        const name = key.slice(1, -1);
        value = Object.hasOwn(groups, name) ? groups[name] ?? '' : '';
      } else if (+key > 0 && +key < captures.length) value = captures[+key] ?? '';
      else if (key.length === 2 && +key[0]! > 0 && +key[0]! < captures.length) {
        value = (captures[+key[0]!] ?? '') + key[1]!;
      }
      remaining -= token.index! - cursor + value.length;
      if (remaining < 0) return null;
      insert += template.slice(cursor, token.index) + value;
      cursor = token.index! + token[0].length;
    }
    remaining -= template.length - cursor;
    if (remaining < 0) return null;
    matches.push({ ...match, insert: insert + template.slice(cursor) });
  }
  return { key: index.key, matches };
}
