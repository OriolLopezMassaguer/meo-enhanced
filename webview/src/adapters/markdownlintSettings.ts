import { ArrowLeft, BookOpen, ChevronRight, createElement, RotateCcw, Search, X } from 'lucide';
import type { UiLanguage } from '../../../src/foundation/uiLanguage';
import { defaultLineLength, effectiveRules, profileDefaults, ruleCodes, ruleFields, ruleProfile, type GlobalRules, type RuleParameters, type RuleProfile } from '../../../src/protocol/markdownlintRules';
import { categories, parameterLabels, ruleNames, type Category } from '../application/markdownlintCatalog';
import { chinese } from '../application/markdownlintRules';
import { settingsText } from '../application/settingsCatalog';
import type { createMarkdownlint } from './markdownlint';
import { createMenuSwitch } from './menuSwitch';
import { reviewButton } from './reviewDialog';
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

function editRule(profile: RuleProfile, code: string, value: false | RuleParameters | undefined): RuleProfile {
  const base = profile.mode === 'custom' ? profile.base : profile.mode;
  const overrides = profile.mode === 'custom' ? { ...profile.overrides } : {};
  const initial = profileDefaults(profile)[code] ?? {};
  if (value === undefined || JSON.stringify(value) === JSON.stringify(initial)) delete overrides[code];
  else overrides[code] = value;
  return { mode: Object.keys(overrides).length ? 'custom' : base, base, overrides };
}

export function createRuleSettings(options: {
  markdownlint: ReturnType<typeof createMarkdownlint>;
  open(code?: string): void;
  language(): UiLanguage;
  registerInput(input: HTMLInputElement): () => void;
  inspect(open: boolean): Promise<string | null>;
  help(code: string): void;
  toast(message: string, kind: 'success' | 'warning'): void;
}) {
  const t = (zh: string, en: string) => settingsText(options.language(), zh, en);
  const failure = () => t('保存失败，已恢复上次保存的规则。请重试。', 'Could not save rules. Previous settings restored. Try again.');
  const unavailable = () => t('无法读取项目配置', 'Could not read project configuration');
  const saved = () => options.markdownlint.preferences.rules ?? {};
  let pending: GlobalRules | undefined;
  let writing: Promise<boolean> | undefined;
  let present: ((failed: boolean) => void) | undefined;
  const current = () => ruleProfile(pending ?? saved());
  // One serialized compare-and-write stream survives Back, Close and immediate reopen.
  async function drain() {
    let base = saved();
    try {
      while (pending) {
        const value = pending;
        if (JSON.stringify(base) !== JSON.stringify(value) &&
            !await options.markdownlint.configure({ key: 'rules', value, base })) return false;
        base = value;
        if (pending === value) break;
      }
      return true;
    } catch { return false; }
    finally { pending = undefined; writing = undefined; }
  }
  function save(profile: RuleProfile) {
    pending = profile.mode === 'recommended' && !Object.keys(profile.overrides).length ? {} : profile;
    if (!writing) {
      writing = Promise.resolve().then(drain);
      void writing.then(ok => {
        if (!ok) {
          if (present) present(true);
          else options.toast(failure(), 'warning');
        }
      });
    }
    return writing;
  }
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
    const configure = action(t('配置此规则…', 'Configure rule…'), () => options.open(code));
    const disable = action(t('全局关闭此规则', 'Disable globally'), async () => {
      if (await save(editRule(current(), code, false))) options.toast(t('已全局关闭 ', 'Disabled globally · ') + code, 'success');
    });
    disable.disabled = true;
    const project = action(t('查看项目配置', 'View project configuration'), viewProject);
    project.hidden = true;
    action(t('查看规则说明', 'View rule documentation'), () => options.help(code));
    void options.inspect(false).then(file => {
      if (!box.isConnected) return;
      project.hidden = !file;
      disable.hidden = !!file;
      const disabled = effectiveRules(current())[code] === false;
      disable.disabled = file !== '' || disabled;
      if (file === null) disable.textContent = unavailable();
      else if (disabled) disable.textContent = t('已全局关闭', 'Already disabled globally');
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

  function mount(owner: HTMLElement, back: () => void, close: () => void, target?: string) {
    dismiss?.();
    let profile = current();
    let draft = effectiveRules(profile);
    let flushNumber: (() => void) | undefined;
    const last = new Map<string, RuleParameters>();
    const cleanups: (() => void)[] = [];
    const dialog = node('section', 'meo-rules');
    const header = node('header', 'settings-titlebar');
    const heading = node('h2', 'settings-page-title', t('markdownlint 全局规则', 'Global markdownlint rules'));
    heading.id = 'meo-rules-title';
    const goBack = reviewButton('', 'meo-rules-back');
    goBack.setAttribute('aria-label', t('返回设置', 'Back to settings'));
    goBack.append(icon(ArrowLeft));
    goBack.onclick = back;
    const exit = reviewButton('', 'settings-close');
    exit.setAttribute('aria-label', t('关闭设置', 'Close settings'));
    exit.append(icon(X));
    exit.onclick = close;
    header.append(goBack, heading, exit);
    const body = node('div', 'meo-rules-body');
    dialog.append(header, body);
    owner.append(dialog);
    const searchBox = node('div', 'settings-searchbox');
    const search = node('input', 'settings-search');
    search.type = 'search'; search.autocomplete = 'off';
    search.placeholder = t('搜索规则', 'Search rules');
    search.setAttribute('aria-label', t('搜索规则名称、编号或关键词', 'Search by name, code or keyword'));
    const clear = reviewButton('', 'settings-search-clear');
    clear.setAttribute('aria-label', t('清空搜索', 'Clear search'));
    clear.append(icon(X));
    clear.onclick = () => { search.value = ''; filter(true); search.focus(); };
    searchBox.append(icon(Search), search, clear);
    cleanups.push(options.registerInput(search));
    const notice = node('div', 'meo-rule-source');
    notice.hidden = true;
    void options.inspect(false).then(file => {
      if (!dialog.isConnected || file === '') return;
      notice.hidden = false;
      if (!file) { notice.textContent = unavailable(); return; }
      const view = reviewButton(t('查看配置', 'View configuration'));
      view.onclick = viewProject;
      notice.append(node('span', '', t('当前文档优先使用项目规则 · ', 'This file uses project rules · ') + file), view);
    });
    const list = node('div', 'meo-rules-list');
    const empty = node('p', 'meo-rule-empty', t('没有匹配的规则', 'No matching rules'));
    const categoryFilter = createToolbarDropdown('meo-rule-category-control', t('规则分类', 'Category'));
    dialog.append(categoryFilter.panel);
    cleanups.push(categoryFilter.dispose);
    const tools = node('div', 'meo-rules-tools');
    const profileRow = node('div', 'meo-rules-profile');
    const profileLabel = node('span', 'meo-rules-profile-label', t('规则方案', 'Rule profile'));
    profileLabel.id = 'meo-rules-profile-label';
    const modes = node('div', 'settings-radio-group meo-rule-mode-control');
    modes.setAttribute('role', 'radiogroup');
    modes.setAttribute('aria-labelledby', profileLabel.id);
    const choices = [
      ['recommended', t('推荐（默认）', 'Recommended (default)')],
      ['official', t('官方默认', 'Official defaults')],
      ['custom', t('自定义', 'Custom')]
    ] as const;
    const radios = choices.map(([mode, caption]) => {
      const label = node('label', 'settings-radio');
      const input = node('input', 'settings-radio-input');
      input.type = 'radio';
      input.name = 'meo-rule-profile';
      input.value = mode;
      input.onchange = () => {
        const base = !Object.keys(profile.overrides).length && profile.mode !== 'custom' ? profile.mode : profile.base;
        update({ ...profile, mode, base });
      };
      label.append(input, node('span', '', caption));
      modes.append(label);
      return input;
    });
    const resetLabel = t('重置自定义规则', 'Reset custom rules');
    const resetAll = reviewButton('', 'meo-rules-reset');
    resetAll.setAttribute('aria-label', resetLabel);
    resetAll.title = resetLabel;
    resetAll.append(icon(RotateCcw), node('span', '', resetLabel));
    const status = node('small', 'meo-rules-status');
    status.setAttribute('role', 'alert');
    profileRow.append(profileLabel, modes, resetAll);
    tools.append(searchBox, categoryFilter.element);
    body.append(profileRow, status, notice, tools, list);
    const items = new Map<string, { row: HTMLElement; sync(): void; expand(): void }>();
    function apply(next: RuleProfile, code?: string) {
      profile = next;
      draft = effectiveRules(profile);
      status.textContent = '';
      if (code) items.get(code)!.sync();
      else {
        last.clear();
        for (const item of items.values()) item.sync();
      }
      syncControls();
      filter();
    }
    function update(next: RuleProfile, code?: string) {
      apply(next, code);
      void save(next);
    }
    present = failed => {
      const next = current();
      if (failed || JSON.stringify(next) !== JSON.stringify(profile)) apply(next);
      if (failed) status.textContent = failure();
    };
    function matches(category: Category, code: string) {
      if (category === 'all') return true;
      if (category === 'changed') return profile.mode === 'custom' && profile.overrides[code] !== undefined;
      if (category === 'disabled') return draft[code] === false;
      return ruleNames[code][0] === category;
    }
    function syncControls() {
      for (const option of categoryFilter.select.options) {
        const category = option.value as Category;
        const count = ruleCodes.filter(code => matches(category, code)).length;
        const [zh, en] = categories[category];
        option.textContent = t(zh, en) + ' (' + count + ')';
      }
      categoryFilter.refreshOptions();
      for (const input of radios) input.checked = input.value === profile.mode;
      resetAll.disabled = profile.mode !== 'custom' || !Object.keys(profile.overrides).length;
    }
    function filter(reset = false) {
      const active = categoryFilter.select.value as Category;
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
      if (reset) list.scrollTop = 0;
    }
    search.oninput = () => filter(true);
    for (const category of Object.keys(categories)) categoryFilter.select.add(new Option('', category));
    categoryFilter.select.onchange = () => filter(true);
    function createRow(code: string) {
      const [, zh, en, , guidance] = ruleNames[code];
      const title = t(zh, en);
      const row = node('section', 'meo-rule');
      row.dataset.rule = code;
      const head = node('div', 'meo-rule-heading');
      const label = reviewButton('', 'meo-rule-name');
      const name = node('span', 'meo-rule-title', title);
      name.append(' ', node('small', '', code));
      const hint = node('span', 'meo-rule-hint', t(chinese[code][1], guidance));
      label.append(name, hint, icon(ChevronRight));
      const reset = reviewButton('', 'meo-rule-reset');
      reset.setAttribute('aria-label', t('恢复默认 ', 'Reset ') + code);
      reset.append(icon(RotateCcw));
      const details = node('div', 'meo-rule-details');
      details.hidden = true;
      const controls = node('div', 'meo-rule-fields');
      const help = reviewButton('', 'meo-rule-help');
      help.append(icon(BookOpen), t('规则说明', 'Documentation'));
      help.onclick = () => options.help(code);
      details.append(controls, help);
      const enabled = toggle(title + ' ' + code, draft[code] !== false, on => {
        const prior = draft[code];
        if (!on) {
          if (prior) last.set(code, prior);
          update(editRule(profile, code, false), code);
        } else {
          update(editRule(profile, code, last.get(code) ?? (profileDefaults(profile)[code] || {})), code);
        }
      });
      head.append(enabled, label, reset);
      row.append(head, details);
      const syncFields: (() => void)[] = [];
      function sync() {
        const value = draft[code];
        if (code === 'MD013') {
          const limit = (value || {}).line_length ?? defaultLineLength;
          hint.textContent = value === false ? t('不检查行长。', 'Line length is not checked.')
            : t('每行最多 ' + limit + ' 个字符。', 'Limit each line to ' + limit + ' characters.');
        } else if (code === 'MD024') {
          hint.textContent = value === false ? t('不检查重复标题。', 'Duplicate headings are not checked.')
            : value?.siblings_only ? t('只检查同一父标题下的同级标题。', 'Check only sibling headings.')
              : t('检查全文中的重复标题。', 'Check for duplicates across the document.');
        }
        reset.hidden = !matches('changed', code);
        enabled.setAttribute('aria-checked', String(draft[code] !== false));
        controls.inert = draft[code] === false;
        for (const update of syncFields) update();
      }
      function fields() {
        for (const [key, field] of Object.entries(ruleFields[code] ?? {})) {
          const caption = t(...parameterLabels[key]);
          const initial = () => (profileDefaults(profile)[code] || {})[key] ??
            (typeof field === 'boolean' ? field : 'min' in field ? field.initial : field[0]);
          const get = () => (draft[code] || last.get(code))?.[key] ?? initial();
          const set = (value: string | boolean | number) => {
            const params = { ...(draft[code] || {}) };
            if (value === initial()) delete params[key]; else params[key] = value;
            last.delete(code);
            update(editRule(profile, code, Object.keys(params).length ? params : (profileDefaults(profile)[code] || {})), code);
          };
          if (typeof field === 'boolean') {
            const line = node('label', 'meo-rule-field meo-rule-flag');
            const button = toggle(caption, !!get(), set);
            syncFields.push(() => button.setAttribute('aria-checked', String(get())));
            line.append(button, node('span', '', caption));
            controls.append(line);
          } else if ('min' in field) {
            const line = node('label', 'meo-rule-field', caption);
            const input = node('input', '');
            input.type = 'number'; input.min = String(field.min); input.max = String(field.max);
            input.required = true;
            // Keep intermediate digits out of global settings and the background checker.
            let timer: ReturnType<typeof setTimeout> | undefined;
            const flush = () => {
              if (flushNumber !== flush) return;
              clearTimeout(timer);
              flushNumber = undefined;
              if (input.validity.valid && input.valueAsNumber !== get()) set(input.valueAsNumber);
            };
            input.onblur = () => {
              flush();
              if (!input.validity.valid) { input.value = String(get()); status.textContent = ''; }
            };
            input.oninput = () => {
              clearTimeout(timer);
              flushNumber = flush;
              if (input.validity.valid) timer = setTimeout(flush, 180);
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
      reset.onclick = () => { last.delete(code); update(editRule(profile, code, undefined), code); };
      sync();
      items.set(code, { row, sync, expand });
      list.append(row);
    }
    for (const code of ruleCodes) createRow(code);
    list.append(empty);
    resetAll.onclick = () => update({ mode: profile.base, base: profile.base, overrides: {} });
    syncControls();
    filter();
    const selected = target && items.get(target);
    if (selected) {
      selected.expand();
      selected.row.scrollIntoView({ block: 'center' });
      selected.row.querySelector<HTMLButtonElement>('.meo-rule-name')?.focus({ preventScroll: true });
    } else search.focus();
    return () => {
      flushNumber?.();
      present = undefined;
      for (const release of cleanups) release();
      dialog.remove();
    };
  }
  return { mount, menu, refresh() { if (!pending) present?.(false); }, dispose() { dismiss?.(); } };
}
