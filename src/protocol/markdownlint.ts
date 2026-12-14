import { maxDocumentIssues } from '../foundation/documentIssues';
import { decodeDiagnosticsChangedEvent, type SerializedDiagnostic } from './diagnostics';

export const lintModes = ['off', 'auto', 'onType', 'onSave', 'manual'] as const;
export type LintMode = typeof lintModes[number];
export const isLintMode = (value: unknown): value is LintMode => lintModes.some(mode => value === mode);
export type LintPreferences = { run: LintMode; fixOnSave: boolean };
export type MarkdownlintEvent = { type: 'markdownlintChanged'; reason: 'settings' | 'rules' | 'save' } & LintPreferences;
export type LintFix = 'all' | { code: string; from: number; to: number };
export type LintFinding = SerializedDiagnostic & { source: 'markdownlint'; code: string; fixable: boolean };
export type LintReport = { lint: LintFinding[]; partial: boolean; fixed?: string };
export const lintMaxCharacters = 600_000;
export const lintMaxLines = 16_000;

export function decodeMarkdownlintEvent(value: unknown): MarkdownlintEvent | null {
  const event = value as MarkdownlintEvent;
  return event?.type === 'markdownlintChanged' && isLintMode(event.run) && typeof event.fixOnSave === 'boolean'
    && ['settings', 'rules', 'save'].includes(event.reason) ? event : null;
}
export function validFix(value: unknown): value is LintFix {
  const fix = value as Exclude<LintFix, string>;
  return value === 'all' || typeof fix?.code === 'string' && /^MD\d{3}$/.test(fix.code)
    && Number.isInteger(fix.from) && Number.isInteger(fix.to) && fix.from >= 0 && fix.from <= fix.to && fix.to <= lintMaxCharacters;
}
export function decodeLintReport(value: unknown): LintReport | null {
  const report = value as LintReport;
  return Array.isArray(report?.lint) && report.lint.length <= maxDocumentIssues
    && decodeDiagnosticsChangedEvent({ type: 'diagnosticsChanged', diagnostics: report.lint })
    && report.lint.every(item => item.source === 'markdownlint' && validFix(item) && typeof item.fixable === 'boolean' && item.message.length <= 512)
    && typeof report.partial === 'boolean' && (report.fixed === undefined ||
      typeof report.fixed === 'string' && report.fixed.length <= lintMaxCharacters * 2 && !report.fixed.includes('\r')) ? report : null;
}
