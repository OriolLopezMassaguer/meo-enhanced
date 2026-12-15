import * as vscode from 'vscode';
import type { UiLanguage } from '../foundation/uiLanguage';
import type { SourceSelection, SourceSelectionRange } from '../protocol/sourceSelection';

const openChatCommand = 'workbench.action.chat.open';
const [vscodeMajor = 0, vscodeMinor = 0] = vscode.version.split('.').map(Number);
// VS Code 1.105 added ranges to the Open Chat command's file attachments.
const supportsChatFileRanges = vscodeMajor > 1 || (vscodeMajor === 1 && vscodeMinor >= 105);

const selectionTargets = {
  codex: {
    label: 'Codex', extensionId: 'openai.chatgpt', command: 'chatgpt.addToThread', contextKey: 'meoEnhanced.codexEnabled'
  },
  claude: {
    label: 'Claude Code', extensionId: 'anthropic.claude-code', command: 'claude-vscode.insertAtMention', contextKey: 'meoEnhanced.claudeEnabled'
  },
  chat: {
    label: 'VS Code Chat', command: supportsChatFileRanges ? openChatCommand : 'workbench.action.chat.attachSelection'
  }
} as const;

export type NativeSelectionTarget = keyof typeof selectionTargets;

export function watchVscodeSelectionTargets(): vscode.Disposable {
  const refresh = () => {
    for (const target of Object.values(selectionTargets)) {
      if ('extensionId' in target) {
        void vscode.commands.executeCommand('setContext', target.contextKey, Boolean(vscode.extensions.getExtension(target.extensionId)));
      }
    }
  };
  const subscription = vscode.extensions.onDidChange(refresh);
  refresh();
  return subscription;
}

function checkSource(document: vscode.TextDocument, text: string, source: SourceSelectionRange): vscode.Selection | null {
  if (source.end.line >= document.lineCount) return null;
  const start = new vscode.Position(source.start.line, source.start.character);
  const end = new vscode.Position(source.end.line, source.end.character);
  const range = new vscode.Selection(start, end);
  if (!document.validateRange(range).isEqual(range) || document.getText(range).replaceAll('\r\n', '\n') !== text) return null;
  return range;
}

async function attachSourceRange(
  panel: vscode.WebviewPanel, document: vscode.TextDocument, text: string, source: SourceSelectionRange, command: string
): Promise<boolean> {
  const group = vscode.window.tabGroups.activeTabGroup;
  const original = group.activeTab;
  const uri = document.uri.toString();
  if (!panel.active || !(original?.input instanceof vscode.TabInputCustom) || original.input.uri.toString() !== uri) return false;
  const range = checkSource(document, text, source);
  if (!range) return false;

  if (command === openChatCommand) {
    await vscode.commands.executeCommand(command, {
      attachFiles: [{ uri: document.uri, range: {
        startLineNumber: range.start.line + 1,
        startColumn: range.start.character + 1,
        endLineNumber: range.end.line + 1,
        endColumn: range.end.character + 1
      } }]
    });
    return true;
  }

  const findTextTab = () => group.tabs.find(tab => tab.input instanceof vscode.TabInputText && tab.input.uri.toString() === uri);
  const previousTab = findTextTab();
  let editor: vscode.TextEditor | undefined;
  let previousSelections: readonly vscode.Selection[] | undefined;
  try {
    try {
      editor = await vscode.window.showTextDocument(document, { viewColumn: group.viewColumn, preview: previousTab?.isPreview ?? false });
    } catch {
      return false;
    }
    if (vscode.window.activeTextEditor !== editor || !group.activeTab || group.activeTab !== findTextTab()
      || !checkSource(document, text, source)) return false;

    previousSelections = editor.selections;
    editor.selection = range;
    await vscode.commands.executeCommand(command);
    return true;
  } finally {
    const textTab = findTextTab();
    if (editor && previousSelections && editor.selections.length === 1 && editor.selection.isEqual(range)) {
      editor.selections = [...previousSelections];
    }
    if (textTab && group.activeTab === textTab && vscode.window.tabGroups.activeTabGroup === group && group.tabs.includes(original)) {
      panel.reveal(group.viewColumn, true);
    }
    // VS Code can revert a dirty text tab on close, even when the custom editor stays open.
    if (textTab && !previousTab && !document.isDirty && !textTab.isDirty && group.tabs.includes(original)) {
      await vscode.window.tabGroups.close(textTab, true);
    }
  }
}

export async function sendVscodeNativeSelection(options: {
  readonly target: NativeSelectionTarget;
  readonly document: vscode.TextDocument;
  readonly panel: vscode.WebviewPanel;
  readonly readSelection: () => Promise<SourceSelection | null>;
  readonly withNativeSelectionHandoff: (operation: () => Promise<boolean>) => Promise<boolean>;
  readonly language: UiLanguage;
}): Promise<void> {
  const { target, document, panel, readSelection, withNativeSelectionHandoff, language } = options;
  const destination = selectionTargets[target];
  const { label, command } = destination;
  const chinese = language === 'zh-CN';
  const requiresExtension = 'extensionId' in destination;
  const extension = requiresExtension ? vscode.extensions.getExtension(destination.extensionId) : undefined;
  if (requiresExtension && !extension) {
    void vscode.window.showWarningMessage(chinese ? `请安装并启用 ${label} 扩展。` : `Install and enable the ${label} extension.`);
    return;
  }
  if (document.uri.scheme !== 'file') {
    void vscode.window.showWarningMessage(chinese ? `${label} 原生选区引用需要本地文件。` : `${label} selection references require a local file.`);
    return;
  }
  const selection = await readSelection();
  if (!selection) {
    void vscode.window.showWarningMessage(chinese ? '选区已失效，请重新选择文字。' : 'The selection is unavailable. Select the text again.');
    return;
  }

  try {
    await extension?.activate();
    if (!await withNativeSelectionHandoff(() => attachSourceRange(panel, document, selection.text, selection.source, command))) {
      void vscode.window.showWarningMessage(chinese ? '无法定位源码选区，请重新选择文字。' : 'Could not locate the source selection. Select the text again.');
    }
  } catch {
    void vscode.window.showErrorMessage(chinese ? `无法将选区添加到 ${label}。` : `Could not add the selection to ${label}.`);
  }
}
