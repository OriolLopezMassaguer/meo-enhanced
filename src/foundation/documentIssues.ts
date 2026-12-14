export const documentIssueKinds = ['missingImage', 'missingLink', 'fragment', 'headingLevel', 'footnote', 'todo', 'spacing', 'punctuation', 'partial'] as const;
export type DocumentIssue = {
  kind: typeof documentIssueKinds[number];
  from: number;
  to: number;
  detail: string;
};
// Index in the original, bounded lint report, before the UI sorts or groups results.
export type LintTarget = { code: string; from: number; to: number; resultIndex: number; fixSide?: 'above' | 'below' };
export const maxCheckCharacters = 2_000_000;
export const documentCheckTimeoutMs = 20_000;
export const maxDocumentIssues = 200;
export function isDocumentIssue(value: unknown): value is DocumentIssue {
  if (!value || typeof value !== 'object') return false;
  const item = value as Partial<DocumentIssue>;
  return !!item.kind && documentIssueKinds.includes(item.kind)
    && Number.isSafeInteger(item.from) && Number.isSafeInteger(item.to)
    && item.from! >= 0 && item.to! >= item.from! && item.to! <= maxCheckCharacters
    && typeof item.detail === 'string' && item.detail.length <= 140;
}
