import { createElement, ChevronRight } from 'lucide';
import type { UiLanguage } from '../../../src/foundation/uiLanguage';
import { settingsText } from '../application/settingsCatalog';

export function createCheckGroups(language: () => UiLanguage, changed: () => void) {
  const t = (zh: string, en: string) => settingsText(language(), zh, en);
  const container = document.createElement('div');
  container.className = 'meo-check-groups';
  const content = document.createElement('div');
  content.className = 'meo-check-body';
  const list = document.createElement('div');
  list.className = 'meo-check-list';
  let active = 0, expanded = true;
  const groups = [
    () => t('文档问题', 'Document issues'),
    () => 'markdownlint',
    () => t('写作建议', 'Writing suggestions')
  ].map((title, index) => {
    const header = document.createElement('div');
    header.className = 'meo-check-section';
    const tab = document.createElement('button');
    tab.type = 'button';
    tab.id = 'meo-check-tab-' + index;
    tab.className = 'meo-check-heading';
    const label = document.createElement('span');
    const count = document.createElement('small');
    tab.append(createElement(ChevronRight, { width: 15, height: 15, 'aria-hidden': 'true' }), label, count);
    const body = document.createElement('div');
    body.className = 'meo-check-group';
    body.hidden = index !== active;
    tab.setAttribute('aria-expanded', String(index === active));
    body.id = 'meo-check-group-' + index;
    body.setAttribute('role', 'region');
    body.setAttribute('aria-labelledby', tab.id);
    tab.setAttribute('aria-controls', body.id);
    tab.addEventListener('click', () => { select(index, index !== active || !expanded); tab.focus({ preventScroll: true }); });
    tab.addEventListener('keydown', event => {
      const next = event.key === 'Home' ? 0 : event.key === 'End' ? groups.length - 1
        : event.key === 'ArrowDown' || event.key === 'ArrowRight' ? (index + 1) % groups.length
        : event.key === 'ArrowUp' || event.key === 'ArrowLeft' ? (index + groups.length - 1) % groups.length : -1;
      if (next < 0) return;
      event.preventDefault(); event.stopPropagation();
      select(next);
      groups[next].tab.focus({ preventScroll: true });
    });
    header.append(tab);
    container.append(header);
    list.append(body);
    return { header, tab, body, title, label, count, scroll: 0 };
  });
  groups[active].header.after(content);
  function select(index: number, open = true) {
    if (expanded) groups[active].scroll = list.scrollTop;
    active = index;
    expanded = open;
    const heading = groups[index].header;
    if (heading.nextElementSibling !== content) heading.after(content);
    content.hidden = !open;
    groups.forEach(({ tab, body }, i) => {
      tab.setAttribute('aria-expanded', String(open && i === index));
      body.hidden = !open || i !== index;
    });
    changed();
    if (open) list.scrollTop = groups[index].scroll;
  }
  return {
    container, content, list, groups, select,
    get expanded() { return expanded; },
    get active() { return active; },
    present(disabled: boolean[], pending: boolean, lintTotal?: number) {
      for (const [i, group] of groups.entries()) {
        const size = i === 1 && lintTotal !== undefined ? lintTotal : group.body.childElementCount;
        group.tab.classList.toggle('is-off', disabled[i] && !size);
        const value = disabled[i] && !size ? t('未开启', 'Off') : pending && !size ? '…' : String(size);
        if (group.count.textContent !== value) group.count.textContent = value;
        if (group.label.textContent !== group.title()) group.label.textContent = group.title();
      }
    },
    clear() {
      for (const group of groups) { group.body.replaceChildren(); group.scroll = 0; }
    }
  };
}
