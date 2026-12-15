import type { Line, Text } from '@codemirror/state';
import type { EditorView } from '@codemirror/view';
import type { SearchMatchRange } from '../editor/searchPresentation';
import { getLiveTableRowGeometry, getTrackMetrics } from './gitDiffOverviewRuler';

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
    const trackHeight = matches.length ? Math.floor(root.clientHeight || view.dom.clientHeight || 0) : 0;
    if (!matches.length || trackHeight <= 0) {
      root.hidden = true;
      root.textContent = '';
      projection = null;
      activeMarker = undefined;
      return;
    }

    const doc = view.state.doc;
    const { scrollHeight, contentBottom } = getTrackMetrics(view, trackHeight);
    const lastPixel = Math.max(0, trackHeight - activeMarkerHeight);
    const pixelForTop = (top: number) => clamp(Math.round((top / scrollHeight) * trackHeight), 0, lastPixel);
    const pixelForLine = (line: Line) => {
      const { top } = view.lineBlockAt(line.from);
      return pixelForTop(Number.isFinite(top) ? top : ((line.number - 1) / doc.lines) * contentBottom);
    };
    if (!projection || projection.doc !== doc || projection.matches !== matches
      || projection.trackHeight !== trackHeight || projection.scrollHeight !== scrollHeight
      || projection.contentBottom !== contentBottom) {
      const lines: Line[] = [];
      const lineNumbers = new Set<number>();
      let lineEnd = -1;
      for (const match of matches) {
        if (match.start <= lineEnd) continue;
        const line = doc.lineAt(match.start);
        lines.push(line);
        lineNumbers.add(line.number);
        lineEnd = line.to;
      }
      const tableRows = getLiveTableRowGeometry(view, lineNumbers);
      const linePixels = new Map<number, number>();
      const buckets = new Map<number, MarkerBucket>();
      root.textContent = '';
      activeMarker = undefined;
      const addLine = (line: Line, pixel?: number) => {
        const row = tableRows.get(line.number);
        const top = row ? pixelForTop(row.top) : (pixel ?? pixelForLine(line));
        linePixels.set(line.number, top);
        addMarker(root, buckets, top);
      };
      // CodeMirror block tops are ordered by source position, so equal endpoint
      // pixels also cover every line between them. Table row overrides still
      // apply individually inside each band.
      const addLineRange = (from: number, to: number, fromPixel: number, toPixel: number) => {
        if (fromPixel === toPixel || to - from === 1) {
          for (let index = from; index < to; index++) addLine(lines[index]!, fromPixel);
          return;
        }
        const middle = (from + to) >>> 1;
        const middlePixel = pixelForLine(lines[middle]!);
        addLineRange(from, middle, fromPixel, middlePixel);
        addLineRange(middle, to, middlePixel, toPixel);
      };
      if (lines.length > trackHeight * 2) {
        const last = lines.length - 1;
        const lastTop = pixelForLine(lines[last]!);
        addLineRange(0, last, pixelForLine(lines[0]!), lastTop);
        addLine(lines[last]!, lastTop);
      } else {
        for (const line of lines) addLine(line);
      }
      projection = { doc, matches, trackHeight, scrollHeight, contentBottom, linePixels, buckets };
    }

    const { linePixels, buckets } = projection;
    const active = getActiveMatch();
    let nextMarker: HTMLElement | undefined;
    if (active) {
      const line = doc.lineAt(active.start);
      const previousTop = linePixels.get(line.number)!;
      // The revealed row can now have measured table geometry even when the
      // overall track did not resize. Move only that line's contribution.
      const row = getLiveTableRowGeometry(view, new Set([line.number])).get(line.number);
      const top = row ? pixelForTop(row.top) : pixelForLine(line);
      if (top === previousTop) {
        nextMarker = buckets.get(top)!.element;
      } else {
        const previousBucket = buckets.get(previousTop)!;
        if (--previousBucket.lineCount === 0) {
          previousBucket.element.remove();
          buckets.delete(previousTop);
        }
        linePixels.set(line.number, top);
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
    if (destroyed) return;
    if (!getMatches().length) {
      resizeObserver?.disconnect();
      resizeObserver = null;
      if (!host || host.hidden) return;
    } else if (!resizeObserver && typeof ResizeObserver !== 'undefined') {
      resizeObserver = new ResizeObserver(() => refresh({ positionsChanged: true }));
      resizeObserver.observe(view.dom);
      resizeObserver.observe(view.scrollDOM);
      resizeObserver.observe(view.contentDOM);
    }
    if (frame) return;
    frame = requestAnimationFrame(() => {
      frame = 0;
      // Submit the actual DOM render leaf. A consumer operation must never
      // re-enter the Module through a wrapper that schedules the same key.
      scheduleDerived(render);
    });
  };

  ensureHost();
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
