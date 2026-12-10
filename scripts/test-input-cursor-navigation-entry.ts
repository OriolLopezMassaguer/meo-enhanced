import { createEditor } from './test-editor-factory';
import { Compartment, EditorState, RangeSetBuilder, StateEffect, StateField, Transaction } from '@codemirror/state';
import { Decoration, EditorView } from '@codemirror/view';
import { markdown } from '@codemirror/lang-markdown';
import { syntaxTree } from '@codemirror/language';
import { getDetailsBlocks, toggleDetailsBlock } from '../webview/src/helpers/detailsBlocks';
import {
  detailsBlockLiveExtensions,
  detailsBlockStateExtensions
} from '../webview/src/helpers/detailsBlocks';
import {
  beginLiveInputComposition,
  completeLiveInputComposition,
  isLiveInputDerivedWorkRefresh,
  liveInputDerivedWorkExtensions,
  requestLiveInputDerivedWork,
  requestLiveInputDerivedWorkOnFrame,
  usesLargeDocumentDerivedWorkBudget
} from '../webview/src/editor/liveInputDerivedWork';
import { refreshLiveDecorationsAfterSearchEffect } from '../webview/src/liveMode';

(window as typeof window & {
  __createInputCursorEditor?: typeof createEditor;
  __getInputCursorSyntaxAncestors?: (editor: ReturnType<typeof createEditor>, position: number) => readonly string[];
  __dispatchProductionInput?: (editor: ReturnType<typeof createEditor>, from: number, insert: string, to?: number) => void;
  __toggleFirstDetails?: (editor: ReturnType<typeof createEditor>) => boolean;
  __createDetailsOperationProbe?: (parent: HTMLElement, text: string) => {
    view: EditorView;
    input(from: number, insert: string): void;
    toggle(): boolean;
    iterations(): number;
    reset(): void;
    destroy(): void;
  };
}).__createInputCursorEditor = createEditor;

(window as any).__usesInputCursorLargeBudget = (editor: ReturnType<typeof createEditor>) =>
  usesLargeDocumentDerivedWorkBudget(editor.view.state);

(window as any).__countSearchDecorations = (operation: () => void) => {
  const add = RangeSetBuilder.prototype.add;
  let count = 0;
  RangeSetBuilder.prototype.add = function(from, to, value) {
    if (value instanceof Decoration && value.spec.class?.startsWith('meo-search-match')) count++;
    return add.call(this, from, to, value);
  };
  try { operation(); }
  finally { RangeSetBuilder.prototype.add = add; }
  return count;
};

(window as typeof window & {
  __getInputCursorSyntaxAncestors?: (editor: ReturnType<typeof createEditor>, position: number) => readonly string[];
}).__getInputCursorSyntaxAncestors = (editor, position) => {
  const names: string[] = [];
  let node = syntaxTree(editor.view.state).resolveInner(position, 1);
  for (;;) {
    names.push(node.name);
    const parent = node.parent;
    if (!parent) break;
    node = parent;
  }
  return names;
};

(window as any).__observeLiveSearchRefresh = (editor: ReturnType<typeof createEditor>) => {
  const compartment = new Compartment();
  let refreshes = 0;
  editor.view.dispatch({
    effects: StateEffect.appendConfig.of(compartment.of(EditorView.updateListener.of((update) => {
      for (const transaction of update.transactions) {
        if (transaction.effects.some((effect) => effect.is(refreshLiveDecorationsAfterSearchEffect))) {
          refreshes += 1;
        }
      }
    })))
  });
  return {
    count: () => refreshes,
    reset: () => { refreshes = 0; },
    destroy: () => editor.view.dispatch({ effects: compartment.reconfigure([]) })
  };
};

(window as any).__createLiveInputConsumerProbe = (parent: HTMLElement, largeDocument = false) => {
  let throwNextRefresh = false;
  let throwNextSettle = false;
  let refreshAccepted = false;
  let refreshes = 0;
  const throwingRefreshField = StateField.define<boolean>({
    create: () => false,
    update(value, transaction) {
      if (throwNextRefresh && isLiveInputDerivedWorkRefresh(transaction)) {
        throwNextRefresh = false;
        refreshes += 1;
        throw new Error('controlled live-input refresh failure');
      }
      if (isLiveInputDerivedWorkRefresh(transaction)) {
        refreshes += 1;
        refreshAccepted = true;
        return value;
      }
      if (throwNextSettle && refreshAccepted && !transaction.docChanged) {
        throwNextSettle = false;
        refreshAccepted = false;
        throw new Error('controlled live-input settle failure');
      }
      return value;
    }
  });
  const view = new EditorView({
    parent,
    state: EditorState.create({
      doc: 'probe',
      extensions: [
        ...liveInputDerivedWorkExtensions({ largeDocument }),
        throwingRefreshField
      ]
    })
  });
  return {
    view,
    input(insert: string) {
      view.dispatch({
        changes: { from: view.state.doc.length, insert },
        annotations: Transaction.userEvent.of('input.type')
      });
    },
    request(key: object, operation: () => void) {
      requestLiveInputDerivedWork(view, key, operation);
    },
    requestOnFrame(key: object, operation: () => void) {
      requestLiveInputDerivedWorkOnFrame(view, key, operation);
    },
    beginComposition() {
      beginLiveInputComposition(view);
    },
    completeComposition() {
      completeLiveInputComposition(view);
    },
    refreshes: () => refreshes,
    failNextRefresh() {
      throwNextRefresh = true;
    },
    failNextSettle() {
      throwNextSettle = true;
    },
    destroy() {
      view.destroy();
    }
  };
};

(window as typeof window & {
  __dispatchProductionInput?: (editor: ReturnType<typeof createEditor>, from: number, insert: string, to?: number) => void;
}).__dispatchProductionInput = (editor, from, insert, to = from) => {
  editor.view.dispatch({
    changes: { from, to, insert },
    annotations: Transaction.userEvent.of('input.type')
  });
};

(window as typeof window & {
  __toggleFirstDetails?: (editor: ReturnType<typeof createEditor>) => boolean;
}).__toggleFirstDetails = (editor) => {
  const block = getDetailsBlocks(editor.view.state)[0];
  return block ? toggleDetailsBlock(editor.view, block.anchorFrom) : false;
};

(window as any).__createDetailsOperationProbe = (parent: HTMLElement, text: string) => {
  const view = new EditorView({
    parent,
    state: EditorState.create({
      doc: text,
      extensions: [
        markdown(),
        ...detailsBlockStateExtensions(),
        ...detailsBlockLiveExtensions(),
        ...liveInputDerivedWorkExtensions()
      ]
    })
  });
  const treePrototype = Object.getPrototypeOf(syntaxTree(view.state)) as { iterate: (...args: any[]) => unknown };
  const originalIterate = treePrototype.iterate;
  let iterations = 0;
  treePrototype.iterate = function(...args: any[]) {
    if (this === syntaxTree(view.state)) iterations += 1;
    return originalIterate.apply(this, args);
  };
  return {
    view,
    input(from: number, insert: string) {
      view.dispatch({
        changes: { from, insert },
        annotations: Transaction.userEvent.of('input.type')
      });
    },
    toggle() {
      const block = getDetailsBlocks(view.state)[0];
      return block ? toggleDetailsBlock(view, block.anchorFrom) : false;
    },
    iterations: () => iterations,
    reset() { iterations = 0; },
    destroy() {
      treePrototype.iterate = originalIterate;
      view.destroy();
    }
  };
};
