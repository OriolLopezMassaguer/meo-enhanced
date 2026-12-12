import {
  createElement, ArrowDown, ArrowLeft, ArrowRight, ArrowUp, Bold, Brackets, Clipboard, Code, Command,
  Copy, CornerDownLeft, FileCheck2, FilePenLine, Heading1, Heading2, Heading3, Heading4, Heading5, Heading6,
  Highlighter, Image, Italic, Keyboard, Link, List, ListOrdered, Minus, PanelsTopLeft, Quote, Redo2,
  Replace, Save, SaveAll, Scissors, Search, Sigma, SquareCheck, SquareCode, Strikethrough, Table2,
  TextSelect, Underline, Undo2, X, Zap
} from 'lucide';
import { editorCommandIds, type CustomShortcut, type EditorCommandId, type ShortcutOverrides } from '../../../src/foundation/editingPreferences';
import { canBindCommand } from '../../../src/application/editingPreferences';
import type { UiLanguage } from '../../../src/foundation/uiLanguage';
import { actionRank, actionSpellings } from '../application/actionSearch';
import { commandTitle, commandTitles, customShortcutTitle, settingsText, shortcutSearchKeywords } from '../application/settingsCatalog';

const commandIcons: Partial<Record<EditorCommandId, typeof Search>> = {
  checkDocument: FileCheck2, navigateBack: ArrowLeft, navigateForward: ArrowRight, lastEdit: FilePenLine,
  save: Save, saveAs: SaveAll, undo: Undo2, redo: Redo2, find: Search, replace: Replace,
  all: TextSelect, copy: Copy, cut: Scissors, paste: Clipboard, plain: Clipboard, bold: Bold, italic: Italic,
  inlineCode: Code, strike: Strikethrough, highlight: Highlighter, underline: Underline, kbd: Keyboard,
  link: Link, wikiLink: Brackets, image: Image, inlineMath: Sigma, blockMath: Sigma, formatHtml: Code,
  heading1: Heading1, heading2: Heading2, heading3: Heading3, heading4: Heading4, heading5: Heading5, heading6: Heading6,
  bullet: List, ordered: ListOrdered, taskList: SquareCheck, taskDone: SquareCheck, quote: Quote, codeBlock: SquareCode,
  rule: Minus, insertTable: Table2, mode: PanelsTopLeft, preview: PanelsTopLeft
};

const keyIcons = new Map([
  ['ArrowUp', ArrowUp], ['ArrowDown', ArrowDown], ['ArrowLeft', ArrowLeft], ['ArrowRight', ArrowRight],
  ['Enter', CornerDownLeft]
]);
function keycap(key: string) {
  const cap = document.createElement('kbd');
  const icon = keyIcons.get(key);
  if (icon) {
    cap.setAttribute('aria-label', key);
    cap.append(createElement(icon, { width: 12, height: 12, 'aria-hidden': 'true' }));
  } else cap.textContent = key === 'Plus' ? '+' : key;
  return cap;
}

export type QuickAction = {
  icon?: typeof Search;
  titles: readonly [string, string];
  keywords?: readonly string[];
  shortcut?: string;
  run(): unknown;
};
type Entry = QuickAction & { group: string; fields: readonly string[]; row?: HTMLElement; id?: EditorCommandId };

export function createQuickActions(options: {
  trigger: HTMLButtonElement;
  menuLabel: HTMLElement;
  customActions(): readonly CustomShortcut[];
  canRun(id: EditorCommandId): boolean;
  execute(id: EditorCommandId | CustomShortcut): void;
  language(): UiLanguage;
  hints(): ShortcutOverrides;
  extra(): QuickAction[];
  registerInput(input: HTMLInputElement): void;
  focusEditor(): void;
}) {
  const { trigger, menuLabel } = options;
  const dialog = document.createElement('dialog');
  dialog.id = 'meo-actions-panel';
  trigger.setAttribute('aria-controls', dialog.id);
  trigger.setAttribute('aria-expanded', 'false');
  dialog.className = 'meo-actions meo-quick-actions';
  const input = document.createElement('input');
  input.type = 'text'; input.autocomplete = 'off'; input.spellcheck = false;
  input.setAttribute('role', 'combobox'); input.setAttribute('aria-expanded', 'true');
  input.setAttribute('aria-autocomplete', 'list'); input.autofocus = true;
  const search = document.createElement('div'); search.className = 'meo-actions-search';
  const dismiss = document.createElement('button');
  dismiss.type = 'button'; dismiss.className = 'format-button';
  dismiss.append(createElement(X, { width: 16, height: 16, 'aria-hidden': 'true' }));
  dismiss.addEventListener('click', () => close());
  search.append(createElement(Search, { width: 18, height: 18, 'aria-hidden': 'true' }), input, dismiss);
  const list = document.createElement('div'); list.className = 'meo-actions-list'; list.id = 'meo-quick-actions';
  list.setAttribute('role', 'listbox'); input.setAttribute('aria-controls', list.id);
  dialog.append(search, list);
  document.body.append(dialog);
  options.registerInput(input);
  let entries: Entry[] = [], matches: Entry[] = [];
  let previous: HTMLElement | null = null;
  let selected = 0, composing = false;
  const text = (zh: string, en: string) => settingsText(options.language(), zh, en);
  function localize() {
    const name = commandTitle('quickActions', options.language());
    menuLabel.textContent = name;
    trigger.dataset.tooltip = name;
    trigger.setAttribute('aria-label', name);
    if (dialog.open) close(false);
  }
  function close(restoreFocus = true) {
    if (!dialog.open) return;
    dialog.close();
    trigger.setAttribute('aria-expanded', 'false');
    // Native dialogs can restore a stale DOM range after a Live heading has
    // changed presentation. CodeMirror must reassert the accepted selection.
    if (restoreFocus) {
      if (previous?.isConnected && previous !== document.body && !previous.matches('.cm-content')) previous.focus({ preventScroll: true });
      else options.focusEditor();
    }
    previous = null; entries = []; matches = []; list.replaceChildren();
  }
  function accept() {
    const item = matches[selected];
    if (!item || composing) return;
    close();
    item.run();
  }
  function select(index: number, scroll: boolean) {
    if (!matches.length) { input.removeAttribute('aria-activedescendant'); return; }
    list.querySelector('[aria-selected=true]')?.setAttribute('aria-selected', 'false');
    selected = (index + matches.length) % matches.length;
    const row = list.querySelector<HTMLElement>('#meo-action-' + selected)!;
    row.setAttribute('aria-selected', 'true'); input.setAttribute('aria-activedescendant', row.id);
    if (scroll) row.scrollIntoView({ block: 'nearest' });
  }
  function createRow(entry: Entry) {
    const row = document.createElement('div');
    row.setAttribute('role', 'option');
    const label = document.createElement('span'); label.textContent = text(...entry.titles);
    row.append(createElement(entry.icon ?? Command, { width: 16, height: 16, 'aria-hidden': 'true' }), label);
    if (entry.id) row.dataset.command = entry.id;
    if (entry.shortcut) {
      const keys = document.createElement('span'); keys.className = 'meo-action-keys';
      row.setAttribute('aria-label', label.textContent + ', ' + entry.shortcut);
      for (const key of entry.shortcut.split(/\s*\+\s*|\s{2,}/)) keys.append(keycap(key));
      row.append(keys);
    }
    return row;
  }
  function render() {
    const query = input.value.trim();
    matches = query ? entries.flatMap(entry => {
      const rank = actionRank(query, entry.fields);
      return rank === null ? [] : [{ entry, rank }];
    }).sort((a, b) => a.rank - b.rank).map(match => match.entry) : entries;
    const fragment = document.createDocumentFragment();
    let group = '';
    for (const [index, entry] of matches.entries()) {
      if (!query && entry.group !== group) {
        group = entry.group;
        const title = document.createElement('div'); title.className = 'meo-actions-group'; title.textContent = group;
        title.setAttribute('role', 'presentation'); fragment.append(title);
      }
      const row = entry.row ??= createRow(entry);
      row.setAttribute('aria-selected', 'false');
      row.id = 'meo-action-' + index;
      row.dataset.index = String(index);
      fragment.append(row);
    }
    if (!matches.length) {
      const empty = document.createElement('p'); empty.textContent = text('没有匹配的操作', 'No matching actions');
      empty.setAttribute('role', 'status'); fragment.append(empty);
    }
    list.replaceChildren(fragment); list.scrollTop = 0; select(0, false);
  }
  function selectRow(event: MouseEvent) {
    const row = event.target instanceof Element ? event.target.closest<HTMLElement>('[role=option]') : null;
    if (!row) return false;
    const index = Number(row.dataset.index);
    if (index !== selected) select(index, false);
    return true;
  }
  list.addEventListener('pointermove', selectRow);
  list.addEventListener('mousedown', event => event.preventDefault());
  list.addEventListener('click', event => { if (selectRow(event)) accept(); });
  function open() {
    if (dialog.open) return;
    const hints = options.hints();
    previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const add = (group: string, entry: QuickAction, id?: EditorCommandId) => {
      const fields = [...entry.titles, ...actionSpellings(entry.titles[0]), ...(entry.keywords ?? [])];
      if (entry.shortcut) fields.push(entry.shortcut);
      entries.push({ ...entry, group, fields, id });
    };
    const builtIn = (group: string, id: EditorCommandId) => {
      if (!canBindCommand(id) || !options.canRun(id)) return;
      add(group, { icon: commandIcons[id], titles: commandTitles[id], keywords: [id, ...shortcutSearchKeywords[id]], shortcut: hints[id]?.[0],
        run: () => options.execute(id) }, id);
    };
    const workspace = text('文档与视图', 'Document and view');
    const primary: EditorCommandId[] = ['checkDocument', 'navigateBack', 'navigateForward', 'lastEdit'];
    for (const id of primary) builtIn(workspace, id);
    for (const item of options.extra()) add(workspace, item);
    for (const rule of options.customActions()) {
      add(text('自定义动作', 'Custom actions'), {
        icon: Zap, titles: [customShortcutTitle(rule, 'zh-CN'), customShortcutTitle(rule, 'en')],
        shortcut: rule.strokes.join('  '),
        run: () => options.execute(rule)
      });
    }
    for (const id of editorCommandIds) {
      if (id !== 'quickActions' && !primary.includes(id)) builtIn(text('编辑器命令', 'Editor commands'), id);
    }
    const title = commandTitle('quickActions', options.language());
    dialog.setAttribute('aria-label', title); input.setAttribute('aria-label', title);
    input.placeholder = text('搜索操作、拼音或快捷键…', 'Search actions or shortcuts…');
    dismiss.setAttribute('aria-label', text('关闭快捷操作', 'Close quick actions'));
    input.value = ''; composing = false; render();
    trigger.setAttribute('aria-expanded', 'true');
    dialog.showModal(); input.focus({ preventScroll: true });
  }
  input.addEventListener('compositionstart', () => { composing = true; });
  input.addEventListener('compositionend', () => { composing = false; render(); });
  input.addEventListener('input', () => { if (!composing) render(); });
  input.addEventListener('keydown', event => {
    if (composing || event.isComposing || event.keyCode === 229) return;
    if (event.key === 'ArrowUp' || event.key === 'ArrowDown') select(selected + (event.key === 'ArrowDown' ? 1 : -1), true);
    else if (event.key === 'Enter') accept();
    else if (event.key === 'Escape') close();
    else return;
    event.preventDefault(); event.stopPropagation();
  });
  dialog.addEventListener('cancel', event => {
    event.preventDefault();
    if (!composing) close();
  });
  dialog.addEventListener('click', event => {
    if (event.target !== dialog) return;
    const rect = dialog.getBoundingClientRect();
    if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) close();
  });
  localize();
  return {
    open, close, localize,
    toggle() { if (dialog.open) close(); else open(); },
    dispose() { close(false); dialog.remove(); }
  };
}
