import { BookOpen, ChevronRight, createElement, RotateCcw, Search, SlidersHorizontal, X } from 'lucide';
import type { UiLanguage } from '../../../src/foundation/uiLanguage';
import { ruleCodes, ruleFields, type GlobalRules, type RuleParameters } from '../../../src/protocol/markdownlintRules';
import { categories, parameterLabels, ruleNames, type Category } from '../application/markdownlintCatalog';
import { chinese } from '../application/markdownlintRules';
import { settingsText } from '../application/settingsCatalog';
import type { createMarkdownlint } from './markdownlint';
import { createMenuSwitch } from './menuSwitch';
import { createReviewDialog, reviewButton } from './reviewDialog';
import { createToolbarDropdown } from './toolbarDropdown';

const icon = (shape: typeof Search) => createElement(shape, { width: 15, height: 15, 'aria-hidden': 'true' });
function node<K extends keyof HTMLElementTagNameMap>(tag: K, name: string, text?: string) {
  const el = document.createElement(tag);
  el.className = name;
  if (text) el.textContent = text;
  return el;
}
function toggle(name: string, checked: boolean, set: (value: boolean) => void) {
  const button = reviewButton('', 'settings-switch');
  button.setAttribute('role', 'switch');
  button.setAttribute('aria-label', name);
  button.setAttribute('aria-checked', String(checked));
  button.append(createMenuSwitch());
  button.onclick = () => {
    const next = button.getAttribute('aria-checked') !== 'true';
    button.setAttribute('aria-checked', String(next));
    set(next);
  };
  return button;
}

export function createRuleSettings(options: {
  markdownlint: ReturnType<typeof createMarkdownlint>;
  language(): UiLanguage;
  registerInput(input: HTMLInputElement): () => void;
  inspect(open: boolean): Promise<string | null>;
  help(code: string): void;
  toast(message: string, kind: 'success' | 'warning'): void;
}) {
  const t = (zh: string, en: string) => settingsText(options.language(), zh, en);
  const failure = () => t('设置未保存，请重新打开后再试。', 'Not saved. Reopen settings and try again.');
  const unavailable = () => t('无法读取项目配置', 'Could not read project configuration');
  const rules = () => options.markdownlint.preferences.rules ?? {};
  let dismiss: (() => void) | undefined;
  async function viewProject() {
    if (!await options.inspect(true)) options.toast(unavailable(), 'warning');
  }

  function menu(code: string, trigger: HTMLButtonElement) {
    const shown = trigger.getAttribute('aria-expanded') === 'true';
    dismiss?.();
    if (shown) return;
    const box = node('div', 'meo-rule-menu');
    box.setAttribute('role', 'menu');
    box.setAttribute('aria-label', code);
    const events = new AbortController();
    const close = (restore = true) => {
      events.abort(); box.remove(); dismiss = undefined;
      trigger.setAttribute('aria-expanded', 'false');
      if (restore) trigger.focus({ preventScroll: true });
    };
    dismiss = close;
    function action(label: string, run: () => void) {
      const button = reviewButton(label);
      button.setAttribute('role', 'menuitem');
      button.onclick = () => { close(); run(); };
      box.append(button);
      return button;
    }
    const configure = action(t('配置此规则…', 'Configure rule…'), () => open(code));
    const disable = action(t('全局关闭此规则', 'Disable globally'), async () => {
      const base = rules();
      const saved = await options.markdownlint.configure({ key: 'rules', base, value: { ...base, [code]: false } });
      options.toast(saved ? t('已全局关闭 ', 'Disabled globally · ') + code : failure(), saved ? 'success' : 'warning');
    });
    disable.disabled = true;
    const project = action(t('查看项目配置', 'View project configuration'), viewProject);
    project.hidden = true;
    action(t('查看规则说明', 'View rule documentation'), () => options.help(code));
    void options.inspect(false).then(file => {
      if (!box.isConnected) return;
      project.hidden = !file;
      disable.hidden = !!file;
      disable.disabled = file !== '' || rules()[code] === false;
      if (file === null) disable.textContent = unavailable();
      else if (rules()[code] === false) disable.textContent = t('已全局关闭', 'Already disabled globally');
      position();
    });
    function position() {
      const bounds = trigger.getBoundingClientRect();
      const { offsetWidth: width, offsetHeight: height } = box;
      box.style.left = Math.max(6, Math.min(innerWidth - width - 6, bounds.right - width)) + 'px';
      const below = bounds.bottom + 4;
      const top = below + height <= innerHeight - 6 ? below : bounds.top - height - 4;
      box.style.top = Math.max(6, top) + 'px';
    }
    document.body.append(box);
    position();
    trigger.setAttribute('aria-expanded', 'true');
    configure.focus({ preventScroll: true });
    const outside = (event: Event) => {
      if (event.target instanceof Node && !box.contains(event.target) && !trigger.contains(event.target)) close(false);
    };
    for (const type of ['pointerdown', 'focusin']) document.addEventListener(type, outside, { capture: true, signal: events.signal });
    window.addEventListener('resize', () => close(false), { signal: events.signal });
    window.addEventListener('scroll', outside, { capture: true, signal: events.signal });
    box.onkeydown = event => {
      if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close(); return; }
      if (!['ArrowUp', 'ArrowDown'].includes(event.key)) return;
      event.preventDefault();
      const items = Array.from(box.querySelectorAll<HTMLButtonElement>('button:enabled:not([hidden])'));
      items[(items.indexOf(document.activeElement as HTMLButtonElement) + (event.key === 'ArrowUp' ? -1 : 1) + items.length) % items.length].focus();
    };
  }

  function open(target?: string) {
    dismiss?.();
    const base = rules();
    const draft = { ...base };
    const last = new Map<string, RuleParameters>();
    let saving = false;
    const cleanups: (() => void)[] = [];
    const modal = createReviewDialog('meo-rules', SlidersHorizontal, t('markdownlint 全局规则', 'Global markdownlint rules'),
      t('取消', 'Cancel'), () => { if (!saving) close(); });
    const { body, footer, dialog } = modal;
    function close() {
      for (const release of cleanups) release();
      modal.dispose(); dismiss = undefined;
    }
    dismiss = close;
    const searchBox = node('div', 'settings-searchbox');
    const search = node('input', 'settings-search');
    search.type = 'search'; search.autocomplete = 'off';
    search.placeholder = t('搜索规则名称、编号或关键词', 'Search by name, code or keyword');
    search.setAttribute('aria-label', search.placeholder);
    const clear = reviewButton('', 'settings-search-clear');
    clear.setAttribute('aria-label', t('清空搜索', 'Clear search'));
    clear.append(icon(X));
    clear.onclick = () => { search.value = ''; filter(true); search.focus(); };
    searchBox.append(icon(Search), search, clear);
    cleanups.push(options.registerInput(search));
    const notice = node('div', 'meo-rule-source');
    notice.hidden = true;
    void options.inspect(false).then(file => {
      if (!dialog.open || file === '') return;
      notice.hidden = false;
      if (!file) { notice.textContent = unavailable(); return; }
      const view = reviewButton(t('查看配置', 'View configuration'));
      view.onclick = viewProject;
      notice.append(node('span', '', t('当前文档优先使用项目规则 · ', 'This file uses project rules · ') + file), view);
    });
    const layout = node('div', 'meo-rules-layout');
    const nav = node('nav', 'meo-rules-nav');
    nav.setAttribute('aria-label', t('规则分类', 'Rule categories'));
    const list = node('div', 'meo-rules-list');
    const empty = node('p', 'meo-rule-empty', t('没有匹配的规则', 'No matching rules'));
    const compact = createToolbarDropdown('meo-rule-category-control', t('规则分类', 'Category'));
    dialog.append(compact.panel);
    cleanups.push(compact.dispose);
    layout.append(nav, compact.element, list);
    body.append(searchBox, notice, layout);
    const resetAll = reviewButton(t('恢复全部默认', 'Reset all'), 'meo-rules-reset');
    const status = node('small', '');
    status.setAttribute('role', 'alert');
    const cancel = reviewButton(t('取消', 'Cancel'));
    const done = reviewButton(t('完成', 'Done'), 'meo-review-primary');
    footer.append(resetAll, status, cancel, done);
    cancel.onclick = close;
    done.onclick = async () => {
      if (saving) return;
      const invalid = body.querySelector<HTMLInputElement>('input:invalid');
      if (invalid) {
        active = 'all'; search.value = ''; filter();
        const code = invalid.closest<HTMLElement>('[data-rule]')!.dataset.rule!;
        items.get(code)!.expand();
        invalid.focus(); invalid.reportValidity(); return;
      }
      if (JSON.stringify(base) === JSON.stringify(draft)) { close(); return; }
      saving = done.disabled = cancel.disabled = body.inert = resetAll.disabled = true;
      const ok = await options.markdownlint.configure({ key: 'rules', value: draft, base });
      if (!dialog.open) return;
      if (ok) { close(); return; }
      saving = done.disabled = cancel.disabled = body.inert = resetAll.disabled = false;
      status.textContent = failure();
    };
    let active: Category = 'all';
    const items = new Map<string, { row: HTMLElement; sync(): void; expand(): void }>();
    const tabs = new Map<Category, HTMLButtonElement>();
    function matches(category: Category, code: string) {
      if (category === 'all') return true;
      if (category === 'changed') return draft[code] !== undefined;
      if (category === 'disabled') return draft[code] === false;
      return ruleNames[code][0] === category;
    }
    function filter(reset = false) {
      const query = search.value.trim().toLowerCase();
      let count = 0;
      for (const [code, item] of items) {
        const names = ruleNames[code];
        const visible = matches(active, code) && (!query || [code, ...names, ...chinese[code]].join(' ').toLowerCase().includes(query));
        item.row.hidden = !visible;
        if (visible) count++;
      }
      clear.hidden = !search.value;
      empty.hidden = count > 0;
      for (const [category, tab] of tabs) {
        tab.setAttribute('aria-pressed', String(active === category));
        tab.lastElementChild!.textContent = String(ruleCodes.filter(code => matches(category, code)).length);
      }
      compact.select.value = active;
      compact.syncFromSelect();
      resetAll.disabled = !Object.keys(draft).length;
      if (reset) list.scrollTop = 0;
    }
    search.oninput = () => filter(true);
    for (const category of Object.keys(categories) as Category[]) {
      const [zh, en] = categories[category];
      const tab = reviewButton(t(zh, en));
      tab.dataset.category = category;
      tab.append(node('small', ''));
      tab.onclick = () => { active = category; filter(true); };
      compact.select.add(new Option(t(zh, en), category));
      tabs.set(category, tab);
      nav.append(tab);
    }
    compact.refreshOptions();
    compact.select.onchange = () => { active = compact.select.value as Category; filter(true); };
    function createRow(code: string) {
      const [, zh, en] = ruleNames[code];
      const title = t(zh, en);
      const row = node('section', 'meo-rule');
      row.dataset.rule = code;
      const head = node('div', 'meo-rule-heading');
      const label = reviewButton('', 'meo-rule-name');
      const name = node('span', '', title);
      name.append(' ', node('small', '', code));
      label.append(icon(ChevronRight), name);
      const reset = reviewButton('', 'meo-rule-reset');
      reset.setAttribute('aria-label', t('恢复默认 ', 'Reset ') + code);
      reset.append(icon(RotateCcw));
      const details = node('div', 'meo-rule-details');
      details.hidden = true;
      const controls = node('div', 'meo-rule-fields');
      const help = reviewButton('', 'meo-rule-help');
      help.append(icon(BookOpen), t('规则说明', 'Documentation'));
      help.onclick = () => options.help(code);
      details.append(node('span', '', t(chinese[code][1], ruleNames[code][3])), help, controls);
      const enabled = toggle(title + ' ' + code, draft[code] !== false, on => {
        const prior = draft[code];
        if (!on) {
          if (prior) last.set(code, prior);
          draft[code] = false;
        } else {
          const params = last.get(code);
          if (params) draft[code] = params; else delete draft[code];
        }
        sync(); filter();
      });
      head.append(label, reset, enabled);
      row.append(head, details);
      const syncFields: (() => void)[] = [];
      function sync() {
        reset.hidden = draft[code] === undefined;
        enabled.setAttribute('aria-checked', String(draft[code] !== false));
        controls.inert = draft[code] === false;
        for (const update of syncFields) update();
      }
      function fields() {
        for (const [key, field] of Object.entries(ruleFields[code] ?? {})) {
          const caption = t(...parameterLabels[key]);
          const initial = typeof field === 'boolean' ? field : 'min' in field ? field.initial : field[0];
          const get = () => (draft[code] || last.get(code))?.[key] ?? initial;
          const set = (value: string | boolean | number) => {
            const params = { ...(draft[code] || {}) };
            if (value === initial) delete params[key]; else params[key] = value;
            if (Object.keys(params).length) draft[code] = params; else delete draft[code];
            last.delete(code);
            sync(); filter();
          };
          if (typeof field === 'boolean') {
            const line = node('div', 'meo-rule-field', caption);
            const button = toggle(caption, !!get(), set);
            syncFields.push(() => button.setAttribute('aria-checked', String(get())));
            line.append(button);
            controls.append(line);
          } else if ('min' in field) {
            const line = node('label', 'meo-rule-field', caption);
            const input = node('input', '');
            input.type = 'number'; input.min = String(field.min); input.max = String(field.max);
            input.required = true;
            input.oninput = () => {
              if (input.validity.valid) set(input.valueAsNumber);
              status.textContent = input.validity.valid ? '' : caption + ' · ' + field.min + '–' + field.max;
            };
            syncFields.push(() => {
              if (input.valueAsNumber !== get()) input.value = String(get());
              if (!body.querySelector('input:invalid')) status.textContent = '';
            });
            cleanups.push(options.registerInput(input));
            line.append(input);
            controls.append(line);
          } else {
            const dropdown = createToolbarDropdown('meo-rule-field', caption);
            dialog.append(dropdown.panel);
            for (const choice of field) dropdown.select.add(new Option(t(...parameterLabels[choice]), choice));
            dropdown.refreshOptions();
            dropdown.select.onchange = () => set(dropdown.select.value);
            syncFields.push(() => { dropdown.select.value = String(get()); dropdown.syncFromSelect(); });
            cleanups.push(dropdown.dispose);
            controls.append(dropdown.element);
          }
        }
      }
      function expand() {
        if (!syncFields.length) { fields(); sync(); }
        details.hidden = false; label.setAttribute('aria-expanded', 'true');
        row.scrollIntoView({ block: 'nearest' });
      }
      label.setAttribute('aria-expanded', 'false');
      label.onclick = () => {
        if (details.hidden) expand();
        else { details.hidden = true; label.setAttribute('aria-expanded', 'false'); }
      };
      reset.onclick = () => { delete draft[code]; last.delete(code); sync(); filter(); };
      sync();
      items.set(code, { row, sync, expand });
      list.append(row);
    }
    for (const code of ruleCodes) createRow(code);
    list.append(empty);
    resetAll.onclick = () => {
      last.clear();
      for (const [code, item] of items) { delete draft[code]; item.sync(); }
      filter();
    };
    filter();
    modal.show();
    const selected = target && items.get(target);
    if (selected) {
      selected.expand();
      selected.row.scrollIntoView({ block: 'center' });
      selected.row.querySelector('button')?.focus({ preventScroll: true });
    } else search.focus();
  }
  return { open, menu, dispose() { dismiss?.(); } };
}
