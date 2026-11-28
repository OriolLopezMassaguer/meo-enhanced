import type { Text } from '@codemirror/state';
import type { EditorView } from '@codemirror/view';
import type { SearchMatchRange } from '../editor/searchPresentation';
import { getLineGeometry, getLiveTableRowGeometry, getTrackMetrics, type LineGeometry } from './gitDiffOverviewRuler';

type SearchOverviewRulerOptions = {
  view: EditorView;
  getMatches: () => readonly SearchMatchRange[];
  getActiveMatch: () => SearchMatchRange | undefined;
  scheduleDerived?: (operation: () => void) => void;
};

type SearchOverviewRulerController = {
  refresh(options?: { positionsChanged?: boolean }): void;
  destroy(): void;
};

type MarkerBucket = { element: HTMLElement; lineCount: number };
type MarkerProjection = {
  doc: Text;
  matches: readonly SearchMatchRange[];
  trackHeight: number;
  scrollHeight: number;
  contentBottom: number;
  linePixels: Map<number, number>;
  buckets: Map<number, MarkerBucket>;
};

const minimumMarkerHeight = 2;
const activeMarkerHeight = 3;

function clamp(value: number, minimum: number, maximum: number): number {
  return Math.min(maximum, Math.max(minimum, value));
}

export function createSearchOverviewRulerController({
  view,
  getMatches,
  getActiveMatch,
  scheduleDerived = (operation) => operation()
}: SearchOverviewRulerOptions): SearchOverviewRulerController {
  let host: HTMLElement | null = null;
  let destroyed = false;
  let frame = 0;
  let projection: MarkerProjection | null = null;
  let activeMarker: HTMLElement | undefined;
  let resizeObserver: ResizeObserver | null = null;

  const ensureHost = (): HTMLElement => {
    if (host) {
      return host;
    }
    host = document.createElement('div');
    host.className = 'meo-search-overview-ruler';
    host.hidden = true;
    view.dom.appendChild(host);
    return host;
  };

  const addMarker = (root: HTMLElement, buckets: Map<number, MarkerBucket>, top: number) => {
    const bucket = buckets.get(top);
    if (bucket) {
      bucket.lineCount++;
      return bucket;
    }
    const element = document.createElement('div');
    element.className = 'meo-search-overview-ruler-marker';
    element.style.top = `${top}px`;
    element.style.height = `${minimumMarkerHeight}px`;
    const marker = { element, lineCount: 1 };
    buckets.set(top, marker);
    root.appendChild(element);
    return marker;
  };

  const render = () => {
    if (destroyed) {
      return;
    }
    const root = ensureHost();
    const matches = getMatches();
    const trackHeight = Math.floor(root.clientHeight || view.dom.clientHeight || 0);
    if (!matches.length || trackHeight <= 0) {
      root.hidden = true;
      root.textContent = '';
      projection = null;
      activeMarker = undefined;
      return;
    }

    const doc = view.state.doc;
    const { scrollHeight, contentBottom } = getTrackMetrics(view, trackHeight);
    const pixelForLine = (lineNumber: number, tableRows: Map<number, LineGeometry>) => {
      const geometry = getLineGeometry(view, lineNumber, tableRows);
      const blockTop = geometry?.top ?? ((lineNumber - 1) / doc.lines) * contentBottom;
      return clamp(
        Math.round((blockTop / scrollHeight) * trackHeight),
        0,
        Math.max(0, trackHeight - activeMarkerHeight)
      );
    };
    if (!projection || projection.doc !== doc || projection.matches !== matches
      || projection.trackHeight !== trackHeight || projection.scrollHeight !== scrollHeight
      || projection.contentBottom !== contentBottom) {
      const lines = new Set<number>();
      let lineEnd = -1;
      for (const match of matches) {
        if (match.start <= lineEnd) continue;
        const line = doc.lineAt(match.start);
        lines.add(line.number);
        lineEnd = line.to;
      }
      const tableRows = getLiveTableRowGeometry(view, lines);
      const linePixels = new Map<number, number>();
      const buckets = new Map<number, MarkerBucket>();
      root.textContent = '';
      activeMarker = undefined;
      for (const line of lines) {
        const top = pixelForLine(line, tableRows);
        linePixels.set(line, top);
        addMarker(root, buckets, top);
      }
      projection = { doc, matches, trackHeight, scrollHeight, contentBottom, linePixels, buckets };
    }

    const { linePixels, buckets } = projection;
    const active = getActiveMatch();
    let nextMarker: HTMLElement | undefined;
    if (active) {
      const line = doc.lineAt(active.start).number;
      const previousTop = linePixels.get(line)!;
      // The revealed row can now have measured table geometry even when the
      // overall track did not resize. Move only that line's contribution.
      const top = pixelForLine(line, getLiveTableRowGeometry(view, new Set([line])));
      if (top === previousTop) {
        nextMarker = buckets.get(top)!.element;
      } else {
        const previousBucket = buckets.get(previousTop)!;
        if (--previousBucket.lineCount === 0) {
          previousBucket.element.remove();
          buckets.delete(previousTop);
        }
        linePixels.set(line, top);
        nextMarker = addMarker(root, buckets, top).element;
      }
    }
    if (nextMarker !== activeMarker) {
      if (activeMarker) {
        activeMarker.classList.remove('is-active');
        activeMarker.style.height = `${minimumMarkerHeight}px`;
        activeMarker.style.zIndex = '';
      }
      if (nextMarker) {
        nextMarker.classList.add('is-active');
        nextMarker.style.height = `${activeMarkerHeight}px`;
        nextMarker.style.zIndex = '1';
      }
      activeMarker = nextMarker;
    }
    root.hidden = false;
  };

  const refresh = ({ positionsChanged = false }: { positionsChanged?: boolean } = {}) => {
    if (positionsChanged) projection = null;
    if (destroyed || frame) return;
    frame = requestAnimationFrame(() => {
      frame = 0;
      // Submit the actual DOM render leaf. A consumer operation must never
      // re-enter the Module through a wrapper that schedules the same key.
      scheduleDerived(render);
    });
  };

  if (typeof ResizeObserver !== 'undefined') {
    resizeObserver = new ResizeObserver(() => refresh({ positionsChanged: true }));
    resizeObserver.observe(view.dom);
    resizeObserver.observe(view.scrollDOM);
    resizeObserver.observe(view.contentDOM);
  }

  refresh();

  return {
    refresh,
    destroy() {
      if (destroyed) {
        return;
      }
      destroyed = true;
      if (frame) {
        cancelAnimationFrame(frame);
        frame = 0;
      }
      resizeObserver?.disconnect();
      resizeObserver = null;
      host?.remove();
      host = null;
      projection = null;
      activeMarker = undefined;
    }
  };
}
