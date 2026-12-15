type SourceRange = { readonly from: number; readonly to: number };

function cumulativeEnds(ordered: readonly SourceRange[]): number[] {
  const maximumEnds: number[] = [];
  let maximumEnd = -Infinity;
  for (const range of ordered) {
    maximumEnd = Math.max(maximumEnd, range.to);
    maximumEnds.push(maximumEnd);
  }
  return maximumEnds;
}

/** Source-ordered immutable ranges. A point query includes both boundaries
 * and any earlier container that still covers that point. */
export function indexOrderedSourceRanges<T extends SourceRange>(ranges: readonly T[]) {
  const ends = cumulativeEnds(ranges);
  return { ranges, between(from: number, to: number): T[] {
    let low = 0, high = ranges.length;
    while (low < high) {
      const middle = (low + high) >>> 1;
      if (ends[middle]! < from) low = middle + 1;
      else high = middle;
    }
    const matches: T[] = [];
    for (; low < ranges.length && ranges[low]!.from <= to; low++) {
      const range = ranges[low]!;
      if (range.to >= from) matches.push(range);
    }
    return matches;
  } };
}

/** Reuses one ordered index for repeated containment/overlap checks, including nested ranges. */
export function indexSourceRanges(ranges: readonly SourceRange[], mode: 'contains' | 'overlaps' = 'contains'): (from: number, to: number) => boolean {
  const overlap = mode === 'overlaps';
  const ordered = [...ranges].sort((left, right) => left.from - right.from);
  const maximumEnds = cumulativeEnds(ordered);
  return (from, to) => {
    let low = 0;
    let high = ordered.length;
    while (low < high) {
      const middle = (low + high) >>> 1;
      if (overlap ? ordered[middle]!.from < to : ordered[middle]!.from <= from) low = middle + 1;
      else high = middle;
    }
    return low > 0 && (overlap ? maximumEnds[low - 1]! > from : maximumEnds[low - 1]! >= to);
  };
}
