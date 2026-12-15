import * as vscode from 'vscode';
import { createNormalizedOffsetMapper } from '../foundation/documentText';
import type { SerializedDiagnostic } from '../protocol/diagnostics';

export type VscodeDiagnosticsAdapter = {
  read(skipMarkdownlint?: boolean): SerializedDiagnostic[];
};

/** Serializes diagnostics already owned by VS Code without creating MEO diagnostics. */
export function createVscodeDiagnosticsAdapter(document: vscode.TextDocument): VscodeDiagnosticsAdapter {
  return {
    read: skipMarkdownlint => serializeDiagnostics(document, skipMarkdownlint)
  };
}

function normalizeDiagnosticCode(code: vscode.Diagnostic['code']): string | undefined {
  if (typeof code === 'string' || typeof code === 'number') return String(code);
  if (code && typeof code === 'object' && 'value' in code) return String(code.value);
  return undefined;
}

function clampDiagnosticRange(from: number, to: number, textLength: number): { from: number; to: number } | null {
  const clampedFrom = Math.max(0, Math.min(Math.floor(from), textLength));
  let clampedTo = Math.max(0, Math.min(Math.floor(to), textLength));
  if (clampedTo < clampedFrom) clampedTo = clampedFrom;
  if (clampedTo === clampedFrom && clampedFrom < textLength) clampedTo = clampedFrom + 1;
  if (clampedTo === clampedFrom && clampedFrom > 0) return { from: clampedFrom - 1, to: clampedFrom };
  if (clampedTo === clampedFrom) return null;
  return { from: clampedFrom, to: clampedTo };
}

function serializeDiagnostics(document: vscode.TextDocument, skipMarkdownlint = false): SerializedDiagnostic[] {
  const all = vscode.languages.getDiagnostics(document.uri);
  // Filter before offset mapping. A dense file can have thousands of external findings.
  const diagnostics = skipMarkdownlint ? all.filter(item => item.source !== 'markdownlint') : all;
  if (!diagnostics.length) return [];

  const documentText = document.getText();
  const normalizedOffset = createNormalizedOffsetMapper(documentText);
  const normalizedTextLength = normalizedOffset(documentText.length);
  const serialized: SerializedDiagnostic[] = [];
  for (const diagnostic of diagnostics) {
    const from = normalizedOffset(document.offsetAt(diagnostic.range.start));
    const to = normalizedOffset(document.offsetAt(diagnostic.range.end));
    const range = clampDiagnosticRange(from, to, normalizedTextLength);
    if (!range) continue;
    const severity = diagnostic.severity;
    serialized.push({
      from: range.from,
      to: range.to,
      severity: severity === 0 || severity === 1 || severity === 2 || severity === 3 ? severity : 0,
      message: diagnostic.message,
      source: diagnostic.source,
      code: normalizeDiagnosticCode(diagnostic.code)
    });
  }
  return serialized;
}
