import { createElement, ChevronRight, X } from 'lucide';
import type { UiLanguage } from '../../../src/foundation/uiLanguage';
import { isLintMode, type CheckPreference } from '../../../src/protocol/markdownlint';
import { settingsText } from '../application/settingsCatalog';
import type { createMarkdownlint } from './markdownlint';
import type { GeneralSetting } from './settingsWindow';
import { createMenuSwitch } from './menuSwitch';

// Quick and full settings share the same labels, values and host writes.
type CheckSetting = Omit<GeneralSetting, 'control'> & {
  control: Extract<GeneralSetting['control'], { kind: 'choice' | 'switch' }>;
};
export function checkSettings(language: UiLanguage, markdownlint: ReturnType<typeof createMarkdownlint>,
  save: (change: CheckPreference) => Promise<void>): CheckSetting[] {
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
      description: t('保存时自动应用所有可用的规范修复，可能改变列表等排版。', 'Apply all automatic fixes on save. This can change list formatting.'),
      control: { kind: 'switch', get: () => markdownlint.preferences.fixOnSave, set: value => void save({ key: 'fixOnSave', value }) } },
    { id: 'writingSuggestions', section: 'checks', title: t('写作建议', 'Writing suggestions'),
      description: t('提示中英文间距、标点和待办内容。', 'Check spacing, punctuation and unfinished text.'),
      control: { kind: 'switch', get: () => markdownlint.preferences.writing, set: value => void save({ key: 'writing', value }) } },
  ];
}

export function createCheckSettings(trigger: HTMLButtonElement, options: {
  language(): UiLanguage;
  markdownlint: ReturnType<typeof createMarkdownlint>;
  openSettings(): void;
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
    box.hidden = true;
    trigger.setAttribute('aria-expanded', 'false');
    if (restore) trigger.focus({ preventScroll: true });
  }
  function open(focusWriting = false) {
    if (!box.hidden) close();
    const heading = document.createElement('strong');
    heading.textContent = t('快捷设置', 'Quick settings');
    box.setAttribute('aria-label', heading.textContent);
    const dismiss = document.createElement('button');
    dismiss.className = 'format-button'; dismiss.type = 'button';
    dismiss.setAttribute('aria-label', t('关闭快捷设置', 'Close quick settings'));
    dismiss.append(createElement(X, { width: 15, height: 15 }));
    dismiss.addEventListener('click', () => close(true));
    const header = document.createElement('header');
    header.append(heading, dismiss);
    box.replaceChildren(header);
    updates.length = 0;
    status.hidden = true;
    for (const item of checkSettings(options.language(), options.markdownlint, save)) {
      const { control, title, enabled } = item;
      const row = document.createElement('label');
      row.dataset.checkSetting = item.id;
      const text = document.createElement('span');
      text.textContent = title;
      row.append(text);
      let input: HTMLSelectElement | HTMLButtonElement;
      if (control.kind === 'choice') {
        const select = document.createElement('select');
        for (const choice of control.options) select.add(new Option(choice.label, choice.value));
        select.addEventListener('change', () => control.set(select.value));
        updates.push(() => { select.value = control.get(); });
        input = select;
      } else {
        const toggle = document.createElement('button');
        toggle.type = 'button'; toggle.className = 'settings-switch';
        toggle.setAttribute('role', 'switch'); toggle.append(createMenuSwitch());
        toggle.addEventListener('click', () => control.set(!control.get()));
        updates.push(() => toggle.setAttribute('aria-checked', String(control.get())));
        input = toggle;
      }
      input.setAttribute('aria-label', title);
      updates.push(() => { input.disabled = enabled?.() === false; });
      row.append(input);
      box.append(row);
      if (item.id === 'lintOnSave') {
        const hint = document.createElement('small');
        hint.textContent = t('保存时应用全部可用修复，可能改变排版。', 'Applies all fixes on save. This can change formatting.');
        box.append(hint);
        updates.push(() => { hint.hidden = input.disabled; });
      }
    }
    const more = document.createElement('button');
    more.type = 'button'; more.className = 'meo-check-all-settings';
    more.append(t('全部设置', 'All settings'), createElement(ChevronRight, { width: 15, height: 15 }));
    more.addEventListener('click', () => { close(); options.openSettings(); });
    box.append(status, more);
    box.hidden = false;
    trigger.setAttribute('aria-expanded', 'true');
    present();
    events = new AbortController();
    const outside = (event: Event) => {
      if (event.target instanceof Node && !box.contains(event.target) && !trigger.contains(event.target)) close();
    };
    for (const type of ['pointerdown', 'focusin']) document.addEventListener(type, outside, { signal: events.signal, capture: true });
    box.querySelector<HTMLButtonElement>(focusWriting ? '[data-check-setting=writingSuggestions] button' : '[data-check-setting=markdownlint] button')?.focus({ preventScroll: true });
  }
  box.addEventListener('keydown', event => {
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close(true); }
  });
  trigger.addEventListener('click', () => box.hidden ? open() : close(true));
  return { box, open, close, present };
}
