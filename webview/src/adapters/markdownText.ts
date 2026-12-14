import { Text } from '@codemirror/state';
import { repeatedTextRun } from '../../../src/foundation/repeatedText';

/** Build the complete editable document from canonical LF text. Immutable
 * subtrees can be shared even when the repeated span starts halfway down
 * a line. Text.append joins the two boundary lines without adding an LF. */
export function markdownText(source: string): Text {
  const run = repeatedTextRun(source);
  const split = (value: string) => Text.of(value.split('\n'));
  if (!run || run.count > 128) return split(source);
  const { start, period, count } = run;
  const section = split(source.slice(start, start + period));
  if (section.lines === 1) return split(source);
  let doc = split(source.slice(0, start));
  for (let i = 0; i < count; i++) doc = doc.append(section);
  return doc.append(split(source.slice(start + count * period)));
}
