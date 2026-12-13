import type { ChangeDesc, Text } from '@codemirror/state';
import {
  createElement, CircleAlert, FileCheck2, Heading, ImageOff, Lightbulb, Link2Off, MessageSquareText,
  RotateCw, TriangleAlert, X
} from 'lucide';
import { maxCheckCharacters, maxDocumentIssues, type DocumentIssue } from '../../../src/foundation/documentIssues';
import type { ExportFileFormat } from '../../../src/protocol/exportSnapshot';
import { askBeforeExport } from './exportReview';
import type { UiLanguage } from '../../../src/foundation/uiLanguage';
import { checkCountLabel, settingsText } from '../application/settingsCatalog';
import { createMenuSwitch } from './menuSwitch';
import { bindPanelResize } from './panelResize';

const labels: Record<DocumentIssue['kind'], [string, string]> = {
  missingImage: ['未找到图片', 'Image not found'], missingLink: ['本地链接失效', 'Local link not found'],
  headingLevel: ['标题跳级', 'Skipped heading level'], footnote: ['脚注缺少定义', 'Missing footnote definition'],
  fragment: ['章节链接失效', 'Section not found'], todo: ['待处理内容', 'Unfinished text'],
  spacing: ['中英文间距', 'Check spacing'], punctuation: ['全半角标点', 'Check punctuation width'],
  partial: ['部分资源无法验证或已达到检查上限。', 'Some resources were unavailable or a check limit was reached.']
};
const icons: Partial<Record<DocumentIssue['kind'], typeof CircleAlert>> = {
  missingImage: ImageOff, missingLink: Link2Off, fragment: Link2Off, headingLevel: Heading, footnote: MessageSquareText,
  todo: Lightbulb, spacing: Lightbulb, punctuation: Lightbulb
};

type Finding = { from: number; to: number; message: string; severity: number; kind?: DocumentIssue['kind'] };
type Row = Finding & { button: HTMLButtonElement; line: HTMLElement };
type Report = { findings: Finding[]; state: 'ready' | 'failed' | 'partial' };
type CheckState = 'ready' | 'checking' | 'changed' | 'failed' | 'partial';

export function createDocumentCheck(options: {
  root: HTMLElement;
  language(): UiLanguage;
  document(): Text;
  known(): Finding[];
  bounded(): boolean;
  text(): string;
  enterLive(): Promise<boolean>;
  inspect(text: string, writing: boolean, signal: AbortSignal): Promise<readonly DocumentIssue[] | null>;
  reveal(from: number, to: number): void;
  layout(mutate: () => void): void;
  bindWidthResizer(handle: HTMLElement): () => void;
  focusEditor(): void;
}) {
  const t = (zh: string, en: string) => settingsText(options.language(), zh, en);
  const panel = document.createElement('aside');
  panel.className = 'meo-check'; panel.hidden = true;
  const header = document.createElement('div'); header.className = 'meo-check-header';
  const title = document.createElement('strong'); title.id = 'meo-check-title'; panel.setAttribute('aria-labelledby', title.id);
  const count = document.createElement('span'); count.className = 'meo-check-count';
  const retry = document.createElement('button'), dismiss = document.createElement('button');
  retry.type = dismiss.type = 'button';
  retry.className = 'format-button meo-check-retry'; dismiss.className = 'format-button meo-check-close';
  retry.append(createElement(RotateCw, { width: 15, height: 15 }));
  dismiss.append(createElement(X, { width: 16, height: 16 }));
  header.append(createElement(FileCheck2, { width: 16, height: 16 }), title, count, retry, dismiss);
  const status = document.createElement('div'); status.className = 'meo-check-status'; status.setAttribute('role', 'status');
  const list = document.createElement('div'); list.className = 'meo-check-list';
  const suggestions = document.createElement('button');
  suggestions.type = 'button'; suggestions.className = 'meo-check-suggestions'; suggestions.setAttribute('role', 'switch');
  suggestions.setAttribute('aria-checked', 'false');
  const label = document.createElement('span');
  suggestions.append(createElement(Lightbulb, { width: 15, height: 15 }), label, createMenuSwitch());
  const sideHandle = document.createElement('div'), bottomHandle = document.createElement('div');
  sideHandle.className = 'meo-check-resizer meo-check-width';
  bottomHandle.className = 'meo-check-resizer meo-check-height';
  panel.append(header, status, list, suggestions, sideHandle, bottomHandle);
  options.root.append(panel);
  const finishWidth = options.bindWidthResizer(sideHandle);
  const finishHeight = bindPanelResize(bottomHandle, 'y', 'check-height-resizing', () => {
    const startHeight = panel.getBoundingClientRect().height;
    const maxHeight = options.root.clientHeight - 100;
    return delta => {
      const height = Math.max(126, Math.min(maxHeight, startHeight - delta));
      options.root.style.setProperty('--check-preferred-height', `${height}px`);
    };
  }, options.focusEditor);

  const lifecycle = new AbortController();
  let generation = 0;
  let snapshot: Text | null = null;
  let rows: Row[] = [];
  let selected: Row | undefined;
  let state: CheckState = 'ready';
  let writing = false;
  let timer: number | undefined;
  let frame: number | undefined;
  let running = false;
  let queued = false;
  let panelScan: { text: string; writing: boolean; controller: AbortController;
    promise: Promise<readonly DocumentIssue[] | null> } | undefined;

  function setLabel(button: HTMLButtonElement, value: string) {
    button.dataset.tooltip = value;
    button.setAttribute('aria-label', value);
  }
  function warning(status: CheckState) {
    return status === 'failed' ? t('检查未完成，请重试。', 'Check incomplete. Try again.')
      : status === 'partial' ? t(...labels.partial) : '';
  }
  function summary() {
    const size = rows.length;
    count.textContent = size ? checkCountLabel(size, options.language()) : '';
    retry.disabled = state === 'checking';
    panel.setAttribute('aria-busy', String(retry.disabled));
    status.textContent = state === 'failed' || state === 'partial' ? warning(state)
      : state === 'checking' ? t('正在检查…', 'Checking…')
      : state === 'changed' ? t('内容已更改，请重新检查。', 'Document changed. Check again.')
      : !size ? t('未发现问题', 'No issues found') : '';
    status.hidden = !status.textContent;
    status.classList.toggle('is-empty', !size);
  }
  function localize() {
    title.textContent = t('文档检查', 'Document check');
    sideHandle.setAttribute('aria-label', t('拖动调整检查栏宽度', 'Drag to resize document check width'));
    bottomHandle.setAttribute('aria-label', t('拖动调整检查栏高度', 'Drag to resize document check height'));
    setLabel(retry, t('重新检查', 'Check again'));
    setLabel(dismiss, t('关闭文档检查', 'Close document check'));
    label.textContent = t('写作建议', 'Writing suggestions');
    suggestions.dataset.tooltip = t('检查中英文间距、标点和待办内容', 'Check spacing, punctuation and unfinished text');
    if (snapshot) {
      for (const row of rows) updateRowText(row, snapshot);
      summary();
    }
  }
  function updatePosition(row: Row, doc: Text) {
    const line = doc.lineAt(row.from).number;
    const text = t('第 ' + line + ' 行', 'Line ' + line);
    if (row.line.textContent !== text) row.line.textContent = text;
  }
  function updateRowText(row: Row, doc: Text) {
    const name = row.button.querySelector<HTMLElement>('.meo-check-label')!;
    name.textContent = row.kind ? t(...labels[row.kind]) : row.message;
    updatePosition(row, doc);
  }
  function updateDetail(row: Row, doc: Text) {
    const detail = row.button.querySelector<HTMLElement>('.meo-check-detail');
    if (!detail) return;
    if (row.kind === 'spacing' || row.kind === 'punctuation' || row.kind === 'todo') {
      const line = doc.lineAt(row.from);
      const start = row.from - line.from <= 10 ? line.from : row.from - 6;
      const end = Math.min(line.to, row.to + 12);
      const before = (start > line.from ? '…' : '') + doc.sliceString(start, row.from);
      const after = doc.sliceString(row.to, end) + (end < line.to ? '…' : '');
      const hit = document.createElement('mark');
      hit.textContent = row.message;
      detail.replaceChildren(before, hit, after);
    } else if (row.kind === 'headingLevel') {
      const heading = doc.sliceString(row.to, Math.min(doc.lineAt(row.from).to, row.to + 60)).trim();
      detail.textContent = heading ? row.message + ' · ' + heading : row.message;
    } else detail.textContent = row.message;
    detail.dataset.tooltip = detail.textContent ?? '';
    detail.dataset.tooltipKind = 'fulltext';
  }
  function createRow(issue: Finding, doc: Text): Row {
    const button = document.createElement('button'); button.className = 'meo-check-issue'; button.type = 'button';
    const name = document.createElement('span'); name.className = 'meo-check-label';
    const line = document.createElement('small'); line.className = 'meo-check-line';
    const from = Math.max(0, Math.min(doc.length, issue.from));
    const row: Row = { ...issue, from, to: Math.max(from, Math.min(doc.length, issue.to)), button, line };
    const icon = issue.kind && icons[issue.kind] || (issue.severity === 0 ? CircleAlert : issue.severity === 1 ? TriangleAlert : Lightbulb);
    button.dataset.severity = String(issue.severity);
    if (issue.kind) button.dataset.kind = issue.kind;
    button.append(createElement(icon, { width: 15, height: 15, 'aria-hidden': 'true' }), name, line);
    if (issue.kind && issue.message) {
      const detail = document.createElement('span'); detail.className = 'meo-check-detail';
      button.append(detail);
      updateDetail(row, doc);
    }
    updateRowText(row, doc);
    button.addEventListener('click', () => {
      if (snapshot !== options.document() || !list.contains(button)) return;
      selected?.button.removeAttribute('aria-current');
      selected = row;
      button.setAttribute('aria-current', 'true');
      options.reveal(row.from, row.to);
    });
    return row;
  }
  function showResults(findings: Finding[], doc: Text) {
    const previous = selected;
    const focused = list.contains(document.activeElement);
    const oldScroll = list.scrollTop;
    const next = findings.map((finding, index) => {
      const old = rows[index];
      if (old && old.from === finding.from && old.to === finding.to && old.kind === finding.kind &&
          old.message === finding.message && old.severity === finding.severity) {
        if (old.kind === 'headingLevel' || old.severity === 2) updateDetail(old, doc);
        return old;
      }
      return createRow(finding, doc);
    });
    if (next.length !== rows.length || next.some((row, index) => row !== rows[index])) {
      rows = next;
      selected = previous && rows.find(row => row.from === previous.from && row.kind === previous.kind && row.message === previous.message);
      selected?.button.setAttribute('aria-current', 'true');
      list.replaceChildren(...rows.map(row => row.button));
      list.scrollTop = oldScroll;
      if (focused) (selected?.button ?? rows[0]?.button ?? dismiss).focus({ preventScroll: true });
    }
    summary();
  }

  function cancelPending() {
    generation++;
    panelScan?.controller.abort();
    panelScan = undefined;
    window.clearTimeout(timer);
    timer = undefined;
    queued = false;
  }
  function clear() {
    if (frame !== undefined) cancelAnimationFrame(frame);
    frame = undefined;
    snapshot = null; rows = []; selected = undefined;
    list.replaceChildren();
  }
  async function inspect(text: string | null, exporting = false): Promise<Report> {
    const findings = options.known();
    let issues: readonly DocumentIssue[] | null = null;
    const tooLarge = text === null || text.length > maxCheckCharacters;
    if (!tooLarge) {
      let scan = panelScan;
      try {
        if (exporting && scan && scan.text === text && scan.writing === writing) {
          // Transfer the exact in-flight snapshot to the export. Closing the dock no longer owns it.
          panelScan = undefined;
        } else {
          const controller = exporting ? lifecycle : new AbortController();
          scan = { text, writing, controller, promise: options.inspect(text, writing, controller.signal) };
          if (!exporting) panelScan = scan;
        }
        issues = await scan.promise;
      }
      catch { /* An unavailable check must not be reported as a clean document. */ }
      finally { if (panelScan === scan) panelScan = undefined; }
    }
    let limited = tooLarge;
    for (const item of issues ?? []) {
      if (item.kind === 'partial') { limited = true; continue; }
      const severity = item.kind === 'missingImage' ? 0 : ['todo', 'spacing', 'punctuation'].includes(item.kind) ? 2 : 1;
      findings.push({ from: item.from, to: item.to, severity, kind: item.kind, message: item.detail });
    }
    findings.sort((a, b) => a.severity - b.severity || a.from - b.from);
    if (findings.length > maxDocumentIssues) {
      findings.length = maxDocumentIssues;
      limited = true;
    }
    return { findings, state: !tooLarge && !issues ? 'failed' : limited ? 'partial' : 'ready' };
  }
  function showPanel() {
    localize();
    if (panel.hidden) options.layout(() => {
      options.root.classList.add('has-document-check');
      panel.hidden = false;
    });
    if (snapshot !== options.document()) clear();
  }
  async function reviewExport(text: string, format: ExportFileFormat, waiting: () => void): Promise<boolean> {
    // An export from the command palette can arrive during the typing debounce.
    // Reuse its fresh report in the open dock instead of queuing another scan.
    const active = panel.hidden ? null : options.document();
    const checking = inspect(text, true);
    if (active) cancelPending();
    const job = generation;
    const report = await checking;
    if (lifecycle.signal.aborted) return false;
    if (active && !panel.hidden && job === generation && active === options.document()) {
      state = report.state;
      snapshot = active;
      showResults(report.findings, active);
    }
    if (!report.findings.length && report.state === 'ready') return true;
    // Preview can start without a mounted editor. Resolve only the displayed lines,
    // without loading CodeMirror or allocating an array for the entire document.
    const sample = report.findings.slice(0, 4);
    const lines = new Map<number, number>();
    let cursor = 0, line = 1;
    for (const { from } of [...sample].sort((a, b) => a.from - b.from)) {
      while (cursor < from) {
        const newline = text.indexOf('\n', cursor);
        if (newline < 0 || newline >= from) break;
        cursor = newline + 1; line++;
      }
      lines.set(from, line);
    }
    const choice = askBeforeExport({
      language: options.language(), format, count: report.findings.length,
      items: sample.map(item => ({
        title: item.kind ? t(...labels[item.kind]) : item.message,
        detail: item.kind ? item.message : '', line: lines.get(item.from)!, icon: item.kind ? icons[item.kind] : undefined
      })),
      warning: warning(report.state), signal: lifecycle.signal
    });
    waiting();
    const decision = await choice;
    if (decision === 'continue') return true;
    if (decision === 'edit' && await options.enterLive() && !lifecycle.signal.aborted) {
      showPanel();
      cancelPending();
      // Mode changes can also deliver a newer document from the host.
      // Never apply offsets from the previous version to it.
      const current = options.text();
      const doc = snapshot = options.document();
      const result = current === text ? report : await inspect(current);
      if (!panel.hidden && doc === options.document()) {
        state = result.state;
        showResults(result.findings, doc);
        list.scrollTop = 0;
        if (rows.length) rows[0].button.click();
        else retry.focus({ preventScroll: true });
      }
    }
    return false;
  }
  async function refresh() {
    if (panel.hidden) return;
    cancelPending();
    if (running) { queued = true; return; }
    const job = generation;
    const doc = snapshot = options.document();
    state = 'checking'; summary();
    running = true;
    try {
      const report = await inspect(doc.length > maxCheckCharacters ? null : options.text());
      if (panel.hidden || job !== generation || doc !== options.document()) return;
      state = report.state;
      showResults(report.findings, doc);
    } catch {
      if (job === generation) { state = 'failed'; summary(); }
    } finally {
      running = false;
      if (queued) void refresh();
    }
  }
  function scheduleCheck() {
    cancelPending();
    if (options.bounded() || options.document().length > maxCheckCharacters) {
      state = 'changed';
    } else {
      // Typing only maps existing ranges. Disk checks run once after the pause,
      // and at most one request may be in flight for this panel.
      state = 'checking';
      timer = window.setTimeout(refresh, 900);
    }
    if (frame === undefined) frame = requestAnimationFrame(() => {
      frame = undefined;
      if (!panel.hidden && snapshot) {
        for (const row of rows) updatePosition(row, snapshot);
        summary();
      }
    });
  }
  function edited({ before, changes }: { before: Text; changes: ChangeDesc }) {
    if (panel.hidden) return;
    const doc = options.document();
    if (before !== snapshot) clear();
    // Keep untouched targets usable before rechecking, even for multi-cursor edits.
    // Drop edited ranges immediately so a stale row can never select unrelated text.
    rows = rows.filter(row => {
      const from = changes.mapPos(row.from, 1);
      const to = row.to === row.from ? from : changes.mapPos(row.to, -1);
      const changed = to - from !== row.to - row.from ||
        (changes.touchesRange(row.from, row.to) && (row.from === row.to || to - from > 256 ||
          doc.sliceString(from, to) !== before.sliceString(row.from, row.to)));
      if (changed) {
        if (row === selected) selected = undefined;
        row.button.remove();
        return false;
      }
      row.from = from; row.to = to;
      return true;
    });
    snapshot = doc;
    scheduleCheck();
  }
  function close() {
    cancelPending();
    if (panel.hidden) return;
    finishWidth();
    finishHeight();
    clear();
    options.layout(() => {
      panel.hidden = true;
      options.root.classList.remove('has-document-check');
    });
  }
  function invalidate() {
    if (!panel.hidden) scheduleCheck();
  }
  retry.addEventListener('click', refresh);
  suggestions.addEventListener('click', () => {
    writing = !writing;
    suggestions.setAttribute('aria-checked', String(writing));
    void refresh();
  });
  dismiss.addEventListener('click', () => { close(); options.focusEditor(); });
  panel.addEventListener('keydown', event => {
    if (event.key === 'Escape') {
      event.preventDefault(); event.stopPropagation(); close(); options.focusEditor();
    } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      const index = rows.findIndex(row => row.button === event.target);
      if (index < 0) return;
      event.preventDefault(); event.stopPropagation();
      rows[index + (event.key === 'ArrowDown' ? 1 : -1)]?.button.focus();
    }
  });
  return {
    open() { showPanel(); void refresh(); },
    reviewExport, edited, localize, reset: close, invalidate,
    dispose() { lifecycle.abort(); finishWidth(); finishHeight(); cancelPending(); clear(); panel.hidden = true; panel.remove(); }
  };
}
