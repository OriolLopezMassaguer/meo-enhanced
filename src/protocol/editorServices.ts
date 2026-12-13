import { isDocumentIssue, maxCheckCharacters, maxDocumentIssues, type DocumentIssue } from '../foundation/documentIssues';
import { decodeRequestResult, type RequestResult } from './requestResult';
export const organizeAttachmentsTimeoutMs = 10 * 60_000;
export const maxAttachmentEdits = 10_000;
export const maxAttachmentEditCharacters = 5_000_000;
export type AttachmentEdit = { readonly from: number; readonly to: number; readonly insert: string };
export type AttachmentOrganization = { readonly attachmentEdits: readonly AttachmentEdit[]; readonly warning?: string };
export type LinkCandidate = { readonly label: string; readonly insert: string; readonly detail: string; readonly anchor?: string; readonly kind?: 'file' | 'directory' };
export type EditorEnvironment = { readonly appName: string; readonly appVersion: string; readonly system: string; readonly architecture: string; readonly remoteName: string };
export type EditorServiceRequest = { readonly type: 'editorService'; readonly requestId: string } & (
  | { readonly action: 'organizeAttachments'; readonly text: string }
  | { readonly action: 'checkDocument'; readonly text: string; readonly writing: boolean }
  | { readonly action: 'readClipboard' }
  | { readonly action: 'writeClipboard'; readonly text: string }
  | { readonly action: 'environment' }
  | { readonly action: 'links'; readonly kind: 'documents' | 'paths' | 'headings'; readonly query: string; readonly target: string; readonly wiki?: boolean }
);
export type EditorServiceMessage = EditorServiceRequest |
  { readonly type: 'editorService'; readonly action: 'cancelDocumentCheck'; readonly requestId: string } |
  { readonly type: 'editorService'; readonly action: 'cancelOrganizeAttachments'; readonly requestId: string };
export type EditorServiceValue = AttachmentOrganization | { readonly issues: readonly DocumentIssue[] } | { readonly text: string } | { readonly candidates: readonly LinkCandidate[] } | { readonly environment: EditorEnvironment };
export type EditorServiceResponse = { readonly type: 'editorServiceResult'; readonly requestId: string; readonly result: RequestResult<EditorServiceValue> };
const record = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);
export function decodeEditorServiceRequest(value: unknown): EditorServiceMessage | null {
  if (!record(value) || value.type !== 'editorService' || typeof value.requestId !== 'string' || !value.requestId || value.requestId.length > 100) return null;
  if (value.action === 'cancelDocumentCheck' || value.action === 'cancelOrganizeAttachments') return { type: value.type, requestId: value.requestId, action: value.action };
  if (value.action === 'organizeAttachments' && typeof value.text === 'string' && value.text.length <= maxCheckCharacters)
    return { type: value.type, requestId: value.requestId, action: value.action, text: value.text };
  if (value.action === 'readClipboard') return { type: value.type, requestId: value.requestId, action: value.action };
  if (value.action === 'environment') return { type: value.type, requestId: value.requestId, action: value.action };
  if (value.action === 'checkDocument' && typeof value.text === 'string' && value.text.length <= maxCheckCharacters
    && typeof value.writing === 'boolean') return { type: value.type, requestId: value.requestId, action: value.action, text: value.text, writing: value.writing };
  if (value.action === 'writeClipboard' && typeof value.text === 'string' && value.text.length <= 5_000_000) return { type: value.type, requestId: value.requestId, action: value.action, text: value.text };
  if (value.action === 'links' && ['documents', 'paths', 'headings'].includes(String(value.kind)) && typeof value.query === 'string' && value.query.length <= 500 && typeof value.target === 'string' && value.target.length <= 1000 && (value.wiki === undefined || typeof value.wiki === 'boolean')) return { type: value.type, requestId: value.requestId, action: value.action, kind: value.kind as 'documents' | 'paths' | 'headings', query: value.query, target: value.target, ...(value.wiki === undefined ? {} : { wiki: value.wiki }) };
  return null;
}
export function decodeEditorServiceResponse(value: unknown): EditorServiceResponse | null {
  if (!record(value) || value.type !== 'editorServiceResult' || typeof value.requestId !== 'string' || !value.requestId) return null;
  const result = decodeRequestResult<EditorServiceValue>(value.result, candidate => {
    if (!record(candidate)) return null;
    if ('attachmentEdits' in candidate) {
      const { attachmentEdits, warning } = candidate;
      if (!Array.isArray(attachmentEdits) || attachmentEdits.length > maxAttachmentEdits ||
          (warning !== undefined && (typeof warning !== 'string' || warning.length > 2000))) return null;
      let end = 0, total = 0;
      for (const edit of attachmentEdits) {
        if (!record(edit) || typeof edit.from !== 'number' || !Number.isInteger(edit.from) || edit.from < end ||
          typeof edit.to !== 'number' || !Number.isInteger(edit.to) || edit.to <= edit.from || edit.to > maxCheckCharacters ||
          typeof edit.insert !== 'string' || !edit.insert || /[\0\r\n]/.test(edit.insert)) return null;
        end = edit.to;
        total += edit.insert.length;
        if (total > maxAttachmentEditCharacters) return null;
      }
      return { attachmentEdits, warning };
    }
    if ('issues' in candidate) return Array.isArray(candidate.issues) && candidate.issues.length <= maxDocumentIssues
      && candidate.issues.every(isDocumentIssue) ? { issues: candidate.issues } : null;
    if ('environment' in candidate) {
      const info = candidate.environment;
      if (!record(info) || !['appName', 'appVersion', 'system', 'architecture', 'remoteName'].every(key => typeof info[key] === 'string' && String(info[key]).length <= 200)
        || !['appName', 'appVersion', 'system', 'architecture'].every(key => String(info[key]).trim().length > 0)) return null;
      return { environment: { appName: info.appName as string, appVersion: info.appVersion as string, system: info.system as string, architecture: info.architecture as string, remoteName: info.remoteName as string } };
    }
    if (typeof candidate.text === 'string' && candidate.text.length <= 5_000_000) return { text: candidate.text };
    if (Array.isArray(candidate.candidates) && candidate.candidates.length <= 50 && candidate.candidates.every(item => record(item) && ['label', 'insert', 'detail'].every(key => typeof item[key] === 'string' && String(item[key]).length <= 1000) && (item.anchor === undefined || typeof item.anchor === 'string' && item.anchor.length <= 1000) && (item.kind === undefined || item.kind === 'file' || item.kind === 'directory'))) return { candidates: candidate.candidates as LinkCandidate[] };
    return null;
  });
  return result ? { type: value.type, requestId: value.requestId, result } : null;
}
