import { currentMarkdownHeadings } from '../../../src/application/markdownHeadings';
import type { LinkCandidate } from '../../../src/protocol/editorServices';
export { currentMarkdownHeadings };

export function currentHeadingSuggestions(text: string): readonly LinkCandidate[] {
  return currentMarkdownHeadings(text).map(heading => ({ label: heading.text, insert: heading.text, anchor: heading.anchor, detail: '' }));
}
