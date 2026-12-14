import * as vscode from 'vscode';
import { decodeImageStorage, defaultImageStorage, previousImageStorage } from '../foundation/imageStorage';
import { createImageStorageHost, type ImageStorageContext } from './imageStorage';

export function readVscodeImageStorage(uri: vscode.Uri): ImageStorageContext {
  const config = vscode.workspace.getConfiguration('meoEnhanced', uri);
  const legacy = config.inspect<string>('imageFolder');
  const configuredFolder = legacy?.workspaceFolderValue ?? legacy?.workspaceValue ?? legacy?.globalValue;
  const value = config.get<unknown>('imageStorage');
  const imageStorage = value == null ? undefined : decodeImageStorage(value);
  if (imageStorage === null) throw new Error('Invalid imageStorage configuration.');
  return { documentFsPath: uri.scheme === 'file' ? uri.fsPath : null,
    workspaceFsPath: vscode.workspace.getWorkspaceFolder(uri)?.uri.fsPath, configuredFolder,
    ...(imageStorage ? { imageStorage } : {}) };
}

// Classify the profile before activation writes any other extension state.
// Existing profiles already have state even if the user never changed image settings.
export async function imageStorageDefaults(state: Pick<vscode.Memento, 'get' | 'keys' | 'update'>) {
  const key = 'imageStorageDefaultMode';
  let mode = state.get<string>(key);
  if (mode === undefined) {
    mode = state.keys().length ? 'default' : 'perDocument';
    await state.update(key, mode);
  }
  return mode === 'perDocument' ? defaultImageStorage : previousImageStorage;
}

export function createVscodeImageStorage(defaults = defaultImageStorage) {
  return createImageStorageHost({
    read: resource => {
      const context = readVscodeImageStorage(vscode.Uri.parse(resource));
      return context.imageStorage || context.configuredFolder?.trim() ? context : { ...context, imageStorage: defaults };
    },
    write: async (resource, preferences) => {
      const config = vscode.workspace.getConfiguration('meoEnhanced', vscode.Uri.parse(resource));
      const current = config.inspect('imageStorage');
      const legacy = config.inspect('imageFolder');
      const existing = current?.workspaceFolderValue != null || current?.workspaceValue != null || current?.globalValue != null ? current : legacy;
      const target = existing?.workspaceFolderValue !== undefined && existing.workspaceFolderValue !== null ? vscode.ConfigurationTarget.WorkspaceFolder
        : existing?.workspaceValue !== undefined && existing.workspaceValue !== null ? vscode.ConfigurationTarget.Workspace : vscode.ConfigurationTarget.Global;
      await config.update('imageStorage', preferences, target);
    },
    selectFolder: async (resource, initialDirectory) => {
      const uri = vscode.Uri.parse(resource);
      const selected = await vscode.window.showOpenDialog({
        canSelectFiles: false, canSelectFolders: true, canSelectMany: false,
        defaultUri: initialDirectory ? vscode.Uri.file(initialDirectory) : uri.scheme === 'file' ? vscode.Uri.joinPath(uri, '..') : undefined,
        openLabel: vscode.env.language.startsWith('zh') ? '选择图片文件夹' : 'Select image folder'
      });
      return selected?.[0]?.scheme === 'file' ? selected[0].fsPath : null;
    }
  });
}
