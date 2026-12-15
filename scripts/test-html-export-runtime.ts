import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import exportRuntime from '../src/export/runtime';
import { writeExportFile } from '../src/export/exportFile';
import { buildExportHtmlDocument } from '../src/export/exportHtmlTemplate';
import './test-export-table-of-contents';

const fixtureRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'meo-html-export-runtime-'));

try {
  const outputHtmlPath = path.join(fixtureRoot, 'diagram.html');
  const rendered = await exportRuntime.renderExportHtmlDocument({
    readingSnapshot: {
      snapshotId: 'html-runtime',
      text: '```mermaid\ngraph TD\n  A --> B\n```',
      appearance: 'light',
      uiLanguage: 'en',
      environment: { previewFontFamily: '' }
    },
    sourceDocumentPath: path.join(fixtureRoot, 'diagram.md'),
    outputFilePath: outputHtmlPath,
    target: 'html',
    shikiLanguageAssetsRoot: path.resolve('webview/dist'),
    mermaidRuntimeSrc: 'file:///missing-mermaid-runtime.js',
    baseHref: 'file:///',
    title: 'Mermaid export'
  });

  assert.equal(rendered.hasMermaid, true, 'fixture must exercise the Mermaid HTML path');

  fs.writeFileSync(outputHtmlPath, 'existing document');
  const previous = fs.openSync(outputHtmlPath, 'r');
  try {
    try {
      await exportRuntime.writeHtmlExport({ htmlDocument: rendered.htmlDocument, outputHtmlPath });
    } catch (error) {
      // Some Windows runtimes open files without delete sharing. Only this
      // specific refusal is expected while the destination is held open.
      if (process.platform !== 'win32' || !['EPERM', 'EBUSY', 'EACCES'].includes((error as NodeJS.ErrnoException).code ?? '')) throw error;
      assert.equal(fs.readFileSync(outputHtmlPath, 'utf8'), 'existing document');
      assert.deepEqual(fs.readdirSync(fixtureRoot), ['diagram.html']);
    }
    assert.equal(fs.readFileSync(previous, 'utf8'), 'existing document', 'never truncate the previous export in place');
  } finally { fs.closeSync(previous); }
  await exportRuntime.writeHtmlExport({ htmlDocument: rendered.htmlDocument, outputHtmlPath });
  const written = fs.readFileSync(outputHtmlPath, 'utf8');
  assert.equal(written, rendered.htmlDocument, 'HTML export must not require headless-browser finalization');
  assert.match(written, /class="meo-export-mermaid"/);
  assert.match(written, /data-source-b64=/);
  assert.match(written, /missing-mermaid-runtime\.js/);

  for (const extension of ['html', 'pdf', 'docx']) {
    const target = path.join(fixtureRoot, 'protected.' + extension);
    const original = Buffer.from('previous export');
    fs.writeFileSync(target, original);
    const before = fs.readdirSync(fixtureRoot);
    async function* interrupted() {
      yield Buffer.from('partial contents');
      assert.deepEqual(fs.readFileSync(target), original, 'no partial output is visible during the write');
      throw new Error('simulated interrupted write');
    }
    await assert.rejects(writeExportFile(target, interrupted()), /simulated interrupted write/);
    await assert.rejects(writeExportFile(target, new Uint8Array()), /empty file/);
    assert.deepEqual(fs.readFileSync(target), original);
    assert.deepEqual(fs.readdirSync(fixtureRoot), before, 'failure cleans up only its own temporary file');
    const versions = ['甲'.repeat(300_000), '乙'.repeat(300_000)];
    await Promise.all(versions.map(contents => writeExportFile(target, contents)));
    assert.equal(fs.readFileSync(target, 'utf8'), versions[1], 'the most recent request wins for the same path');
    assert.deepEqual(fs.readdirSync(fixtureRoot), before);
  }

  const paused = Promise.withResolvers<void>();
  const resume = Promise.withResolvers<void>();
  const target = path.join(fixtureRoot, 'queue.html');
  async function* slowFailure() {
    yield Buffer.from('partial');
    paused.resolve();
    await resume.promise;
    throw new Error('blocked writer failed');
  }
  const first = assert.rejects(writeExportFile(target, slowFailure()), /blocked writer failed/);
  await paused.promise;
  const following = writeExportFile(target, 'completed');
  const deadline = setTimeout(() => resume.reject(new Error('unrelated destination was blocked')), 5_000);
  try {
    await writeExportFile(path.join(fixtureRoot, 'other.html'), 'independent');
    assert.equal(fs.existsSync(target), false, 'same-path writers must wait while independent destinations proceed');
  } finally { clearTimeout(deadline); resume.resolve(); }
  await Promise.all([first, following]);
  assert.equal(fs.readFileSync(target, 'utf8'), 'completed', 'a failed write must not poison the queue');

  const injectedStyles = '.safe{color:green}</StYlE><script data-meo-style-injection>globalThis.__meoInjected=true</script><style>';
  const injectionProbe = buildExportHtmlDocument({
    title: 'Style raw-text safety',
    bodyHtml: '<p class="safe">safe</p>',
    stylesCss: injectedStyles,
    target: 'html',
    hasMermaid: false,
    hasMath: false
  });
  assert.match(injectionProbe, /\.safe\{color:green\}/, 'normal CSS must remain unchanged');
  assert.doesNotMatch(
    injectionProbe,
    /<\/style><script data-meo-style-injection>/i,
    'internal CSS must not terminate its containing style element'
  );

  console.log('HTML export runtime contract passed.');
} finally {
  fs.rmSync(fixtureRoot, { recursive: true, force: true });
}
