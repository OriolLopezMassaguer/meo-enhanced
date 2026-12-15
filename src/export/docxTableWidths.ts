import { DomUtils, parseDocument } from 'htmlparser2';
import { Element, isTag } from 'domhandler';
import { planAutomaticTableWidths } from '../foundation/automaticTableWidths';
import { createTableColumnWidthSamples } from '../foundation/tableColumnWidthSamples';

const TWIPS_PER_PIXEL = 15;
const EMUS_PER_PIXEL = 9525;
const BODY_FONT_SIZE = 11 * 96 / 72;
const MINIMUM_COLUMN_WIDTH = 90;

const child = (element: Element | undefined, name: string) => element?.children.find((node): node is Element => isTag(node) && node.name === name);
const children = (element: Element | undefined, name: string) => element?.children.filter((node): node is Element => isTag(node) && node.name === name) ?? [];
const numeric = (element: Element | undefined, name: string) => Number(element?.attribs[name]) || 0;

function cellPadding(cell: Element, tableProperties: Element): number {
  const cellMargins = child(child(cell, 'w:tcPr'), 'w:tcMar');
  const tableMargins = child(tableProperties, 'w:tblCellMar');
  const sides = ['left', 'right'].map(side => {
    const margin = child(cellMargins, `w:${side}`) ?? child(tableMargins, `w:${side}`);
    return margin ? numeric(margin, 'w:w') / TWIPS_PER_PIXEL : 8;
  });
  return sides[0] + sides[1];
}

function compactCellPadding(cellProperties: Element, width: number): void {
  if (width >= MINIMUM_COLUMN_WIDTH * TWIPS_PER_PIXEL) return;
  const limit = Math.round(Math.max(1, Math.min(6, (width / TWIPS_PER_PIXEL - 18) / 2)) * TWIPS_PER_PIXEL);
  const margins = child(cellProperties, 'w:tcMar');
  for (const side of ['w:left', 'w:right']) {
    const margin = child(margins, side);
    if (margin?.attribs['w:type'] === 'dxa' && numeric(margin, 'w:w') > limit) margin.attribs['w:w'] = String(limit);
  }
}

function leftIndent(properties: Element | undefined): number | undefined {
  const indent = child(properties, 'w:ind');
  const value = indent?.attribs['w:start'] ?? indent?.attribs['w:left'];
  if (value !== undefined) return Math.max(0, Number(value) || 0);
}

function numberingIndents(xml: string | undefined): Map<string, Map<number, number>> {
  const indents = new Map<string, Map<number, number>>();
  if (!xml) return indents;
  const root = DomUtils.findOne(node => node.name === 'w:numbering', parseDocument(xml, { xmlMode: true }).children, true);
  const definitions = new Map<string, Map<number, number>>();
  for (const definition of children(root ?? undefined, 'w:abstractNum')) {
    const levels = new Map<number, number>();
    for (const level of children(definition, 'w:lvl')) {
      const indent = leftIndent(child(level, 'w:pPr'));
      if (indent !== undefined) levels.set(numeric(level, 'w:ilvl'), indent);
    }
    definitions.set(definition.attribs['w:abstractNumId'], levels);
  }
  for (const instance of children(root ?? undefined, 'w:num')) {
    const definition = definitions.get(child(instance, 'w:abstractNumId')?.attribs['w:val'] ?? '');
    if (definition) indents.set(instance.attribs['w:numId'], definition);
  }
  return indents;
}

function textAdvance(text: string, fontSize: number): number {
  let units = 0;
  for (const character of text) {
    units += /\s/u.test(character) ? 0.33
      : /[\u2e80-\u9fff\uf900-\ufaff\uff01-\uff60\u{20000}-\u{2ffff}]/u.test(character) ? 1
        : /[ilI.,'`!:|]/u.test(character) ? 0.3
          : /[MW@%]/u.test(character) ? 0.86 : 0.57;
  }
  return units * fontSize;
}

function paragraphWidth(paragraph: Element, listIndents: ReadonlyMap<string, ReadonlyMap<number, number>>): number {
  const properties = child(paragraph, 'w:pPr');
  const numbering = child(properties, 'w:numPr');
  const listId = child(numbering, 'w:numId')?.attribs['w:val'] ?? '';
  const listIndent = listIndents.get(listId)?.get(numeric(child(numbering, 'w:ilvl'), 'w:val'));
  const indent = (leftIndent(properties) ?? listIndent ?? (numbering ? 24 * TWIPS_PER_PIXEL : 0)) / TWIPS_PER_PIXEL;
  let width = 0;
  let maximum = 0;
  const measure = (element: Element, fontSize: number): void => {
    if (element.name === 'w:r') fontSize = numeric(child(child(element, 'w:rPr'), 'w:sz'), 'w:val') * 2 / 3 || fontSize;
    if (element.name === 'w:t') width += textAdvance(DomUtils.textContent(element), fontSize);
    else if (element.name === 'w:tab') width += fontSize * 2;
    else if (element.name === 'w:br' || element.name === 'w:cr') {
      maximum = Math.max(maximum, width);
      width = 0;
    } else if (element.name === 'w:drawing') {
      const extent = DomUtils.findOne(node => node.name === 'wp:extent', element.children, true);
      width += numeric(extent ?? undefined, 'cx') / EMUS_PER_PIXEL;
    } else for (const node of element.children) if (isTag(node)) measure(node, fontSize);
  };
  measure(paragraph, BODY_FONT_SIZE);
  return Math.max(maximum, width) + indent;
}

function scaleDrawings(cell: Element, availablePixels: number): void {
  for (const paragraph of children(cell, 'w:p')) {
    const drawings = DomUtils.findAll(node => node.name === 'w:drawing', paragraph.children);
    for (const drawing of drawings) {
      const extent = DomUtils.findOne(node => node.name === 'wp:extent', drawing.children, true);
      const width = numeric(extent ?? undefined, 'cx');
      const limit = Math.max(1, availablePixels) * EMUS_PER_PIXEL;
      if (!extent || width <= limit) continue;
      const scale = limit / width;
      const pictureExtents = DomUtils.findAll(node => node.name === 'a:ext' && node.parent?.type === 'tag'
        && node.parent.name === 'a:xfrm', drawing.children);
      for (const target of [extent, ...pictureExtents]) {
        for (const axis of ['cx', 'cy']) {
          if (numeric(target, axis) > 0) target.attribs[axis] = String(Math.max(1, Math.round(numeric(target, axis) * scale)));
        }
      }
    }
  }
}

/** The converter emits an equal native grid. Give Word a starting grid that
 * follows the same content priorities as Preview and keep every cell editable. */
export function applyDocxTableWidths(xml: string, numberingXml?: string): string {
  if (!xml.includes('<w:tblGrid')) return xml;
  const document = parseDocument(xml, { xmlMode: true, withStartIndices: true, withEndIndices: true });
  const tables = DomUtils.findAll(node => node.name === 'w:tbl', document.children);
  const listIndents = numberingIndents(numberingXml);
  const cellWidths = new Map<Element, number>();
  const adjusted = new Set<Element>();
  for (const table of tables) {
    const properties = child(table, 'w:tblPr');
    const grid = child(table, 'w:tblGrid');
    const width = child(properties, 'w:tblW');
    if (!properties || !grid || width?.attribs['w:type'] !== 'dxa') continue;
    let available = numeric(width, 'w:w');
    for (let parent = table.parent; parent && isTag(parent); parent = parent.parent) {
      if (parent.name !== 'w:tc') continue;
      available = Math.min(available, cellWidths.get(parent) ?? available);
      break;
    }

    let columns = children(grid, 'w:gridCol').length;
    const rows = children(table, 'w:tr').map(row => {
      const rowProperties = child(row, 'w:trPr');
      let column = numeric(child(rowProperties, 'w:gridBefore'), 'w:val');
      const cells = children(row, 'w:tc').map(cell => {
        const cellProperties = child(cell, 'w:tcPr');
        const span = Math.max(1, numeric(child(cellProperties, 'w:gridSpan'), 'w:val'));
        const slot = { cell, cellProperties, column, span };
        column += span;
        return slot;
      });
      columns = Math.max(columns, column + numeric(child(rowProperties, 'w:gridAfter'), 'w:val'));
      return { cells, heading: !!child(rowProperties, 'w:tblHeader') };
    });
    if (columns < 2 || available < columns || rows.some(row => row.cells.some(({ cellProperties }) => (
      numeric(child(cellProperties, 'w:tcW'), 'w:w') > 0
    )))) continue;

    const samples = Array.from({ length: columns }, () => createTableColumnWidthSamples());
    const headings = samples.map(() => 0);
    const spanning: { column: number; span: number; demand: number }[] = [];
    for (const row of rows) for (const { cell, cellProperties, column, span } of row.cells) {
      const merge = child(cellProperties, 'w:vMerge');
      if (merge && merge.attribs['w:val'] !== 'restart') continue;
      const content = Math.max(0, ...children(cell, 'w:p').map(paragraph => paragraphWidth(paragraph, listIndents)));
      const demand = content + cellPadding(cell, properties) + 1;
      if (span !== 1) spanning.push({ column, span, demand });
      else if (row.heading || !content) headings[column] = Math.max(headings[column], demand);
      else samples[column].add(demand);
    }
    const preferred = samples.map((sample, column) => Math.max(1, sample.widest, headings[column]));
    const typical = samples.map((sample, column) => Math.max(1, sample.typical, headings[column]));
    for (const { column, span, demand } of spanning) {
      const missing = Math.max(0, demand - preferred.slice(column, column + span).reduce((sum, value) => sum + value, 0));
      for (let index = column; index < column + span; index++) {
        preferred[index] += missing / span;
        typical[index] += missing / span;
      }
    }
    const plan = planAutomaticTableWidths(preferred, available / TWIPS_PER_PIXEL, MINIMUM_COLUMN_WIDTH, typical);
    const compressed = available < MINIMUM_COLUMN_WIDTH * columns * TWIPS_PER_PIXEL;
    let offset = 0;
    let rounded = 0;
    const widths = plan.widths.map((pixels, column) => {
      offset += pixels * TWIPS_PER_PIXEL;
      const edge = Math.min(available - (columns - column - 1), Math.max(rounded + 1, Math.round(offset)));
      const value = edge - rounded;
      rounded = edge;
      return value;
    });

    adjusted.add(table);
    width.attribs['w:w'] = String(available);
    const layout = child(properties, 'w:tblLayout');
    if (layout) layout.attribs['w:type'] = 'fixed';
    else {
      const fixed = new Element('w:tblLayout', { 'w:type': 'fixed' });
      const afterLayout = properties.children.find(node => isTag(node) && /^(?:w:tblCellMar|w:tblLook|w:tblCaption|w:tblDescription|w:tblPrChange)$/.test(node.name));
      if (afterLayout) DomUtils.prepend(afterLayout, fixed);
      else DomUtils.appendChild(properties, fixed);
    }
    for (const track of children(grid, 'w:gridCol')) DomUtils.removeElement(track);
    for (const trackWidth of widths) DomUtils.appendChild(grid, new Element('w:gridCol', { 'w:w': String(trackWidth) }));
    for (const row of rows) for (const { cell, cellProperties, column, span } of row.cells) {
      const total = widths.slice(column, column + span).reduce((sum, value) => sum + value, 0);
      const cellPr = cellProperties ?? new Element('w:tcPr', {});
      if (!cellProperties) DomUtils.prependChild(cell, cellPr);
      const previousWidth = child(cellPr, 'w:tcW');
      if (previousWidth) DomUtils.removeElement(previousWidth);
      DomUtils.prependChild(cellPr, new Element('w:tcW', { 'w:w': String(total), 'w:type': 'dxa' }));
      if (compressed) compactCellPadding(cellPr, total);
      const padding = cellPadding(cell, properties);
      const contentWidth = Math.max(1, total / TWIPS_PER_PIXEL - padding);
      cellWidths.set(cell, Math.floor(contentWidth * TWIPS_PER_PIXEL));
      scaleDrawings(cell, contentWidth);
    }
  }
  // Keep field codes and all other document XML outside the changed tables verbatim.
  const outermost = [...adjusted].filter(table => {
    for (let parent = table.parent; parent && isTag(parent); parent = parent.parent) {
      if (adjusted.has(parent)) return false;
    }
    return true;
  });
  let result = xml;
  for (const table of outermost.reverse()) {
    result = result.slice(0, table.startIndex!) + DomUtils.getOuterHTML(table, { xmlMode: true }) + result.slice(table.endIndex! + 1);
  }
  return result;
}
