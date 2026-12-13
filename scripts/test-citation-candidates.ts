import assert from 'node:assert/strict';
import { mock } from 'bun:test';
import { URI, Utils } from 'vscode-uri';
import { defaultInputAssistance } from '../src/foundation/editingPreferences';
import { citationKeyEnd, detectCitation, detectSuggestionContext } from '../webview/src/application/inputSuggestions';
import { decodeEditorServiceRequest } from '../src/protocol/editorServices';

// Detection: Pandoc citation syntax, but not e-mail addresses, URLs or CriticMarkup authors.
assert.equal(detectCitation('as shown [@'), '');
assert.equal(detectCitation('as shown [@Smi'), 'Smi');
assert.equal(detectCitation('@eckhart:dw2'), 'eckhart:dw2');
assert.equal(detectCitation('[see @a, p. 3; -@Lawv'), 'Lawv');
assert.equal(detectCitation('Según @Ser'), 'Ser', 'non-ASCII context and keys');
assert.equal(detectCitation('@Ñúñez'), 'Ñúñez');
assert.equal(detectCitation('write to me@exam'), null, 'e-mail addresses are not citations');
assert.equal(detectCitation('see https://example.com/@user'), null, 'URLs own their @');
assert.equal(detectCitation('[x](./docs/@file'), null, 'link destinations own their @');
assert.equal(detectCitation('text {>>@Ori'), null, 'CriticMarkup comment authors are not citations');
assert.equal(detectCitation('{>>note<<} and @Ori'), 'Ori', 'a closed comment does not hide later citations');
assert.equal(detectCitation('\\@key'), null, 'escaped @ is literal');
assert.equal(detectCitation('@@key'), null);
assert.equal(detectCitation('@-key'), null, 'a key starts with a letter, digit or underscore');
assert.equal(detectCitation('@key '), null, 'a space ends the key');
assert.deepEqual(detectSuggestionContext('[@Hei', defaultInputAssistance), { type: 'citations', query: 'Hei', target: '', length: 3, wiki: false });
assert.equal(detectSuggestionContext('[@Hei', { ...defaultInputAssistance, documentSuggestions: false }), null, 'document suggestions setting turns citations off');
assert.equal(detectSuggestionContext('[[note@x', defaultInputAssistance)?.type, 'documents', 'wiki links keep their own suggestions');
assert.equal('Smith2020], p. 3'.search(citationKeyEnd), 9, 'completion replaces only the rest of the key');
assert.equal('a:b/c-d.e x'.search(citationKeyEnd), 9);

// Protocol accepts the new kind.
assert.equal(decodeEditorServiceRequest({ type: 'editorService', requestId: 'r', action: 'links', kind: 'citations', query: 'x', target: '' })?.action, 'links');

// Host: BibTeX parsing, bibliography discovery and ranking.
const root = URI.file('D:/workspace'), files = new Map<string, string>();
let settings: Record<string, unknown> = {}, reads = 0;
const add = (path: string, text: string) => files.set(Utils.joinPath(root, path).toString(), text);
mock.module('vscode', () => ({
  Uri: { file: URI.file, parse: URI.parse, joinPath: Utils.joinPath },
  FileType: { File: 1, Directory: 2 },
  workspace: {
    textDocuments: [],
    getWorkspaceFolder: () => ({ uri: root }),
    getConfiguration: () => ({ get: (key: string, fallback: unknown) => key in settings ? settings[key] : fallback }),
    asRelativePath: (uri: URI) => uri.path.slice(root.path.length + 1),
    fs: {
      stat: async (uri: URI) => { const text = files.get(uri.toString()); if (text === undefined) throw new Error('not found'); return { type: 1, size: text.length, mtime: text.length }; },
      readFile: async (uri: URI) => { reads++; const text = files.get(uri.toString()); if (text === undefined) throw new Error('not found'); return new TextEncoder().encode(text); }
    }
  }
}));
const { parseBibtex, frontmatterBibliographies, citationCandidates } = await import('../src/host/citationCandidates');

const bib = `
@string{ pub = "Gredos" }
@comment{ ignored }
@book{wittgenstein2009,
  author    = {Wittgenstein, Ludwig},
  title     = {Tractatus logico-philosophicus {(1921)}},
  year      = 2009,
  publisher = pub
}
@article( lawvere1969,
  author = "Lawvere, F. William and Tierney, Myles",
  title = {Diagonal arguments and cartesian closed categories},
  date = {1969-05}
)
@incollection{eckhart:pr52,
  editor = {Quint, Josef and Steer, Georg and Largier, Niklaus and Sturlese, Loris},
  title = {Beati pauperes spiritu, quia ipsorum est regnum caelorum (Pr.\\ 52)},
  booktitle = {Die deutschen Werke},
  year = {1971}
}
@misc{acc, author = {G{\\"o}del, Kurt and Cort{\\'a}zar, Julio}, title = {\\textit{Über} formal}}
`;
const entries = parseBibtex(bib);
assert.deepEqual(entries.map(entry => entry.key), ['wittgenstein2009', 'lawvere1969', 'eckhart:pr52', 'acc']);
assert.deepEqual(entries[0], { key: 'wittgenstein2009', author: 'Wittgenstein', year: '2009', title: 'Tractatus logico-philosophicus (1921)' });
assert.deepEqual(entries[1], { key: 'lawvere1969', author: 'Lawvere, Tierney', year: '1969', title: 'Diagonal arguments and cartesian closed categories' });
assert.equal(entries[2].author, 'Quint, Steer, Largier et al.', 'editors stand in for missing authors');
assert.equal(entries[3].author, 'Godel, Cortazar', 'accent commands keep their letter');
assert.equal(entries[3].title, 'Über formal');

assert.deepEqual(frontmatterBibliographies('---\ntitle: x\nbibliography: [lawvere/_biblio.bib, "bib/comun.bib"]\n---\n# T'), ['lawvere/_biblio.bib', 'bib/comun.bib']);
assert.deepEqual(frontmatterBibliographies('---\nbibliography:\n  - a.bib\n  - \'b c.bib\'\nlang: es\n---\n'), ['a.bib', 'b c.bib']);
assert.deepEqual(frontmatterBibliographies('---\nbibliography: refs.bib # main\n---\n'), ['refs.bib']);
assert.deepEqual(frontmatterBibliographies('# No front matter\nbibliography: x.bib\n'), []);

add('source/articulo.md', '---\nbibliography: [lawvere/_biblio.bib, bib/comun.bib, missing.bib]\n---\nText [@');
add('source/lawvere/_biblio.bib', bib);
add('source/bib/comun.bib', '@book{wittgenstein2009, title = {Duplicate}}\n@book{heidegger1927, author = {Heidegger, Martin}, title = {Sein und Zeit}, year = {1927}}');
add('source/libro/_biblio.bib', '@book{eckhartWalshe, author = {Walshe, Maurice}, title = {The Complete Mystical Works}, year = {2009}}');
const doc = Utils.joinPath(root, 'source/articulo.md') as any;

const all = await citationCandidates('', doc);
assert.deepEqual(all.map(item => item.insert), ['acc', 'eckhart:pr52', 'heidegger1927', 'lawvere1969', 'wittgenstein2009'], 'front matter files, deduplicated by key');
assert.equal(all.find(item => item.insert === 'wittgenstein2009')?.detail, 'Wittgenstein (2009) · Tractatus logico-philosophicus (1921)', 'the first bibliography wins');
assert.equal((await citationCandidates('law', doc))[0].insert, 'lawvere1969');
assert.equal((await citationCandidates('Zeit', doc))[0].insert, 'heidegger1927', 'titles match too');
assert.equal((await citationCandidates('Tierney', doc))[0].insert, 'lawvere1969', 'authors match too');
assert.deepEqual(await citationCandidates('zzzz', doc), []);

settings = { 'PandocCiter.DefaultBibs': ['${workspaceFolder}/source/libro/_biblio.bib'] };
assert.ok((await citationCandidates('Walshe', doc)).some(item => item.insert === 'eckhartWalshe'), 'Pandoc Citer defaults are included');
settings = { 'PandocCiter.DefaultBibs': ['source/libro/_biblio.bib'], 'PandocCiter.UseDefaultBib': false };
assert.ok(!(await citationCandidates('Walshe', doc)).length, 'Pandoc Citer defaults can be turned off');
settings = { 'meoEnhanced.citations.bibliographies': ['source/libro/_biblio.bib'], 'PandocCiter.UseDefaultBib': false };
assert.ok((await citationCandidates('Walshe', doc)).length, 'MEO setting adds bibliographies');

const before = reads;
await citationCandidates('', doc);
assert.equal(reads - before, 1, 'unchanged bibliographies are parsed once; only the document is read again');
console.log('Citation candidates passed');
