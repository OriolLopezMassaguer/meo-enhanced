import { validGlobalRules, type GlobalRules } from '../protocol/markdownlintRules';
import { projectLintConfig } from './markdownlintConfig';
import * as path from 'node:path';
import { Worker } from 'node:worker_threads';
import * as vscode from 'vscode';
import type { EditorServiceResponse, MarkdownlintRequest } from '../protocol/editorServices';
import { decodeLintReport, isLintMode, type LintPreferences, type LintReport, type MarkdownlintEvent } from '../protocol/markdownlint';

// One engine across all panels. Serializing also bounds peak memory when VS Code restores many tabs.
let worker: Worker | undefined;
let idle: NodeJS.Timeout | undefined;
let queue = Promise.resolve();
function retire() {
  clearTimeout(idle);
  const previous = worker;
  worker = undefined;
  if (previous) void previous.terminate();
}
function dispatch(script: string, job: object, signal: AbortSignal): Promise<LintReport | null> {
  const work = queue.then(() => new Promise<LintReport | null>(resolve => {
    if (signal.aborted) return resolve(null);
    clearTimeout(idle);
    const engine = worker ??= new Worker(script, { resourceLimits: { maxOldGenerationSizeMb: 192 } });
    const finish = (value: unknown) => {
      clearTimeout(timeout);
      signal.removeEventListener('abort', cancel);
      engine.off('message', finish).off('error', cancel).off('exit', cancel);
      if (value === null) retire();
      else idle = setTimeout(retire, 30_000);
      resolve(decodeLintReport(value));
    };
    const cancel = () => finish(null);
    const timeout = setTimeout(cancel, 3500);
    signal.addEventListener('abort', cancel, { once: true });
    engine.once('error', cancel).once('exit', cancel).once('message', finish);
    engine.postMessage(job);
  })).catch(() => null);
  queue = work.then(() => {});
  return work;
}

const section = 'meoEnhanced.markdownlint';
// Serialize the compare-and-write across all open panels.
let ruleWrite = Promise.resolve();
function saveRules(base: GlobalRules, value: GlobalRules) {
  const task = ruleWrite.then(async () => {
    const config = vscode.workspace.getConfiguration(section);
    const raw = config.inspect('rules')?.globalValue;
    const current = validGlobalRules(raw) ? raw : {};
    if (JSON.stringify(current) !== JSON.stringify(base)) throw Error('Rules changed');
    await config.update('rules', Object.keys(value).length ? value : undefined, vscode.ConfigurationTarget.Global);
  });
  ruleWrite = task.catch(() => {});
  return task;
}
const writingSection = 'meoEnhanced.documentCheck';
export function createMarkdownlintSession(uri: vscode.Uri, root: string | undefined, context: vscode.ExtensionContext,
  send: (event: MarkdownlintEvent | EditorServiceResponse) => Promise<boolean>, refreshDiagnostics: () => void) {
  let active: { requestId: string; controller: AbortController } | undefined;
  let watcher: vscode.FileSystemWatcher | undefined;
  let debounce: NodeJS.Timeout | undefined;
  const settings = (): LintPreferences => {
    const config = vscode.workspace.getConfiguration(section, uri);
    const run = config.get('run');
    const rules = config.inspect('rules')?.globalValue;
    return { rules: validGlobalRules(rules) ? rules : {}, run: isLintMode(run) ? run : 'off', fixOnSave: config.get('fixOnSave') === true,
      writing: vscode.workspace.getConfiguration(writingSection, uri).get('writingSuggestions') === true };
  };
  let prefs = settings();
  function cancel() {
    active?.controller.abort();
    active = undefined;
  }
  function publish(reason: MarkdownlintEvent['reason'], initial = false) {
    if (reason === 'settings') {
      const wasEnabled = prefs.run !== 'off';
      prefs = settings();
      if (!initial && wasEnabled !== (prefs.run !== 'off')) refreshDiagnostics();
    }
    if (prefs.run === 'off') {
      watcher?.dispose();
      watcher = undefined;
      cancel();
      if (initial && !prefs.writing && !Object.keys(prefs.rules ?? {}).length && !prefs.fixOnSave || reason === 'save') return;
    } else if (!watcher && uri.scheme === 'file') {
      const base = root ?? path.dirname(uri.fsPath);
      watcher = vscode.workspace.createFileSystemWatcher(new vscode.RelativePattern(base, '**/.markdownlint{,-cli2}.{json,jsonc,yml,yaml}'));
      const refresh = () => {
        clearTimeout(debounce);
        debounce = setTimeout(() => publish('rules'), 200);
      };
      watcher.onDidCreate(refresh);
      watcher.onDidChange(refresh);
      watcher.onDidDelete(refresh);
    }
    void send({ type: 'markdownlintChanged', reason, ...prefs });
  }
  const subscription = vscode.workspace.onDidChangeConfiguration(event => {
    if (event.affectsConfiguration(section, uri) || event.affectsConfiguration(writingSection, uri)) publish('settings');
  });
  return {
    cancel,
    enabled: () => prefs.run !== 'off',
    ready: () => publish('settings', true),
    saved: () => publish('save'),
    async handle(request: MarkdownlintRequest) {
      const { requestId } = request;
      if (request.action === 'cancelMarkdownlint') {
        if (requestId === active?.requestId) cancel();
        return;
      }
      try {
        if (request.action === 'inspectLintConfig') {
          const file = uri.scheme === 'file' && await projectLintConfig(root ?? path.dirname(uri.fsPath), uri.fsPath);
          if (request.open) {
            if (!file) throw Error('Configuration no longer exists');
            await vscode.window.showTextDocument(vscode.Uri.file(file), { preview: true });
          }
          await send({ type: 'editorServiceResult', requestId, result: { ok: true, value: { text: file ? path.basename(file) : '' } } });
          return;
        }
        if (request.action === 'configureDocumentCheck') {
          if (request.change.key === 'rules') {
            await saveRules(request.change.base, request.change.value);
            await send({ type: 'editorServiceResult', requestId, result: { ok: true, value: { text: '' } } });
            return;
          }
          const { key, value } = request.change;
          const config = vscode.workspace.getConfiguration(key === 'writing' ? writingSection : section, uri);
          const name = key === 'writing' ? 'writingSuggestions' : key;
          const scope = config.inspect(name);
          const target = scope?.workspaceFolderValue !== undefined ? vscode.ConfigurationTarget.WorkspaceFolder
            : scope?.workspaceValue !== undefined ? vscode.ConfigurationTarget.Workspace : vscode.ConfigurationTarget.Global;
          await config.update(name, value, target);
          await send({ type: 'editorServiceResult', requestId, result: { ok: true, value: { text: '' } } });
          return;
        }
        cancel();
        if (prefs.run !== 'off' && uri.scheme === 'file' && (request.fix !== 'onSave' || prefs.fixOnSave)) {
          const controller = new AbortController();
          active = { requestId, controller };
          const value = await dispatch(context.asAbsolutePath('dist/markdownlintWorker.js'), {
            directory: root ?? path.dirname(uri.fsPath), file: uri.fsPath, text: request.text, page: request.page, fix: request.fix, rules: prefs.rules
          }, controller.signal);
          if (controller.signal.aborted) return;
          active = undefined;
          if (value) {
            await send({ type: 'editorServiceResult', requestId, result: { ok: true, value } });
            return;
          }
        }
      } catch { /* Do not send machine paths or rule file contents to the Webview. */ }
      await send({ type: 'editorServiceResult', requestId, result: { ok: false,
        error: { code: 'operation-failed', message: 'markdownlint unavailable' } } });
    },
    dispose() { cancel(); clearTimeout(debounce); subscription.dispose(); watcher?.dispose(); }
  };
}
