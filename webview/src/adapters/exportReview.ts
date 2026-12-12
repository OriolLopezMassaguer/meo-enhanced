import { createElement, TriangleAlert, X } from 'lucide';
import type { ExportFileFormat } from '../../../src/protocol/exportSnapshot';
import type { UiLanguage } from '../../../src/foundation/uiLanguage';
import { settingsText } from '../application/settingsCatalog';

export type ReviewChoice = 'continue' | 'edit' | 'cancel';

export function askBeforeExport(options: {
  language: UiLanguage;
  format: ExportFileFormat;
  count: number;
  items: readonly { title: string; detail: string; line: number }[];
  warning: string;
  signal: AbortSignal;
}): Promise<ReviewChoice> {
  const { language, format, count, items, warning, signal } = options;
  if (signal.aborted) return Promise.resolve('cancel');
  const t = (zh: string, en: string) => settingsText(language, zh, en);
  const dialog = document.createElement('dialog');
  dialog.className = 'meo-export-review';
  const header = document.createElement('header');
  const heading = document.createElement('h2');
  heading.id = 'meo-export-review-heading';
  heading.textContent = count
    ? t('导出前发现 ' + count + ' 个问题', count + (count === 1 ? ' issue found before export' : ' issues found before export'))
    : t('文档检查未完成', 'Document check incomplete');
  dialog.setAttribute('aria-labelledby', heading.id);
  const close = document.createElement('button');
  close.type = 'button'; close.className = 'format-button';
  close.setAttribute('aria-label', t('取消导出', 'Cancel export'));
  close.append(createElement(X, { width: 16, height: 16 }));
  header.append(createElement(TriangleAlert, { width: 18, height: 18, 'aria-hidden': 'true' }), heading, close);
  const body = document.createElement('div');
  body.className = 'meo-export-review-body'; body.id = 'meo-export-review-body';
  dialog.setAttribute('aria-describedby', body.id);
  for (const item of items) {
    const row = document.createElement('div'); row.className = 'meo-export-review-row';
    const name = document.createElement('span'); name.textContent = item.title;
    if (item.detail) {
      const detail = document.createElement('span');
      detail.textContent = item.detail; name.append(detail);
    }
    const line = document.createElement('small');
    line.textContent = t('第 ' + item.line + ' 行', 'Line ' + item.line);
    row.append(name, line); body.append(row);
  }
  if (count > items.length) {
    const more = document.createElement('small');
    more.textContent = t('另有 ' + (count - items.length) + ' 个问题', 'And ' + (count - items.length) + ' more');
    body.append(more);
  }
  if (warning) {
    const note = document.createElement('p'); note.textContent = warning; body.append(note);
  }
  const question = document.createElement('p');
  const target = format.toUpperCase();
  question.textContent = t('仍要导出为 ' + target + ' 吗？', 'Export as ' + target + ' anyway?');
  body.append(question);
  const footer = document.createElement('footer');
  const edit = document.createElement('button'), proceed = document.createElement('button');
  edit.type = proceed.type = 'button';
  edit.className = 'meo-export-edit'; proceed.className = 'meo-export-continue';
  edit.textContent = count ? t('去修改', 'Review issues') : t('查看检查结果', 'Review check');
  proceed.textContent = t('继续导出', 'Export anyway');
  edit.autofocus = true;
  footer.append(edit, proceed);
  dialog.append(header, body, footer);
  document.body.append(dialog);
  return new Promise(resolve => {
    function cancel() { finish('cancel'); }
    function finish(choice: ReviewChoice) {
      signal.removeEventListener('abort', cancel);
      dialog.close(); dialog.remove();
      resolve(choice);
    }
    signal.addEventListener('abort', cancel, { once: true });
    close.addEventListener('click', cancel);
    dialog.addEventListener('cancel', event => { event.preventDefault(); cancel(); });
    edit.addEventListener('click', () => finish('edit'));
    proceed.addEventListener('click', () => finish('continue'));
    dialog.showModal();
  });
}
