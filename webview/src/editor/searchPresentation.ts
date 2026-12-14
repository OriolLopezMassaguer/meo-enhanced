import { EditorState, Prec, RangeSetBuilder, StateEffect, StateField, Transaction, type ChangeDesc, type Extension } from '@codemirror/state';
import { Decoration, EditorView, ViewPlugin, WidgetType, type ViewUpdate } from '@codemirror/view';
import { readDocumentTextProjection } from '../application/documentTextProjection';
import { createTextSearch } from '../application/searchCaseFolding';
import { isLiveInputDerivedWorkRefresh, shouldDeferLiveInputDerivedWork } from './liveInputDerivedWork';

import type { PreparedRegex } from '../application/regexSearch';

export type SearchOptions = {
  regex?: PreparedRegex;
  wholeWord?: boolean;
  caseSensitive?: boolean;
};

type SearchQueryState = {
  regex: boolean;
  text: string;
  wholeWord: boolean;
  caseSensitive: boolean;
};

export type SearchMatchRange = {
  insert?: string;
  start: number;
  end: number;
};

const setSearchQueryEffect = StateEffect.define<SearchQueryState>();
type SearchMatchCalculation = { readonly query: SearchQueryState; readonly matches: SearchMatchRange[] };
// A command that has already calculated post-edit matches can hand that exact
// result to the decoration field. This prevents Source replacement from
// materializing and scanning the full post-edit document a second time.
const setSearchMatchesEffect = StateEffect.define<SearchMatchCalculation>();
const searchMatchStyle = 'color: var(--meo-semantic-searchMatchForeground) !important; -webkit-text-fill-color: var(--meo-semantic-searchMatchForeground) !important;';
const activeSearchMatchStyle = 'color: var(--meo-semantic-searchMatchActiveForeground) !important; -webkit-text-fill-color: var(--meo-semantic-searchMatchActiveForeground) !important;';
const searchMatchMark = Decoration.mark({ class: 'meo-search-match', attributes: { style: searchMatchStyle } });
const activeSearchMatchMark = Decoration.mark({ class: 'meo-search-match meo-search-match-active', attributes: { style: activeSearchMatchStyle } });

const setSearchAnchorEffect = StateEffect.define<SearchMatchRange | null>();
const searchAnchorField = StateField.define<SearchMatchRange | null>({
  create: () => null,
  update(value, tr) {
    for (const effect of tr.effects) if (effect.is(setSearchAnchorEffect)) return effect.value;
    if (tr.docChanged || tr.selection || tr.effects.some(effect => effect.is(setSearchQueryEffect))) return null;
    return value;
  }
});

class EmptyMatch extends WidgetType {
  constructor(readonly active: boolean) { super(); }
  eq(other: EmptyMatch) { return other.active === this.active; }
  toDOM() {
    const mark = document.createElement('span');
    mark.className = 'meo-search-empty' + (this.active ? ' is-active' : '');
    return mark;
  }
}

// Literal and accepted regex results are both ordered by source offset.
function firstMatchStartingAtOrAfter(matches: readonly SearchMatchRange[], position: number): number {
  let low = 0, high = matches.length;
  while (low < high) {
    const middle = (low + high) >>> 1;
    if (matches[middle]!.start < position) low = middle + 1;
    else high = middle;
  }
  return low;
}

function firstMatchEndingAfter(matches: readonly SearchMatchRange[], position: number): number {
  let low = 0, high = matches.length;
  while (low < high) {
    const middle = (low + high) >>> 1;
    const match = matches[middle]!;
    if (match.end < position || (match.end === position && match.start !== position)) low = middle + 1;
    else high = middle;
  }
  return low;
}

const buildSearchDecorations = (view: EditorView) => {
  const { state } = view;
  const matches = state.field(searchMatchField);
  if (!matches.length) {
    return Decoration.none;
  }

  const builder = new RangeSetBuilder<Decoration>();
  const selection = state.selection.main;
  const active = state.field(searchAnchorField);
  const selectionFrom = active?.start ?? Math.min(selection.from, selection.to);
  const selectionTo = active?.end ?? Math.max(selection.from, selection.to);
  let index = 0;
  for (const { from, to } of view.visibleRanges) {
    index = Math.max(index, firstMatchEndingAfter(matches, from));
    for (; index < matches.length && matches[index]!.start <= to; index++) {
      const { start, end } = matches[index]!;
      const selected = start === selectionFrom && end === selectionTo;
      if (start === end) builder.add(start, end, Decoration.widget({ widget: new EmptyMatch(selected), side: -1 }));
      else builder.add(start, end, selected ? activeSearchMatchMark : searchMatchMark);
    }
  }
  return builder.finish();
};

const searchQueryField = StateField.define({
  create() {
    return createSearchQueryState('');
  },
  update(value, tr) {
    for (const effect of tr.effects) {
      if (effect.is(setSearchQueryEffect)) {
        return effect.value;
      }
    }
    return value;
  }
});

/** Literal hits are nonempty and disjoint. Walk their endpoints and the
 * individual changes together: mapPos restarts at the first change per call. */
function mapPendingMatches(matches: SearchMatchRange[], changes: ChangeDesc): SearchMatchRange[] {
  const last = matches.at(-1);
  if (!last || !changes.touchesRange(0, last.end - 1)) return matches;
  const mapped: SearchMatchRange[] = [];
  let index = 0, shift = 0, start: number | undefined;
  const advance = (from: number, to: number, nextFrom: number, nextTo: number) => {
    while (index < matches.length) {
      const hit = matches[index]!;
      // A start at an insertion moves past it (+1). At the left edge of a
      // replacement it stays there. Interior starts move to the right edge.
      if (start === undefined) {
        if (hit.start >= to) break;
        start = hit.start <= from ? hit.start + shift : nextTo;
      }
      // Ends associate left (-1), including at a pure insertion. An end
      // exactly at a replacement's right edge belongs to the following gap.
      if (hit.end >= to && hit.end > from) break;
      const end = hit.end <= from ? hit.end + shift : nextFrom;
      if (end > start) mapped.push(start === hit.start && end === hit.end ? hit : { start, end });
      start = undefined;
      index++;
    }
    shift = nextTo - to;
  };
  changes.iterChangedRanges(advance, true);
  advance(changes.length, changes.length, changes.newLength, changes.newLength);
  return mapped;
}

const searchMatchField = StateField.define<SearchMatchRange[]>({
  create: () => [],
  update(value, tr: Transaction) {
    let changedQuery: SearchQueryState | null = null;
    let calculated: SearchMatchCalculation | null = null;
    for (const effect of tr.effects) {
      if (effect.is(setSearchQueryEffect)) {
        changedQuery = effect.value;
      }
      if (effect.is(setSearchMatchesEffect)) calculated = effect.value;
    }

    if (!changedQuery && !calculated && !tr.startState.field(searchQueryField).text && !value.length) return value;

    // Regex results belong to exactly one accepted document. Never map stale
    // capture groups across edits or fall back to a literal scan on refresh.
    if ((changedQuery ?? tr.startState.field(searchQueryField)).regex) {
      if (changedQuery) return calculated?.matches ?? [];
      return tr.docChanged ? [] : value;
    }

    // A new Find query must read the accepted document even if typing has not
    // flushed its decorations yet. Other input consumers retain their schedule.
    if (!changedQuery && !calculated && shouldDeferLiveInputDerivedWork(tr)) {
      return tr.docChanged ? mapPendingMatches(value, tr.changes) : value;
    }

    if (tr.docChanged || changedQuery || isLiveInputDerivedWorkRefresh(tr)) {
      const searchQuery = changedQuery ?? tr.state.field(searchQueryField);
      const supplied = calculated
        && calculated.query.text === searchQuery.text
        && calculated.query.wholeWord === searchQuery.wholeWord
        && calculated.query.caseSensitive === searchQuery.caseSensitive
        ? calculated.matches : null;
      return supplied ?? (searchQuery.text
        ? findSearchMatchRanges(readDocumentTextProjection(tr.state.doc), searchQuery.text, { wholeWord: searchQuery.wholeWord, caseSensitive: searchQuery.caseSensitive })
        : []);
    }

    return value;
  }
});

// The match field owns exact document-wide ranges. The view only needs marks
// intersecting the visible text, including after a scroll with no state change.
const searchHighlights = ViewPlugin.fromClass(class {
  decorations;

  constructor(view: EditorView) {
    this.decorations = buildSearchDecorations(view);
  }

  update(update: ViewUpdate) {
    if (update.viewportChanged || update.selectionSet
      || update.startState.field(searchMatchField) !== update.state.field(searchMatchField)
      || update.startState.field(searchAnchorField) !== update.state.field(searchAnchorField)) {
      this.decorations = buildSearchDecorations(update.view);
    }
  }
}, { decorations: value => value.decorations });

function createSearchQueryState(query: string | null | undefined, options: SearchOptions = {}): SearchQueryState {
  return {
    text: query ?? '',
    regex: Boolean(options.regex),
    wholeWord: options.wholeWord === true,
    caseSensitive: options.caseSensitive === true
  };
}

function isWordBoundaryCharacter(value: string): boolean {
  return /[0-9A-Za-z_]/.test(value);
}

function isWholeWordRange(text: string, start: number, end: number): boolean {
  const previous = start > 0 ? text.slice(start - 1, start) : '';
  const next = end < text.length ? text.slice(end, end + 1) : '';
  return !isWordBoundaryCharacter(previous) && !isWordBoundaryCharacter(next);
}

function findSearchMatchRanges(text: string, query: string, options: SearchOptions = {}): SearchMatchRange[] {
  if (!query) {
    return [];
  }

  const nextMatch = createTextSearch(query, options.caseSensitive)(text);
  const matches: SearchMatchRange[] = [];
  for (let match = nextMatch(); match; match = nextMatch()) {
    if (!options.wholeWord || isWholeWordRange(text, match.start, match.end)) matches.push(match);
  }
  return matches;
}

function findSelectedSearchMatchIndex(matches: SearchMatchRange[], from: number, to: number): number {
  const index = firstMatchEndingAfter(matches, from);
  const match = matches[index];
  return match?.start === from && match.end === to ? index : -1;
}

/** Search projections stay in CodeMirror state; callers do not own its fields. */
export const editorSearch = {
  extension: [searchQueryField, searchAnchorField] as Extension,
  highlightExtension: Prec.high([searchMatchField, searchHighlights]),
  query: (state: EditorState) => state.field(searchQueryField),
  anchor: (state: EditorState) => state.field(searchAnchorField),
  matches: (state: EditorState) => state.field(searchMatchField),
  queryChanged: (transaction: Transaction) => transaction.effects.some(effect => effect.is(setSearchQueryEffect)),
  anchorChanged: (transaction: Transaction) => transaction.effects.some(effect => effect.is(setSearchAnchorEffect)),
  queryEffect: (query: SearchQueryState) => setSearchQueryEffect.of(query),
  anchorEffect: (match: SearchMatchRange | null) => setSearchAnchorEffect.of(match),
  calculatedMatchesEffect: (query: SearchQueryState, matches: SearchMatchRange[]) => setSearchMatchesEffect.of({ query, matches }),
  normalizeQuery: createSearchQueryState,
  findMatches: findSearchMatchRanges,
  firstMatchStartingAtOrAfter,
  selectedMatchIndex: findSelectedSearchMatchIndex
};
