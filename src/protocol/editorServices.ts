import { isDocumentIssue, maxCheckCharacters, maxDocumentIssues, type DocumentIssue } from '../foundation/documentIssues';
import { validGlobalRules } from './markdownlintRules';
import { decodeLintReport, isLintMode, lintMaxCharacters, validFix, validLintPage, type LintFix, type CheckPreference, type LintReport } from './markdownlint';
import { decodeRequestResult, type RequestResult } from './requestResult';
import { maxAttachmentEdits, maxAttachmentEditCharacters, maxAttachmentFiles, type AttachmentItem } from '../foundation/attachmentSelection';

export const organizeAttachmentsTimeoutMs = 10 * 60_000;
export type AttachmentReview = {
  readonly revision: number;
  readonly keepInput?: boolean;
  readonly folderError?: string;
  readonly documentName: string;
  readonly folder: string;
  readonly relative: string | null;
  readonly items: readonly AttachmentItem[];
  readonly missing: readonly string[];
};
export type AttachmentDecision = { readonly revision: number } & (
  { readonly choice: 'folder' } | { readonly choice: 'confirm'; readonly selected: readonly number[]; readonly destination?: string }
);
export type ReviewAttachments = (review: AttachmentReview) => Promise<AttachmentDecision | undefined>;

export type AttachmentEdit = { readonly from: number; readonly to: number; readonly insert: string };
export type AttachmentOrganization = { readonly attachmentEdits: readonly AttachmentEdit[]; readonly warning?: string };
export type LinkCandidate = { readonly label: string; readonly insert: string; readonly detail: string; readonly anchor?: string; readonly kind?: 'file' | 'directory' };
export type LinkCandidateKind = 'documents' | 'paths' | 'headings' | 'citations';
export type CodeActionCandidate = { readonly id: string; readonly title: string; readonly preferred?: boolean };
export type EditorEnvironment = { readonly appName: string; readonly appVersion: string; readonly system: string; readonly architecture: string; readonly remoteName: string };
export type MarkdownlintRequest = { readonly type: 'editorService'; readonly requestId: string } & (
  | { readonly action: 'markdownlint'; readonly text: string; readonly page?: number; readonly fix?: LintFix }
  | { readonly action: 'inspectLintConfig'; readonly open: boolean }
  | { readonly action: 'configureDocumentCheck'; readonly change: CheckPreference }
  | { readonly action: 'cancelMarkdownlint' }
);
export type EditorServiceRequest = { readonly type: 'editorService'; readonly requestId: string } & (
  | { readonly action: 'organizeAttachments'; readonly text: string }
  | { readonly action: 'checkDocument'; readonly text: string; readonly writing: boolean }
  | { readonly action: 'readClipboard' }
  | { readonly action: 'writeClipboard'; readonly text: string }
  | { readonly action: 'environment' }
  | { readonly action: 'links'; readonly kind: LinkCandidateKind; readonly query: string; readonly target: string; readonly wiki?: boolean }
  | { readonly action: 'codeActions'; readonly from: number; readonly to: number; readonly text: string }
  | { readonly action: 'applyCodeAction'; readonly id: string }
);
export type EditorServiceMessage = EditorServiceRequest | MarkdownlintRequest |
  { readonly type: 'editorService'; readonly action: 'reviewAttachments'; readonly requestId: string; readonly decision: AttachmentDecision } |
  { readonly type: 'editorService'; readonly action: 'cancelDocumentCheck'; readonly requestId: string } |
  { readonly type: 'editorService'; readonly action: 'cancelOrganizeAttachments'; readonly requestId: string };
export type EditorServiceValue = LintReport | { readonly attachmentReview: AttachmentReview } | AttachmentOrganization | { readonly issues: readonly DocumentIssue[] } | { readonly text: string } | { readonly candidates: readonly LinkCandidate[] } | { readonly environment: EditorEnvironment } | { readonly codeActions: readonly CodeActionCandidate[] };
export type EditorServiceResponse = { readonly type: 'editorServiceResult'; readonly requestId: string; readonly result: RequestResult<EditorServiceValue> };
const record = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);
const natural = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
const pathLabel = (value: unknown): value is string => typeof value === 'string' && !!value && value.length <= 32768;
function isReview(value: unknown): value is AttachmentReview {
  return record(value) && natural(value.revision) && pathLabel(value.documentName) && pathLabel(value.folder)
    && (value.keepInput === undefined || typeof value.keepInput === 'boolean')
    && (value.folderError === undefined || pathLabel(value.folderError))
    && (value.relative === null || pathLabel(value.relative))
    && Array.isArray(value.items) && value.items.length <= maxAttachmentFiles && value.items.every(item =>
      record(item) && (item.kind === 'image' || item.kind === 'media' || item.kind === 'other')
      && (item.inPlace === undefined || typeof item.inPlace === 'boolean')
      && natural(item.bytes) && natural(item.references) && (item.externalPath === undefined || pathLabel(item.externalPath)))
    && Array.isArray(value.missing) && value.missing.length <= maxCheckCharacters / 4
    && value.missing.every((path: unknown) => typeof path === 'string' && path.length <= maxCheckCharacters)
    && value.missing.reduce((total, path) => total + path.length, 0) <= maxCheckCharacters;
}
export function decodeEditorServiceRequest(value: unknown): EditorServiceMessage | null {
  if (!record(value) || value.type !== 'editorService' || typeof value.requestId !== 'string' || !value.requestId || value.requestId.length > 100) return null;
  if (value.action === 'cancelMarkdownlint') return { type: value.type, requestId: value.requestId, action: value.action };
  if (value.action === 'inspectLintConfig' && typeof value.open === 'boolean')
    return { type: value.type, requestId: value.requestId, action: value.action, open: value.open };
  if (value.action === 'configureDocumentCheck' && record(value.change)) {
    const { key, value: next } = value.change;
    const base = { type: value.type, requestId: value.requestId, action: value.action } as const;
    if (key === 'rules' && validGlobalRules(next) && validGlobalRules(value.change.base))
      return { ...base, change: { key, value: next, base: value.change.base } };
    if (key === 'run' && isLintMode(next)) return { ...base, change: { key, value: next } };
    if ((key === 'fixOnSave' || key === 'writing') && typeof next === 'boolean') return { ...base, change: { key, value: next } };
    return null;
  }
  if (value.action === 'markdownlint' && typeof value.text === 'string' && value.text.length <= lintMaxCharacters
    && (value.page === undefined || validLintPage(value.page) && (!value.page || value.fix !== 'onSave'))
    && (value.fix === undefined || validFix(value.fix)))
    return { type: value.type, requestId: value.requestId, action: value.action, text: value.text, page: value.page, fix: value.fix };
  if (value.action === 'reviewAttachments') {
    const d = value.decision;
    if (!record(d) || !natural(d.revision)) return null;
    const base = { type: value.type, action: value.action, requestId: value.requestId } as const;
    if (d.choice === 'folder') return { ...base, decision: { choice: d.choice, revision: d.revision } };
    if (d.choice === 'confirm' && (d.destination === undefined || pathLabel(d.destination) && !/[\0\r\n]/.test(d.destination))
      && Array.isArray(d.selected) && d.selected.length <= maxAttachmentFiles &&
      d.selected.every(id => natural(id) && id < maxAttachmentFiles) && new Set(d.selected).size === d.selected.length)
      return { ...base, decision: { choice: d.choice, revision: d.revision, selected: d.selected, destination: d.destination } };
    return null;
  }
  if (value.action === 'cancelDocumentCheck' || value.action === 'cancelOrganizeAttachments') return { type: value.type, requestId: value.requestId, action: value.action };
  if (value.action === 'organizeAttachments' && typeof value.text === 'string' && value.text.length <= maxCheckCharacters)
    return { type: value.type, requestId: value.requestId, action: value.action, text: value.text };
  if (value.action === 'readClipboard') return { type: value.type, requestId: value.requestId, action: value.action };
  if (value.action === 'environment') return { type: value.type, requestId: value.requestId, action: value.action };
  if (value.action === 'checkDocument' && typeof value.text === 'string' && value.text.length <= maxCheckCharacters
    && typeof value.writing === 'boolean') return { type: value.type, requestId: value.requestId, action: value.action, text: value.text, writing: value.writing };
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
    if ('lint' in candidate) return decodeLintReport(candidate);
    if ('attachmentReview' in candidate) return isReview(candidate.attachmentReview) ? { attachmentReview: candidate.attachmentReview } : null;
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
