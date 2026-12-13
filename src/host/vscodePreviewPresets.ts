import * as vscode from 'vscode';
import { randomUUID } from 'node:crypto';
import { createPreviewPresetLibrary } from './customPreviewPresets';
import { createVscodePreviewPresetStorage, PreviewPresetPackageError, readVscodePreviewPresetFolder, writeVscodePreviewPresetPackage } from './vscodePreviewPresetStorage';
import { isPreviewPresetId, type PreviewPresetId } from '../foundation/previewPresets';
import { decodeDisabledPreviewPresets, type PreviewPresetAction, type PreviewPresetResult } from '../protocol/previewPresets';

export async function createVscodePreviewPresets(context: vscode.ExtensionContext) {
  const directory = vscode.Uri.joinPath(context.globalStorageUri, 'preview-presets');
  const library = createPreviewPresetLibrary(createVscodePreviewPresetStorage(directory));
  // A storage failure must not prevent the editor and built-in presets from opening.
  let errors: string[];
  try {
    await vscode.workspace.fs.createDirectory(directory);
    errors = await library.load();
  } catch (error) {
    errors = [error instanceof Error ? error.message : String(error)];
    library.reportError(undefined, errors[0]);
  }
  if (errors.length) void vscode.window.showWarningMessage(`${errors.length} custom preview preset(s) could not be loaded: ${errors.join('; ')}`);
  const disabledKey = 'previewPresets.disabled';
  let disabled = decodeDisabledPreviewPresets(context.globalState.get(disabledKey, [])) ?? [];
  const isAvailable = (id: PreviewPresetId) => !id.startsWith('user:') || !!library.get(id);
  const saveDisabled = async (next: PreviewPresetId[]) => {
    const available = next.filter(isAvailable);
    await context.globalState.update(disabledKey, available);
    disabled = available;
  };
  let queue: Promise<unknown> = Promise.resolve();
  async function perform(request: PreviewPresetAction): Promise<PreviewPresetResult> {
    const zh = request.language === 'zh-CN';
    if (request.action === 'guide') {
      const guide = vscode.Uri.parse(`https://github.com/huangko555/meo-enhanced/blob/main/preview-presets/${zh ? 'README.zh-CN.md' : 'README.md'}`);
      if (!await vscode.env.openExternal(guide)) throw new Error(zh ? '无法打开制作指南，请重试。' : 'Unable to open the creation guide. Please retry.');
      return { changed: false };
    }
    if (request.action === 'import') {
      const selected = await vscode.window.showOpenDialog({ canSelectFiles: false, canSelectFolders: true, canSelectMany: false, title: zh ? '选择预设文件夹' : 'Select preset folder' });
      if (!selected?.[0]) return { changed: false };
      let importId: PreviewPresetId | undefined;
      try {
        const imported = await readVscodePreviewPresetFolder(selected[0]);
        importId = `user:${imported.manifest.id}`;
        const existing = library.get(importId);
        if (existing) {
          const update = zh ? '更新' : 'Update';
          if (await vscode.window.showWarningMessage(zh ? `更新预设“${existing.name['zh-CN']}”？` : `Update preset “${existing.name.en}”?`, { modal: true }, update) !== update) return { changed: false };
        }
        const preset = await library.import(JSON.stringify(imported.manifest), async path => imported.files[path]);
        // Reimporting preserves visibility; a newly installed package starts enabled.
        if (!existing && disabled.includes(preset.id)) await saveDisabled(disabled.filter(id => id !== preset.id));
        return { changed: true, importedName: preset.name[request.language] };
      } catch (error) {
        library.reportError(error instanceof PreviewPresetPackageError ? error.preset : importId, error instanceof Error ? error.message : String(error));
        throw error;
      }
    }
    if (!('preset' in request) || !isPreviewPresetId(request.preset)) throw new Error('Preview preset is unavailable.');
    if (request.action === 'setEnabled') {
      if (request.preset === 'default') throw new Error('Default preset is always enabled.');
      if (!isAvailable(request.preset)) throw new Error('Preview preset is unavailable.');
      const next = disabled.filter(id => id !== request.preset);
      if (!request.enabled) next.push(request.preset);
      await saveDisabled(next);
      return { changed: true };
    }
    if (!request.preset.startsWith('user:')) throw new Error('Built-in presets cannot be exported or removed.');
    const preset = library.get(request.preset);
    if (!preset) throw new Error('Preview preset is unavailable.');
    if (request.action === 'remove') {
      // The Webview confirms removal before sending this action.
      await library.remove(preset.id);
      if (disabled.includes(preset.id)) await saveDisabled(disabled.filter(id => id !== preset.id));
      return { changed: true };
    }
    const target = await vscode.window.showOpenDialog({ canSelectFiles: false, canSelectFolders: true, canSelectMany: false, title: zh ? '选择预设导出目录' : 'Select preset export folder' });
    if (!target?.[0]) return { changed: false };
    const stored = library.files(preset.id)!;
    const destination = vscode.Uri.joinPath(target[0], `${stored.manifest.id}-${randomUUID().slice(0, 8)}`);
    await writeVscodePreviewPresetPackage(destination, stored);
    void vscode.window.showInformationMessage(zh ? `预设文件已导出：${destination.fsPath}` : `Preset files exported: ${destination.fsPath}`);
    return { changed: false };
  }
  return {
    ...library,
    disabled: () => disabled.filter(isAvailable),
    perform(request: PreviewPresetAction) {
      const operation = queue.then(() => perform(request));
      queue = operation.catch(() => undefined);
      return operation;
    }
  };
}
