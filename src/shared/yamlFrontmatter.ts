import { load as parseYaml, type LoadOptions } from 'js-yaml';

export function isYamlFrontmatterValid(source: string, listener?: LoadOptions['listener']): boolean {
  try {
    parseYaml(source, { json: false, listener });
    return true;
  } catch {
    return false;
  }
}

export function findYamlMappingSeparator(lineText: string, startOffset: number): number {
  let quote: 'single' | 'double' | null = null;
  let flowDepth = 0;

  for (let index = startOffset; index < lineText.length; index += 1) {
    const character = lineText[index];

    if (quote === 'double') {
      if (character === '\\') {
        index += 1;
      } else if (character === '"') {
        quote = null;
      }
      continue;
    }

    if (quote === 'single') {
      if (character === "'" && lineText[index + 1] === "'") {
        index += 1;
      } else if (character === "'") {
        quote = null;
      }
      continue;
    }

    if (character === '"') {
      quote = 'double';
      continue;
    }
    if (character === "'") {
      quote = 'single';
      continue;
    }
    if (character === '[' || character === '{') {
      flowDepth += 1;
      continue;
    }
    if (character === ']' || character === '}') {
      flowDepth = Math.max(0, flowDepth - 1);
      continue;
    }
    if (
      character === ':'
      && flowDepth === 0
      && (index + 1 === lineText.length || /\s/.test(lineText[index + 1] ?? ''))
    ) {
      return index;
    }
  }

  return -1;
}

export function isYamlBlockScalarValue(value: string): boolean {
  return /^[|>][1-9+-]{0,2}(?:\s+#.*)?$/.test(value.trim());
}

export function yamlIndentationWidth(line: string): number {
  let width = 0;
  for (const character of line) {
    if (character === ' ') {
      width += 1;
    } else if (character === '\t') {
      width += 2;
    } else {
      break;
    }
  }
  return width;
}

interface YamlFieldOffsets {
  keyFromOffset: number;
  keyToOffset: number;
  valueFromOffset: number | null;
}

export interface YamlArrayValue {
  fromOffset: number;
  toOffset: number;
  items: Array<{ fromOffset: number; toOffset: number; text: string }>;
}

export function yamlFrontmatterFieldOffsets(lineText: string): YamlFieldOffsets | null {
  let offset = 0;
  while (offset < lineText.length && (lineText[offset] === ' ' || lineText[offset] === '\t')) {
    offset += 1;
  }

  if (lineText[offset] === '-' && /\s/.test(lineText[offset + 1] ?? '')) {
    offset += 1;
    while (offset < lineText.length && (lineText[offset] === ' ' || lineText[offset] === '\t')) {
      offset += 1;
    }
  }

  if (offset >= lineText.length || lineText[offset] === '#') {
    return null;
  }

  const colonOffset = findYamlMappingSeparator(lineText, offset);
  if (colonOffset < 0) {
    return null;
  }

  let keyEndOffset = colonOffset;
  while (keyEndOffset > offset && (lineText[keyEndOffset - 1] === ' ' || lineText[keyEndOffset - 1] === '\t')) {
    keyEndOffset -= 1;
  }
  if (keyEndOffset <= offset) {
    return null;
  }

  let valueStartOffset = colonOffset + 1;
  while (
    valueStartOffset < lineText.length &&
    (lineText[valueStartOffset] === ' ' || lineText[valueStartOffset] === '\t')
  ) {
    valueStartOffset += 1;
  }

  return {
    keyFromOffset: offset,
    keyToOffset: colonOffset + 1,
    valueFromOffset: valueStartOffset < lineText.length ? valueStartOffset : null
  };
}

export function parseSimpleYamlFlowArrayValue(lineText: string, valueFromOffset: number | null): YamlArrayValue | null {
  if (
    valueFromOffset === null ||
    valueFromOffset < 0 ||
    valueFromOffset >= lineText.length ||
    lineText[valueFromOffset] !== '['
  ) {
    return null;
  }

  let arrayToOffset = lineText.length;
  while (arrayToOffset > valueFromOffset && (lineText[arrayToOffset - 1] === ' ' || lineText[arrayToOffset - 1] === '\t')) {
    arrayToOffset -= 1;
  }

  if (arrayToOffset <= valueFromOffset + 1 || lineText[arrayToOffset - 1] !== ']') {
    return null;
  }

  const innerFromOffset = valueFromOffset + 1;
  const innerToOffset = arrayToOffset - 1;
  if (innerToOffset <= innerFromOffset) {
    return null;
  }

  for (let i = innerFromOffset; i < innerToOffset; i += 1) {
    const ch = lineText[i];
    if (ch === '"' || ch === '\'' || ch === '[' || ch === ']' || ch === '{' || ch === '}') {
      return null;
    }
  }

  const items: Array<{ fromOffset: number; toOffset: number; text: string }> = [];
  let partFromOffset = innerFromOffset;
  for (let i = innerFromOffset; i <= innerToOffset; i += 1) {
    const atEnd = i === innerToOffset;
    if (!atEnd && lineText[i] !== ',') {
      continue;
    }

    let itemFromOffset = partFromOffset;
    let itemToOffset = i;
    while (itemFromOffset < itemToOffset && (lineText[itemFromOffset] === ' ' || lineText[itemFromOffset] === '\t')) {
      itemFromOffset += 1;
    }
    while (itemToOffset > itemFromOffset && (lineText[itemToOffset - 1] === ' ' || lineText[itemToOffset - 1] === '\t')) {
      itemToOffset -= 1;
    }

    if (itemFromOffset >= itemToOffset) {
      return null;
    }

    items.push({
      fromOffset: itemFromOffset,
      toOffset: itemToOffset,
      text: lineText.slice(itemFromOffset, itemToOffset)
    });

    partFromOffset = i + 1;
  }

  if (!items.length) {
    return null;
  }

  return {
    fromOffset: valueFromOffset,
    toOffset: arrayToOffset,
    items
  };
}
