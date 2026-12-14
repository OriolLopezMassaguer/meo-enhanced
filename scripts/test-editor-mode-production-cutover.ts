import { importedCallCount, importedInstanceMethodCallCount } from './source-import-contracts';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const source = readFileSync(new URL('../webview/src/index.ts', import.meta.url), 'utf8');
const effectAdapterSource = readFileSync(
  new URL('../webview/src/adapters/editorModeEffectAdapter.ts', import.meta.url),
  'utf8'
);
const previewAdapterSource = readFileSync(
  new URL('../webview/src/adapters/previewWebviewAdapter.ts', import.meta.url),
  'utf8'
);
const hostSessionSource = readFileSync(
  new URL('../src/extension/panelSession.ts', import.meta.url),
  'utf8'
);

for (const legacyPattern of [
  /\blet currentMode\b/,
  /\blet lastEditableMode\b/,
  /\blet hasLocalModePreference\b/,
  /\bconst applyMode\b/,
  /\bmountInitialEditor\b/,
  /\bscheduleInitialEditorMount\b/,
  /\binitialMountRecoveryAttempted\b/,
  /\bmodeToggleShouldRestoreEditorFocus\b/
]) {
  assert.equal(legacyPattern.test(source), false, `Legacy Editor Mode rule returned: ${legacyPattern}`);
}

assert.equal(
  importedCallCount(source, 'createEditorModeApplication'),
  1
);
assert.equal(
  importedCallCount(source, 'createEditorModeEffectAdapter'),
  1
);
assert.equal(importedCallCount(source, 'createEditorModeRuntime'), 1);
assert.equal(importedInstanceMethodCallCount(source, 'createEditorModeApplication', 'dispatch'), 0);
assert.equal(importedInstanceMethodCallCount(source, 'createEditorModeEffectAdapter', 'execute'), 0);
assert.equal(
  (source.match(/\b(?:editor|preparingEditor)\.setMode\(/g) ?? []).length,
  2,
  'Only early Live and its mutually exclusive normal path may apply the editor mode'
);
const applyMode = source.slice(source.indexOf('async applyEditorMode(mode, viewport) {'));
const applyViewport = '.setMode(mode, viewport, { deferViewportRestore, openingAtTop });';
let cursor = 0;
for (const step of [
  'const preparingEditor = editor;',
  'const deferViewportRestore = deferEditorViewportUntilPreviewExit',
  'pendingEditorViewportAfterPreviewExit === viewport;',
  'if (earlyLive) preparingEditor' + applyViewport,
  'if (!isCurrent()) return;',
  'if (!earlyLive) editor' + applyViewport
]) {
  const index = applyMode.indexOf(step, cursor);
  assert.ok(index >= 0, 'Both mode paths must use the captured viewport in order: ' + step);
  cursor = index + step.length;
}
assert.equal(
  (source.match(/restoreViewport\(viewport, owner\)\s*\{\s*editor\?\.restoreViewportAnchorToken\?\.\(viewport, owner\);\s*\}/g) ?? []).length,
  1,
  'Viewport restoration must remain a single injected Effect capability'
);
assert.equal(
  (source.match(/type: 'setMode'/g) ?? []).length,
  1,
  'setMode Command may only be emitted by the injected postMode capability'
);
assert.equal(
  source.includes("type: 'toggleMode', source: 'host-command'"),
  true,
  'Host toggleMode must enter the Runtime as an Application input'
);
assert.equal(source.includes('editorModeRuntime.dispose()'), true);
assert.equal(
  /\blet\s+(?:currentMode|mode|lastEditableMode|pendingTransition|transitionSequence)\b/.test(effectAdapterSource),
  false,
  'Effect Adapter must not copy Application mode or transition state'
);
assert.equal(previewAdapterSource.includes('restoreActive'), false);
assert.equal(
  /\blet\s+mode:\s*EditorMode\b|\bgetMode:\s*\(\)\s*=>\s*mode\b/.test(hostSessionSource),
  false,
  'Host must persist accepted effects without copying the current Editor Mode owner'
);

console.log('Editor Mode production cutover guards passed');

// Formatting, renamed imports, comments and shadowed locals do not change the contract.
const renamed = "import { createEditorModeApplication as build } from './application';\n";
assert.equal(importedCallCount(renamed + 'const owner = build(\n);', 'createEditorModeApplication'), 1);
assert.equal(importedCallCount(renamed + '// build()\nconst text = "build()"; function nested(build: () => void) { build(); }', 'createEditorModeApplication'), 0);
assert.equal(importedCallCount(renamed + 'build(); build();', 'createEditorModeApplication'), 2);
assert.equal(importedInstanceMethodCallCount(renamed + 'const owner = build(); owner.dispatch({});',
  'createEditorModeApplication', 'dispatch'), 1);
assert.equal(importedInstanceMethodCallCount(renamed + 'const owner = build(); function nested(owner: any) { owner.dispatch({}); }',
  'createEditorModeApplication', 'dispatch'), 0);
assert.equal(importedInstanceMethodCallCount(renamed + 'let owner; owner = build(); owner?.dispatch({});',
  'createEditorModeApplication', 'dispatch'), 1);
for (const value of ['build()', '(build())', 'build() as any', '<any>build()', 'build()!',
  'build() satisfies unknown', '((build() as any)!)']) {
  const declaration = renamed + `const owner = ${value};`;
  assert.equal(importedCallCount(declaration, 'createEditorModeApplication'), 1);
  for (const receiver of ['owner', '(owner)', '(owner as any)!']) {
    assert.equal(importedInstanceMethodCallCount(declaration + `${receiver}.dispatch({});`,
      'createEditorModeApplication', 'dispatch'), 1, `${value}: wrapped receiver ${receiver}`);
  }
  assert.equal(importedInstanceMethodCallCount(renamed + `let owner; owner = ${value}; owner?.dispatch({});`,
    'createEditorModeApplication', 'dispatch'), 1, `${value}: assigned owner`);
  assert.equal(importedInstanceMethodCallCount(renamed + `(${value}).dispatch({});`,
    'createEditorModeApplication', 'dispatch'), 1, `${value}: direct factory result`);
  assert.equal(importedInstanceMethodCallCount(declaration + 'function nested(owner: any) { owner.dispatch({}); }',
    'createEditorModeApplication', 'dispatch'), 0, `${value}: a shadowed owner remains independent`);
  for (const target of ['(owner)', '(owner as any)', '(<any>owner)', 'owner!']) {
    assert.equal(importedInstanceMethodCallCount(renamed + `let owner; ${target} = ${value}; owner.dispatch({});`,
      'createEditorModeApplication', 'dispatch'), 1, `${value}: wrapped assignment target ${target}`);
  }
}
for (const binding of ['const owners = [build()];', 'const owner = true ? build() : null;',
  'let owner; owner ??= build();', 'let holder: any = {}; holder.owner = build();']) {
  assert.throws(() => importedInstanceMethodCallCount(renamed + binding,
    'createEditorModeApplication', 'dispatch'), /Unsupported owner binding/,
  'An unanalysed binding must block the ownership guard instead of appearing safe');
}
