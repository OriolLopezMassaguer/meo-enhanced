import { createRequestPrefix } from './requestIdentity';
import { documentCheckTimeoutMs } from '../../../src/foundation/documentIssues';
import { organizeAttachmentsTimeoutMs, type AttachmentDecision, type AttachmentReview, type EditorServiceMessage, type MarkdownlintRequest, type EditorServiceRequest, type EditorServiceResponse, type EditorServiceValue } from '../../../src/protocol/editorServices';

export type ShowAttachmentReview = (review: AttachmentReview, reply: (decision: AttachmentDecision) => void) => void;

type Request = EditorServiceRequest | Exclude<MarkdownlintRequest, { action: 'cancelMarkdownlint' }>;
type Operation = { [Action in Request['action']]:
  Omit<Extract<Request, { action: Action }>, 'type' | 'requestId'> }[Request['action']];

export function createEditorServicesTransport(post: (request: EditorServiceMessage) => void) {
  const pending = new Map<string, { finish(value: EditorServiceValue | null, error?: string): void; cancel(): void; review?(preview: AttachmentReview): void }>();
  const prefix = createRequestPrefix(); let sequence = 0; let disposed = false;
  return {
    request(operation: Operation, signal?: AbortSignal, onReview?: ShowAttachmentReview): Promise<EditorServiceValue | null> {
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
          if (operation.action === 'markdownlint' || checking || organizing) {
            try { post({ type: 'editorService', requestId, action: operation.action === 'markdownlint' ? 'cancelMarkdownlint' : checking ? 'cancelDocumentCheck' : 'cancelOrganizeAttachments' }); }
            catch { /* The Webview may already have been retired. */ }
          }
        };
        // Applying a quick fix can wait on a host picker or input box.
        const timer = setTimeout(cancel, organizing ? organizeAttachmentsTimeoutMs : checking ? documentCheckTimeoutMs
          : operation.action === 'applyCodeAction' ? 120_000 : operation.action === 'codeActions' ? 10_000 : 5000);
        let revision = 0;
        pending.set(requestId, { finish, cancel, review(preview) {
          if (!organizing || !onReview || preview.revision <= revision) return;
          revision = preview.revision;
          onReview(preview, decision => {
            if (!pending.has(requestId) || decision.revision !== revision) return;
            try { post({ type: 'editorService', requestId, action: 'reviewAttachments', decision }); }
            catch { cancel(); }
          });
        } });
        signal?.addEventListener('abort', cancel, { once: true });
        try { post({ type: 'editorService', requestId, ...operation }); }
        catch { finish(null); }
      });
    },
    accept(message: EditorServiceResponse) {
      const entry = pending.get(message.requestId); if (!entry) return false;
      if (message.result.ok && 'attachmentReview' in message.result.value) entry.review?.(message.result.value.attachmentReview);
      else if (message.result.ok) entry.finish(message.result.value);
      else entry.finish(null, message.result.error.message);
      return true;
    },
    dispose() { disposed = true; for (const entry of pending.values()) entry.cancel(); }
  };
}
