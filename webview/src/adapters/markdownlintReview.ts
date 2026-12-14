import { ListChecks } from 'lucide';
import type { UiLanguage } from '../../../src/foundation/uiLanguage';
import type { LintTarget } from '../../../src/foundation/documentIssues';
import { groupFixes } from '../application/markdownlintRules';
import { settingsText } from '../application/settingsCatalog';
import { createReviewDialog, reviewButton } from './reviewDialog';

export function chooseFixes(items: readonly (LintTarget & { message: string })[], language: UiLanguage,
  finish: (selection?: LintTarget[]) => void) {
  const t = (zh: string, en: string) => settingsText(language, zh, en);
  const cancel = () => close();
  const modal = createReviewDialog('meo-lint-review', ListChecks, t('选择修复项', 'Select fixes'), t('取消', 'Cancel'), cancel);
  const groups = groupFixes(items, language);
  const back = reviewButton(t('取消', 'Cancel'));
  const total = document.createElement('small');
  total.setAttribute('role', 'status');
  const confirm = reviewButton(t('修复选中项', 'Fix selected'), 'meo-review-primary');
  const note = document.createElement('p');
  note.textContent = t('按规则选择要修复的问题，仅处理检查栏中列出的结果。',
    'Select rules to fix only the listed findings.');
  const allRow = document.createElement('label');
  allRow.className = 'meo-lint-review-all';
  const all = document.createElement('input');
  all.type = 'checkbox';
  const allTitle = document.createElement('span');
  allTitle.textContent = t('全选', 'Select all');
  allRow.append(all, allTitle);
  modal.body.append(note, allRow);
  const rules = [...groups].map(([code, group]) => {
    const row = document.createElement('label');
    const check = document.createElement('input');
    check.type = 'checkbox'; check.value = code; check.checked = group.selected;
    check.addEventListener('change', update);
    const title = document.createElement('span'); title.textContent = group.title;
    const rule = document.createElement('small'); rule.textContent = code;
    const count = document.createElement('small');
    count.textContent = t(group.targets.length + ' 处', String(group.targets.length));
    row.append(check, title, rule, count);
    modal.body.append(row);
    return { check, targets: group.targets };
  });
  const selected = () => rules.flatMap(({ check, targets }) => check.checked ? targets : []);
  function update() {
    const n = selected().length;
    all.checked = n > 0 && n === items.length;
    all.indeterminate = n > 0 && !all.checked;
    total.textContent = t('已选 ' + n + ' 处', n + ' selected');
    confirm.disabled = n === 0;
  }
  all.addEventListener('change', () => {
    for (const { check } of rules) check.checked = all.checked;
    update();
  });
  function close(selection?: LintTarget[]) {
    if (!modal.dialog.open) return;
    modal.dispose();
    finish(selection);
  }
  back.addEventListener('click', cancel);
  confirm.addEventListener('click', () => { if (!confirm.disabled) close(selected()); });
  modal.footer.append(total, back, confirm);
  update();
  modal.show();
  all.focus({ preventScroll: true });
  return cancel;
}
