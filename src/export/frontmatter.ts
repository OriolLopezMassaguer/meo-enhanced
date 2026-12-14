import { markdownFrontmatterLineCount } from '../foundation/markdownFrontmatter';
import { sliceSourceMappedMarkdown, type SourceMappedMarkdown } from './sourceMappedMarkdown';
import {
  isYamlFrontmatterValid,
  parseSimpleYamlFlowArrayValue,
  yamlFrontmatterFieldOffsets,
  yamlIndentationWidth,
  type YamlArrayValue
} from '../shared/yamlFrontmatter';

export type ExtractedExportFrontmatter = {
  frontmatterHtml: string;
  body: SourceMappedMarkdown;
};

type RenderedFrontmatterLine = {
  kind: 'property' | 'list-item' | 'raw';
  html: string;
};

type RenderedFrontmatterProperty = {
  keyHtml: string;
  valueHtml: string;
  hasValue: boolean;
};

type FrontmatterValueKind = 'string' | 'number' | 'literal' | 'link' | 'comment';

export function extractExportFrontmatter(source: SourceMappedMarkdown, propertiesLabel: string): ExtractedExportFrontmatter {
  const lines = source.lines ?? String(source.markdown ?? '').split(/\r?\n/);
  const closingLineIndex = markdownFrontmatterLineCount(lines) - 1;
  if (closingLineIndex < 1) {
    return { frontmatterHtml: '', body: source };
  }
  const contentLines = lines.slice(1, closingLineIndex);
  const inlineArrays = parseInlineFrontmatterArrays(contentLines);
  if (!inlineArrays) {
    return {
      frontmatterHtml: renderInvalidFrontmatterSourceHtml(
        lines.slice(0, closingLineIndex + 1),
        source.sourceLines[0] ?? 1,
        source.sourceLines[closingLineIndex] ?? closingLineIndex + 1
      ),
      body: sliceSourceMappedMarkdown(source, closingLineIndex + 1)
    };
  }

  return {
    frontmatterHtml: renderFrontmatterHtml(
      contentLines,
      inlineArrays,
      source.sourceLines[0] ?? 1,
      source.sourceLines[closingLineIndex] ?? closingLineIndex + 1,
      propertiesLabel
    ),
    body: sliceSourceMappedMarkdown(source, closingLineIndex + 1)
  };
}

function parseInlineFrontmatterArrays(contentLines: string[]): Map<number, YamlArrayValue> | null {
  const arrays = new Map<number, YamlArrayValue>();
  const nodeStarts: number[] = [];
  const valid = isYamlFrontmatterValid(contentLines.join('\n'), (event, node) => {
    if (event === 'open') {
      nodeStarts.push(node.position);
      return;
    }

    const start = nodeStarts.pop();
    const line = contentLines[node.line];
    const endOffset = node.position - node.lineStart;
    if (node.kind !== 'sequence' || start === undefined || start < node.lineStart || line?.[endOffset - 1] !== ']') {
      return;
    }

    // Match the parser's range so array-like text inside a scalar stays literal.
    const startOffset = start - node.lineStart;
    const offsets = yamlFrontmatterFieldOffsets(line);
    const array = parseSimpleYamlFlowArrayValue(line, offsets?.valueFromOffset ?? null);
    if (array?.toOffset === endOffset && array.fromOffset >= startOffset && !line.slice(startOffset, array.fromOffset).trim()) {
      arrays.set(node.line, array);
    }
  });
  return valid ? arrays : null;
}

function renderFrontmatterHtml(
  contentLines: string[],
  inlineArrays: ReadonlyMap<number, YamlArrayValue>,
  sourceLine: number,
  sourceEndLine: number,
  propertiesLabel: string
): string {
  const renderedBlocks: string[] = [];
  for (let index = 0; index < contentLines.length;) {
    const line = contentLines[index] ?? '';
    const array = inlineArrays.get(index);
    const property = yamlIndentationWidth(line) === 0
      ? renderFrontmatterPropertyParts(line, array)
      : null;
    if (!property) {
      const renderedLine = renderFrontmatterLineHtml(line, array);
      renderedBlocks.push(
        `<div class="meo-export-frontmatter-line is-${renderedLine.kind}">${renderedLine.html || '&nbsp;'}</div>`
      );
      index += 1;
      continue;
    }

    const continuationHtml: string[] = [];
    let nextIndex = index + 1;
    while (nextIndex < contentLines.length) {
      const nextLine = contentLines[nextIndex] ?? '';
      if (nextLine.trim().length > 0 && yamlIndentationWidth(nextLine) === 0) break;
      continuationHtml.push(renderFrontmatterContinuationHtml(nextLine, inlineArrays.get(nextIndex)));
      nextIndex += 1;
    }
    const primaryValue = property.hasValue
      ? `<div class="meo-export-frontmatter-value-line is-primary">${property.valueHtml}</div>`
      : '';
    const continuationValues = continuationHtml.join('');
    const emptyValue = !primaryValue && !continuationValues ? '&nbsp;' : '';
    renderedBlocks.push([
      '<div class="meo-export-frontmatter-line is-property">',
      property.keyHtml,
      `<div class="meo-export-frontmatter-value-group">${primaryValue}${continuationValues}${emptyValue}</div>`,
      '</div>'
    ].join(''));
    index = nextIndex;
  }
  const linesHtml = renderedBlocks.join('');

  return [
    `<section class="meo-export-frontmatter" data-source-line="${sourceLine}" data-source-end-line="${sourceEndLine}">`,
    `<div class="meo-export-frontmatter-header"><span class="meo-export-frontmatter-header-icon" aria-hidden="true"></span><span>${escapeHtml(propertiesLabel)}</span></div>`,
    linesHtml,
    '</section>'
  ].join('');
}

function renderInvalidFrontmatterSourceHtml(lines: string[], sourceLine: number, sourceEndLine: number): string {
  return [
    `<pre class="meo-export-frontmatter-source" data-source-line="${sourceLine}" data-source-end-line="${sourceEndLine}">`,
    `<code>${escapeHtml(lines.join('\n'))}</code>`,
    '</pre>'
  ].join('');
}

function renderFrontmatterLineHtml(line: string, array: YamlArrayValue | undefined): RenderedFrontmatterLine {
  const property = renderFrontmatterPropertyParts(line, array);
  if (!property) {
    const listItem = parseYamlScalarListItem(line);
    if (listItem) {
      return {
        kind: 'list-item',
        html: [
          `<span class="meo-export-frontmatter-list-prefix" aria-hidden="true">${escapeHtml(listItem.prefix)}</span>`,
          renderFrontmatterValueHtml(listItem.value)
        ].join('')
      };
    }
    return { kind: 'raw', html: escapeHtml(line) };
  }

  return {
    kind: 'property',
    html: `${property.keyHtml}${property.valueHtml}`
  };
}

function renderFrontmatterPropertyParts(line: string, array: YamlArrayValue | undefined): RenderedFrontmatterProperty | null {
  const offsets = yamlFrontmatterFieldOffsets(line);
  if (!offsets) return null;
  const beforeKey = line.slice(0, offsets.keyFromOffset);
  const key = line.slice(offsets.keyFromOffset, offsets.keyToOffset - 1).trimEnd();
  const value = offsets.valueFromOffset === null ? '' : line.slice(offsets.valueFromOffset);
  return {
    keyHtml: [
      '<span class="meo-export-frontmatter-key-cell">',
      beforeKey ? `<span class="meo-export-frontmatter-prefix" aria-hidden="true">${escapeHtml(beforeKey)}</span>` : '',
      `<span class="meo-export-frontmatter-key">${escapeHtml(key)}</span>`,
      '</span>'
    ].join(''),
    valueHtml: array
      ? `<span class="meo-export-frontmatter-value is-string">${renderFrontmatterArrayHtml(array)}</span>`
      : renderFrontmatterValueHtml(value),
    hasValue: value.length > 0
  };
}

function renderFrontmatterContinuationHtml(line: string, array: YamlArrayValue | undefined): string {
  if (array) {
    const prefix = escapeHtml(line.slice(0, array.fromOffset));
    return `<div class="meo-export-frontmatter-value-line is-array">${prefix}${renderFrontmatterArrayHtml(array)}</div>`;
  }
  if (line.trim().length === 0) {
    return '<div class="meo-export-frontmatter-value-line is-empty">&nbsp;</div>';
  }
  const listItem = parseYamlScalarListItem(line);
  if (listItem) {
    return [
      '<div class="meo-export-frontmatter-value-line is-list-item">',
      '<span class="meo-export-frontmatter-list-prefix" aria-hidden="true">•&nbsp;</span>',
      renderFrontmatterValueHtml(listItem.value),
      '</div>'
    ].join('');
  }
  return `<div class="meo-export-frontmatter-value-line is-raw">${escapeHtml(line)}</div>`;
}

function parseYamlScalarListItem(line: string): { prefix: string; value: string } | null {
  const match = /^(\s*-\s+)(.*)$/.exec(line);
  if (!match) {
    return null;
  }
  return { prefix: match[1], value: match[2] };
}

function renderFrontmatterValueHtml(value: string): string {
  const kind = classifyFrontmatterValue(value);
  return `<span class="meo-export-frontmatter-value is-${kind}">${value ? escapeHtml(value) : '&nbsp;'}</span>`;
}

function classifyFrontmatterValue(value: string): FrontmatterValueKind {
  const trimmed = value.trim();
  if (trimmed.startsWith('#')) {
    return 'comment';
  }
  if (/^(?:true|false|null|~)$/i.test(trimmed)) {
    return 'literal';
  }
  if (/^[+-]?(?:(?:\d+(?:\.\d*)?)|(?:\.\d+))(?:e[+-]?\d+)?$/i.test(trimmed)) {
    return 'number';
  }
  if (/^(?:https?:\/\/|mailto:)/i.test(trimmed) || /^\[\[[\s\S]+\]\]$/.test(trimmed)) {
    return 'link';
  }
  return 'string';
}

function renderFrontmatterArrayHtml(array: YamlArrayValue): string {
  const pills = array.items
    .map((item) => `<span class="meo-export-frontmatter-pill">${escapeHtml(item.text)}</span>`)
    .join('');
  return `<span class="meo-export-frontmatter-array">${pills}</span>`;
}

function escapeHtml(value: string): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}
