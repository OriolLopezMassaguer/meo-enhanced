import { Facet, Prec, type EditorState, type Extension } from '@codemirror/state';
import { EditorView, ViewPlugin, keymap, type ViewUpdate } from '@codemirror/view';
import type { CodeActionCandidate } from '../../../src/protocol/editorServices';
import { getUiStrings } from '../application/uiLanguage';
import { editorViewportBounds } from './editorViewportBounds';
import { uiLanguageFacet } from './uiLanguage';

/** Host bridge to the code-action providers VS Code already runs for the document. */
export type QuickFixServices = {
  readonly request: (input: { readonly from: number; readonly to: number; readonly text: string }) => Promise<readonly CodeActionCandidate[] | null>;
  readonly apply: (id: string) => Promise<boolean>;
};
type QuickFixTarget = { readonly from: number; readonly to: number };
/** Finds the host-reported range under a position; the editor owns where those ranges live. */
export type QuickFixTargetLookup = (state: EditorState, pos: number) => QuickFixTarget | null;
type QuickFixConfig = QuickFixServices & { readonly targetAt: QuickFixTargetLookup };

const quickFixConfigFacet = Facet.define<QuickFixConfig, QuickFixConfig | null>({
  combine: values => values[0] ?? null
});

function targetAt(state: EditorState, pos: number): QuickFixTarget | null {
  return state.facet(quickFixConfigFacet)?.targetAt(state, pos) ?? null;
}

const quickFixMenu = ViewPlugin.fromClass(class {
  private popup: HTMLElement | null = null;
  private menu: HTMLElement | null = null;
  private target: QuickFixTarget | null = null;
  private listeners: AbortController | null = null;
  private generation = 0;

  constructor(private readonly view: EditorView) {}

  update(update: ViewUpdate) {
    if (!this.popup) return;
    if (update.docChanged || update.transactions.some(transaction => transaction.reconfigured)) this.close();
    else if (update.geometryChanged || update.viewportChanged) this.position();
  }

  open(target: QuickFixTarget) {
    const services = this.view.state.facet(quickFixConfigFacet);
    if (!services) return false;
    this.close();
    const generation = ++this.generation;
    const doc = this.view.state.doc;
    const text = doc.sliceString(target.from, target.to);
    this.target = target;
    this.mount();
    void services.request({ from: target.from, to: target.to, text }).then(actions => {
      if (generation !== this.generation || this.view.state.doc !== doc) return;
      this.render(actions ?? []);
    }, () => { if (generation === this.generation) this.render([]); });
    return true;
  }

  private labels() { return getUiStrings(this.view.state.facet(uiLanguageFacet)); }

  private mount() {
    const ownerDocument = this.view.dom.ownerDocument;
    const popup = ownerDocument.createElement('div');
    popup.className = 'meo-quick-fix';
    popup.style.visibility = 'hidden';
    const menu = ownerDocument.createElement('div');
    menu.className = 'meo-quick-fix-menu';
    menu.setAttribute('role', 'menu');
    menu.setAttribute('aria-label', this.labels().quickFix);
    popup.append(menu);
    ownerDocument.body.append(popup);
    this.popup = popup;
    this.menu = menu;
    this.renderStatus(this.labels().quickFixLoading);
    this.listeners = new AbortController();
    const options = { capture: true, signal: this.listeners.signal };
    ownerDocument.addEventListener('keydown', this.onKeyDown, options);
    ownerDocument.addEventListener('pointerdown', this.onOutsideInteraction, options);
    ownerDocument.addEventListener('scroll', this.onScroll, options);
    ownerDocument.defaultView?.addEventListener('blur', this.onWindowBlur, { signal: this.listeners.signal });
    this.position();
  }

  private renderStatus(message: string) {
    if (!this.menu) return;
    const status = this.menu.ownerDocument.createElement('div');
    status.className = 'meo-quick-fix-status';
    status.textContent = message;
    this.menu.replaceChildren(status);
  }

  private render(actions: readonly CodeActionCandidate[]) {
    const menu = this.menu;
    if (!menu) return;
    if (!actions.length) {
      this.renderStatus(this.labels().quickFixNone);
      this.position();
      return;
    }
    const ownerDocument = menu.ownerDocument;
    const ordered = [...actions.filter(action => action.preferred), ...actions.filter(action => !action.preferred)];
    menu.replaceChildren(...ordered.map(action => {
      const option = ownerDocument.createElement('button');
      option.type = 'button';
      option.tabIndex = -1;
      option.textContent = action.title;
      option.title = action.title;
      option.setAttribute('role', 'menuitem');
      if (action.preferred) option.classList.add('meo-quick-fix-preferred');
      option.addEventListener('pointermove', event => {
        if (event.pointerType === 'mouse' && ownerDocument.activeElement !== option) option.focus({ preventScroll: true });
      });
      // pointerdown keeps CodeMirror from moving the caret before the click lands.
      option.addEventListener('pointerdown', event => event.preventDefault());
      option.addEventListener('click', () => this.apply(action.id));
      return option;
    }));
    menu.querySelector<HTMLButtonElement>('button')?.focus({ preventScroll: true });
    this.position();
  }

  private apply(id: string) {
    const services = this.view.state.facet(quickFixConfigFacet);
    this.close();
    this.view.focus();
    // The host edits the TextDocument; the change returns through the normal external-edit path.
    if (services) void services.apply(id);
  }

  private onKeyDown = (event: KeyboardEvent) => {
    if (!this.popup || event.isComposing || ['Control', 'Shift', 'Alt', 'Meta'].includes(event.key)) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      this.close();
      this.view.focus();
      return;
    }
    const options = Array.from(this.menu?.querySelectorAll<HTMLButtonElement>('button') ?? []);
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      event.stopPropagation();
      if (!options.length) return;
      const current = options.indexOf(event.target as HTMLButtonElement);
      const next = current < 0 ? 0 : current + (event.key === 'ArrowDown' ? 1 : -1);
      options[(next + options.length) % options.length]?.focus({ preventScroll: true });
    } else if (event.key === 'Tab') {
      event.preventDefault();
      event.stopPropagation();
    } else if (!this.popup.contains(event.target as Node)) {
      // Typing in the editor while the menu is open dismisses it, like VS Code's lightbulb menu.
      this.close();
    }
  };

  private onOutsideInteraction = (event: PointerEvent) => {
    if (event.target instanceof Node && this.popup?.contains(event.target)) return;
    this.close();
  };

  private onWindowBlur = () => this.close();
  private onScroll = () => this.position();

  private position() {
    const popup = this.popup;
    const target = this.target;
    if (!popup || !target) return;
    this.view.requestMeasure({
      key: this,
      read: view => {
        const coords = view.coordsAtPos(target.from, 1) ?? view.coordsAtPos(view.state.selection.main.head);
        const bounds = editorViewportBounds(view);
        const viewport = view.dom.ownerDocument.documentElement;
        if (!coords || coords.bottom <= bounds.top || coords.top >= bounds.bottom) return null;
        const { width, height } = popup.getBoundingClientRect();
        const left = 8, right = viewport.clientWidth - 8, top = 8, bottom = viewport.clientHeight - 8;
        const below = coords.bottom + 4;
        const preferredTop = below + height <= bottom ? below : coords.top - 4 - height;
        return {
          x: Math.max(left, Math.min(coords.left, right - width)),
          y: Math.max(top, Math.min(preferredTop, bottom - height))
        };
      },
      write: position => {
        if (this.popup !== popup) return;
        if (!position) { this.close(); return; }
        popup.style.left = position.x + 'px';
        popup.style.top = position.y + 'px';
        popup.style.visibility = '';
      }
    });
  }

  close() {
    this.generation++;
    this.listeners?.abort();
    this.popup?.remove();
    this.popup = this.menu = this.target = this.listeners = null;
  }

  destroy() { this.close(); }
}, {
  eventHandlers: {
    contextmenu(event: MouseEvent, view: EditorView) {
      if (!view.state.facet(quickFixConfigFacet)) return false;
      const pos = view.posAtCoords({ x: event.clientX, y: event.clientY });
      const target = pos === null ? null : targetAt(view.state, pos);
      if (!target) return false;
      event.preventDefault();
      return this.open(target);
    }
  }
});

/** Ctrl/Cmd+. — list the code actions for the host-reported range under the caret. */
export function openQuickFixAtSelection(view: EditorView): boolean {
  const target = targetAt(view.state, view.state.selection.main.head);
  if (!target) return false;
  return view.plugin(quickFixMenu)?.open(target) ?? false;
}

export function quickFix(services: QuickFixServices | undefined, lookup: QuickFixTargetLookup): Extension {
  if (!services) return [];
  return [
    quickFixConfigFacet.of({ ...services, targetAt: lookup }),
    quickFixMenu,
    Prec.high(keymap.of([{ key: 'Mod-.', run: openQuickFixAtSelection }]))
  ];
}
