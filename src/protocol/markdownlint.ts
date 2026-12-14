import { maxDocumentIssues, type LintTarget } from '../foundation/documentIssues';
import { decodeDiagnosticsChangedEvent, type SerializedDiagnostic } from './diagnostics';

export const lintModes = ['off', 'auto', 'onType', 'onSave', 'manual'] as const;
export type LintMode = typeof lintModes[number];
export const isLintMode = (value: unknown): value is LintMode => lintModes.some(mode => value === mode);
export type LintPreferences = { run: LintMode; fixOnSave: boolean; writing: boolean };
export type CheckPreference = { key: 'run'; value: LintMode } | { key: 'fixOnSave' | 'writing'; value: boolean };
export type MarkdownlintEvent = { type: 'markdownlintChanged'; reason: 'settings' | 'rules' | 'save' } & LintPreferences;
export type LintFix = 'onSave' | readonly LintTarget[];
export type LintFinding = SerializedDiagnostic & LintTarget & { source: 'markdownlint'; fixable: boolean };
export type LintReport = { lint: LintFinding[]; partial: boolean; fixed?: string };
export const lintMaxCharacters = 600_000;
export const lintMaxLines = 16_000;

export function decodeMarkdownlintEvent(value: unknown): MarkdownlintEvent | null {
  const event = value as MarkdownlintEvent;
  return event?.type === 'markdownlintChanged' && isLintMode(event.run) && typeof event.fixOnSave === 'boolean' && typeof event.writing === 'boolean'
    && ['settings', 'rules', 'save'].includes(event.reason) ? event : null;
}
export function validFix(value: unknown): value is LintFix {
  return value === 'onSave' || Array.isArray(value) && value.length > 0 && value.length <= maxDocumentIssues &&
    value.every(validTarget) && new Set(value.map(item => item.resultIndex)).size === value.length;
}
function validTarget(value: unknown): value is LintTarget {
  const fix = value as LintTarget;
  return typeof fix?.code === 'string' && /^MD\d{3}$/.test(fix.code)
    && (fix.fixSide === undefined || fix.fixSide === 'above' || fix.fixSide === 'below')
    && Number.isInteger(fix.resultIndex) && fix.resultIndex >= 0 && fix.resultIndex < maxDocumentIssues
    && Number.isInteger(fix.from) && Number.isInteger(fix.to) && fix.from >= 0 && fix.from <= fix.to && fix.to <= lintMaxCharacters;
}
export function decodeLintReport(value: unknown): LintReport | null {
  const report = value as LintReport;
  return Array.isArray(report?.lint) && report.lint.length <= maxDocumentIssues
    && decodeDiagnosticsChangedEvent({ type: 'diagnosticsChanged', diagnostics: report.lint })
    && report.lint.every((item, index) => item.resultIndex === index && item.source === 'markdownlint' && validTarget(item) && typeof item.fixable === 'boolean' && item.message.length <= 512)
    && typeof report.partial === 'boolean' && (report.fixed === undefined ||
      typeof report.fixed === 'string' && report.fixed.length <= lintMaxCharacters * 2 && !report.fixed.includes('\r')) ? report : null;
}
