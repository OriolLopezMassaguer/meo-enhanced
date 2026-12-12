import { RangeSet, RangeSetBuilder, type ChangeDesc, type EditorState, type Range } from '@codemirror/state';
import { Decoration, type DecorationSet, type WidgetType } from '@codemirror/view';

/** For proven local changes with unchanged reference/definition identity and
 * unchanged structure outside the regenerated presentation block.
 * Return an immutable replacement, or the same widget when its positions stay
 * valid. Unknown widgets conservatively keep the authoritative rebuild path.
 */
export const mapLiveWidgetPositions = Symbol('mapLiveWidgetPositions');
export const liveWidgetPositionsIndependent = Symbol('liveWidgetPositionsIndependent');
/** Refresh only the mounted editing result, without certifying document syntax. */
export const refreshLiveWidgetPreview = Symbol('refreshLiveWidgetPreview');
export const liveWidgetEditingPreview = Symbol('liveWidgetEditingPreview');
interface LiveWidgetPositions {
  readonly [liveWidgetPositionsIndependent]?: true;
  [mapLiveWidgetPositions](changes: ChangeDesc, state: EditorState): WidgetType;
}

export function hasLiveWidgetEditingPreview(decorations: DecorationSet): boolean {
  if (decorations.size > maxProjectionDecorations && !mappableSets.has(decorations)) return false;
  const parts = projectionParts(decorations);
  if (!parts) return false;
  for (const cursor = parts.widgetPositions.iter(); cursor.value; cursor.next()) {
    if (cursor.value.spec.widget[liveWidgetEditingPreview]) return true;
  }
  return false;
}

export function refreshLiveWidgetPreviews(decorations: DecorationSet, state: EditorState): DecorationSet {
  if (decorations.size > maxProjectionDecorations && !mappableSets.has(decorations)) return decorations;
  const parts = projectionParts(decorations);
  if (!parts) return decorations;
  const replacements = new Map<Decoration, Decoration>();
  let first = Infinity, last = -Infinity;
  const add: Range<Decoration>[] = [];
  for (const cursor = parts.widgetPositions.iter(); cursor.value; cursor.next()) {
    const widget = cursor.value.spec.widget as WidgetType & {
      [liveWidgetEditingPreview]?: boolean;
      [refreshLiveWidgetPreview]?: (state: EditorState) => WidgetType;
    };
    if (!widget[liveWidgetEditingPreview]) continue;
    const next = widget[refreshLiveWidgetPreview]?.(state);
    if (!next || next === widget) continue;
    const spec = { ...cursor.value.spec, widget: next };
    replacements.set(cursor.value, cursor.from === cursor.to ? Decoration.widget(spec) : Decoration.replace(spec));
    first = Math.min(first, cursor.from); last = Math.max(last, cursor.to);
  }
  if (!replacements.size) return decorations;
  // Keep equal-position controls/marks and the accepted layer partition.
  for (const cursor = decorations.iter(first); cursor.value && cursor.from <= last; cursor.next()) {
    if (replacements.has(cursor.value)) add.push(replacements.get(cursor.value)!.range(cursor.from, cursor.to));
  }
  return updateLivePresentationRanges(decorations, { filterFrom: first, filterTo: last,
    filter: (_from, _to, value) => !replacements.has(value), add, sort: true });
}

// Ordinary marks can use RangeSet's structural mapping. Only widgets carry
// embedded source positions, so keep their projection separate from the much
// larger mark set. These caps bound both the initial partition and later edits.
const maxProjectionDecorations = 131_072;
const maxProjectionWidgets = 16_384;
type ProjectionParts = {
  stable: DecorationSet; // Pure marks, excluded from height comparison.
  points: DecorationSet; // Zero-width line decorations and controls.
  positioned: DecorationSet; // Nonempty replacements and block widgets.
  widgetPositions: DecorationSet; // Rebuildable index of embedded positions only.
};
const mappableSets = new WeakMap<DecorationSet, ProjectionParts | false>();

function supportsWidgetProjection(from: number, to: number, decoration: Decoration): boolean {
  const widget = decoration.spec.widget as (WidgetType & Partial<LiveWidgetPositions>) | undefined;
  return !widget || typeof widget[mapLiveWidgetPositions] === 'function' && (from !== to || 'side' in decoration.spec);
}

/** Keep pure marks out of CodeMirror's height-point comparison. Joining them
 * into one RangeSet propagates the point summary through all mark layers. */
export function liveWidgetPresentationLayers(decorations: DecorationSet): readonly DecorationSet[] {
  const parts = mappableSets.get(decorations);
  return parts ? [parts.positioned, parts.points, parts.stable] : [decorations];
}

function projectionParts(decorations: DecorationSet): ProjectionParts | false {
  const cached = mappableSets.get(decorations);
  if (cached !== undefined) return cached;
  const stable = new RangeSetBuilder<Decoration>(), points = new RangeSetBuilder<Decoration>(), positioned = new RangeSetBuilder<Decoration>();
  const widgetPositions = new RangeSetBuilder<Decoration>();
  let count = 0;
  for (const cursor = decorations.iter(); cursor.value; cursor.next()) {
    const widget = cursor.value.spec.widget as (WidgetType & Partial<LiveWidgetPositions>) | undefined;
    if (widget && ((!widget[liveWidgetPositionsIndependent] && ++count > maxProjectionWidgets)
      || !supportsWidgetProjection(cursor.from, cursor.to, cursor.value))) {
      mappableSets.set(decorations, false);
      return false;
    }
    // Line decorations and replacements without a widget are points too.
    // Pure mark layers must retain maxPoint=-1 for height comparison.
    (cursor.value.point ? cursor.from === cursor.to ? points : positioned : stable).add(cursor.from, cursor.to, cursor.value);
    if (widget && !widget[liveWidgetPositionsIndependent]) widgetPositions.add(cursor.from, cursor.to, cursor.value);
  }
  const result = { stable: stable.finish(), points: points.finish(), positioned: positioned.finish(), widgetPositions: widgetPositions.finish() };
  mappableSets.set(decorations, result);
  return result;
}

/** Accept the same partition that later input maps. Merely caching a separate
 * partition loses chunk identity on its first use and makes CodeMirror compare
 * every unchanged mark whenever one positioned widget has to move. */
export function prepareLiveWidgetPositions(decorations: DecorationSet, viewportBounded = false): DecorationSet {
  if (!viewportBounded && decorations.size > maxProjectionDecorations) return decorations;
  const parts = projectionParts(decorations);
  if (!parts) return decorations;
  const result = RangeSet.join([parts.stable, parts.points, parts.positioned]);
  mappableSets.set(result, parts);
  return result;
}

/** Keep the prepared partition when replacing a closed presentation block. */
export function replaceLivePresentationRanges(decorations: DecorationSet, from: number, to: number, add: Range<Decoration>[]): DecorationSet {
  return updateLivePresentationRanges(decorations, { filterFrom: from, filterTo: to,
    filter: (start, end) => start < from || end > to, add, sort: true });
}

/** Provisional filtering and additions must preserve the same height/mark
 * partition as closed replacements. Updating a joined set directly can hide
 * unchanged block points behind its mark layer's maxPoint summary. */
export function updateLivePresentationRanges(decorations: DecorationSet, update: Parameters<DecorationSet['update']>[0]): DecorationSet {
  const parts = mappableSets.get(decorations);
  if (!parts) return decorations.update(update);
  // Use the same accepted ordering as a complete Decoration.set before
  // partitioning. Equal-position marks and controls can otherwise change
  // nesting when a locally rebuilt block replaces the complete presentation.
  const accepted: Range<Decoration>[] = [];
  for (const cursor = Decoration.set(update.add ?? [], true).iter(); cursor.value; cursor.next()) {
    accepted.push(cursor.value.range(cursor.from, cursor.to));
  }
  // A scoped rebuild can introduce a control absent from the prepared set.
  // It must satisfy the same contract as a complete build before being cached.
  if (accepted.some(range => !supportsWidgetProjection(range.from, range.to, range.value))) {
    const result = decorations.update({ ...update, add: accepted, sort: true });
    mappableSets.set(result, false);
    return result;
  }
  const nextParts = {
    stable: parts.stable.update({ ...update, add: accepted.filter(range => !range.value.point), sort: true }),
    points: parts.points.update({ ...update, add: accepted.filter(range => range.value.point && range.from === range.to), sort: true }),
    positioned: parts.positioned.update({ ...update, add: accepted.filter(range => range.value.point && range.from !== range.to), sort: true }),
    widgetPositions: parts.widgetPositions.update({ ...update,
      add: accepted.filter(range => range.value.spec.widget && !range.value.spec.widget[liveWidgetPositionsIndependent]), sort: true })
  };
  const result = RangeSet.join([nextParts.stable, nextParts.points, nextParts.positioned]);
  mappableSets.set(result, nextParts);
  return result;
}

/** Map after proving unchanged structure outside the dirty blocks and unchanged
 * global references. Undefined requests the existing bounded-input fallback. */
export function mapStableLiveDecorations(decorations: DecorationSet, changes: ChangeDesc, state: EditorState): {
  decorations: DecorationSet;
  rebasedWidgets: boolean;
} | undefined {
  let hasLaterDecorations = false;
  changes.iterChangedRanges(from => { hasLaterDecorations ||= !!decorations.iter(from).value; });
  if (decorations.size > maxProjectionDecorations && !mappableSets.has(decorations)) return;
  const parts = projectionParts(decorations);
  if (!parts) return;
  const mappedWidgets = parts.widgetPositions.map(changes);
  const widgets = new RangeSetBuilder<Decoration>();
  const replacements = new Map<Decoration, Decoration>();
  const pointPositions = new Set<number>(), rangePositions = new Set<number>();
  let rebasedWidgets = false;
  for (const cursor = mappedWidgets.iter(); cursor.value; cursor.next()) {
    const value = cursor.value, widget = value.spec.widget as WidgetType & LiveWidgetPositions;
    const next = widget[mapLiveWidgetPositions](changes, state);
    if (next === widget) { widgets.add(cursor.from, cursor.to, value); continue; }
    const spec = { ...value.spec, widget: next };
    const replacement = cursor.from === cursor.to ? Decoration.widget(spec) : Decoration.replace(spec);
    replacements.set(value, replacement);
    (cursor.from === cursor.to ? pointPositions : rangePositions).add(cursor.from);
    widgets.add(cursor.from, cursor.to, replacement);
    rebasedWidgets = true;
  }
  // A header can own the last source row even when there are no decorations
  // at or after the edit. Its embedded positions must also agree before reuse.
  if (!hasLaterDecorations && !rebasedWidgets) return { decorations, rebasedWidgets: false };
  const mapPoints = (part: DecorationSet, positions: Set<number>): DecorationSet => {
    const mapped = part.map(changes);
    if (!positions.size) return mapped;
    // Replace complete same-position groups to preserve action/label ordering,
    // while keeping unchanged line-point chunks structurally shared.
    const add: Range<Decoration>[] = [];
    let first = Infinity, last = -Infinity;
    for (const position of positions) {
      first = Math.min(first, position); last = Math.max(last, position);
      for (const cursor = mapped.iter(position); cursor.value && cursor.from <= position; cursor.next()) {
        if (cursor.from === position) add.push((replacements.get(cursor.value) ?? cursor.value).range(cursor.from, cursor.to));
      }
    }
    return mapped.update({ filterFrom: first, filterTo: last, filter: from => !positions.has(from), add, sort: true });
  };
  const nextParts = { stable: parts.stable.map(changes), points: mapPoints(parts.points, pointPositions),
    positioned: mapPoints(parts.positioned, rangePositions), widgetPositions: rebasedWidgets ? widgets.finish() : mappedWidgets };
  // Rejoin even when widgets retain their identity. Mapping a joined set as
  // one layer loses the combined height-point summary when its first layer
  // contains only marks, which would hide widgets from height comparison.
  const result = RangeSet.join([nextParts.stable, nextParts.points, nextParts.positioned]);
  mappableSets.set(result, nextParts);
  return { decorations: result, rebasedWidgets };
}
