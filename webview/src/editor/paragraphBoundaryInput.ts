import { EditorView, ViewPlugin } from '@codemirror/view';

type InputOrigin = { doc: EditorView['state']['doc']; position: number; text: string };

function readParagraphEnd(view: EditorView, text: string): InputOrigin | undefined {
  if (!/^[\p{L}\p{N}]$/u.test(text)) return;
  const { doc, selection } = view.state;
  const { head, empty } = selection.main;
  if (!empty || selection.ranges.length !== 1 || doc.sliceString(head, head + 2) !== '\n\n') return;
  const native = view.dom.ownerDocument.getSelection();
  const node = native?.anchorNode;
  const line = node?.parentElement?.closest('.cm-line');
  if (!native?.isCollapsed || !node || !line?.textContent || !view.contentDOM.contains(line)
    || view.posAtDOM(node, native.anchorOffset) !== head) return;
  return { doc, position: head, text };
}

// Chromium can move a native insertion across the newline when it represents
// the end of a rendered paragraph as a child offset on the content container.
const inputOrigin = ViewPlugin.fromClass(class {
  private events = new AbortController();
  private keyOrigin?: InputOrigin;
  insertion?: InputOrigin;

  constructor(view: EditorView) {
    const options = { capture: true, signal: this.events.signal };
    const clear = () => { this.keyOrigin = this.insertion = undefined; };
    view.dom.addEventListener('keydown', event => {
      clear();
      if (event.target === view.contentDOM && !event.isComposing && !view.composing
        && !event.ctrlKey && !event.metaKey && !event.altKey) this.keyOrigin = readParagraphEnd(view, event.key);
    }, options);
    view.dom.addEventListener('beforeinput', event => {
      const keyOrigin = this.keyOrigin;
      clear();
      if (event.target !== view.contentDOM || event.defaultPrevented || event.isComposing || view.composing
        || event.inputType !== 'insertText' || !event.data) return;
      const target = event.getTargetRanges()[0];
      if (target && (!target.collapsed || !view.contentDOM.contains(target.startContainer))) return;
      this.insertion = keyOrigin?.doc === view.state.doc && keyOrigin.text === event.data
        ? keyOrigin : readParagraphEnd(view, event.data);
    }, options);
    for (const name of ['pointerdown', 'compositionstart', 'focusout', 'keyup']) {
      view.dom.addEventListener(name, clear, options);
    }
  }

  destroy() { this.events.abort(); }
});

export const paragraphBoundaryInput = [inputOrigin, EditorView.inputHandler.of((view, from, to, text) => {
  const origin = view.plugin(inputOrigin);
  const insertion = origin?.insertion;
  if (origin) origin.insertion = undefined;
  if (!insertion || insertion.doc !== view.state.doc || view.composing || text !== insertion.text
    || from !== to || from !== insertion.position + 1 || view.state.selection.ranges.length !== 1
    || !view.state.selection.main.empty) return false;
  view.dispatch({ changes: { from: insertion.position, insert: text },
    selection: { anchor: insertion.position + text.length }, userEvent: 'input.type' });
  return true;
})];
