export type AutomaticTableWidthPlan = {
  readonly widths: readonly number[];
  readonly totalWidth: number;
  readonly overflows: false;
};

/**
 * Fits rendered column widths (including padding/borders) to the desired table width.
 * Each sizing stage only adds width, so more room never narrows a column.
 */
export function planAutomaticTableWidths(
  preferredWidths: readonly number[],
  availableWidth: number,
  minimumColumnWidth = 90,
  typicalWidths: readonly number[] = preferredWidths
): AutomaticTableWidthPlan {
  /** Fill columns at constant rates until they hit their own width targets. */
  function allocateReadableWidths(
    targets: readonly number[],
    available: number,
    compactWidth: number,
    hasOutlier: boolean
  ): number[] {
    if (targets.reduce((sum, width) => sum + width, 0) <= available) return [...targets];
    // Compact values get enough weight to fit early. The common share protects
    // all other columns without erasing their differences in a very narrow pane.
    const compactWeight = compactWidth * (1 + 1 / Math.max(2, targets.length - 1));
    const demands = targets.map(width => Math.max(width, compactWeight));
    // In a small table, a middle column often needs enough room for a heading
    // or a list. A dense table must reserve more of the budget for content.
    const sharedFraction = 0.2 + 0.6 / Math.max(1, targets.length - 2) ** 2;
    const equalFraction = hasOutlier ? Math.min(0.35, sharedFraction) : sharedFraction;
    const commonShare = demands.reduce((sum, demand) => sum + demand, 0) / demands.length * equalFraction;
    const rates = demands.map(demand => commonShare + demand * (1 - equalFraction));
    const stops = targets.map((target, column) => ({ column, time: target / rates[column] }))
      .sort((left, right) => left.time - right.time);
    let remaining = available;
    let activeRate = rates.reduce((sum, rate) => sum + rate, 0);
    for (const { column, time } of stops) {
      if (remaining / activeRate <= time) break;
      remaining -= targets[column];
      activeRate -= rates[column];
    }
    const time = remaining / activeRate;
    return targets.map((target, column) => Math.min(target, time * rates[column]));
  }

  if (!preferredWidths.length) return { widths: [], totalWidth: 0, overflows: false };
  const available = Math.max(0, availableWidth);
  const minimum = Math.max(1, minimumColumnWidth);
  const preferred = preferredWidths.map(width => Math.max(1, Number.isFinite(width) ? width : minimum));
  const typical = preferred.map((width, index) => Math.min(width, Math.max(1,
    Number.isFinite(typicalWidths[index]) ? typicalWidths[index] : width)));
  const readableLimit = minimum * 4;
  const readableTargets = preferred.map((width, index) => {
    const ordinaryWidth = Math.min(typical[index], readableLimit);
    // An isolated long value can use some space to wrap even before every
    // ordinary cell fits. Bound its influence on the other columns.
    return ordinaryWidth + (Math.min(width, readableLimit) - ordinaryWidth) * 0.27;
  });
  const hasOutlier = typical.some((width, index) => preferred[index] - width > 1);
  const widths = allocateReadableWidths(readableTargets, available, minimum, hasOutlier);
  let remaining = available - widths.reduce((sum, width) => sum + width, 0);
  const growToward = (targets: readonly number[]) => {
    if (remaining <= 0) return;
    const demands = targets.map((target, index) => Math.max(0, target - widths[index]));
    const total = demands.reduce((sum, demand) => sum + demand, 0);
    if (total <= 0) return;
    const budget = Math.min(remaining, total);
    for (let index = 0; index < widths.length; index++) widths[index] += budget * demands[index] / total;
    remaining -= budget;
  };

  growToward(typical);
  growToward(preferred);
  if (remaining > 0) {
    const extra = remaining / widths.length;
    for (let index = 0; index < widths.length; index++) widths[index] += extra;
  }
  return { widths, totalWidth: available, overflows: false };
}
