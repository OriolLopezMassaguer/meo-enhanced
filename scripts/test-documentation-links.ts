import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { posix, resolve } from 'node:path';
import { DomUtils, parseDocument } from 'htmlparser2';
import { imageSize } from 'image-size';
import MarkdownIt from 'markdown-it';
import { createMarkdownHeadingAnchors } from '../src/foundation/markdownHeadingAnchor';

const root = resolve(import.meta.dir, '..');
const markdown = new MarkdownIt({ html: true });
const fixture = 'scripts/fixtures/github-readme/complex/README.md';
// Check spelling on case-insensitive hosts too. An ignored local file cannot satisfy a link in CI.
const files = new Set(execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard', '-z'],
  { cwd: root, encoding: 'utf8' }).split('\0').filter(Boolean));
const guides = [...files].filter(file => /^(?:docs\/.*|README[^/]*|CONTRIBUTING|CHANGELOG[^/]*)\.md$/i.test(file));
const anchors = new Map<string, Set<string>>();
const links: Array<{ source: string; href: string; target: string; fragment: string }> = [];
const assets = new Set<string>();

for (const source of [...guides, fixture]) {
  const doc = parseDocument(markdown.render(readFileSync(resolve(root, source), 'utf8')));
  const headings = new Set<string>();
  const anchor = createMarkdownHeadingAnchors();
  for (const element of DomUtils.findAll(() => true, doc.children)) {
    if (/^h[1-6]$/.test(element.name)) headings.add(anchor(DomUtils.textContent(element)));
    if (element.attribs.id) headings.add(element.attribs.id);
    if (!['a', 'img', 'source'].includes(element.name)) continue;
    const href = element.attribs.href || element.attribs.src;
    if (!href || /^(?:[a-z][a-z\d+.-]*:|\/\/)/i.test(href)) continue;
    // The compatibility corpus also contains intentionally invalid URLs and old file names.
    if (source === fixture && !/^(?:\.\/)?assets\//.test(href)) continue;
    const [path, fragment = ''] = href.split('#');
    const file = decodeURIComponent(path.split('?')[0]);
    const target = file ? posix.join(file.startsWith('/') ? '' : posix.dirname(source), file)
      .replace(/^\/|\/$/g, '') : source;
    links.push({ source, href, target, fragment: decodeURIComponent(fragment) });
    if (source === fixture) assets.add(target);
  }
  anchors.set(source, headings);
}

const errors = new Set<string>();
for (const { source, href, target, fragment } of links) {
  const known = files.has(target) || [...files].some(file => file.startsWith(target + '/'));
  if (!known || !existsSync(resolve(root, target))) errors.add(`${source} → missing path ${href}`);
  else if (fragment && anchors.has(target) && !anchors.get(target)!.has(fragment)) {
    errors.add(`${source} → missing heading ${href}`);
  }
}

if (!assets.size) errors.add(`${fixture} → no local assets detected`);
for (const asset of assets) {
  if (!files.has(asset) || !existsSync(resolve(root, asset))) continue;
  const { type, width, height } = imageSize(readFileSync(resolve(root, asset)));
  const expected = /placeholder-(\d+)x(\d+)\.svg$/.exec(asset);
  if (type !== 'svg' || !(width > 0 && height > 0) ||
      (expected && (width !== Number(expected[1]) || height !== Number(expected[2])))) {
    errors.add(`${asset} → unexpected dimensions or format (${width}×${height} ${type})`);
  }
}
if (errors.size) throw new Error([...errors].join('\n'));
console.log(`Checked ${guides.length} guides, ${links.length} local references and ${assets.size} fixture assets`);
