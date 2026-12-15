import { decodeRequestResult, type RequestResult } from './requestResult';
export type LinkCandidate = { readonly label: string; readonly insert: string; readonly detail: string; readonly anchor?: string; readonly kind?: 'file' | 'directory' };
export type LinkCandidateKind = 'documents' | 'paths' | 'headings' | 'citations';
export type CodeActionCandidate = { readonly id: string; readonly title: string; readonly preferred?: boolean };
export type EditorEnvironment = { readonly appName: string; readonly appVersion: string; readonly system: string; readonly architecture: string; readonly remoteName: string };
export type EditorServiceRequest = { readonly type: 'editorService'; readonly requestId: string } & (
  | { readonly action: 'readClipboard' }
  | { readonly action: 'writeClipboard'; readonly text: string }
  | { readonly action: 'environment' }
  | { readonly action: 'links'; readonly kind: LinkCandidateKind; readonly query: string; readonly target: string; readonly wiki?: boolean }
  | { readonly action: 'codeActions'; readonly from: number; readonly to: number; readonly text: string }
  | { readonly action: 'applyCodeAction'; readonly id: string }
);
export type EditorServiceOperation = EditorServiceRequest extends infer Request ? Request extends EditorServiceRequest ? Omit<Request, 'type' | 'requestId'> : never : never;
export type EditorServiceValue = { readonly text: string } | { readonly candidates: readonly LinkCandidate[] } | { readonly environment: EditorEnvironment } | { readonly codeActions: readonly CodeActionCandidate[] };
export type EditorServiceResponse = { readonly type: 'editorServiceResult'; readonly requestId: string; readonly result: RequestResult<EditorServiceValue> };
const record = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);
export function decodeEditorServiceRequest(value: unknown): EditorServiceRequest | null {
  if (!record(value) || value.type !== 'editorService' || typeof value.requestId !== 'string' || !value.requestId || value.requestId.length > 100) return null;
  if (value.action === 'readClipboard') return { type: value.type, requestId: value.requestId, action: value.action };
  if (value.action === 'environment') return { type: value.type, requestId: value.requestId, action: value.action };
  if (value.action === 'writeClipboard' && typeof value.text === 'string' && value.text.length <= 5_000_000) return { type: value.type, requestId: value.requestId, action: value.action, text: value.text };
  if (value.action === 'links' && ['documents', 'paths', 'headings', 'citations'].includes(String(value.kind)) && typeof value.query === 'string' && value.query.length <= 500 && typeof value.target === 'string' && value.target.length <= 1000 && (value.wiki === undefined || typeof value.wiki === 'boolean')) return { type: value.type, requestId: value.requestId, action: value.action, kind: value.kind as LinkCandidateKind, query: value.query, target: value.target, ...(value.wiki === undefined ? {} : { wiki: value.wiki }) };
  if (value.action === 'codeActions' && Number.isInteger(value.from) && Number.isInteger(value.to) && (value.from as number) >= 0 && (value.to as number) >= (value.from as number)
    && typeof value.text === 'string' && value.text.length <= 1000 && value.text.length === (value.to as number) - (value.from as number)) return { type: value.type, requestId: value.requestId, action: value.action, from: value.from as number, to: value.to as number, text: value.text };
  if (value.action === 'applyCodeAction' && typeof value.id === 'string' && value.id.length > 0 && value.id.length <= 100) return { type: value.type, requestId: value.requestId, action: value.action, id: value.id };
  return null;
}
export function decodeEditorServiceResponse(value: unknown): EditorServiceResponse | null {
  if (!record(value) || value.type !== 'editorServiceResult' || typeof value.requestId !== 'string' || !value.requestId) return null;
  const result = decodeRequestResult<EditorServiceValue>(value.result, candidate => {
    if (!record(candidate)) return null;
    if ('environment' in candidate) {
      const info = candidate.environment;
      if (!record(info) || !['appName', 'appVersion', 'system', 'architecture', 'remoteName'].every(key => typeof info[key] === 'string' && String(info[key]).length <= 200)
        || !['appName', 'appVersion', 'system', 'architecture'].every(key => String(info[key]).trim().length > 0)) return null;
      return { environment: { appName: info.appName as string, appVersion: info.appVersion as string, system: info.system as string, architecture: info.architecture as string, remoteName: info.remoteName as string } };
    }
    if (Array.isArray(candidate.codeActions)) {
      return candidate.codeActions.length <= 50 && candidate.codeActions.every(item => record(item) && typeof item.id === 'string' && item.id.length > 0 && item.id.length <= 100
        && typeof item.title === 'string' && item.title.length > 0 && item.title.length <= 1000 && (item.preferred === undefined || typeof item.preferred === 'boolean'))
        ? { codeActions: candidate.codeActions as CodeActionCandidate[] } : null;
    }
    if (typeof candidate.text === 'string' && candidate.text.length <= 5_000_000) return { text: candidate.text };
    if (Array.isArray(candidate.candidates) && candidate.candidates.length <= 50 && candidate.candidates.every(item => record(item) && ['label', 'insert', 'detail'].every(key => typeof item[key] === 'string' && String(item[key]).length <= 1000) && (item.anchor === undefined || typeof item.anchor === 'string' && item.anchor.length <= 1000) && (item.kind === undefined || item.kind === 'file' || item.kind === 'directory'))) return { candidates: candidate.candidates as LinkCandidate[] };
    return null;
  });
  return result ? { type: value.type, requestId: value.requestId, result } : null;
}
