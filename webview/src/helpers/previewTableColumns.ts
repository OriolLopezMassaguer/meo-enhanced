import { previewSourceLineMapper, type PreviewSourceLineMapper } from './previewSourceIdentity';
import type { TableColumnWidthMeasurements } from '../../../src/foundation/tableColumnWidthSamples';

/** Column geometry belongs to the accepted source table, across row windows
 * and content edits. Typing grows/wraps cells without resizing untouched columns. */
export function createPreviewTableColumnPreferences() {
  let accepted = new Map<number, TableColumnWidthMeasurements>();
  return {
    revise(before: string | null, after: string, sourceMap?: PreviewSourceLineMapper) {
      if (before === null) { accepted.clear(); return; }
      if (!accepted.size || before === after) return;
      const map = sourceMap ?? previewSourceLineMapper(before, after), next = new Map<number, TableColumnWidthMeasurements>();
      for (const [line, units] of accepted) {
        const mapped = map(line);
        if (mapped !== undefined) next.set(mapped, units);
      }
      accepted = next;
    },
    read(table: HTMLTableElement, count: number): TableColumnWidthMeasurements | null {
      const readWidths = (value: string | undefined) => {
        const widths = value?.split(',').map(Number);
        return widths?.length === count && widths.every(width => Number.isFinite(width) && width >= 0) ? widths : null;
      };
      const widths = readWidths(table.dataset.meoPreviewTableWidths);
      const origin = Number(table.dataset.meoPreviewTableOrigin);
      if (!Number.isSafeInteger(origin) || origin < 1 || !widths) return null;
      const previous = accepted.get(origin);
      if (previous?.widths.length === count) return previous;
      const measurement = { widths, typical: readWidths(table.dataset.meoPreviewTableTypicalWidths) ?? widths };
      accepted.set(origin, measurement);
      return measurement;
    }
  };
}
