import type { EditorState } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { createElement, MessageSquarePlus, Minus, PenLine, Plus, Replace } from 'lucide';
import {
  criticCommentTypes, criticTypeSlug, groupCriticUnits, parseCriticComment, resolveAllCriticUnits, toggleCommentResolved,
  type CriticCommentType, type CriticMark, type CriticMarkupKind, type CriticUnit
} from '../../../src/foundation/criticMarkup';
import { criticMarksInState } from './criticMarkupSyntax';
import { insertCriticComment, insertCriticMarkup, resolveCriticUnitInView } from './criticMarkupReview';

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

export type CriticHighlight = Readonly<{ mark: CriticMark; text: string; line: number; from: number; to: number }>;

/** Highlights that carry no comment of their own; a highlight with a glued comment is listed as that comment. */
export function listCriticHighlights(state: EditorState): CriticHighlight[] {
  const text = state.doc.toString();
  const marks = criticMarksInState(state);
  const commentStarts = new Set<number>();
  for (const mark of marks) if (mark.kind === 'comment') commentStarts.add(mark.from);
  const highlights: CriticHighlight[] = [];
  for (const mark of marks) {
    if (mark.kind !== 'hl' || commentStarts.has(mark.to)) continue;
    highlights.push({
      mark, from: mark.from, to: mark.to, line: state.doc.lineAt(mark.from).number,
      text: text.slice(mark.from + mark.openLength, mark.to - mark.closeLength)
    });
  }
  return highlights;
}

/** Mark kinds the review panel can show or hide, in display order. */
export const criticFilterKinds: readonly CriticMarkupKind[] = ['add', 'del', 'sub', 'hl', 'comment'];
/** A comment type, or `none` for a comment without a `[TYPE]` tag. */
export type CriticTypeKey = CriticCommentType | 'none';
export const criticFilterTypes: readonly CriticTypeKey[] = [...criticCommentTypes, 'none'];

/** What the review panel hides. Nothing hidden is the default, so a new kind of mark is never lost. */
export type CriticFilter = Readonly<{
  hiddenKinds: ReadonlySet<CriticMarkupKind>;
  hiddenTypes: ReadonlySet<CriticTypeKey>;
  hideResolved: boolean;
}>;

export const noCriticFilter: CriticFilter = { hiddenKinds: new Set(), hiddenTypes: new Set(), hideResolved: false };

/** Whether any kind, type or resolved comment is currently hidden. */
export function isCriticFilterActive(filter: CriticFilter): boolean {
  return filter.hiddenKinds.size > 0 || filter.hiddenTypes.size > 0 || filter.hideResolved;
}

/** The same set with `value` added when absent, removed when present. */
export function toggleCriticFilterValue<T>(values: ReadonlySet<T>, value: T): Set<T> {
  const next = new Set(values);
  if (!next.delete(value)) next.add(value);
  return next;
}

export function filterCriticChanges(changes: readonly CriticChange[], filter: CriticFilter): CriticChange[] {
  return changes.filter((change) => !filter.hiddenKinds.has(change.kind));
}

export function filterCriticHighlights(highlights: readonly CriticHighlight[], filter: CriticFilter): CriticHighlight[] {
  return filter.hiddenKinds.has('hl') ? [] : [...highlights];
}

export function filterCriticComments(comments: readonly CriticComment[], filter: CriticFilter): CriticComment[] {
  if (filter.hiddenKinds.has('comment')) return [];
  return comments.filter((comment) =>
    !(filter.hideResolved && comment.resolved) && !filter.hiddenTypes.has(comment.type ?? 'none'));
}

export type CriticCounts = Readonly<{
  kinds: Readonly<Record<CriticMarkupKind, number>>;
  types: Readonly<Record<CriticTypeKey, number>>;
}>;

/** How many marks of each kind, and how many comments of each type, the document holds (before filtering). */
export function countCriticMarks(
  changes: readonly CriticChange[], highlights: readonly CriticHighlight[], comments: readonly CriticComment[]
): CriticCounts {
  const kinds: Record<CriticMarkupKind, number> = { add: 0, del: 0, sub: 0, hl: highlights.length, comment: comments.length };
  for (const change of changes) kinds[change.kind] += 1;
  const types = Object.fromEntries(criticFilterTypes.map((type) => [type, 0])) as Record<CriticTypeKey, number>;
  for (const comment of comments) types[comment.type ?? 'none'] += 1;
  return { kinds, types };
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
  /** Docked panel only: the changes section, the filter chips and the insert row. */
  changes?: string; changesEmpty?: string; accept?: string; reject?: string;
  kindAdd?: string; kindDel?: string; kindSub?: string; kindHl?: string; kindComment?: string;
  insertAdd?: string; insertDel?: string; insertSub?: string; insertHl?: string; insertComment?: string;
  noType?: string; filterLabel?: string; insertLabel?: string; resetFilters?: string;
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

const KIND_COLOR: Readonly<Record<CriticMarkupKind, string>> = {
  add: 'var(--meo-critic-add)', del: 'var(--meo-critic-del)', sub: 'var(--meo-critic-sub)',
  hl: 'var(--meo-critic-hl)', comment: 'var(--meo-critic-comment)'
};
const typeColor = (type: CriticTypeKey): string =>
  type === 'none' ? 'var(--meo-critic-comment)' : `var(--meo-critic-type-${criticTypeSlug(type)})`;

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

  let filter: CriticFilter = noCriticFilter;
  /** Docked sections the user folded away; a long list of changes must not bury the comments below it. */
  const collapsed = new Set<'changes' | 'notes'>();
  const close = (): void => { if (!docked) panel.hidden = true; };
  const button = (className: string, label: string, onClick: () => void): HTMLButtonElement => {
    const control = document.createElement('button');
    control.type = 'button';
    control.className = className;
    control.textContent = label;
    control.addEventListener('click', onClick);
    return control;
  };
  /** A toggle that shows or hides one kind or type, with the number of marks it covers. */
  const filterChip = (label: string, count: number, color: string, hidden: boolean, onToggle: () => void): HTMLButtonElement => {
    const chip = button('meo-critic-chip', '', onToggle);
    chip.style.setProperty('--meo-chip-color', color);
    chip.classList.toggle('is-off', hidden);
    chip.setAttribute('aria-pressed', hidden ? 'false' : 'true');
    const text = document.createElement('span');
    text.textContent = label;
    const badge = document.createElement('span');
    badge.className = 'meo-critic-chip-count';
    badge.textContent = String(count);
    chip.append(text, badge);
    return chip;
  };
  /** A button that must not take focus from the editor, or the selection it acts on would be lost. */
  const insertButton = (className: string, label: string, onClick: () => void): HTMLButtonElement => {
    const control = button(className, '', () => { onClick(); render(); });
    control.title = label;
    control.setAttribute('aria-label', label);
    control.addEventListener('mousedown', (event) => event.preventDefault());
    return control;
  };
  const iconButton = (Icon: unknown, label: string, onClick: () => void): HTMLButtonElement => {
    const control = insertButton('meo-critic-insert-button', label, onClick);
    control.append(createElement(Icon as never, { width: 15, height: 15 }));
    return control;
  };
  /** A section heading that folds its list; returns whether the list is shown. */
  const sectionHeading = (key: 'changes' | 'notes', label: string, count: number): boolean => {
    const open = !collapsed.has(key);
    const heading = button('meo-critic-comments-section is-toggle', `${open ? '▾' : '▸'} ${label} (${count})`, () => {
      if (!collapsed.delete(key)) collapsed.add(key);
      render();
    });
    heading.setAttribute('aria-expanded', open ? 'true' : 'false');
    panel.append(heading);
    return open;
  };
  const renderInsert = (strings: CriticCommentsPanelStrings): void => {
    const act = (run: (view: EditorView) => void) => () => {
      const view = options.getView();
      if (view) run(view);
    };
    const bar = document.createElement('div');
    bar.className = 'meo-critic-insert';
    bar.setAttribute('role', 'toolbar');
    bar.setAttribute('aria-label', strings.insertLabel ?? '');
    const label = document.createElement('span');
    label.className = 'meo-critic-insert-label';
    label.textContent = strings.insertLabel ?? '';
    bar.append(
      label,
      iconButton(Plus, strings.insertAdd ?? '', act((view) => insertCriticMarkup(view, 'add'))),
      iconButton(Minus, strings.insertDel ?? '', act((view) => insertCriticMarkup(view, 'del'))),
      iconButton(Replace, strings.insertSub ?? '', act((view) => insertCriticMarkup(view, 'sub'))),
      iconButton(PenLine, strings.insertHl ?? '', act((view) => insertCriticMarkup(view, 'hl'))),
      iconButton(MessageSquarePlus, strings.insertComment ?? '', act((view) => insertCriticComment(view)))
    );
    panel.append(bar);
    const tags = document.createElement('div');
    tags.className = 'meo-critic-insert-tags';
    tags.setAttribute('role', 'group');
    for (const type of criticCommentTypes) {
      const tag = insertButton('meo-critic-chip is-insert', `${strings.insertComment ?? ''}: [${type}]`, act((view) => insertCriticComment(view, type)));
      tag.style.setProperty('--meo-chip-color', typeColor(type));
      tag.textContent = type;
      tags.append(tag);
    }
    panel.append(tags);
  };
  const renderFilters = (strings: CriticCommentsPanelStrings, counts: CriticCounts): void => {
    const kindLabels: Readonly<Record<CriticMarkupKind, string>> = {
      add: strings.kindAdd ?? '', del: strings.kindDel ?? '', sub: strings.kindSub ?? '',
      hl: strings.kindHl ?? '', comment: strings.kindComment ?? ''
    };
    const kinds = document.createElement('div');
    kinds.className = 'meo-critic-filter';
    kinds.setAttribute('role', 'group');
    kinds.setAttribute('aria-label', strings.filterLabel ?? '');
    for (const kind of criticFilterKinds) {
      kinds.append(filterChip(kindLabels[kind], counts.kinds[kind], KIND_COLOR[kind], filter.hiddenKinds.has(kind), () => {
        filter = { ...filter, hiddenKinds: toggleCriticFilterValue(filter.hiddenKinds, kind) };
        render();
      }));
    }
    panel.append(kinds);
    // Types with no comment stay out of the way unless they are switched off, so they can be switched back on.
    const types = criticFilterTypes.filter((type) => counts.types[type] > 0 || filter.hiddenTypes.has(type));
    if (!types.length && !isCriticFilterActive(filter)) return;
    const row = document.createElement('div');
    row.className = 'meo-critic-filter is-types';
    row.setAttribute('role', 'group');
    for (const type of types) {
      row.append(filterChip(type === 'none' ? strings.noType ?? '' : type, counts.types[type], typeColor(type), filter.hiddenTypes.has(type), () => {
        filter = { ...filter, hiddenTypes: toggleCriticFilterValue(filter.hiddenTypes, type) };
        render();
      }));
    }
    if (isCriticFilterActive(filter)) {
      row.append(button('meo-critic-chip is-reset', strings.resetFilters ?? '', () => { filter = noCriticFilter; render(); }));
    }
    panel.append(row);
  };
  const renderChanges = (changes: readonly CriticChange[], total: number, strings: CriticCommentsPanelStrings): void => {
    // Everything filtered out of a document that has changes leaves nothing to head: only a truly empty one says so.
    if (total > 0 && !changes.length) return;
    if (!sectionHeading('changes', strings.changes ?? '', changes.length)) return;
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
  const renderNotes = (
    highlights: readonly CriticHighlight[], comments: readonly CriticComment[], total: number, strings: CriticCommentsPanelStrings
  ): void => {
    if (total > 0 && !highlights.length && !comments.length) return;
    if (docked && !sectionHeading('notes', strings.title, highlights.length + comments.length)) return;
    if (!highlights.length && !comments.length) {
      const empty = document.createElement('div');
      empty.className = 'meo-critic-comments-empty';
      empty.textContent = strings.empty;
      panel.append(empty);
      return;
    }
    const list = document.createElement('ul');
    list.className = 'meo-critic-comments-list';
    const rows = [
      ...highlights.map((highlight) => ({ from: highlight.from, highlight, comment: null })),
      ...comments.map((comment) => ({ from: comment.from, highlight: null, comment }))
    ].sort((left, right) => left.from - right.from);
    for (const entry of rows) {
      const item = document.createElement('li');
      item.className = 'meo-critic-comments-item';
      const row = document.createElement('button');
      row.type = 'button';
      row.className = 'meo-critic-comments-row';
      const meta = document.createElement('span');
      meta.className = 'meo-critic-comments-meta';
      const body = document.createElement('span');
      body.className = 'meo-critic-comments-body';
      if (entry.highlight) {
        const { highlight } = entry;
        item.classList.add('is-highlight');
        meta.textContent = `= L${highlight.line}`;
        body.textContent = highlight.text;
        row.addEventListener('click', () => {
          const current = options.getView();
          if (current) goTo(current, highlight.from, highlight.to);
          close();
        });
        row.append(meta, body);
        item.append(row);
        list.append(item);
        continue;
      }
      const comment = entry.comment!;
      item.classList.toggle('is-resolved', comment.resolved);
      if (comment.type) item.classList.add(`is-type-${criticTypeSlug(comment.type)}`);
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
      meta.textContent = [comment.id ? `#${comment.id}` : '', comment.author ? `@${comment.author}` : '', comment.date ?? '', comment.type ? `[${comment.type}]` : '', `L${comment.line}`]
        .filter(Boolean).join(' ');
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
    const hideResolved = document.createElement('label');
    hideResolved.className = 'meo-critic-comments-filter';
    const filterBox = document.createElement('input');
    filterBox.type = 'checkbox';
    filterBox.checked = filter.hideResolved;
    filterBox.addEventListener('change', () => { filter = { ...filter, hideResolved: filterBox.checked }; render(); });
    hideResolved.append(filterBox, document.createTextNode(strings.hideResolved));
    header.append(heading, hideResolved);
    panel.append(header);

    const allChanges = view ? listCriticChanges(view.state) : [];
    const allHighlights = view && docked ? listCriticHighlights(view.state) : [];
    const allComments = view ? listCriticComments(view.state) : [];
    // The floating popover is the plain comment list; the filters and the insert row belong to the docked tab.
    const active: CriticFilter = docked ? filter : { ...noCriticFilter, hideResolved: filter.hideResolved };
    if (docked) {
      renderInsert(strings);
      renderFilters(strings, countCriticMarks(allChanges, allHighlights, allComments));
    }
    const changesShown = !active.hiddenKinds.has('add') || !active.hiddenKinds.has('del') || !active.hiddenKinds.has('sub');
    // Comments come first: a review starts from the notes, and a long run of changes would push them off screen.
    renderNotes(
      filterCriticHighlights(allHighlights, active), filterCriticComments(allComments, active),
      allHighlights.length + allComments.length, strings
    );
    if (docked && changesShown) renderChanges(filterCriticChanges(allChanges, active), allChanges.length, strings);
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
