import { clipboardHtmlToMarkdown, parseClipboardHtml } from './htmlPaste';
import { externalTableCellToMarkdown, maxTableCells, maxTableCharacters, parseDelimitedTable, parseMarkdownTable } from '../application/delimitedTable';
export const meoTableClipboardMime = 'application/x-meo-table-cells+json';

export interface TableClipboardMatrix {
  readonly cells: readonly (readonly string[])[];
  readonly source: 'meo' | 'external';
}

export const tablePasteLimitEvent = 'meo-table-paste-limit';

function normalizeMatrix(value: unknown, onLimit?: () => void): string[][] | null {
  if (!Array.isArray(value) || value.length === 0) return null;
  if (value.length > maxTableCells) { onLimit?.(); return null; }
  const rows: string[][] = [];
  let width = 0;
  let count = 0;
  let characters = 0;
  for (const candidate of value) {
    if (!Array.isArray(candidate)) return null;
    const row: string[] = [];
    for (const cell of candidate) {
      if (typeof cell !== 'string') return null;
      characters += cell.length;
      if (characters > maxTableCharacters) { onLimit?.(); return null; }
      row.push(cell);
      count += 1;
      if (count > maxTableCells) { onLimit?.(); return null; }
    }
    width = Math.max(width, row.length);
    rows.push(row);
  }
  if (width === 0) return null;
  if (rows.length * width > maxTableCells) { onLimit?.(); return null; }
  return rows.map((row) => [...row, ...new Array(width - row.length).fill('')]);
}

export function serializeMeoTableClipboard(cells: readonly (readonly string[])[]): string {
  return JSON.stringify({ version: 1, cells });
}

export function parseMeoTableClipboard(value: string, onLimit?: () => void): TableClipboardMatrix | null {
  if (!value) return null;
  if (value.length > maxTableCharacters) { onLimit?.(); return null; }
  try {
    const parsed: unknown = JSON.parse(value);
    if (!parsed || typeof parsed !== 'object' || !('version' in parsed) || !('cells' in parsed)) return null;
    const payload = parsed as { readonly version: unknown; readonly cells: unknown };
    if (payload.version !== 1) return null;
    const cells = normalizeMatrix(payload.cells, onLimit);
    return cells ? { cells, source: 'meo' } : null;
  } catch {
    return null;
  }
}

/** Parses the tab-delimited clipboard shape produced by spreadsheet applications. */
export function parseTsvTableClipboard(value: string, onLimit?: () => void): TableClipboardMatrix | null {
  if (!value.includes('\t')) return null;
  const cells = parseDelimitedTable(value, '\t', onLimit);
  return cells ? { cells, source: 'external' } : null;
}

export function parseHtmlTableClipboard(value: string, preserveFormatting = false, onLimit?: () => void): TableClipboardMatrix | null {
  if (!value || typeof DOMParser === 'undefined') return null;
  if (value.length > maxTableCharacters) {
    if (/<table\b/i.test(value)) onLimit?.();
    return null;
  }
  const table = parseClipboardHtml(value)?.querySelector('table');
  if (!table) return null;
  return parseHtmlTableElement(table, preserveFormatting, onLimit);
}

/** Reuses a table from the inert clipboard fragment without parsing its HTML again. */
export function parseHtmlTableElement(table: Element, preserveFormatting = false, onLimit?: () => void): TableClipboardMatrix | null {
  const sourceRows = Array.from(table.querySelectorAll('tr')).filter(row => row.closest('table') === table);
  if (sourceRows.length > maxTableCells) { onLimit?.(); return null; }
  const rows: string[][] = [];
  const occupied = new Set<string>();
  const text = (node: Node): string => {
    if (node.nodeType === Node.TEXT_NODE) return node.textContent ?? '';
    if (!(node instanceof Element)) return '';
    if (['SCRIPT', 'STYLE', 'NOSCRIPT'].includes(node.tagName)) return '';
    if (node.tagName === 'BR') return '\n';
    const content = Array.from(node.childNodes, text).join('');
    return ['P', 'DIV'].includes(node.tagName) ? content + '\n' : content;
  };
  for (let rowIndex = 0; rowIndex < sourceRows.length; rowIndex++) {
    const row = rows[rowIndex] ??= [];
    let column = 0;
    for (const cell of Array.from(sourceRows[rowIndex].children).filter(cell => cell.tagName === 'TD' || cell.tagName === 'TH')) {
      while (occupied.has(rowIndex + ':' + column)) column++;
      const colspan = Math.max(1, Number(cell.getAttribute('colspan') ?? 1));
      const rawRowspan = Number(cell.getAttribute('rowspan') ?? 1);
      const rowspan = rawRowspan === 0 ? sourceRows.length - rowIndex : Math.max(1, rawRowspan);
      if (!Number.isInteger(colspan) || !Number.isInteger(rowspan)) return null;
      if (colspan * rowspan > maxTableCells || column + colspan > maxTableCells || rowIndex + rowspan > maxTableCells) {
        onLimit?.();
        return null;
      }
      for (let r = rowIndex; r < rowIndex + rowspan; r++) {
        const target = rows[r] ??= [];
        for (let c = column; c < column + colspan; c++) {
          const key = r + ':' + c;
          if (occupied.has(key)) return null;
          occupied.add(key);
          if (occupied.size > maxTableCells) { onLimit?.(); return null; }
          target[c] = r === rowIndex && c === column ? preserveFormatting
            ? (clipboardHtmlToMarkdown(cell) ?? '').replace(/<br>\n/g, '<br>')
            : Array.from(cell.childNodes, text).join('').replace(/\n$/, '') : '';
        }
      }
      column += colspan;
    }
  }
  const cells = normalizeMatrix(rows.map(row => Array.from({ length: row.length }, (_, index) => row[index] ?? '')), onLimit);
  return cells ? { cells, source: preserveFormatting ? 'meo' : 'external' } : null;
}

export interface TablePasteTarget {
  readonly row: number;
  readonly column: number;
  readonly height: number;
  readonly width: number;
}

export interface TablePastePlan extends TablePasteTarget {
  readonly payload: TableClipboardMatrix;
}

/** A null result leaves ordinary text to the native input. */
export function readTableCellClipboard(
  clipboard: Pick<DataTransfer, 'getData'>, preserveFormatting: boolean
): TableClipboardMatrix | 'limit' | null {
  let tooLarge = false;
  const onLimit = () => { tooLarge = true; };
  const internal = parseMeoTableClipboard(clipboard.getData(meoTableClipboardMime), onLimit);
  if (internal || tooLarge) return internal ?? 'limit';
  const html = parseHtmlTableClipboard(clipboard.getData('text/html'), preserveFormatting, onLimit);
  if (html || tooLarge) return html ?? 'limit';
  const text = clipboard.getData('text/plain');
  const tsv = parseTsvTableClipboard(text, onLimit);
  if (tsv || tooLarge) return tsv ?? 'limit';
  const markdown = parseMarkdownTable(text, onLimit);
  return markdown ? { cells: markdown.cells, source: 'meo' } : tooLarge ? 'limit' : null;
}

/** Bound the whole replacement before reading off-screen cells or committing a draft. */
export function planTablePaste(target: TablePasteTarget, payload: TableClipboardMatrix): TablePastePlan | null {
  const width = Math.max(target.width, target.column + payload.cells[0].length);
  const height = Math.max(target.height, target.row + payload.cells.length);
  return height * width > maxTableCells ? null : { ...target, width, height, payload };
}

/** Live and Source both replace a rectangular matrix and preserve existing alignment. */
export function pasteTableCells<T>(
  plan: TablePastePlan, original: readonly (readonly string[])[], alignment: readonly T[], fill: T
): { cells: string[][]; alignments: T[] } {
  const { height, width, row, column, payload } = plan;
  const cells = Array.from({ length: height }, (_, r) => {
    const values = original[r]?.slice(0, width) ?? [];
    while (values.length < width) values.push('');
    return values;
  });
  const alignments = alignment.slice(0, width);
  while (alignments.length < width) alignments.push(fill);
  payload.cells.forEach((values, r) => values.forEach((value, c) => {
    cells[row + r][column + c] = payload.source === 'meo' ? value : externalTableCellToMarkdown(value);
  }));
  return { cells, alignments };
}
