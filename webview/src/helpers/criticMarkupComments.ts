import type { EditorState } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import {
  groupCriticUnits, parseCriticComment, resolveAllCriticUnits, toggleCommentResolved,
  type CriticCommentType, type CriticMark, type CriticUnit
} from '../../../src/foundation/criticMarkup';
import { criticMarksInState } from './criticMarkupSyntax';
import { resolveCriticUnitInView } from './criticMarkupReview';

export type CriticComment = Readonly<{
  id: string | null;
  author: string | null;
  date: string | null;
  resolved: boolean;
  type: CriticCommentType | null;
  /** The comment mark itself, for toggling its resolved marker. */
  mark: CriticMark;
  body: string;
  line: number;
  from: number;
  to: number;
}>;

/** Every comment mark in document order, with the highlight it is glued to included in the range. */
export function listCriticComments(state: EditorState): CriticComment[] {
  const text = state.doc.toString();
  const marks = criticMarksInState(state);
  const comments: CriticComment[] = [];
  marks.forEach((mark, index) => {
    if (mark.kind !== 'comment') return;
    const parts = parseCriticComment(text.slice(mark.from + mark.openLength, mark.to - mark.closeLength));
    const previous = marks[index - 1];
    const from = previous?.kind === 'hl' && previous.to === mark.from ? previous.from : mark.from;
    comments.push({ ...parts, mark, line: state.doc.lineAt(mark.from).number, from, to: mark.to });
  });
  return comments;
}

export type CriticChange = Readonly<{ kind: 'add' | 'del' | 'sub'; unit: CriticUnit; before: string; after: string; line: number }>;

/** Every addition, deletion and substitution in document order (nested ones included). */
export function listCriticChanges(state: EditorState): CriticChange[] {
  const text = state.doc.toString();
  const changes: CriticChange[] = [];
  for (const unit of groupCriticUnits(criticMarksInState(state))) {
    const { mark } = unit;
    if (mark.kind !== 'add' && mark.kind !== 'del' && mark.kind !== 'sub') continue;
    const from = mark.from + mark.openLength;
    const to = mark.to - mark.closeLength;
    const sep = mark.separator;
    const before = mark.kind === 'add' ? '' : text.slice(from, sep ? sep.from : to);
    const after = mark.kind === 'del' ? '' : sep ? text.slice(sep.to, to) : text.slice(from, to);
    changes.push({ kind: mark.kind, unit, before, after, line: state.doc.lineAt(mark.from).number });
  }
  return changes;
}

/** Put the cursor on a range and bring it into view. */
export function selectCriticRange(view: EditorView, from: number, to: number): void {
  view.dispatch({
    selection: { anchor: from, head: to },
    effects: EditorView.scrollIntoView(from, { y: 'center' })
  });
  view.focus();
}

export type CriticCommentsPanelStrings = Readonly<{
  title: string; empty: string; acceptAll: string; rejectAll: string; hideResolved: string; markResolved: string;
  /** Docked panel only: the changes section. */
  changes?: string; changesEmpty?: string; accept?: string; reject?: string; all?: string;
}>;

/** Accept or reject every mark in the selection, or in the whole document when nothing is selected. */
export function resolveAllInView(view: EditorView, decision: 'accept' | 'reject'): number {
  const text = view.state.doc.toString();
  const selection = view.state.selection.main;
  const units = groupCriticUnits(criticMarksInState(view.state));
  const changes = resolveAllCriticUnits(text, units, decision, selection.empty ? undefined : { from: selection.from, to: selection.to });
  if (!changes.length) return 0;
  view.dispatch({ changes, userEvent: 'input.criticReview' });
  view.focus();
  return changes.length;
}

/** Flip a comment between pending and resolved by editing its `[x] ` marker. */
export function toggleResolvedInView(view: EditorView, comment: CriticComment): void {
  view.dispatch({ changes: toggleCommentResolved(view.state.doc.toString(), comment.mark), userEvent: 'input.criticResolve' });
}

/** A popover that lists the document's comments; a row jumps to its comment. */
export function createCriticCommentsPanel(options: {
  readonly getView: () => EditorView | null;
  readonly getStrings: () => CriticCommentsPanelStrings;
  /** Live inside the sidebar instead of floating: always shown, lists changes too, stays open on jump. */
  readonly docked?: boolean;
  /** Move the editor to a range with its own scroll handling (Live needs it); falls back to a plain selection. */
  readonly reveal?: (from: number, to: number) => void;
}) {
  const docked = options.docked === true;
  const goTo = (view: EditorView, from: number, to: number): void => {
    if (options.reveal) options.reveal(from, to);
    else selectCriticRange(view, from, to);
  };
  const panel = document.createElement('div');
  panel.className = 'meo-critic-comments';
  if (docked) panel.classList.add('is-docked');
  else panel.setAttribute('role', 'dialog');
  panel.hidden = !docked;

  let hideResolved = false;
  let show: 'all' | 'changes' | 'comments' = 'all';
  const close = (): void => { if (!docked) panel.hidden = true; };
  const button = (className: string, label: string, onClick: () => void): HTMLButtonElement => {
    const control = document.createElement('button');
    control.type = 'button';
    control.className = className;
    control.textContent = label;
    control.addEventListener('click', onClick);
    return control;
  };
  const renderChanges = (view: EditorView | null, strings: CriticCommentsPanelStrings): void => {
    const heading = document.createElement('div');
    heading.className = 'meo-critic-comments-section';
    heading.textContent = strings.changes ?? '';
    panel.append(heading);
    const changes = view ? listCriticChanges(view.state) : [];
    if (!changes.length) {
      const empty = document.createElement('div');
      empty.className = 'meo-critic-comments-empty';
      empty.textContent = strings.changesEmpty ?? '';
      panel.append(empty);
      return;
    }
    const list = document.createElement('ul');
    list.className = 'meo-critic-comments-list';
    for (const change of changes) {
      const item = document.createElement('li');
      item.className = `meo-critic-comments-item meo-critic-change is-${change.kind}`;
      const row = document.createElement('button');
      row.type = 'button';
      row.className = 'meo-critic-comments-row';
      const meta = document.createElement('span');
      meta.className = 'meo-critic-comments-meta';
      meta.textContent = `${{ add: '+', del: '−', sub: '~' }[change.kind]} L${change.line}`;
      const body = document.createElement('span');
      body.className = 'meo-critic-comments-body';
      const clip = (value: string): string => (value.length > 90 ? `${value.slice(0, 90)}…` : value).replace(/\s+/g, ' ');
      if (change.before) {
        const old = document.createElement('del');
        old.textContent = clip(change.before);
        body.append(old);
      }
      if (change.before && change.after) body.append(document.createTextNode(' → '));
      if (change.after) {
        const added = document.createElement('ins');
        added.textContent = clip(change.after);
        body.append(added);
      }
      row.append(meta, body);
      row.addEventListener('click', () => {
        const current = options.getView();
        if (current) goTo(current, change.unit.from, change.unit.to);
      });
      const decide = (decision: 'accept' | 'reject', label: string, glyph: string): HTMLButtonElement => {
        const control = button(`meo-critic-change-action is-${decision}`, glyph, () => {
          const current = options.getView();
          if (current) resolveCriticUnitInView(current, change.unit, decision);
          render();
        });
        control.title = label;
        control.setAttribute('aria-label', label);
        return control;
      };
      item.append(row, decide('accept', strings.accept ?? '', '✓'), decide('reject', strings.reject ?? '', '✕'));
      list.append(item);
    }
    panel.append(list);
  };
  const renderFooter = (): void => {
    const strings = options.getStrings();
    const footer = document.createElement('div');
    footer.className = 'meo-critic-comments-footer';
    const resolveAll = (decision: 'accept' | 'reject') => () => {
      const current = options.getView();
      if (current) resolveAllInView(current, decision);
      render();
    };
    footer.append(
      button('meo-critic-comments-action is-accept', strings.acceptAll, resolveAll('accept')),
      button('meo-critic-comments-action is-reject', strings.rejectAll, resolveAll('reject'))
    );
    panel.append(footer);
  };
  const render = (): void => {
    const view = options.getView();
    const strings = options.getStrings();
    panel.replaceChildren();
    panel.setAttribute('aria-label', strings.title);
    const header = document.createElement('div');
    header.className = 'meo-critic-comments-header';
    const heading = document.createElement('span');
    heading.className = 'meo-critic-comments-title';
    heading.textContent = docked ? '' : strings.title;
    const filter = document.createElement('label');
    filter.className = 'meo-critic-comments-filter';
    const filterBox = document.createElement('input');
    filterBox.type = 'checkbox';
    filterBox.checked = hideResolved;
    filterBox.addEventListener('change', () => { hideResolved = filterBox.checked; render(); });
    filter.append(filterBox, document.createTextNode(strings.hideResolved));
    header.append(heading, filter);
    panel.append(header);
    if (docked) {
      const group = document.createElement('div');
      group.className = 'meo-critic-comments-show';
      group.setAttribute('role', 'group');
      for (const [value, label] of [['all', strings.all ?? ''], ['changes', strings.changes ?? ''], ['comments', strings.title]] as const) {
        const choice = button('meo-critic-comments-show-option', label, () => { show = value; render(); });
        choice.classList.toggle('is-active', show === value);
        choice.setAttribute('aria-pressed', show === value ? 'true' : 'false');
        group.append(choice);
      }
      panel.append(group);
    }
    if (docked && show !== 'comments') renderChanges(view, strings);
    if (docked && show === 'all') {
      const section = document.createElement('div');
      section.className = 'meo-critic-comments-section';
      section.textContent = strings.title;
      panel.append(section);
    }
    if (docked && show === 'changes') { renderFooter(); return; }
    const all = view ? listCriticComments(view.state) : [];
    const comments = hideResolved ? all.filter((comment) => !comment.resolved) : all;
    if (!comments.length) {
      const empty = document.createElement('div');
      empty.className = 'meo-critic-comments-empty';
      empty.textContent = strings.empty;
      panel.append(empty);
    } else {
      const list = document.createElement('ul');
      list.className = 'meo-critic-comments-list';
      for (const comment of comments) {
        const item = document.createElement('li');
        item.className = 'meo-critic-comments-item';
        item.classList.toggle('is-resolved', comment.resolved);
        if (comment.type) item.classList.add(`is-type-${comment.type.toLowerCase()}`);
        const check = document.createElement('input');
        check.type = 'checkbox';
        check.className = 'meo-critic-comments-check';
        check.checked = comment.resolved;
        check.setAttribute('aria-label', strings.markResolved);
        check.addEventListener('change', () => {
          const current = options.getView();
          if (current) toggleResolvedInView(current, comment);
          render();
        });
        const row = document.createElement('button');
        row.type = 'button';
        row.className = 'meo-critic-comments-row';
        const meta = document.createElement('span');
        meta.className = 'meo-critic-comments-meta';
        meta.textContent = [comment.id ? `#${comment.id}` : '', comment.author ? `@${comment.author}` : '', comment.date ?? '', comment.type ? `[${comment.type}]` : '', `L${comment.line}`]
          .filter(Boolean).join(' ');
        const body = document.createElement('span');
        body.className = 'meo-critic-comments-body';
        body.textContent = comment.body;
        row.append(meta, body);
        row.addEventListener('click', () => {
          const current = options.getView();
          if (current) goTo(current, comment.from, comment.to);
          close();
        });
        item.append(check, row);
        list.append(item);
      }
      panel.append(list);
    }
    renderFooter();
  };

  if (!docked) document.addEventListener('mousedown', (event) => {
    if (!panel.hidden && event.target instanceof Node && !panel.contains(event.target)) close();
  });
  panel.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape') return;
    event.stopPropagation();
    close();
    options.getView()?.focus();
  });

  return {
    element: panel,
    open(): void { render(); panel.hidden = false; panel.querySelector<HTMLElement>('.meo-critic-comments-row')?.focus(); },
    close,
    refresh(): void { if (!panel.hidden) render(); },
    /** Render now; used when a docked tab becomes active. */
    render,
    isOpen: () => !panel.hidden
  };
}
