import * as vscode from 'vscode';
import type { CodeActionCandidate } from '../protocol/editorServices';

type CachedAction = vscode.CodeAction | vscode.Command;
type CachedActions = { readonly version: number; readonly actions: ReadonlyMap<string, CachedAction> };

/** The last quick-fix list offered per document; applying an id from an older list fails. */
const offered = new Map<string, CachedActions>();
let sequence = 0;

/** Maps a webview offset (CRLF counted as one character) back to a TextDocument offset. */
export function normalizedOffsetToDocumentOffset(documentText: string, normalizedOffset: number): number {
  let normalized = 0, index = 0;
  while (index < documentText.length && normalized < normalizedOffset) {
    index += documentText.charCodeAt(index) === 13 && documentText.charCodeAt(index + 1) === 10 ? 2 : 1;
    normalized++;
  }
  return index;
}

function openDocument(uri: vscode.Uri): vscode.TextDocument | undefined {
  const key = uri.toString();
  return vscode.workspace.textDocuments.find(document => document.uri.toString() === key);
}

const isCommand = (action: CachedAction): action is vscode.Command => typeof (action as vscode.Command).command === 'string';

export async function codeActionCandidates(uri: vscode.Uri, from: number, to: number, text: string): Promise<CodeActionCandidate[]> {
  const document = openDocument(uri);
  if (!document) return [];
  const source = document.getText();
  const range = new vscode.Range(
    document.positionAt(normalizedOffsetToDocumentOffset(source, from)),
    document.positionAt(normalizedOffsetToDocumentOffset(source, to))
  );
  // The webview can be ahead of the TextDocument; a fix for other text would edit the wrong word.
  if (document.getText(range).replace(/\r\n?/g, '\n') !== text) return [];
  const version = document.version;
  const found = await vscode.commands.executeCommand<CachedAction[] | undefined>(
    'vscode.executeCodeActionProvider', uri, range, vscode.CodeActionKind.QuickFix.value, 30
  ) ?? [];
  const actions = new Map<string, CachedAction>();
  const candidates: CodeActionCandidate[] = [];
  for (const action of found) {
    if (!action || typeof action.title !== 'string' || !action.title.trim()) continue;
    if (!isCommand(action) && (action.disabled || (!action.edit && !action.command))) continue;
    const id = `qf-${++sequence}`;
    actions.set(id, action);
    candidates.push({ id, title: action.title.slice(0, 1000), ...(!isCommand(action) && action.isPreferred ? { preferred: true } : {}) });
    if (candidates.length === 50) break;
  }
  offered.set(uri.toString(), { version, actions });
  return candidates;
}

export async function applyCodeAction(uri: vscode.Uri, id: string): Promise<void> {
  try {
    await runCodeAction(uri, id);
  } catch (error) {
    void vscode.window.showWarningMessage(`MEO Enhanced: ${error instanceof Error ? error.message : 'Quick fix failed'}`);
    throw error;
  }
}

async function runCodeAction(uri: vscode.Uri, id: string): Promise<void> {
  const cached = offered.get(uri.toString());
  const action = cached?.actions.get(id);
  if (!cached || !action) throw new Error('Quick fix is no longer available');
  offered.delete(uri.toString());
  if (openDocument(uri)?.version !== cached.version) throw new Error('Document changed before the quick fix was applied');
  if (isCommand(action)) {
    await vscode.commands.executeCommand(action.command, ...(action.arguments ?? []));
    return;
  }
  if (action.edit && !await vscode.workspace.applyEdit(action.edit)) throw new Error('Quick fix edit was rejected');
  if (action.command) await vscode.commands.executeCommand(action.command.command, ...(action.command.arguments ?? []));
}
