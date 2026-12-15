import { createElement, ChevronRight, Info } from 'lucide';
import { createToolbarDropdown, type ToolbarDropdown } from './toolbarDropdown';
import { createTooltip } from './tooltip';
import type { UiLanguage } from '../../../src/foundation/uiLanguage';
import { isLintMode, type CheckPreference } from '../../../src/protocol/markdownlint';
import { settingsText } from '../application/settingsCatalog';
import type { createMarkdownlint } from './markdownlint';
import type { GeneralSetting } from './settingsWindow';
import { createMenuSwitch } from './menuSwitch';

// Quick and full settings share the same labels, values and host writes.
type CheckSetting = Omit<GeneralSetting, 'control'> & {
  control: Extract<GeneralSetting['control'], { kind: 'choice' | 'switch' | 'action' }>;
};
export function checkSettings(language: UiLanguage, markdownlint: ReturnType<typeof createMarkdownlint>,
  save: (change: CheckPreference) => Promise<void>, openRules: () => void): CheckSetting[] {
  const t = (zh: string, en: string) => settingsText(language, zh, en);
  const lintEnabled = () => markdownlint.mode !== 'off';
  return [
    { id: 'markdownlint', section: 'checks', title: 'markdownlint',
      description: t('内置 Markdown 格式检查，支持项目规则，可检查标题、列表和空行等。无需安装其他扩展。', 'Check Markdown headings, lists and spacing using project rules. Built in, no extension required.'),
      control: { kind: 'switch', get: lintEnabled, set: on => void save({ key: 'run', value: on ? 'auto' : 'off' }) } },
    { id: 'lintTrigger', parent: 'markdownlint', section: 'checks', title: t('检查时机', 'When to check'), enabled: lintEnabled,
      description: t('自动模式在停笔后检查，大文档改为保存后检查。', 'Auto checks after typing pauses, or on save for large documents.'),
      control: { kind: 'choice', get: () => lintEnabled() ? markdownlint.mode : 'auto',
        set: value => { if (isLintMode(value)) void save({ key: 'run', value }); },
        options: [{ value: 'auto', label: t('自动', 'Auto') }, { value: 'onType', label: t('输入后', 'After typing') },
          { value: 'onSave', label: t('保存后', 'On save') }, { value: 'manual', label: t('手动', 'Manual') }] } },
    { id: 'lintOnSave', parent: 'markdownlint', section: 'checks', title: t('保存时自动修复', 'Fix on save'), enabled: lintEnabled,
      description: t('只整理连续空行、标题井号后的多余空格和文末换行。保留行尾空格和制表符。', 'Only fix repeated blank lines, extra spaces after heading markers and the final newline. Preserve trailing spaces and tabs.'),
      control: { kind: 'switch', get: () => markdownlint.preferences.fixOnSave, set: value => void save({ key: 'fixOnSave', value }) } },
    { id: 'lintRules', parent: 'markdownlint', section: 'checks', title: t('全局规则', 'Global rules'),
      description: t('没有项目配置时使用。', 'Used when there is no project configuration.'),
      control: { kind: 'action', label: t('配置规则…', 'Configure rules…'), run: openRules } },
    { id: 'writingSuggestions', section: 'checks', title: t('写作建议', 'Writing suggestions'),
      description: t('提示中英文间距、标点和待办内容。', 'Check spacing, punctuation and unfinished text.'),
      control: { kind: 'switch', get: () => markdownlint.preferences.writing, set: value => void save({ key: 'writing', value }) } },
  ];
}

export function createCheckSettings(trigger: HTMLButtonElement, options: {
  language(): UiLanguage;
  openRules(): void;
  markdownlint: ReturnType<typeof createMarkdownlint>;
}) {
  const box = document.createElement('section');
  box.className = 'meo-check-quick';
  box.id = 'meo-check-quick'; box.hidden = true;
  box.setAttribute('role', 'dialog');
  trigger.setAttribute('aria-controls', box.id);
  trigger.setAttribute('aria-expanded', 'false');
  trigger.setAttribute('aria-haspopup', 'dialog');
  const t = (zh: string, en: string) => settingsText(options.language(), zh, en);
  const status = document.createElement('div');
  status.setAttribute('role', 'alert'); status.hidden = true;
  const updates: (() => void)[] = [];
  let events: AbortController | undefined;
  let timing: ToolbarDropdown | undefined;
  let saveHint: ReturnType<typeof createTooltip> | undefined;
  const pending = new Set<CheckPreference['key']>();
  function present() {
    if (box.hidden) return;
    for (const update of updates) update();
  }
  async function save(change: CheckPreference) {
    if (pending.has(change.key)) { present(); return; }
    pending.add(change.key);
    status.hidden = true;
    box.setAttribute('aria-busy', 'true');
    const saved = await options.markdownlint.configure(change);
    pending.delete(change.key);
    if (!pending.size) box.removeAttribute('aria-busy');
    present();
    if (!saved && !box.hidden) {
      status.textContent = t('设置未保存，请重试。', 'Not saved. Try again.');
      status.hidden = false;
    }
  }
  function close(restore = false) {
    if (box.hidden) return;
    events?.abort();
    timing?.dispose();
    timing = undefined;
    updates.length = 0;
    saveHint?.dispose();
    saveHint = undefined;
    box.hidden = true;
    trigger.setAttribute('aria-expanded', 'false');
    if (restore) trigger.focus({ preventScroll: true });
  }
  function open(focusWriting = false) {
    if (!box.hidden) close();
    box.setAttribute('aria-label', t('快捷设置', 'Quick settings'));
    box.replaceChildren();
    status.hidden = true;
    for (const item of checkSettings(options.language(), options.markdownlint, save, options.openRules)) {
      const { control, title, enabled } = item;
      let row: HTMLElement;
      if (control.kind === 'action') {
        const link = document.createElement('button');
        link.type = 'button'; link.className = 'meo-check-rule-link';
        link.append(control.label, createElement(ChevronRight, { width: 14, height: 14 }));
        link.addEventListener('click', () => { close(true); control.run(); });
        updates.push(() => { link.inert = options.markdownlint.mode === 'off'; });
        row = link;
      } else if (control.kind === 'choice') {
        const dropdown = timing = createToolbarDropdown('meo-check-timing-control', title);
        row = dropdown.element;
        row.lang = options.language();
        dropdown.panel.id = 'meo-check-timing-options';
        dropdown.panel.setAttribute('aria-label', title);
        dropdown.trigger.setAttribute('aria-controls', dropdown.panel.id);
        for (const choice of control.options) dropdown.select.add(new Option(choice.label, choice.value));
        dropdown.refreshOptions();
        dropdown.select.addEventListener('change', () => control.set(dropdown.select.value));
        updates.push(() => {
          row.inert = dropdown.select.disabled = enabled?.() === false;
          dropdown.select.value = control.get();
          dropdown.syncFromSelect();
        });
      } else {
        row = document.createElement('div');
        const toggle = document.createElement('button');
        toggle.type = 'button';
        toggle.className = 'meo-check-toggle';
        toggle.setAttribute('role', 'switch');
        const label = document.createElement('span');
        label.textContent = title;
        if (item.id === 'lintOnSave' && item.description) {
          const info = document.createElement('span');
          info.className = 'more-tools-option-info';
          info.append(createElement(Info, { width: 13, height: 13, 'aria-hidden': 'true' }));
          info.addEventListener('click', event => event.stopPropagation());
          label.append(info);
          saveHint = createTooltip(info, { focusTarget: toggle, content: { kind: 'description', text: item.description } });
        }
        toggle.append(label, createMenuSwitch());
        toggle.addEventListener('click', () => control.set(!control.get()));
        row.append(toggle);
        toggle.setAttribute('aria-label', title);
        updates.push(() => {
          row.inert = toggle.disabled = enabled?.() === false;
          toggle.setAttribute('aria-checked', String(control.get()));
        });
      }
      row.dataset.checkSetting = item.id;
      if (item.parent) row.classList.add('meo-check-subsetting');
      box.append(row);
    }
    box.append(status);
    box.hidden = false;
    trigger.setAttribute('aria-expanded', 'true');
    present();
    events = new AbortController();
    const outside = (event: Event) => {
      const target = event.target;
      // The shared listbox is attached to the document body, outside this popover.
      if (!(target instanceof Node) || timing?.panel.contains(target)) return;
      if (!box.contains(target) && !trigger.contains(target)) close();
      else if (event.type === 'focusin' && target !== timing?.trigger) timing?.close();
    };
    for (const type of ['pointerdown', 'focusin']) document.addEventListener(type, outside, { signal: events.signal, capture: true });
    box.querySelector<HTMLButtonElement>(focusWriting ? '[data-check-setting=writingSuggestions] button' : '[data-check-setting=markdownlint] button')?.focus({ preventScroll: true });
  }
  box.addEventListener('keydown', event => {
    if (event.key !== 'Escape') return;
    event.stopPropagation();
    if (event.defaultPrevented) return;
    event.preventDefault();
    close(true);
  });
  trigger.addEventListener('click', () => box.hidden ? open() : close(true));
  return { box, open, close, present };
}
