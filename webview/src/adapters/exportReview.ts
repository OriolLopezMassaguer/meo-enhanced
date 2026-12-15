import { createElement, TriangleAlert, CircleAlert } from 'lucide';
import { createReviewDialog, reviewButton } from './reviewDialog';
import type { ExportFileFormat } from '../../../src/protocol/exportSnapshot';
import type { UiLanguage } from '../../../src/foundation/uiLanguage';
import { settingsText } from '../application/settingsCatalog';

export type ReviewChoice = 'continue' | 'edit' | 'cancel';

export function askBeforeExport(options: {
  language: UiLanguage;
  format: ExportFileFormat;
  count: number;
  items: readonly { title: string; detail: string; line: number; icon?: typeof CircleAlert }[];
  warning: string;
  signal: AbortSignal;
}): Promise<ReviewChoice> {
  const { language, format, count, items, warning, signal } = options;
  if (signal.aborted) return Promise.resolve('cancel');
  const t = (zh: string, en: string) => settingsText(language, zh, en);
  const title = count
    ? t('导出前发现 ' + count + ' 个问题', count + (count === 1 ? ' issue found before export' : ' issues found before export'))
    : t('文档检查未完成', 'Document check incomplete');
  return new Promise(resolve => {
    const modal = createReviewDialog('meo-export-review', TriangleAlert, title, t('取消导出', 'Cancel export'), cancel);
    const { body, footer } = modal;
    for (const item of items) {
      const row = document.createElement('div');
      row.className = 'meo-export-review-row';
      const name = document.createElement('span');
      name.textContent = item.title;
      if (item.detail) {
        const detail = document.createElement('span');
        detail.textContent = item.detail;
        name.append(detail);
      }
      const line = document.createElement('small');
      line.textContent = t('第 ' + item.line + ' 行', 'Line ' + item.line);
      row.append(createElement(item.icon ?? CircleAlert, { width: 16, height: 16, 'aria-hidden': 'true' }), name, line);
      body.append(row);
    }
    if (count > items.length) {
      const more = document.createElement('small');
      more.textContent = t('另有 ' + (count - items.length) + ' 个问题，点击“去修改”查看全部',
        (count - items.length) + ' more. Select “Review issues” to see all.');
      body.append(more);
    }
    if (warning) {
      const note = document.createElement('p');
      note.textContent = warning;
      body.append(note);
    }
    const target = format.toUpperCase();
    const edit = reviewButton(count ? t('去修改', 'Review issues') : t('查看检查结果', 'Review check'), 'meo-export-edit');
    const proceed = reviewButton(t('继续导出 ' + target, 'Export ' + target + ' anyway'), 'meo-export-continue meo-review-primary');
    edit.autofocus = true;
    footer.append(edit, proceed);
    function cancel() { finish('cancel'); }
    function finish(choice: ReviewChoice) {
      signal.removeEventListener('abort', cancel);
      modal.dispose();
      resolve(choice);
    }
    signal.addEventListener('abort', cancel, { once: true });
    edit.addEventListener('click', () => finish('edit'));
    proceed.addEventListener('click', () => finish('continue'));
    modal.show();
  });
}
