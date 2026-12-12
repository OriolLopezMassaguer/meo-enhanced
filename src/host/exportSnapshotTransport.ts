import { documentCheckTimeoutMs } from '../foundation/documentIssues';
import {
  EXPORT_SNAPSHOT_TIMEOUT_MS,
  type ExportFileFormat,
  type ExportSnapshotReview,
  type ExportSnapshotRequest,
  type ExportSnapshotResolution,
  type ExportSnapshotResponse
} from '../protocol/exportSnapshot';

type SnapshotOutcome = ExportSnapshotResolution | { ok: false; error: { code: 'cancelled'; message: string } };
type PendingRequest = {
  resolve: (result: SnapshotOutcome) => void;
  review: 'none' | 'checking' | 'pending';
  timeout: unknown;
};

export type ExportSnapshotTransportOptions = {
  readonly timeoutMs?: number;
  readonly scheduleTimeout?: (callback: () => void, delayMs: number) => unknown;
  readonly cancelTimeout?: (timeout: unknown) => void;
};

export type ExportSnapshotTransport = {
  request(format?: ExportFileFormat): Promise<SnapshotOutcome>;
  accept(response: ExportSnapshotResponse | ExportSnapshotReview): boolean;
  close(message: string): void;
};

export function createExportSnapshotTransport(
  postMessage: (message: ExportSnapshotRequest) => Promise<boolean>,
  options: ExportSnapshotTransportOptions = {}
): ExportSnapshotTransport {
  const timeoutMs = options.timeoutMs ?? EXPORT_SNAPSHOT_TIMEOUT_MS;
  const scheduleTimeout = options.scheduleTimeout ?? ((callback, delayMs) => globalThis.setTimeout(callback, delayMs));
  const cancelTimeout = options.cancelTimeout ?? ((timeout) => globalThis.clearTimeout(timeout as ReturnType<typeof setTimeout>));
  const pending = new Map<string, PendingRequest>();
  let requestCounter = 0;

  const settle = (requestId: string, result: SnapshotOutcome): boolean => {
    const pendingRequest = pending.get(requestId);
    if (!pendingRequest) return false;
    pending.delete(requestId);
    if (pendingRequest.review !== 'pending') cancelTimeout(pendingRequest.timeout);
    pendingRequest.resolve(result);
    return true;
  };

  return {
    request(format) {
      const requestId = `export-${Date.now()}-${requestCounter++}`;
      const response = new Promise<SnapshotOutcome>((resolve) => {
        const timeout = scheduleTimeout(() => {
          if (pending.get(requestId)?.review === 'pending') return;
          if (!pending.delete(requestId)) return;
          resolve({
            ok: false,
            error: { code: 'timeout', message: 'Timed out waiting for export snapshot from the editor.' }
          });
        }, format ? timeoutMs + documentCheckTimeoutMs : timeoutMs);
        pending.set(requestId, { resolve, timeout, review: format ? 'checking' : 'none' });
      });
      void postMessage({ type: 'requestExportSnapshot', requestId, ...(format ? { format } : {}) }).then((posted) => {
        if (!posted) {
          settle(requestId, {
            ok: false,
            error: { code: 'operation-failed', message: 'The editor webview is not ready to export.' }
          });
        }
      }).catch((error) => {
        settle(requestId, {
          ok: false,
          error: {
            code: 'operation-failed',
            message: error instanceof Error ? error.message : 'Failed to request export snapshot.'
          }
        });
      });
      return response;
    },
    accept(response) {
      if (response.type === 'exportSnapshotReview') {
        const request = pending.get(response.requestId);
        if (!request || request.review === 'none') return false;
        if (response.state === 'cancelled') {
          return settle(response.requestId, { ok: false, error: { code: 'cancelled', message: 'Export cancelled.' } });
        }
        // Only the human decision is untimed. Disposal and page replacement still settle it.
        if (request.review !== 'checking') return false;
        request.review = 'pending';
        cancelTimeout(request.timeout);
        return true;
      }
      return settle(response.requestId, response.result);
    },
    close(message) {
      for (const requestId of Array.from(pending.keys())) {
        settle(requestId, { ok: false, error: { code: 'operation-failed', message } });
      }
    }
  };
}
