import { setShikiTheme } from '../webview/src/helpers/shikiHighlighter';
import { forceParsing } from '@codemirror/language';
import { Prec, StateEffect } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { createEditor } from './test-editor-factory';
import { getLivePresentationBand, isLiveViewportPresentationEffect } from '../webview/src/helpers/liveViewportPresentation';
import { currentSyntaxTree } from '../webview/src/helpers/markdownSyntax';

// Keep CodeMirror's projection representation inside the test-owned measuring seam.
// The driver receives only a before/after work observation, never a DecorationSet.
function captureLiveProjectionWork(editor: ReturnType<typeof createEditor>): () => boolean {
  const current = () => editor.view.state.facet(EditorView.decorations).find((source) => {
    if (typeof source === 'function') return false;
    let heading = false;
    source.between(0, 10, (_from, _to, value) => {
      if (value.spec.class === 'meo-md-h1') heading = true;
    });
    return heading;
  });
  const before = current();
  if (!before) throw Error('Live heading projection is missing');
  return () => current() !== before;
}

// A consumer measuring the first updated DOM must already see the destination
// typography. Observing after setMode returns misses a second full layout.
function observeModeTypography(view: EditorView) {
  const sizes: string[] = [];
  view.dispatch({ effects: StateEffect.appendConfig.of(Prec.highest(EditorView.updateListener.of(update => {
    if (update.transactions.some(transaction => transaction.reconfigured)) {
      sizes.push(getComputedStyle(update.view.dom).getPropertyValue('--meo-active-editor-font-size').trim());
    }
  }))) });
  sizes.length = 0;
  return sizes;
}

(globalThis as any).ModeParserReuse = { createEditor, currentSyntaxTree, forceParsing, captureLiveProjectionWork, setShikiTheme, observeModeTypography,
  getLivePresentationBand, isLiveViewportPresentationEffect };
