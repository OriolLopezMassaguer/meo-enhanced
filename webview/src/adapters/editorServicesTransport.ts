import { createRequestPrefix } from './requestIdentity';
import { documentCheckTimeoutMs } from '../../../src/foundation/documentIssues';
import type { EditorServiceMessage, EditorServiceRequest, EditorServiceResponse, EditorServiceValue } from '../../../src/protocol/editorServices';

type Operation = { [Action in EditorServiceRequest['action']]:
  Omit<Extract<EditorServiceRequest, { action: Action }>, 'type' | 'requestId'> }[EditorServiceRequest['action']];

export function createEditorServicesTransport(post: (request: EditorServiceMessage) => void) {
  const pending = new Map<string, { finish(value: EditorServiceValue | null): void; cancel(): void }>();
  const prefix = createRequestPrefix(); let sequence = 0; let disposed = false;
  return {
    request(operation: Operation, signal?: AbortSignal): Promise<EditorServiceValue | null> {
      if (disposed || signal?.aborted) return Promise.resolve(null);
      const requestId = `${prefix}-${++sequence}`;
      return new Promise(resolve => {
        const checking = operation.action === 'checkDocument';
        const finish = (value: EditorServiceValue | null) => {
          pending.delete(requestId);
          clearTimeout(timer);
          signal?.removeEventListener('abort', cancel);
          resolve(value);
        };
        const cancel = () => {
          finish(null);
          if (checking) {
            try { post({ type: 'editorService', requestId, action: 'cancelDocumentCheck' }); }
            catch { /* The Webview may already have been retired. */ }
          }
        };
        const timer = setTimeout(cancel, checking ? documentCheckTimeoutMs : 5000);
        pending.set(requestId, { finish, cancel });
        signal?.addEventListener('abort', cancel, { once: true });
        try { post({ type: 'editorService', requestId, ...operation }); }
        catch { finish(null); }
      });
    },
    accept(message: EditorServiceResponse) {
      const entry = pending.get(message.requestId); if (!entry) return false;
      entry.finish(message.result.ok ? message.result.value : null); return true;
    },
    dispose() { disposed = true; for (const entry of pending.values()) entry.cancel(); }
  };
}
