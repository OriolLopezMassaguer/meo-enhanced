import { planAutomaticTableWidths } from '../foundation/automaticTableWidths';
import { createTableColumnWidthSamples } from '../foundation/tableColumnWidthSamples';
import { createReadingTableLayout } from '../shared/readingTableLayout';
import { createTableColumnMeasurer } from '../../webview/src/adapters/measureTableColumns';

/** A standalone export runs without the extension or an external script file. */
export function buildExportTableLayoutScript(): string {
  return `(() => {
    const measure = (${createTableColumnMeasurer})(${createTableColumnWidthSamples});
    const fit = (${createReadingTableLayout})(${planAutomaticTableWidths}, measure);
    (${mountExportTableLayout})(fit);
  })();`;
}

function mountExportTableLayout(fit: ReturnType<typeof createReadingTableLayout>): void {
  const root = document.getElementById('meo-export-root');
  if (!root) return;

  const tables = Array.from(root.querySelectorAll<HTMLTableElement>('.meo-table-scroll > table, .meo-export-html-block table'))
    .filter(table => {
      // Widths authored in a raw HTML table take precedence over automatic sizing.
      if (table.parentElement?.classList.contains('meo-table-scroll')) return true;
      const setsWidth = (element: HTMLElement) => element.hasAttribute('width') || !!(
        element.style.width || element.style.minWidth || element.style.maxWidth || element.style.tableLayout
      );
      return !setsWidth(table) && !table.querySelector(':scope > colgroup')
        && !Array.from(table.rows).some(row => Array.from(row.cells).some(setsWidth));
    });
  if (!tables.length) return;

  const refresh = () => fit(tables);
  const host = window as Window & { __MEO_EXPORT_FIT_TABLES__?: () => void };
  host.__MEO_EXPORT_FIT_TABLES__ = refresh;
  if (document.documentElement.dataset.meoExportTarget !== 'html') return;

  let frame: number | undefined;
  const schedule = () => {
    if (frame !== undefined) return;
    frame = requestAnimationFrame(() => {
      frame = undefined;
      refresh();
    });
  };
  refresh();
  if (typeof ResizeObserver === 'function') {
    const owners = new Set(tables.flatMap(table => table.parentElement ? [table.parentElement] : []));
    const initialWidths = new Map<Element, number>([...owners].map(owner => [owner, owner.clientWidth]));
    const widths = new WeakMap<Element, number>();
    const observer = new ResizeObserver(entries => {
      let changed = false;
      for (const { target, contentRect } of entries) {
        const previous = widths.get(target);
        // Fitting is synchronous. The observer's first notification only
        // needs work if the container changed since that fit.
        if (previous === undefined ? target.clientWidth !== initialWidths.get(target) : previous !== contentRect.width) changed = true;
        widths.set(target, contentRect.width);
        initialWidths.delete(target);
      }
      if (changed) schedule();
    });
    for (const owner of owners) observer.observe(owner);
  } else window.addEventListener('resize', schedule);

  root.addEventListener('toggle', schedule, true);
  root.addEventListener('load', event => {
    if (event.target instanceof HTMLImageElement && event.target.closest('table')) schedule();
  }, true);
  document.fonts?.addEventListener('loadingdone', schedule);
}
