import { ChevronRight, CircleCheck, createElement, File, Film, FolderInput, FolderOpen, Image, TriangleAlert } from 'lucide';
import { attachmentSelection } from '../../../src/foundation/attachmentSelection';
import type { AttachmentDecision, AttachmentReview } from '../../../src/protocol/editorServices';
import { createReviewDialog, reviewButton } from './reviewDialog';

function size(bytes: number) {
  if (bytes < 1024) return bytes + ' B';
  if (bytes < 1048576) return Math.ceil(bytes / 1024) + ' KiB';
  return Number((bytes / 1048576).toFixed(2)) + ' MiB';
}

type Translate = (zh: string, en: string) => string;

export function createAttachmentReview(initial: AttachmentReview, textLength: number,
  t: Translate, cancel: () => void, registerInput: (input: HTMLInputElement) => () => void) {
  const modal = createReviewDialog('meo-attachment-review', FolderInput,
    t('整理文档附件', 'Organize attachments'), t('取消', 'Cancel'), cancel);
  const { body, footer } = modal;
  const heading = modal.dialog.querySelector('h2')!;
  const documentName = document.createElement('small');
  documentName.textContent = documentName.title = initial.documentName;
  heading.append(documentName);
  const selected = new Set<number>();
  const { items, missing } = initial;
  const target = document.createElement('div');
  target.className = 'meo-attachment-target';
  const field = document.createElement('label');
  const folder = document.createElement('input');
  folder.type = 'text';
  folder.id = 'meo-attachment-path';
  folder.spellcheck = false;
  folder.autocomplete = 'off';
  folder.placeholder = t('相对路径或本地绝对路径', 'Relative or absolute local path');
  const unregister = registerInput(folder);
  const choose = reviewButton(t('浏览…', 'Browse…'), 'meo-attachment-change');
  choose.setAttribute('aria-label', t('浏览目标文件夹', 'Browse destination folders'));
  field.append(createElement(FolderOpen, { width: 16, height: 16, 'aria-hidden': 'true' }), folder);
  target.append(field, choose);
  const label = document.createElement('label');
  label.htmlFor = folder.id;
  label.className = 'meo-attachment-label';
  label.textContent = t('目标文件夹', 'Destination folder');
  const stats = document.createElement('div');
  stats.className = 'meo-attachment-stats';
  stats.setAttribute('aria-live', 'polite');
  const issue = document.createElement('p');
  issue.setAttribute('role', 'alert');
  issue.id = 'meo-attachment-issue';
  folder.setAttribute('aria-describedby', issue.id);
  if (items.length) body.append(label, target, issue, stats);
  else {
    const empty = document.createElement('p');
    empty.textContent = t('没有可整理的本地附件。', 'No local attachments to organize.');
    body.append(empty);
  }
  const external = document.createElement('div');
  external.className = 'meo-attachment-external';
  const checks: HTMLInputElement[] = [];
  items.forEach((item, index) => {
    const path = item.externalPath;
    if (!path) return;
    const row = document.createElement('label');
    const input = document.createElement('input');
    input.type = 'checkbox';
    input.addEventListener('change', () => {
      if (input.checked) selected.add(index); else selected.delete(index);
      refresh();
    });
    checks.push(input);
    const name = document.createElement('span');
    name.textContent = path;
    const bytes = document.createElement('small');
    bytes.textContent = size(item.bytes);
    row.append(input, name, bytes);
    external.append(row);
  });
  const externalTitle = document.createElement('div');
  externalTitle.className = 'meo-attachment-label';
  if (checks.length) {
    external.prepend(externalTitle);
    body.append(external);
  }
  if (missing.length) {
    const details = document.createElement('details');
    const summary = document.createElement('summary');
    summary.append(createElement(ChevronRight, { width: 15, height: 15 }),
      t('未找到或超出限制（' + missing.length + '）', 'Missing or over limit (' + missing.length + ')'));
    details.append(summary);
    let rendered = 0;
    const more = reviewButton(t('显示更多', 'Show more'));
    const next = () => {
      more.remove();
      for (const value of missing.slice(rendered, rendered + 50)) {
        const line = document.createElement('div');
        line.textContent = value;
        details.append(line);
        rendered++;
      }
      if (rendered < missing.length) details.append(more);
    };
    more.addEventListener('click', next);
    details.addEventListener('toggle', () => { if (details.open && !rendered) next(); });
    body.append(details);
  }
  const dismiss = reviewButton(items.length ? t('取消', 'Cancel') : t('关闭', 'Close'));
  dismiss.addEventListener('click', cancel);
  dismiss.autofocus = true;
  footer.append(dismiss);
  const organize = t('整理附件', 'Organize');
  const confirm = reviewButton(organize, 'meo-attachment-confirm meo-review-primary');
  if (items.length) {
    const note = document.createElement('p');
    note.textContent = t('复制附件并改用相对路径，保留原文件。', 'Copy files and use relative links. Originals stay in place.');
    body.append(note);
    footer.append(confirm);
  }
  let current = initial;
  let folderError: string | undefined;
  let respond: ((decision: AttachmentDecision) => void) | undefined;
  function destination() {
    return folder.value === (current.relative ?? current.folder) ? undefined : folder.value.trim();
  }
  function refreshStats(total: ReturnType<typeof attachmentSelection>) {
    const summary = document.createElement('strong');
    summary.textContent = t('已选 ' + total.count + ' 个附件', total.count + (total.count === 1 ? ' file selected' : ' files selected')) + ' · ' + size(total.bytes);
    stats.replaceChildren(summary);
    for (const [icon, label, count] of [[Image, t('图片', 'Images'), total.image],
      [Film, t('音视频', 'Media'), total.media], [File, t('其他', 'Other'), total.other]] as const) {
      const part = document.createElement('span');
      part.append(createElement(icon, { width: 14, height: 14 }), label + ' ' + count);
      stats.append(part);
    }
    externalTitle.textContent = t('工作区外附件', 'External files') + '  ·  ' + selected.size + ' / ' + checks.length;
  }
  function refresh(pathOnly = false) {
    const path = destination() ?? current.relative;
    const invalid = !path || path.length > 32768 || /^[\\/]{2}/.test(path) || /[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/.test(path);
    const total = attachmentSelection(items, selected, invalid ? null : path, textLength);
    if (!pathOnly) refreshStats(total);
    folder.setAttribute('aria-invalid', String(!!folderError || invalid));
    folder.title = destination() ?? current.folder;
    issue.hidden = !total.issue && !folderError;
    issue.textContent = folderError || (total.issue === 'folder' ? t('请输入相对路径或与文档同盘的本地路径。', 'Enter a relative path or a local path on the same drive.') :
      total.issue === 'size' ? t('附件总量超过 256 MiB。', 'Attachments exceed 256 MiB.') :
      total.issue ? t('引用数量或路径总长度超出限制。', 'Too many references or too much path data.') : '');
    confirm.disabled = !respond || !!total.issue || !total.count;
  }
  folder.addEventListener('input', () => { folderError = undefined; refresh(true); });
  function submit(decision: AttachmentDecision) {
    if (!respond) return;
    const reply = respond;
    respond = undefined;
    folder.readOnly = choose.disabled = confirm.disabled = true;
    for (const input of checks) input.disabled = true;
    if (decision.choice === 'confirm') confirm.textContent = t('正在整理…', 'Organizing…');
    reply(decision);
  }
  choose.onclick = () => submit({ revision: current.revision, choice: 'folder' });
  confirm.onclick = () => submit({ revision: current.revision, choice: 'confirm', selected: [...selected], destination: destination() });
  return {
    modal,
    update(preview: AttachmentReview, reply: (decision: AttachmentDecision) => void) {
      current = preview;
      respond = reply;
      if (!preview.keepInput) folder.value = preview.relative ?? preview.folder;
      folderError = preview.folderError;
      folder.readOnly = choose.disabled = false;
      confirm.textContent = organize;
      for (const input of checks) input.disabled = false;
      refresh();
      if (!modal.dialog.open) modal.show();
      else if (folderError) folder.focus();
      else choose.focus({ preventScroll: true });
    },
    dispose() { unregister(); modal.dispose(); }
  };
}

export function showAttachmentResult(modal: ReturnType<typeof createReviewDialog>, t: Translate,
  signal: AbortSignal, updated: number, warning?: string) {
  const { dialog, body, footer } = modal;
  const closeLabel = t('关闭', 'Close');
  dialog.querySelector('header button')?.setAttribute('aria-label', closeLabel);
  const result = document.createElement('div');
  result.className = 'meo-attachment-result';
  result.setAttribute('role', warning ? 'alert' : 'status');
  const title = document.createElement('strong');
  title.textContent = updated
    ? t('已更新 ' + updated + ' 处引用', 'Updated ' + updated + (updated === 1 ? ' reference' : ' references'))
    : warning ? t('未更新引用', 'No links updated') : t('附件路径无需更新', 'Attachment paths are already up to date');
  result.append(createElement(warning ? TriangleAlert : CircleCheck, { width: 19, height: 19, 'aria-hidden': 'true' }), title);
  body.replaceChildren(result);
  if (warning) {
    const detail = document.createElement('p');
    detail.textContent = warning;
    body.append(detail);
  }
  body.scrollTop = 0;
  const done = reviewButton(closeLabel, 'meo-review-primary');
  footer.replaceChildren(done);
  const countdown = document.createElement('small');
  let seconds = 3;
  function updateCountdown() {
    countdown.textContent = t(seconds + ' 秒后自动关闭', 'Closes in ' + seconds + (seconds === 1 ? ' second' : ' seconds'));
  }
  if (!warning) {
    countdown.className = 'meo-attachment-countdown';
    countdown.id = 'meo-attachment-countdown';
    countdown.setAttribute('role', 'timer');
    done.setAttribute('aria-describedby', countdown.id);
    updateCountdown();
    footer.prepend(countdown);
  }
  if (!dialog.open) modal.show();
  done.focus({ preventScroll: true });
  return new Promise<void>(resolve => {
    const timer = warning ? undefined : window.setInterval(() => {
      if (--seconds === 0) finish();
      else updateCountdown();
    }, 1000);
    function finish() {
      window.clearInterval(timer);
      signal.removeEventListener('abort', finish);
      resolve();
    }
    done.onclick = finish;
    signal.addEventListener('abort', finish, { once: true });
    if (signal.aborted) finish();
  });
}
