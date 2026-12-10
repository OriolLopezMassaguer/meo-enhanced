import { StateField, RangeSetBuilder, EditorState } from '@codemirror/state';
import { Decoration, EditorView } from '@codemirror/view';
import {
  findYamlMappingSeparator,
  isYamlFrontmatterValid,
  isYamlBlockScalarValue,
  yamlFrontmatterFieldOffsets,
  yamlIndentationWidth
} from '../../../src/shared/yamlFrontmatter';

const thematicBreakRe = /^[ \t]{0,3}(?:([-*_])(?:[ \t]*\1){2,})[ \t]*$/;
const frontmatterCache = new WeakMap<object, FrontmatterInfo | null>();
const frontmatterCandidateCache = new WeakMap<object, FrontmatterInfo | null>();

export interface FrontmatterInfo {
  openingFrom: number;
  openingTo: number;
  contentFrom: number;
  contentTo: number;
  closingFrom: number;
  closingTo: number;
  from: number;
  to: number;
}

interface LineInfo {
  from: number;
  to: number;
  text: string;
  number: number;
}

interface YamlFieldRange {
  line: LineInfo;
  keyFrom: number;
  keyTo: number;
  valueFrom: number | null;
  valueTo: number;
}

type YamlFrontmatterLayoutLine =
  | ({ kind: 'field' } & YamlFieldRange)
  | { kind: 'block-content'; line: LineInfo }
  | { kind: 'scalar-list'; line: LineInfo }
  | { kind: 'raw'; line: LineInfo };

function isYamlScalarListLine(lineText: string): boolean {
  const trimmed = lineText.trimStart();
  if (!trimmed.startsWith('-') || !/\s/.test(trimmed[1] ?? '')) {
    return false;
  }
  const value = trimmed.slice(1).trimStart();
  return value.length > 0
    && !value.startsWith('#')
    && findYamlMappingSeparator(value, 0) < 0;
}

function isFrontmatterDelimiterLine(lineText: string): boolean {
  return lineText.trim() === '---';
}

export function isThematicBreakLine(lineText: string): boolean {
  const first = lineText.trimStart()[0];
  if (first !== '-' && first !== '*' && first !== '_') {
    return false;
  }
  return thematicBreakRe.test(lineText);
}

export function isInsideFrontmatter(frontmatter: FrontmatterInfo | null, pos: number): boolean {
  return Boolean(frontmatter && pos >= frontmatter.from && pos < frontmatter.to);
}

export function isInsideFrontmatterContent(frontmatter: FrontmatterInfo | null, pos: number): boolean {
  return Boolean(frontmatter && pos >= frontmatter.contentFrom && pos < frontmatter.contentTo);
}

export function parseFrontmatter(state: EditorState): FrontmatterInfo | null {
  const { doc } = state;
  const cached = frontmatterCache.get(doc);
  if (cached !== undefined) {
    return cached;
  }

  const candidate = parseFrontmatterCandidate(state);
  const parsed = candidate && isYamlFrontmatterValid(doc.sliceString(candidate.contentFrom, candidate.contentTo))
    ? candidate
    : null;

  frontmatterCache.set(doc, parsed);
  return parsed;
}

export const sourceFrontmatterField = StateField.define<any>({
  create(state: EditorState) {
    try {
      return buildSourceFrontmatterDecorations(state);
    } catch {
      return Decoration.none;
    }
  },
  update(value: any, tr: any) {
    if (!tr.docChanged) {
      return value;
    }
    try {
      return buildSourceFrontmatterDecorations(tr.state);
    } catch {
      return value;
    }
  },
  provide: (field: any) => EditorView.decorations.from(field)
});

const sourceFrontmatterContentLineDeco = Decoration.line({ class: 'meo-md-frontmatter-line meo-md-frontmatter-content' });
const sourceFrontmatterDelimiterLineDeco = Decoration.line({ class: 'meo-md-frontmatter-delimiter-line' });
const sourceFrontmatterKeyDeco = Decoration.mark({ class: 'meo-md-frontmatter-key' });
const sourceFrontmatterPunctuationDeco = Decoration.mark({ class: 'meo-md-frontmatter-punctuation' });
const sourceFrontmatterValueDecos = {
  string: Decoration.mark({ class: 'meo-md-frontmatter-value is-string' }),
  number: Decoration.mark({ class: 'meo-md-frontmatter-value is-number' }),
  literal: Decoration.mark({ class: 'meo-md-frontmatter-value is-literal' }),
  link: Decoration.mark({ class: 'meo-md-frontmatter-value is-link' }),
  comment: Decoration.mark({ class: 'meo-md-frontmatter-value is-comment' })
} as const;

function sourceFrontmatterValueDeco(value: string): Decoration {
  const normalized = value.trim();
  if (normalized.startsWith('#')) return sourceFrontmatterValueDecos.comment;
  if (/^(?:true|false|null|~)$/i.test(normalized)) return sourceFrontmatterValueDecos.literal;
  if (/^[+-]?(?:\d+(?:\.\d+)?|\.\d+)(?:e[+-]?\d+)?$/i.test(normalized)) {
    return sourceFrontmatterValueDecos.number;
  }
  if (/^(?:https?:\/\/|mailto:|\[\[)/i.test(normalized)) return sourceFrontmatterValueDecos.link;
  return sourceFrontmatterValueDecos.string;
}

function frontmatterContentLineRange(state: EditorState, frontmatter: FrontmatterInfo | null): { startLineNo: number; endLineNo: number } | null {
  if (!frontmatter || frontmatter.contentTo <= frontmatter.contentFrom) {
    return null;
  }

  return {
    startLineNo: state.doc.lineAt(frontmatter.contentFrom).number,
    endLineNo: state.doc.lineAt(frontmatter.contentTo - 1).number
  };
}

export function forEachFrontmatterContentLine(state: EditorState, frontmatter: FrontmatterInfo | null, callback: (line: LineInfo) => void): void {
  const range = frontmatterContentLineRange(state, frontmatter);
  if (!range) {
    return;
  }

  for (let lineNo = range.startLineNo; lineNo <= range.endLineNo; lineNo += 1) {
    callback(state.doc.line(lineNo));
  }
}

export function forEachYamlFrontmatterLayoutLine(
  state: EditorState,
  frontmatter: FrontmatterInfo | null,
  callback: (entry: YamlFrontmatterLayoutLine) => void
): void {
  const range = frontmatterContentLineRange(state, frontmatter);
  if (!range) {
    return;
  }

  let blockScalarParentIndent: number | null = null;
  for (let lineNo = range.startLineNo; lineNo <= range.endLineNo; lineNo += 1) {
    const line = state.doc.line(lineNo);
    const indentation = yamlIndentationWidth(line.text);
    const isBlank = line.text.trim().length === 0;
    const isBlockScalarContent = blockScalarParentIndent !== null
      && (isBlank || indentation > blockScalarParentIndent);
    if (blockScalarParentIndent !== null && !isBlockScalarContent) {
      blockScalarParentIndent = null;
    }
    if (isBlockScalarContent) {
      callback({ kind: 'block-content', line });
      continue;
    }

    const offsets = yamlFrontmatterFieldOffsets(line.text);
    if (!offsets) {
      callback({ kind: isYamlScalarListLine(line.text) ? 'scalar-list' : 'raw', line });
      continue;
    }

    callback({
      kind: 'field',
      line,
      keyFrom: line.from + offsets.keyFromOffset,
      keyTo: line.from + offsets.keyToOffset,
      valueFrom: offsets.valueFromOffset === null ? null : line.from + offsets.valueFromOffset,
      valueTo: line.to
    });
    if (
      offsets.valueFromOffset !== null
      && isYamlBlockScalarValue(line.text.slice(offsets.valueFromOffset))
    ) {
      blockScalarParentIndent = indentation;
    }
  }
}

export function parseFrontmatterCandidate(state: EditorState): FrontmatterInfo | null {
  const { doc } = state;
  const cached = frontmatterCandidateCache.get(doc);
  if (cached !== undefined) return cached;

  let candidate: FrontmatterInfo | null = null;
  if (doc.lines >= 2) {
    const openingLine = doc.line(1);
    if (isFrontmatterDelimiterLine(openingLine.text)) {
      const openingOffset = openingLine.text.indexOf('---');
      for (let lineNo = 2; lineNo <= doc.lines; lineNo += 1) {
        const closingLine = doc.line(lineNo);
        if (!isFrontmatterDelimiterLine(closingLine.text)) continue;
        const closingOffset = closingLine.text.indexOf('---');
        candidate = {
          openingFrom: openingLine.from + openingOffset,
          openingTo: openingLine.from + openingOffset + 3,
          contentFrom: doc.line(2).from,
          contentTo: closingLine.from,
          closingFrom: closingLine.from + closingOffset,
          closingTo: closingLine.from + closingOffset + 3,
          from: openingLine.from,
          to: closingLine.from + closingOffset + 3
        };
        break;
      }
    }
  }
  frontmatterCandidateCache.set(doc, candidate);
  return candidate;
}

function buildSourceFrontmatterDecorations(state: EditorState): any {
  const builder = new RangeSetBuilder<any>();
  const frontmatter = parseFrontmatter(state);
  if (!frontmatter) {
    return builder.finish();
  }

  const openingLine = state.doc.lineAt(frontmatter.openingFrom);
  builder.add(openingLine.from, openingLine.from, sourceFrontmatterDelimiterLineDeco);

  forEachYamlFrontmatterLayoutLine(state, frontmatter, (entry) => {
    const { line } = entry;
    builder.add(line.from, line.from, sourceFrontmatterContentLineDeco);

    if (entry.kind !== 'field') {
      return;
    }

    const punctuationFrom = Math.max(entry.keyFrom, entry.keyTo - 1);
    if (entry.keyFrom < punctuationFrom) {
      builder.add(entry.keyFrom, punctuationFrom, sourceFrontmatterKeyDeco);
    }
    builder.add(punctuationFrom, entry.keyTo, sourceFrontmatterPunctuationDeco);

    if (entry.valueFrom !== null) {
      if (entry.valueFrom < line.to) {
        builder.add(
          entry.valueFrom,
          line.to,
          sourceFrontmatterValueDeco(state.doc.sliceString(entry.valueFrom, line.to))
        );
      }
    }
  });

  const closingLine = state.doc.lineAt(frontmatter.closingFrom);
  builder.add(closingLine.from, closingLine.from, sourceFrontmatterDelimiterLineDeco);

  return builder.finish();
}
