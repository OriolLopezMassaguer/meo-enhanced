import { planAutomaticTableWidths, type AutomaticTableWidthPlan } from '../../../src/foundation/automaticTableWidths';
import { observeReadingViewport } from '../editor/readingViewportObserver';
import { createPreviewTableColumnPreferences } from './previewTableColumns';
import { readTypicalTableColumnWidths } from '../editor/tableColumnMeasurements';
import { createReadingTableLayout } from '../../../src/shared/readingTableLayout';

export type PreviewTableWidthPlan = AutomaticTableWidthPlan;
export const planPreviewTableWidths = planAutomaticTableWidths;

export type PreviewTableLayoutController = {
  refresh(): void;
  refreshFor(elements: Iterable<Element>): void;
  dispose(): void;
};

const layoutTables = createReadingTableLayout(planAutomaticTableWidths, readTypicalTableColumnWidths);

/** Mount after attachment and dispose with the reading document or rendered HTML widget. */
export function createPreviewTableLayoutController(
  frameDocument: Document,
  root: Document | HTMLElement = frameDocument,
  preferences = createPreviewTableColumnPreferences()
): PreviewTableLayoutController {
  let disposed = false;
  let frame: number | null = null;
  const observedWidths = new WeakMap<Element, number>();
  const tables = () => Array.from(root.querySelectorAll<HTMLTableElement>(
    '.meo-table-scroll > table, .meo-export-html-block table, .meo-md-html-content table'
  ));
  const frameWindow = frameDocument.defaultView;
  const deferOffscreen = root === frameDocument
    && frameDocument.documentElement.dataset.meoPreviewLargeDocument === 'true'
    // A logical document window already bounds these tables. Fit the mounted
    // band before paint instead of replacing its widths in a later callback.
    && frameDocument.documentElement.dataset.meoPreviewWindowed !== 'true'
    && !!frameWindow?.IntersectionObserver;
  const nearbyTables = new Set<HTMLTableElement>();
  const refresh = () => {
    if (disposed) return;
    const currentTables = deferOffscreen ? [...nearbyTables].filter(table => table.isConnected) : tables();
    layoutTables(currentTables, preferences.read);
  };
  const scheduleRefresh = () => {
    if (disposed || frame !== null) return;
    frame = frameDocument.defaultView?.requestAnimationFrame(() => {
      frame = null;
      refresh();
    }) ?? null;
  };
  const FrameResizeObserver = frameDocument.defaultView
    ? (frameDocument.defaultView as unknown as Pick<typeof globalThis, 'ResizeObserver'>).ResizeObserver
    : null;
  const observer = FrameResizeObserver ? new FrameResizeObserver((entries) => {
    const widthChanged = entries.some((entry) => {
      const previous = observedWidths.get(entry.target);
      const width = entry.contentRect.width;
      observedWidths.set(entry.target, width);
      return previous === undefined || Math.abs(previous - width) > 0.5;
    });
    if (widthChanged) scheduleRefresh();
  }) : null;
  const widthOwner = (table: HTMLTableElement) => table.parentElement;
  const observeWidth = (table: HTMLTableElement, visible: boolean) => {
    const wrapper = widthOwner(table);
    if (wrapper) {
      if (visible) {
        observedWidths.set(wrapper, wrapper.clientWidth);
        observer?.observe(wrapper);
      } else if (![...nearbyTables].some(nearby => widthOwner(nearby) === wrapper)) observer?.unobserve(wrapper);
    }
  };
  // Intrinsic column measurement forces layout. Limit it to tables approaching
  // the viewport; revisiting a table still reuses its measured font/content key.
  const visibilityObserver = deferOffscreen ? observeReadingViewport(frameDocument, entries => {
    if (disposed) return;
    for (const entry of entries) {
      const table = entry.target as HTMLTableElement;
      if (entry.isIntersecting) nearbyTables.add(table);
      else nearbyTables.delete(table);
      observeWidth(table, entry.isIntersecting);
    }
    scheduleRefresh();
  }) : null;
  const trackedTables = new Set<HTMLTableElement>();
  const synchronizeTables = () => {
    const current = new Set(tables());
    for (const table of trackedTables) if (!current.has(table)) {
      trackedTables.delete(table); nearbyTables.delete(table);
      visibilityObserver?.unobserve(table); observeWidth(table, false);
    }
    for (const table of current) if (!trackedTables.has(table)) {
      trackedTables.add(table);
      if (visibilityObserver) visibilityObserver.observe(table);
      else observeWidth(table, true);
    }
  };
  synchronizeTables();
  root.addEventListener('toggle', scheduleRefresh, true);
  refresh();
  return {
    refresh() { synchronizeTables(); refresh(); },
    refreshFor(elements) {
      if (disposed) return;
      const active = deferOffscreen ? nearbyTables : trackedTables;
      const outerTables = new Set<HTMLTableElement>();
      for (const element of elements) {
        if (!element.isConnected) continue;
        let outer: HTMLTableElement | undefined;
        for (let table = element.closest('table'); table; table = table.parentElement?.closest('table') ?? null) {
          if (active.has(table)) outer = table;
        }
        if (outer) outerTables.add(outer);
      }
      const affected = new Set(outerTables);
      for (const table of outerTables) {
        for (const nested of table.querySelectorAll('table')) if (active.has(nested)) affected.add(nested);
      }
      if (affected.size) layoutTables([...affected], preferences.read);
    },
    dispose() {
      disposed = true;
      observer?.disconnect();
      visibilityObserver?.disconnect();
      nearbyTables.clear();
      trackedTables.clear();
      root.removeEventListener('toggle', scheduleRefresh, true);
      if (frame !== null) frameDocument.defaultView?.cancelAnimationFrame(frame);
      frame = null;
    }
  };
}
