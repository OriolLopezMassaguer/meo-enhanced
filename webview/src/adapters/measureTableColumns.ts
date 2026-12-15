import { createTableColumnWidthSamples } from '../../../src/foundation/tableColumnWidthSamples';

export function createTableColumnMeasurer(createSamples: typeof createTableColumnWidthSamples) {
  const MAX_SAMPLED_BODY_ROWS = 24;

  /** Read only after the table has been expanded to its natural layout. Native
   * column widths remain authoritative for spans, rich blocks and sparse data. */
  return function readTypicalTableColumnWidths(
    table: HTMLTableElement,
    preferredWidths: readonly number[],
    minimumColumnWidth: number
  ): readonly number[] {
    const headerRows = table.tHead?.rows.length ?? 0;
    const bodyRows = table.rows.length - headerRows - (table.tFoot?.rows.length ?? 0);
    if (bodyRows < 4 || !preferredWidths.some(width => width > minimumColumnWidth * 4)
      || table.querySelector('td[rowspan], th[rowspan], td[colspan], th[colspan]')) return preferredWidths;

    const range = table.ownerDocument.createRange();
    const rows = table.rows;
    const sampleCount = Math.min(bodyRows, MAX_SAMPLED_BODY_ROWS);
    const body = Array.from({ length: sampleCount }, (_, index) => (
      rows[headerRows + Math.round(index * (bodyRows - 1) / (sampleCount - 1))]
    ));
    const headings = [...Array.from(table.tHead?.rows ?? []), ...Array.from(table.tFoot?.rows ?? [])];
    const markdown = table.dataset.tableColumnWidth === 'true' || table.parentElement?.classList.contains('meo-table-scroll');
    const contentFor = (cell: HTMLTableCellElement) => cell.querySelector<HTMLElement>('.meo-md-html-table-cell-preview') ?? cell;

    const read = (cell: HTMLTableCellElement | undefined): number => {
      if (!cell) return NaN;
      const content = contentFor(cell);
      if (content.querySelector('img, svg:not(.meo-md-link-open-btn svg), math, video, canvas, iframe, table, input, blockquote, p, ul, ol, pre, div:not(.meo-md-html-table-cell-line)')) return NaN;
      if (!content.textContent?.trim()) return 0;
      const lines = content.querySelectorAll(':scope > .meo-md-html-table-cell-line');
      const measure = (line: Element) => {
        range.selectNodeContents(line);
        return range.getBoundingClientRect().width;
      };
      return lines.length ? Math.max(...Array.from(lines, measure)) : measure(content);
    };

    return preferredWidths.map((preferred, column) => {
      if (preferred <= minimumColumnWidth * 4) return preferred;
      const samples = createSamples();
      for (const row of body) {
        const width = read(row.cells[column]);
        if (!Number.isFinite(width)) return preferred;
        samples.add(width);
      }
      if (samples.count < 4) return preferred;
      const widestHeading = Math.max(0, ...headings.map(row => read(row.cells[column])));
      if (!Number.isFinite(widestHeading)) return preferred;
      const usualTextWidth = Math.max(samples.typical, widestHeading);
      if (samples.widest >= preferred * 0.8) {
        // The natural column also contains padding and borders.
        return Math.min(preferred, usualTextWidth + preferred - samples.widest);
      }
      if (!markdown || sampleCount === bodyRows || preferred <= usualTextWidth * 2) return preferred;
      // A bounded sample can miss the widest row. For Markdown, the browser's
      // full column measurement still records it separately from the usual width.
      const content = contentFor(body[0].cells[column]);
      const style = getComputedStyle(content);
      const padding = (Number.parseFloat(style.paddingInlineStart) || 0) + (Number.parseFloat(style.paddingInlineEnd) || 0);
      return Math.min(preferred, usualTextWidth + padding + 1);
    });
  };
}

export const readTypicalTableColumnWidths = createTableColumnMeasurer(createTableColumnWidthSamples);
