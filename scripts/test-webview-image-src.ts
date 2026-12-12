import * as path from 'node:path';
import { mock } from 'bun:test';
import { URI as TestUri } from 'vscode-uri';
import { encodeMarkdownPath } from '../src/foundation/linkDestination';

const existingFiles = new Map<string, Uint8Array>();
const fileKey = (fsPath: string) => path.sep === '\\' ? fsPath.toLowerCase() : fsPath;
let readFileCount = 0;
const reads = () => readFileCount;

mock.module('vscode', () => ({
  Uri: TestUri,
  ConfigurationTarget: { Global: 1, Workspace: 2, WorkspaceFolder: 3 },
  env: { openExternal: async () => true },
  extensions: { getExtension: () => undefined },
  workspace: {
    workspaceFolders: [],
    getWorkspaceFolder: () => undefined,
    getConfiguration: () => ({
      get: (_key: string, fallback: unknown) => fallback,
      inspect: () => undefined,
      update: async () => undefined
    }),
    fs: {
      stat: async (uri: TestUri) => {
        if (!existingFiles.has(fileKey(uri.fsPath))) throw new Error('File not found');
        return { type: 1, ctime: 0, mtime: 0, size: existingFiles.get(fileKey(uri.fsPath))!.length };
      },
      readFile: async (uri: TestUri) => {
        readFileCount += 1;
        const bytes = existingFiles.get(fileKey(uri.fsPath));
        if (!bytes) throw new Error('File not found');
        return bytes;
      }
    }
  }
}));

const {
  collectWebviewImageResourceRoots,
  resolveLocalLinkTargetUri,
  resolveWebviewImageSrc
} = await import('../src/shared/documentLinks');

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

function createWebview(localResourceRoots: TestUri[]) {
  let optionsAssignments = 0;
  let options = { enableScripts: true, localResourceRoots };
  return {
    webview: {
      get options() { return options; },
      set options(value) {
        optionsAssignments += 1;
        options = value;
      },
      asWebviewUri(uri: TestUri) {
        return { toString: () => `vscode-webview-resource:${uri.path}` };
      }
    },
    get optionsAssignments() { return optionsAssignments; }
  };
}

// URI fixtures and production node:path operations must use the same host dialect.
// CI runs these contracts on both Windows (drive paths) and Ubuntu (POSIX paths).
const fixtureRoot = TestUri.file(path.resolve(path.sep, 'meo-image-fixture')).fsPath;
const documentDirectory = path.join(fixtureRoot, 'docs');
const documentUri = TestUri.file(path.join(documentDirectory, 'test.md'));
const localImage = TestUri.file(path.join(documentDirectory, 'local.png'));
const externalImage = TestUri.file(path.join(fixtureRoot, 'Pictures', 'external.jpg'));
const newExternalImage = TestUri.file(path.join(fixtureRoot, 'Other', 'new.jpg'));
// A leading slash is document/workspace-root syntax, not a POSIX OS path.
const absoluteImageTarget = (uri: TestUri) => path.sep === '\\' ? uri.fsPath : uri.toString();
const externalTarget = absoluteImageTarget(externalImage);
existingFiles.set(fileKey(localImage.fsPath), new Uint8Array([1, 2, 3]));
existingFiles.set(fileKey(externalImage.fsPath), new Uint8Array([1, 2, 3]));
existingFiles.set(fileKey(newExternalImage.fsPath), new Uint8Array([1, 2, 3]));

const localWebview = createWebview([TestUri.file(documentDirectory)]);
const localResult = await resolveWebviewImageSrc('local.png', documentUri as never, localWebview.webview as never);
assert(localResult.startsWith('vscode-webview-resource:'), 'document-local image did not use its authorized webview URI');
assert(localWebview.optionsAssignments === 0, 'document-local image changed webview options');
assert(reads() === 0, 'document-local image was unnecessarily copied into a data URL');

for (const source of [
  './local.png', 'nested/../local.png', 'nested\\..\\local.png',
  ...(path.sep === '\\' ? [localImage.fsPath, localImage.fsPath.replace(/\\/g, '/')] : []), localImage.toString()
]) {
  const result = await resolveWebviewImageSrc(source, documentUri as never, localWebview.webview as never);
  assert(result === localResult, `local image path variant resolved differently: ${source}`);
}
const missingResult = await resolveWebviewImageSrc('missing.png', documentUri as never, localWebview.webview as never);
assert(missingResult === '', 'missing image was exposed as an authorized resource');
assert(localWebview.optionsAssignments === 0, 'local image path variants changed webview options');
assert(reads() === 0, 'local image path variants unnecessarily copied image bytes');

const collectedRoots = collectWebviewImageResourceRoots(
  `![external](${externalTarget})`,
  documentUri as never
) as unknown as TestUri[];
assert(collectedRoots.length === 1, `initial image root count was ${collectedRoots.length}`);
assert(
  collectedRoots[0].fsPath === path.dirname(externalImage.fsPath),
  `unexpected initial image root: ${collectedRoots[0].fsPath}`
);

const externalWebview = createWebview([TestUri.file(documentDirectory), ...collectedRoots]);
const externalResult = await resolveWebviewImageSrc(externalTarget, documentUri as never, externalWebview.webview as never);
assert(externalResult.startsWith('vscode-webview-resource:'), 'initial external image did not use its exact authorized URI');
assert(externalWebview.optionsAssignments === 0, 'external image changed webview options and can reload the editor');
assert(reads() === 0, `initial external image was unnecessarily copied ${readFileCount} times`);
const embeddedPreviewResult = await resolveWebviewImageSrc(
  externalTarget,
  documentUri as never,
  externalWebview.webview as never,
  { delivery: 'embedded' }
);
assert(embeddedPreviewResult === 'data:image/jpeg;base64,AQID', 'Preview did not request iframe-compatible image data');
assert(reads() === 1, 'embedded Preview image was not read exactly once');

const newExternalResult = await resolveWebviewImageSrc(
  absoluteImageTarget(newExternalImage),
  documentUri as never,
  externalWebview.webview as never
);
assert(newExternalResult === 'data:image/jpeg;base64,AQID', `unexpected new image result: ${newExternalResult.slice(0, 40)}`);
assert(externalWebview.optionsAssignments === 0, 'new external image changed webview options and can reload the editor');
assert(reads() === 2, `new external image read count was ${readFileCount}`);

// Exercise the actual Preview-to-Host seam: Markdown normalizes Windows
// backslashes to %5C before the deferred resource request reaches the resolver.
const { default: exportRuntime } = await import('../src/export/runtime');
for (const source of [externalTarget, encodeURI(externalTarget), externalImage.toString()]) {
  const preview = exportRuntime.renderPreviewDocument({
    markdownText: `![external](${source})\n\n<img src="${source}" alt="HTML external">`,
    sourceDocumentPath: documentUri.fsPath,
    uiLanguage: 'en'
  });
  const deferredSources = Array.from(preview.html.matchAll(/data-meo-deferred-image-src="([^"]+)"/g), match => match[1]!);
  assert(deferredSources.length === 2, 'Preview must preserve both local image syntaxes');
  for (const deferredSource of deferredSources) {
    const resolved = await resolveWebviewImageSrc(
      deferredSource, documentUri as never, externalWebview.webview as never,
      { delivery: 'embedded' }
    );
    assert(resolved === 'data:image/jpeg;base64,AQID',
      `Rendered Preview image did not resolve to image bytes: ${deferredSource}`);
    const direct = await resolveWebviewImageSrc(
      deferredSource, documentUri as never, externalWebview.webview as never
    );
    assert(direct === externalResult, 'Rendered local image must retain its authorized resource identity');
  }
}

assert(await resolveWebviewImageSrc('//images.example.test/image.png', documentUri as never,
  externalWebview.webview as never, { delivery: 'embedded' }) === 'https://images.example.test/image.png',
  'Protocol-relative Preview images must use the existing HTTPS normalization');

// Encoded pasted-image names retain their identity outside initial resource roots.
const specialImage = TestUri.file(path.join(path.dirname(newExternalImage.fsPath), 'images (v1) #100%', 'paste.png'));
existingFiles.set(fileKey(specialImage.fsPath), new Uint8Array([4, 5, 6]));
const specialTarget = path.sep === '\\' ? encodeURI(specialImage.fsPath.replace(/\\/g, '/')) : specialImage.toString();
const specialPath = specialTarget.replace(/[()#?]/g, character => '%' + character.charCodeAt(0).toString(16).toUpperCase());
const specialPreview = exportRuntime.renderPreviewDocument({
  markdownText: '![](' + specialPath + ')',
  sourceDocumentPath: documentUri.fsPath,
  uiLanguage: 'en'
});
const specialDeferred = /data-meo-deferred-image-src="([^"]+)"/.exec(specialPreview.html)?.[1];
assert(specialDeferred, 'Preview must preserve a pasted image with escaped path characters');
assert(await resolveWebviewImageSrc(specialDeferred, documentUri as never, externalWebview.webview as never, {delivery: 'embedded'}) === 'data:image/png;base64,BAUG',
  'The encoded external image must resolve to its actual bytes');

for (const relativePath of [
  '设计资料/截图🖼️.png',
  '设计 资料/截图(1)#50%&copy;.png',
  '设计资料/字面%E8%AE%BE.png'
]) {
  const image = TestUri.file(path.join(documentDirectory, relativePath));
  existingFiles.set(fileKey(image.fsPath), new Uint8Array([7, 8, 9]));
  const legacyDestination = encodeURI(relativePath).replace(/[()#?&]/g, character => '%' + character.charCodeAt(0).toString(16).toUpperCase());
  for (const destination of [encodeMarkdownPath(relativePath), legacyDestination]) {
    const preview = exportRuntime.renderPreviewDocument({
      markdownText: `![截图](${destination})\n\n| 图片 |\n| --- |\n| ![截图](${destination}) |`,
      sourceDocumentPath: documentUri.fsPath,
      uiLanguage: 'zh-CN'
    });
    const deferredSources = Array.from(preview.html.matchAll(/data-meo-deferred-image-src="([^"]+)"/g), match => match[1]!);
    assert(deferredSources.length === 2, 'Unicode image destinations must render in body and table Preview');
    for (const source of [destination, ...deferredSources]) {
      const resolved = await resolveWebviewImageSrc(source, documentUri as never, externalWebview.webview as never, { delivery: 'embedded' });
      assert(resolved === 'data:image/png;base64,BwgJ', 'readable and legacy destinations must load the exact image');
      const linked = await resolveLocalLinkTargetUri(source, documentUri as never);
      assert(linked?.fsPath === image.fsPath, 'Unicode destinations must also preserve link navigation and literal percent filenames');
    }
  }
}

console.log('webview image source checks passed');
