import { projectLintConfig } from './markdownlintConfig';
import { effectiveRules, ruleProfile } from '../protocol/markdownlintRules';
import { parentPort } from 'node:worker_threads';
import { promises as fs } from 'node:fs';
import { callbackify } from 'node:util';
import path from 'node:path';
import { main } from 'markdownlint-cli2';
import { applyFixes } from 'markdownlint-cli2/markdownlint';
import { maxDocumentIssues } from '../foundation/documentIssues';
import { lintMaxLines, lintMaxCharacters, validFix, validLintPage } from '../protocol/markdownlint';

// Declarative project files only. Both CLI2 and markdownlint's "extends"
// resolution must use the same read-only boundary, including symlinks.
async function configReader(directory) {
  const root = await fs.realpath(directory);
  const inside = (base, file) => {
    const rel = path.relative(base, file);
    if (path.isAbsolute(rel) || rel === '..' || rel.startsWith('..' + path.sep)) throw Error('Outside workspace');
  };
  const resolve = async file => {
    inside(directory, file);
    const resolved = await fs.realpath(file);
    inside(root, resolved);
    return resolved;
  };
  let remaining = 1024 * 1024;
  const readFile = async file => {
    const resolved = await resolve(file);
    const stat = await fs.stat(resolved);
    if (!stat.isFile() || (remaining -= stat.size) < 0) throw Error('Configuration too large');
    return fs.readFile(resolved, 'utf8');
  };
  const access = async file => { await resolve(file); };
  return { promises: { access, readFile }, readFile: callbackify(readFile), access: callbackify(access) };
}

// Tabs and trailing spaces may encode code blocks and hard breaks.
const saveRules = new Set(['MD012', 'MD019', 'MD047']);
async function run({ directory, file, text, fix, page = 0, rules }) {
  if (!validLintPage(page) || (fix === 'onSave' && page !== 0)) return null;
  if (fix !== undefined && !validFix(fix)) return null;
  const starts = [0];
  if (text.length > lintMaxCharacters) throw Error('Too large');
  for (let i = 0; i < text.length; i++) if (text.charCodeAt(i) === 10 && starts.push(i + 1) > lintMaxLines) throw Error('Too many lines');
  const key = file.replaceAll('\\', '/');
  const globalRules = effectiveRules(ruleProfile(rules));
  const useGlobal = Object.keys(globalRules).length && !await projectLintConfig(directory, file);
  let hits;
  await main({
    directory, argv: [':' + key], fileContents: { [key]: text },
    optionsDefault: useGlobal ? { config: globalRules } : undefined,
    noImport: true, noGlobs: true, fs: await configReader(directory),
    optionsOverride: { fix: false, outputFormatters: [[result => { hits = result.results; }]] }
  });
  const index = Math.min(page, Math.max(0, Math.ceil(hits.length / maxDocumentIssues) - 1));
  if (fix && page !== index) return null;
  const startIndex = index * maxDocumentIssues;
  const lint = hits.slice(startIndex, startIndex + maxDocumentIssues).map((hit, resultIndex) => {
    const { lineNumber, errorRange, ruleNames, ruleDescription, errorDetail } = hit;
    const start = starts[lineNumber - 1] ?? text.length;
    const end = (starts[lineNumber] ?? text.length + 1) - 1;
    const from = Math.min(start + (errorRange?.[0] ?? 1) - 1, end);
    const to = Math.min(end, from + (errorRange?.[1] ?? end - start));
    const code = ruleNames[0];
    const fixSide = hit.fixInfo && (code === 'MD022' || code === 'MD032')
      ? (hit.fixInfo.lineNumber > lineNumber ? 'below' : 'above') : undefined;
    return {
      from: from === to ? Math.max(0, from - 1) : from, to, source: 'markdownlint', code, resultIndex, fixSide,
      message: (code + ': ' + ruleDescription + (errorDetail ? ' · ' + errorDetail : '')).slice(0, 512),
      severity: hit.severity === 'warning' ? 1 : 0, fixable: !!hit.fixInfo
    };
  });
  const partial = hits.length > lint.length;
  // The local check can report the same heading jumps even on another page.
  const headingLines = [];
  const counts = {};
  if (partial) for (const hit of hits) {
    const code = hit.ruleNames[0];
    counts[code] = (counts[code] ?? 0) + 1;
    if (code === 'MD001' && headingLines.length < maxDocumentIssues) headingLines.push(hit.lineNumber);
  }
  const report = { lint, partial, page: partial ? { index, total: hits.length, headingLines, counts } : undefined };
  if (fix) {
    // Recompute on the supplied draft. Never accept an edit or path from a rule configuration.
    let selected;
    if (fix === 'onSave') {
      if (report.partial) return null;
      selected = hits.filter(hit => saveRules.has(hit.ruleNames[0]) &&
        // A project may set MD012.maximum to zero. Never join paragraphs on save.
        (hit.ruleNames[0] !== 'MD012' || hit.lineNumber > 1 && !text.slice(starts[hit.lineNumber - 2], starts[hit.lineNumber - 1]).trim()));
    } else {
      // Reconcile exact visible targets, never expand a rule to hidden matches.
      // MD022 and MD032 may report edits above and below the very same range.
      selected = fix.map(({ resultIndex, code, from, to, fixSide }) => {
        const current = lint[resultIndex];
        return current?.fixable && current.code === code && current.fixSide === fixSide && current.from === from && current.to === to
          ? hits[startIndex + resultIndex] : undefined;
      });
      if (selected.some(hit => !hit)) return null;
    }
    if (selected.some(hit => hit.fixInfo)) report.fixed = applyFixes(text, selected).replace(/\r\n?/g, '\n');
  }
  return report;
}

parentPort.on('message', async job => {
  try { parentPort.postMessage(await run(job)); }
  catch { parentPort.postMessage(null); }
});
