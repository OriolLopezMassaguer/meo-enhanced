import { createRequestPrefix } from './requestIdentity';
import { documentCheckTimeoutMs } from '../../../src/foundation/documentIssues';
import { organizeAttachmentsTimeoutMs, type EditorServiceMessage, type EditorServiceRequest, type EditorServiceResponse, type EditorServiceValue } from '../../../src/protocol/editorServices';

type Operation = { [Action in EditorServiceRequest['action']]:
  Omit<Extract<EditorServiceRequest, { action: Action }>, 'type' | 'requestId'> }[EditorServiceRequest['action']];

export function createEditorServicesTransport(post: (request: EditorServiceMessage) => void) {
  const pending = new Map<string, { finish(value: EditorServiceValue | null, error?: string): void; cancel(): void }>();
  const prefix = createRequestPrefix(); let sequence = 0; let disposed = false;
  return {
    request(operation: Operation, signal?: AbortSignal): Promise<EditorServiceValue | null> {
      if (disposed || signal?.aborted) return Promise.resolve(null);
      const requestId = `${prefix}-${++sequence}`;
      return new Promise(resolve => {
        const checking = operation.action === 'checkDocument';
        const organizing = operation.action === 'organizeAttachments';
        const finish = (value: EditorServiceValue | null, error?: string) => {
          pending.delete(requestId);
          clearTimeout(timer);
          signal?.removeEventListener('abort', cancel);
          resolve(organizing && error ? { attachmentEdits: [], warning: error } : value);
        };
        const cancel = () => {
          finish(null);
          if (checking || organizing) {
            try { post({ type: 'editorService', requestId, action: checking ? 'cancelDocumentCheck' : 'cancelOrganizeAttachments' }); }
            catch { /* The Webview may already have been retired. */ }
          }
        };
        const timer = setTimeout(cancel, organizing ? organizeAttachmentsTimeoutMs : checking ? documentCheckTimeoutMs : 5000);
        pending.set(requestId, { finish, cancel });
        signal?.addEventListener('abort', cancel, { once: true });
        try { post({ type: 'editorService', requestId, ...operation }); }
        catch { finish(null); }
      });
    },
    accept(message: EditorServiceResponse) {
      const entry = pending.get(message.requestId); if (!entry) return false;
      if (message.result.ok) entry.finish(message.result.value);
      else entry.finish(null, message.result.error.message);
      return true;
    },
    dispose() { disposed = true; for (const entry of pending.values()) entry.cancel(); }
  };
}
