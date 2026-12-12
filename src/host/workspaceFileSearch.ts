import * as vscode from 'vscode';
import { markdownFileExtensions } from '../foundation/markdownFileExtensions';

export const excludedDirectories = new Set(['.git', 'node_modules', 'dist', '.cache', '.obsidian']);

/** VS Code glob matching is case-sensitive on some file systems. */
export function extensionPatterns(extensions: readonly string[]): string[] {
  const suffixes = extensions.map(extension => extension.replace(/^\./, '')
    .replace(/[a-z]/g, character => '[' + character + character.toUpperCase() + ']'));
  return suffixes.map(suffix => '**/*.' + suffix);
}

export const markdownPatterns = extensionPatterns(markdownFileExtensions);
export const markdownSearchGlob = '{' + markdownPatterns.join(',') + '}';

/** A custom findFiles exclusion replaces the default files.exclude filter. */
export function workspaceSearchExcludes(root: vscode.Uri, additional: readonly string[] = []): string {
  const configured = {
    ...vscode.workspace.getConfiguration('files', root).get<Record<string, unknown>>('exclude', {}),
    ...vscode.workspace.getConfiguration('search', root).get<Record<string, unknown>>('exclude', {})
  };
  const patterns = [...excludedDirectories].map(directory => '**/' + directory + '/**');
  for (const [pattern, enabled] of Object.entries(configured)) if (enabled === true) patterns.push(pattern);
  return '{' + [...patterns, ...additional].join(',') + '}';
}
