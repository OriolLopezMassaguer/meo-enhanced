import { createElement, ChevronLeft, ChevronRight, X } from 'lucide';
import type { ReplaceReview } from '../application/replaceReview';
import type { UiStrings } from '../application/uiLanguage';

const pageSize = 32;

export function createReplaceReviewDialog(getStrings: () => UiStrings, onApply: (replaced: number | null) => void) {
  const dialog = document.createElement('dialog');
  dialog.className = 'replace-review-dialog';
  dialog.setAttribute('aria-labelledby', 'meo-replace-review-title');
  const header = document.createElement('header');
  const title = document.createElement('h2');
  title.id = 'meo-replace-review-title';
  const close = document.createElement('button');
  close.type = 'button';
  close.className = 'format-button';
  close.autofocus = true;
  close.append(createElement(X, { width: 16, height: 16, 'aria-hidden': 'true' }));
  header.append(title, close);

  const list = document.createElement('ul');
  const footer = document.createElement('footer');
  const status = document.createElement('span');
  status.setAttribute('role', 'status');
  const paging = document.createElement('div');
  paging.className = 'replace-review-paging';
  const previous = document.createElement('button');
  previous.type = 'button';
  previous.className = 'format-button';
  previous.append(createElement(ChevronLeft, { width: 16, height: 16, 'aria-hidden': 'true' }));
  const pageLabel = document.createElement('span');
  const next = document.createElement('button');
  next.type = 'button';
  next.className = 'format-button';
  next.append(createElement(ChevronRight, { width: 16, height: 16, 'aria-hidden': 'true' }));
  paging.append(previous, pageLabel, next);
  const apply = document.createElement('button');
  apply.type = 'button';
  apply.className = 'settings-button settings-primary';
  footer.append(status, paging, apply);
  dialog.append(header, list, footer);

  let review: ReplaceReview | null = null;
  let page = 0;
  const excluded = new Set<number>();

  const updateStatus = () => {
    if (!review) return;
    status.textContent = getStrings().replacementReviewSelection(review.count - excluded.size, review.count);
    apply.disabled = excluded.size === review.count;
  };
  const renderPage = () => {
    if (!review) return;
    const strings = getStrings();
    const start = page * pageSize;
    const end = Math.min(start + pageSize, review.count);
    const rows = document.createDocumentFragment();
    for (let index = start; index < end; index++) {
      const match = review.match(index);
      const row = document.createElement('li');
      const label = document.createElement('label');
      const selected = document.createElement('input');
      selected.type = 'checkbox';
      selected.checked = !excluded.has(index);
      selected.addEventListener('change', () => {
        if (selected.checked) excluded.delete(index); else excluded.add(index);
        updateStatus();
      });
      const line = document.createElement('span');
      line.className = 'replace-review-line';
      line.textContent = strings.replacementReviewLine(match.line);
      const text = document.createElement('span');
      text.className = 'replace-review-text';
      const oldText = document.createElement('del');
      oldText.textContent = match.original;
      const newText = document.createElement('ins');
      newText.textContent = match.replacement;
      text.append(match.before, oldText, newText, match.after);
      label.append(selected, line, text);
      row.append(label);
      rows.append(row);
    }
    list.replaceChildren(rows);
    list.scrollTop = 0;
    paging.hidden = review.count <= pageSize;
    previous.disabled = start === 0;
    next.disabled = end === review.count;
    pageLabel.textContent = `${page + 1} / ${Math.ceil(review.count / pageSize)}`;
    updateStatus();
  };
  const closeReview = () => {
    if (dialog.open) dialog.close();
    dialog.remove();
    list.replaceChildren();
    review = null;
    excluded.clear();
  };

  close.addEventListener('click', closeReview);
  dialog.addEventListener('cancel', event => { event.preventDefault(); closeReview(); });
  const changePage = (offset: number, button: HTMLButtonElement, other: HTMLButtonElement) => {
    page += offset;
    renderPage();
    if (button.disabled) other.focus();
  };
  previous.addEventListener('click', () => changePage(-1, previous, next));
  next.addEventListener('click', () => changePage(1, next, previous));
  apply.addEventListener('click', () => {
    if (!review) return;
    const result = review.apply(excluded);
    closeReview();
    onApply(result?.replaced ?? null);
  });

  return {
    open(nextReview: ReplaceReview) {
      if (dialog.open) return;
      review = nextReview;
      page = 0;
      const strings = getStrings();
      title.textContent = strings.reviewReplacements;
      close.setAttribute('aria-label', strings.closeReplacementReview);
      previous.setAttribute('aria-label', strings.previousReplacementPage);
      next.setAttribute('aria-label', strings.nextReplacementPage);
      apply.textContent = strings.replace;
      renderPage();
      document.body.append(dialog);
      dialog.showModal();
    },
    close: closeReview
  };
}
