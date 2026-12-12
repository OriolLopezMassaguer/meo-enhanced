import { createElement, X } from 'lucide';
import type { ReplaceReview } from '../application/replaceReview';
import type { UiStrings } from '../application/uiLanguage';

const rowHeight = 40;
const overscan = 4;
const maximumUnvirtualizedRows = 32;
// A longer virtual list still needs a scroll range Chromium can lay out.
const maximumScrollHeight = 10_000_000;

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

  const viewport = document.createElement('div');
  viewport.className = 'replace-review-viewport';
  viewport.tabIndex = 0;
  viewport.setAttribute('role', 'region');
  viewport.setAttribute('aria-labelledby', title.id);
  const list = document.createElement('ul');
  list.style.setProperty('--replace-review-row-height', `${rowHeight}px`);
  viewport.append(list);
  const footer = document.createElement('footer');
  const status = document.createElement('span');
  status.setAttribute('role', 'status');
  const actions = document.createElement('div');
  actions.className = 'replace-review-actions';
  const selectAll = document.createElement('button');
  selectAll.type = 'button';
  selectAll.className = 'settings-button replace-review-select-all';
  const clearAll = document.createElement('button');
  clearAll.type = 'button';
  clearAll.className = 'settings-button replace-review-clear-all';
  actions.append(selectAll, clearAll, status);
  const apply = document.createElement('button');
  apply.type = 'button';
  apply.className = 'settings-button settings-primary';
  footer.append(actions, apply);
  dialog.append(header, viewport, footer);

  let review: ReplaceReview | null = null;
  let virtual = false;
  let allSelected = true;
  const exceptions = new Set<number>();
  const rows = new Map<number, { row: HTMLLIElement; checkbox: HTMLInputElement }>();
  const isSelected = (index: number) => allSelected !== exceptions.has(index);

  const updateStatus = () => {
    if (!review) return;
    const selected = allSelected ? review.count - exceptions.size : exceptions.size;
    status.textContent = getStrings().replacementReviewSelection(selected, review.count);
    apply.disabled = selected === 0;
  };
  const setSelection = (selected: boolean) => {
    allSelected = selected;
    exceptions.clear();
    for (const { checkbox } of rows.values()) checkbox.checked = selected;
    updateStatus();
  };

  const scrollScale = (count: number) => {
    const height = count * rowHeight;
    const visible = viewport.clientHeight;
    return height > maximumScrollHeight ? (height - visible) / (maximumScrollHeight - visible) : 1;
  };

  const renderWindow = () => {
    if (!review) return;
    const { count } = review;
    if (!virtual && rows.size === count) return;
    const top = viewport.scrollTop * scrollScale(count);
    const start = virtual ? Math.max(0, Math.floor(top / rowHeight) - overscan) : 0;
    const end = virtual ? Math.min(count, Math.ceil((top + viewport.clientHeight) / rowHeight) + overscan) : count;
    list.style.setProperty('--replace-review-scroll-offset', `${viewport.scrollTop - top}px`);
    for (const [index, { row }] of rows) {
      if ((index < start || index >= end) && !row.contains(document.activeElement)) {
        row.remove();
        rows.delete(index);
      }
    }
    let next = list.firstElementChild;
    for (let index = start; index < end; index++) {
      while (next && Number((next as HTMLElement).dataset.matchIndex) < index) next = next.nextElementSibling;
      if (rows.has(index)) continue;
      const match = review.match(index);
      const row = document.createElement('li');
      row.dataset.matchIndex = String(index);
      row.classList.toggle('is-striped', index % 2 === 1);
      row.style.setProperty('--replace-review-row-position', `${index * rowHeight}px`);
      row.setAttribute('aria-posinset', String(index + 1));
      row.setAttribute('aria-setsize', String(count));
      const label = document.createElement('label');
      const checkbox = document.createElement('input');
      checkbox.type = 'checkbox';
      checkbox.checked = isSelected(index);
      checkbox.addEventListener('change', () => {
        if (checkbox.checked === allSelected) exceptions.delete(index); else exceptions.add(index);
        updateStatus();
      });
      const line = document.createElement('span');
      line.className = 'replace-review-line';
      line.textContent = getStrings().replacementReviewLine(match.line);
      const text = document.createElement('span');
      text.className = 'replace-review-text';
      const before = document.createElement('span');
      before.textContent = match.before;
      const matchText = document.createElement('span');
      matchText.className = 'replace-review-match';
      const highlighted = document.createElement('mark');
      highlighted.className = 'meo-search-match';
      highlighted.textContent = match.replacement === undefined ? match.matched
        : (match.matched || '∅') + ' → ' + (match.replacement.length > 120 ? match.replacement.slice(0, 120) + '…' : match.replacement || '∅');
      matchText.append(highlighted);
      const after = document.createElement('span');
      after.textContent = match.after;
      text.append(before, matchText, after);
      const revealClippedExcerpt = (anchor: HTMLElement) => {
        if (!virtual) return;
        const clipped = [before, matchText, after].some(part => part.scrollWidth > part.clientWidth + 1);
        if (clipped) {
          anchor.dataset.tooltipKind = 'description';
          anchor.dataset.tooltip = `${match.before}${match.matched}${match.after}`;
        } else delete anchor.dataset.tooltip;
      };
      text.addEventListener('pointerover', () => revealClippedExcerpt(text));
      checkbox.addEventListener('focus', () => revealClippedExcerpt(checkbox));
      label.append(checkbox, line, text);
      row.append(label);
      rows.set(index, { row, checkbox });
      list.insertBefore(row, next);
    }
  };
  const resize = new ResizeObserver(renderWindow);
  viewport.addEventListener('scroll', renderWindow, { passive: true });
  viewport.addEventListener('keydown', event => {
    const focused = (event.target as Element).closest<HTMLElement>('li[data-match-index]');
    if (!review || !focused || event.altKey || event.ctrlKey || event.metaKey) return;
    let index = Number(focused.dataset.matchIndex);
    if (event.key === 'ArrowUp') index--;
    else if (event.key === 'ArrowDown') index++;
    else if (event.key === 'Home') index = 0;
    else if (event.key === 'End') index = review.count - 1;
    else return;
    event.preventDefault();
    index = Math.max(0, Math.min(review.count - 1, index));
    if (!virtual) { rows.get(index)?.checkbox.focus(); return; }
    const scale = scrollScale(review.count), top = viewport.scrollTop * scale;
    const rowTop = index * rowHeight, bottom = rowTop + rowHeight;
    if (rowTop < top) viewport.scrollTop = Math.floor(rowTop / scale);
    else if (bottom > top + viewport.clientHeight) viewport.scrollTop = Math.ceil((bottom - viewport.clientHeight) / scale);
    renderWindow();
    rows.get(index)?.checkbox.focus({ preventScroll: true });
  });

  const closeReview = () => {
    if (dialog.open) dialog.close();
    dialog.remove();
    resize.disconnect();
    list.replaceChildren();
    rows.clear();
    review = null;
    exceptions.clear();
  };

  close.addEventListener('click', closeReview);
  dialog.addEventListener('cancel', event => { event.preventDefault(); closeReview(); });
  selectAll.addEventListener('click', () => setSelection(true));
  clearAll.addEventListener('click', () => setSelection(false));
  apply.addEventListener('click', () => {
    if (!review) return;
    const result = review.apply(isSelected);
    closeReview();
    onApply(result?.replaced ?? null);
  });

  return {
    open(nextReview: ReplaceReview) {
      if (dialog.open) return;
      review = nextReview;
      virtual = review.count > maximumUnvirtualizedRows;
      list.toggleAttribute('data-virtual', virtual);
      allSelected = true;
      const strings = getStrings();
      title.textContent = strings.reviewReplacements;
      close.setAttribute('aria-label', strings.closeReplacementReview);
      selectAll.textContent = strings.selectAllReplacements;
      clearAll.textContent = strings.clearAllReplacements;
      apply.textContent = strings.replace;
      list.style.height = virtual ? `${Math.min(review.count * rowHeight, maximumScrollHeight)}px` : '';
      updateStatus();
      document.body.append(dialog);
      dialog.showModal();
      viewport.scrollTop = 0;
      renderWindow();
      resize.observe(viewport);
    },
    close: closeReview
  };
}
