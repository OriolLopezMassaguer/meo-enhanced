import { createRequestPrefix } from './requestIdentity';
import type { EditorServiceOperation, EditorServiceRequest, EditorServiceResponse, EditorServiceValue } from '../../../src/protocol/editorServices';
export function createEditorServicesTransport(post: (request: EditorServiceRequest) => void) {
  const pending = new Map<string, { resolve: (value: EditorServiceValue | null) => void; timer: ReturnType<typeof setTimeout> }>();
  const prefix = createRequestPrefix(); let sequence = 0; let disposed = false;
  return {
    request(operation: EditorServiceOperation, timeoutMs = 5000): Promise<EditorServiceValue | null> {
      if (disposed) return Promise.resolve(null);
      const requestId = `${prefix}-${++sequence}`;
      return new Promise(resolve => {
        const timer = setTimeout(() => { pending.delete(requestId); resolve(null); }, timeoutMs);
        pending.set(requestId, { resolve, timer });
        try { post({ type: 'editorService', requestId, ...operation } as EditorServiceRequest); }
        catch { clearTimeout(timer); pending.delete(requestId); resolve(null); }
      });
    },
    accept(message: EditorServiceResponse) {
      const entry = pending.get(message.requestId); if (!entry) return false;
      pending.delete(message.requestId); clearTimeout(entry.timer); entry.resolve(message.result.ok ? message.result.value : null); return true;
    },
    dispose() { disposed = true; for (const entry of pending.values()) { clearTimeout(entry.timer); entry.resolve(null); } pending.clear(); }
  };
}
