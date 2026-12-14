import * as path from 'node:path';
import { mock } from 'bun:test';
import { URI as TestUri } from 'vscode-uri';
import { MarkdownParser, parser } from '@lezer/markdown';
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
  collectWebviewImageResources,
  collectWebviewImageResourceRoots,
  prepareOpeningImageResources,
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

const prose = 'Text with [links](file.md) and **formatting**.\n\n'.repeat(20_000);
const withoutImages = collectWebviewImageResources(prose, documentUri as never);
assert(!withoutImages.roots.length && !withoutImages.localImages.length, 'ordinary links must not grant image access');
{
  const prefix = prose + prose;
  const tail = prefix + '![last](local.png)\n\n~~~md\n![hidden](hidden.png)\n~~~\n\n'
    + '> ![nested](./images/test-2.png)\n\n`![example](demo.png)`\n\n\\![escaped](skip.png)';
  const prepared = prepareOpeningImageResources(tail, documentUri as never);
  assert(typeof prepared.localImages === 'function' && prepared.roots.length === 0,
    'distant local images must not delay opening or grant additional roots');
  const read = prepared.localImages;
  let yielded = false;
  const loading = read(() => { assert(yielded, 'parsing must yield to editor initialization'); return false; });
  yielded = true;
  const images = await loading;
  assert(JSON.stringify(images) === JSON.stringify(collectWebviewImageResources(tail, documentUri as never).localImages)
    && images.length === 2, 'deferred dimensions must use only actual Markdown images');
  assert((await read(() => true)).length === 0, 'disposing before discovery cancels the scan');
  for (const extra of [
    '![external](../external.jpg)', '![encoded](%2e%2e/external.jpg)', '![absolute](/external.jpg)',
    '![drive](C:/external.jpg)', '![slash](..\\external.jpg)', '![nested [x]](../other.jpg)',
    '![line\nbreak](../other.jpg)', '![uri](file:///other.png)', '![title](../external.jpg "external")'
  ]) {
    const sample = tail + '\n\n' + extra;
    const opening = prepareOpeningImageResources(sample, documentUri as never);
    assert(Array.isArray(opening.localImages) && JSON.stringify(opening) === JSON.stringify(collectWebviewImageResources(sample, documentUri as never)),
      'a potential external or complex path must keep exact initial permissions: ' + extra);
  }
  assert(Array.isArray(prepareOpeningImageResources('![cover](local.png)\n\n' + tail, documentUri as never).localImages),
    'the cover must retain early image sizing even when the book has distant images');
}
{
  const parseInline = MarkdownParser.prototype.parseInline;
  let inlineCalls = 0;
  MarkdownParser.prototype.parseInline = function (text, offset) {
    inlineCalls++;
    return parseInline.call(this, text, offset);
  };
  try {
    const tail = collectWebviewImageResources(prose + '![last](local.png)', documentUri as never);
    assert(tail.localImages.length === 1 && tail.localImages[0]?.filePath === localImage.fsPath,
      'a distant image must be discovered even after skipping ordinary paragraphs');
    assert(inlineCalls === 1, 'only the last of 20,001 paragraphs should require inline parsing');
  } finally { MarkdownParser.prototype.parseInline = parseInline; }
}
const cover = collectWebviewImageResources(
  '~~~md\n![ignored](ignored.png)\n~~~\n\n' +
  `> ![nested\n> cover](${externalTarget}\n> "title")\n\n` + prose, documentUri as never);
assert(cover.localImages.length === 1 && cover.localImages[0]?.filePath === externalImage.fsPath,
  'complete the last multiline image block and exclude fenced examples before skipping the remaining prose');
const trailingFence = collectWebviewImageResources(
  `![first](${externalTarget})\n\n~~~\n![last](ignored.png)\n~~~\n\n` + prose, documentUri as never);
assert(trailingFence.localImages.length === 1 && trailingFence.localImages[0]?.filePath === externalImage.fsPath,
  'an image marker in a code fence must not grant resource access');
{
  const section = '# Chapter\n\n' + 'Ordinary **bold** and [links](read.md). '.repeat(300)
    + '\n\n> ![nested\n> image](local.png\n> "title")\n\n~~~md\n![example](../example/hidden.png)\n~~~\n\n'
    + 'Inline `![in code](../code/no.png)` and \\![escaped](../escaped/no.png).\n\n';
  const repeated = section.repeat(90);
  for (const sample of [
    repeated, repeated + '# Tail\n\n[![linked](tail.png)](link.md)',
    '~~~md\n' + repeated + '~~~\n\n![final](tail.png)',
    '<!--\n' + repeated + '-->\n\n![final](tail.png)',
    prose + prose + '## Last ![heading](tail.png)\n',
    prose + prose + '    ![indented](../hidden/no.png)\n'
  ]) {
    const expected: string[] = [];
    parser.parse(sample).iterate({ enter(node) {
      if (node.name !== 'Image') return;
      const url = node.node.getChild('URL');
      if (url) expected.push(sample.slice(url.from, url.to));
      return false;
    } });
    const actual = collectWebviewImageResources(sample, documentUri as never);
    assert(JSON.stringify(actual.localImages.map(image => image.src)) === JSON.stringify(expected),
      'Image discovery must match full Markdown parsing through the last candidate, including repeated blocks');
    assert(actual.roots.length === Number(expected.length > 0)
      && actual.roots.every(root => root.fsPath === documentDirectory), 'Ignored image examples cannot add resource roots');
  }
}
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
