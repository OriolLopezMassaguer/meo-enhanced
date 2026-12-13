import { ChevronRight, createElement, File, Film, FolderInput, FolderOpen, Image } from 'lucide';
import { attachmentSelection } from '../../../src/foundation/attachmentSelection';
import type { AttachmentDecision, AttachmentReview } from '../../../src/protocol/editorServices';
import { createReviewDialog, reviewButton } from './reviewDialog';

function size(bytes: number) {
  if (bytes < 1024) return bytes + ' B';
  if (bytes < 1048576) return Math.ceil(bytes / 1024) + ' KiB';
  return Number((bytes / 1048576).toFixed(2)) + ' MiB';
}

export function createAttachmentReview(initial: AttachmentReview, textLength: number,
  t: (zh: string, en: string) => string, cancel: () => void) {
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
  const folder = document.createElement('span');
  const choose = reviewButton(t('更改…', 'Change…'), 'meo-attachment-change');
  choose.setAttribute('aria-label', t('更改目标文件夹', 'Change destination folder'));
  target.append(createElement(FolderOpen, { width: 16, height: 16 }), folder, choose);
  const label = document.createElement('div');
  label.className = 'meo-attachment-label';
  label.textContent = t('目标文件夹', 'Destination folder');
  const stats = document.createElement('div');
  stats.className = 'meo-attachment-stats';
  stats.setAttribute('aria-live', 'polite');
  const issue = document.createElement('p');
  issue.setAttribute('role', 'alert');
  if (items.length) body.append(label, target, stats, issue);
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
    note.textContent = t('复制附件并改用相对路径。保留原件，撤销只恢复链接。',
      'Copy files and use relative links. Originals stay in place. Undo restores links only.');
    body.append(note);
    footer.append(confirm);
  }
  let current = initial;
  let respond: ((decision: AttachmentDecision) => void) | undefined;
  function refresh() {
    const total = attachmentSelection(items, selected, current.relative, textLength);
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
    issue.hidden = !total.issue;
    issue.textContent = total.issue === 'folder' ? t('请选择与文档同盘的本地目录。', 'Choose a local folder on the same drive.') :
      total.issue === 'size' ? t('附件总量超过 256 MiB。', 'Attachments exceed 256 MiB.') :
      total.issue ? t('引用数量或路径总长度超出限制。', 'Too many references or too much path data.') : '';
    confirm.disabled = !respond || !!total.issue || !total.count;
  }
  function submit(decision: AttachmentDecision) {
    if (!respond) return;
    const reply = respond;
    respond = undefined;
    choose.disabled = confirm.disabled = true;
    for (const input of checks) input.disabled = true;
    if (decision.choice === 'confirm') confirm.textContent = t('正在整理…', 'Organizing…');
    reply(decision);
  }
  choose.onclick = () => submit({ revision: current.revision, choice: 'folder' });
  confirm.onclick = () => submit({ revision: current.revision, choice: 'confirm', selected: [...selected] });
  return {
    update(preview: AttachmentReview, reply: (decision: AttachmentDecision) => void) {
      current = preview;
      respond = reply;
      folder.textContent = preview.relative ?? preview.folder;
      folder.title = preview.folder;
      choose.disabled = false;
      for (const input of checks) input.disabled = false;
      refresh();
      if (!modal.dialog.open) modal.show();
      else choose.focus({ preventScroll: true });
    },
    dispose: modal.dispose
  };
}
