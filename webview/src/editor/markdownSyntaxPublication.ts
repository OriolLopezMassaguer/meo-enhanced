import { forceParsing, syntaxTreeAvailable } from '@codemirror/language';
import { ViewPlugin, type EditorView } from '@codemirror/view';
import { usesLargeDocumentDerivedWorkBudget } from './liveInputDerivedWork';

/** Publish already completed work before the parser's later idle receipt can
 * retire an otherwise complete presentation. forceParsing uses the public empty
 * transaction path; it does not require recognizing a private language effect. */
export const markdownSyntaxPublication = ViewPlugin.fromClass(class {
  private queued = false;
  private disposed = false;

  constructor(private readonly view: EditorView) { this.schedule(); }

  update() { this.schedule(); }

  private schedule() {
    if (this.queued || this.disposed || !usesLargeDocumentDerivedWorkBudget(this.view.state)) return;
    this.queued = true;
    queueMicrotask(() => {
      this.queued = false;
      if (this.disposed) return;
      const state = this.view.state;
      if (!usesLargeDocumentDerivedWorkBudget(state) || !syntaxTreeAvailable(state, state.doc.length)) return;
      // The entire tree is ready. Publish it without requesting a source range.
      // Even at zero timeout a nonempty prefix reopens offscreen languages
      // that CodeMirror deliberately skipped, including those before the view.
      forceParsing(this.view, 0, 0);
    });
  }

  destroy() { this.disposed = true; }
});
