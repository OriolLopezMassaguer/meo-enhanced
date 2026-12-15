import type { ChangeDesc, Text } from '@codemirror/state';
import {
  createElement, CircleAlert, Heading, ImageOff, Lightbulb, Link2Off, MessageSquareText,
  RotateCw, TriangleAlert, X, Ellipsis, Settings, ChevronLeft, ChevronRight
} from 'lucide';
import { maxCheckCharacters, maxDocumentIssues, type DocumentIssue, type LintTarget } from '../../../src/foundation/documentIssues';
import type { ExportFileFormat } from '../../../src/protocol/exportSnapshot';
import { askBeforeExport } from './exportReview';
import type { UiLanguage } from '../../../src/foundation/uiLanguage';
import { checkCountLabel, settingsText } from '../application/settingsCatalog';
import { chineseLintTooltip, ruleTitle } from '../application/markdownlintRules';
import { createCheckSettings } from './documentCheckSettings';
import { createCheckGroups } from './documentCheckGroups';
import { chooseFixes } from './markdownlintReview';
import type { createMarkdownlint } from './markdownlint';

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

type Finding = { from: number; to: number; message: string; severity: number; kind?: DocumentIssue['kind']; source?: string; code?: string; fixable?: boolean; resultIndex?: number; fixSide?: LintTarget['fixSide'] };
const isMarkdownlint = (item: Finding) => item.source === 'markdownlint';
const diagnosticLabel = (item: Finding) => isMarkdownlint(item) ? 'markdownlint · ' + item.message : item.message;
type Row = Finding & { fixButton?: HTMLButtonElement; button: HTMLButtonElement; line: HTMLElement; element: HTMLElement };
type Report = { findings: Finding[]; state: 'ready' | 'failed' | 'partial'; panelReport?: Report };
type CheckState = 'ready' | 'checking' | 'changed' | 'failed' | 'partial';

export function createDocumentCheck(options: {
  root: HTMLElement;
  markdownlint: ReturnType<typeof createMarkdownlint>;
  toast(message: string, kind: 'success' | 'info' | 'warning'): void;
  openRules(): void;
  ruleMenu(code: string, trigger: HTMLButtonElement): void;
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
  const settings = document.createElement('button');
  settings.type = 'button'; settings.className = 'format-button meo-check-settings';
  settings.append(createElement(Settings, { width: 15, height: 15 }));
  const quick = createCheckSettings(settings, options);
  header.append(title, count, retry, settings, dismiss, quick.box);
  const status = document.createElement('div'); status.className = 'meo-check-status'; status.setAttribute('role', 'status');
  const navigation = createCheckGroups(options.language, () => {
    initialGroup = false;
    body.scrollTop = 0;
    summary();
  });
  const { list, content: body } = navigation;
  let repair: { state: 'working' | 'applied' | 'failed'; doc: Text; trigger?: HTMLButtonElement } | undefined;
  const empty = document.createElement('div'); empty.className = 'meo-check-empty';
  const emptyTitle = document.createElement('strong'), emptyDetail = document.createElement('span');
  const enable = document.createElement('button'); enable.type = 'button';
  enable.addEventListener('click', () => quick.open(navigation.active === 2));
  empty.append(emptyTitle, emptyDetail, enable);
  const lint = options.markdownlint;
  const batch = document.createElement('button');
  batch.className = 'meo-check-batch'; batch.type = 'button'; batch.hidden = true;
  navigation.groups[1].header.append(batch);
  batch.setAttribute('aria-haspopup', 'dialog');
  let cancelReview: (() => void) | undefined;
  const visibleFixes = () => rows.filter((row): row is Row & LintTarget =>
    isMarkdownlint(row) && !!row.code && row.fixable === true && row.resultIndex !== undefined);
  batch.addEventListener('click', () => {
    const doc = snapshot;
    const findings = lint.findings;
    if (batch.disabled || !doc || doc !== options.document() || !findings.length || cancelReview) return;
    cancelReview = chooseFixes(visibleFixes(), options.language(), selection => {
      cancelReview = undefined;
      if (selection?.length && doc === options.document() && findings === lint.findings) runRepair(selection);
    });
  });
  const sideHandle = document.createElement('div');
  sideHandle.className = 'meo-check-resizer meo-check-width';
  const pager = document.createElement('div');
  pager.className = 'meo-check-pages';
  const range = document.createElement('span');
  const pageButton = (step: -1 | 1) => {
    const button = document.createElement('button');
    button.type = 'button'; button.className = 'format-button';
    button.append(createElement(step < 0 ? ChevronLeft : ChevronRight, { width: 16, height: 16, 'aria-hidden': 'true' }));
    button.addEventListener('click', async () => {
      if (!lint.page || button.disabled) return;
      const next = lint.page.index + step;
      await lint.selectPage(next);
      if (lint.page?.index === next && navigation.active === 1) list.scrollTop = 0;
    });
    return button;
  };
  const previousPage = pageButton(-1), nextPage = pageButton(1);
  pager.append(previousPage, range, nextPage);
  body.append(status, empty, list, pager);
  panel.append(header, navigation.container, sideHandle);
  options.root.append(panel);
  const finishWidth = options.bindWidthResizer(sideHandle);
  const overlaysEditor = () => options.root.querySelector('.editor-wrapper')!.getBoundingClientRect().right > panel.getBoundingClientRect().left + 1;

  const lifecycle = new AbortController();
  let generation = 0;
  let snapshot: Text | null = null;
  let rows: Row[] = [];
  let selected: Row | undefined;
  let reviewPosition: { index: number; scroll: number } | undefined;
  let currentFinding: typeof lint.findings[number] | undefined;
  let state: CheckState = 'ready';
  let writing = false;
  let initialGroup = true;
  const groupOf = (row: Finding) => isMarkdownlint(row) ? 1 :
    row.kind === 'spacing' || row.kind === 'todo' || row.kind === 'punctuation' ? 2 : 0;
  let timer: number | undefined;
  let frame: number | undefined;
  let running = false;
  let queued = false;
  let completedScan: { doc: Text; writing: boolean; issues: readonly DocumentIssue[] } | undefined;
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
  function lintStatus() {
    switch (lint.state) {
      case 'failed': return t('markdownlint 未完成，请检查规则配置后重试。', 'markdownlint failed. Check the configuration and retry.');
      case 'skipped': return t('已跳过保存时修复，请手动重试。', 'Fix on save skipped. Retry manually.');
      case 'limited': return t('文档过大，已跳过 markdownlint。', 'Document too large for markdownlint.');
      case 'changed': return t('markdownlint 待检查，请刷新。', 'Refresh to run markdownlint.');
      case 'checking': return t('正在运行 markdownlint…', 'Running markdownlint…');
      default: return '';
    }
  }
  function runRepair(targets: LintTarget[], trigger = batch) {
    if (repair?.state === 'working' || !targets.length || lint.state === 'checking' || !lint.findings.length) return;
    const issue = trigger === batch ? selected : rows.find(row => row.resultIndex === targets[0].resultIndex);
    if (issue && isMarkdownlint(issue) && navigation.active === 1) {
      reviewPosition = { index: rows.filter(isMarkdownlint).indexOf(issue), scroll: list.scrollTop };
    }
    const current = repair = { state: 'working' as const, doc: options.document(), trigger };
    if (trigger !== batch) presentFix(trigger, true);
    summary();
    void lint.fix(targets).then(result => {
      if (trigger !== batch) presentFix(trigger, false);
      if (repair !== current || options.document() !== current.doc) return;
      reviewPosition = undefined;
      repair = result === 'failed' ? { state: 'failed', doc: current.doc } : undefined;
      if (result === 'unchanged') options.toast(t('本次修复未产生改动', 'No changes applied'), 'info');
      else if (result === 'blocked') options.toast(t('请在正文可编辑且输入完成后重试', 'Finish typing in an editable document and retry.'), 'warning');
      else if (result === 'stale') options.toast(t('检查结果已过期，请重新检查', 'Results are out of date. Check again.'), 'info');
      else options.toast(t('未能修复，请重新检查后再试', 'Fix failed. Check again and retry.'), 'warning');
      summary();
    });
  }
  function presentFix(button: HTMLButtonElement, busy: boolean) {
    button.disabled = busy || !lint.findings.length;
    button.setAttribute('aria-busy', String(busy));
    button.setAttribute('aria-label', busy ? t('正在修复…', 'Applying fix…') : t('修复此问题', 'Fix this issue'));
    button.textContent = busy ? t('修复中', 'Fixing') : t('修复', 'Fix');
  }
  function summary() {
    const active = navigation.active;
    const rules = active === 1;
    const fixes = rules ? visibleFixes().length : 0;
    const busy = repair?.state === 'working';
    panel.classList.toggle('is-repairing', busy);
    setLabel(retry, busy ? t('正在修复…', 'Applying fixes…') : t('重新检查', 'Check again'));
    batch.hidden = !navigation.expanded || fixes < 2;
    batch.disabled = busy || state === 'checking' || !lint.findings.length || lint.state === 'checking';
    const batchBusy = busy && repair?.trigger === batch;
    batch.setAttribute('aria-busy', String(batchBusy));
    batch.textContent = batchBusy ? t('正在修复…', 'Fixing…') : t('批量修复…', 'Bulk fix…');
    batch.dataset.tooltip = batchBusy ? batch.textContent : t('可修复 ' + fixes + ' 处，选择后确认修改', fixes + ' fixable. Choose fixes before applying.');
    batch.setAttribute('aria-description', batch.dataset.tooltip);
    const page = lint.page;
    pager.hidden = !rules || !page;
    if (page && rules) {
      const start = page.index * maxDocumentIssues;
      range.textContent = (start + 1) + '–' + (start + lint.findings.length) + ' / ' + page.total;
      const waiting = busy || state === 'checking' || lint.state === 'checking';
      previousPage.disabled = waiting || !start;
      nextPage.disabled = waiting || start + lint.findings.length >= page.total;
    }
    const size = page ? rows.filter(row => !isMarkdownlint(row)).length + page.total : rows.length;
    count.textContent = size ? t('共 ' + size + ' 项', size + ' total') : '';
    count.setAttribute('aria-label', checkCountLabel(size, options.language()));
    retry.disabled = state === 'checking' || busy;
    panel.setAttribute('aria-busy', String(retry.disabled));
    navigation.present([false, lint.mode === 'off', !writing], state === 'checking', page?.total);
    const hasRows = !!navigation.groups[active].body.childElementCount;
    const off = !hasRows && (rules && lint.mode === 'off' || active === 2 && !writing);
    const repairStatus = busy || (repair?.state === 'failed' && lint.state === 'failed');
    const ruleStatus = rules && !off && !repairStatus ? lintStatus() : '';
    const issueStatus = rules && lint.mode !== 'off' ? '' : warning(state);
    const checking = state === 'checking' && !hasRows;
    status.textContent = ruleStatus || (off ? '' :
      checking ? t('正在检查…', 'Checking…') : state === 'changed' ? t('内容已更改，请重新检查。', 'Document changed. Check again.') : issueStatus);
    status.hidden = !status.textContent;
    status.classList.toggle('is-empty', !hasRows);
    empty.hidden = hasRows || !status.hidden;
    if (!empty.hidden) {
      emptyTitle.textContent = off ? rules ? t('未开启 markdownlint', 'markdownlint is off') : t('未开启写作建议', 'Writing suggestions are off')
        : rules ? t('未发现格式问题', 'No formatting issues') : active === 2 ? t('暂无写作建议', 'No writing suggestions') : t('未发现文档问题', 'No document issues');
      emptyDetail.textContent = rules ? t('检查标题、列表和空行等格式。', 'Check heading, list and whitespace formatting.')
        : active === 2 ? t('检查中英文间距、标点和待办内容。', 'Check spacing, punctuation and unfinished text.') : '';
      emptyDetail.hidden = !off;
      enable.hidden = !off;
      enable.textContent = t('快捷设置', 'Quick settings');
    }
  }
  function localize() {
    title.textContent = t('文档检查', 'Document check');
    sideHandle.setAttribute('aria-label', t('拖动调整检查栏宽度', 'Drag to resize document check width'));
    setLabel(previousPage, t('上一页', 'Previous page'));
    setLabel(nextPage, t('下一页', 'Next page'));
    setLabel(dismiss, t('关闭文档检查', 'Close document check'));
    setLabel(settings, t('快捷设置', 'Quick settings'));
    quick.close();
    navigation.container.lang = options.language();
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
    name.textContent = row.kind ? t(...labels[row.kind]) : isMarkdownlint(row) && row.code
      ? ruleTitle({ code: row.code, message: row.message }, options.language(), row.fixSide) : diagnosticLabel(row);
    if (isMarkdownlint(row)) {
      name.dataset.tooltip = options.language() === 'zh-CN' ? chineseLintTooltip(row) ?? row.message : row.message;
      name.dataset.tooltipKind = 'description';
    }
    const fix = row.fixButton;
    const help = row.element.querySelector<HTMLButtonElement>('.meo-lint-help');
    if (fix) presentFix(fix, repair?.trigger === fix);
    if (help) setLabel(help, t('更多操作', 'More actions'));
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
    } else if (isMarkdownlint(row)) detail.textContent = row.code ?? '';
    else detail.textContent = row.message;
    detail.dataset.tooltip = detail.textContent ?? '';
    detail.dataset.tooltipKind = 'fulltext';
  }
  function createRow(issue: Finding, doc: Text): Row {
    const button = document.createElement('button'); button.className = 'meo-check-issue'; button.type = 'button';
    const name = document.createElement('span'); name.className = 'meo-check-label';
    const line = document.createElement('small'); line.className = 'meo-check-line';
    const from = Math.max(0, Math.min(doc.length, issue.from));
    const row: Row = { ...issue, from, to: Math.max(from, Math.min(doc.length, issue.to)), button, line, element: button };
    const icon = issue.kind && icons[issue.kind] || (issue.severity === 0 ? CircleAlert : issue.severity === 1 ? TriangleAlert : Lightbulb);
    button.dataset.severity = String(issue.severity);
    if (issue.kind) button.dataset.kind = issue.kind;
    if (isMarkdownlint(issue)) button.dataset.source = 'markdownlint';
    button.append(createElement(icon, { width: 15, height: 15, 'aria-hidden': 'true' }), name, line);
    if ((issue.kind || isMarkdownlint(issue) && issue.code) && issue.message) {
      const detail = document.createElement('span'); detail.className = 'meo-check-detail';
      button.append(detail);
      updateDetail(row, doc);
    }
    if (isMarkdownlint(issue) && issue.code && /^MD\d{3}$/.test(issue.code)) {
      const code = issue.code;
      const group = row.element = document.createElement('div');
      group.className = 'meo-lint-row';
      group.append(button);
      const action = (name: string, icon: typeof Ellipsis | undefined, run: (control: HTMLButtonElement) => void) => {
        const control = document.createElement('button');
        control.type = 'button'; control.className = 'format-button ' + name;
        if (icon) control.append(createElement(icon, { width: 15, height: 15 }));
        control.addEventListener('click', () => run(control));
        group.append(control);
        return control;
      };
      const { resultIndex, fixSide } = issue;
      if (issue.fixable && resultIndex !== undefined) row.fixButton = action('meo-lint-fix', undefined, control => {
        if (snapshot === options.document() && list.contains(group)) runRepair([{ code, from: row.from, to: row.to, resultIndex, fixSide }], control);
      });
      action('meo-lint-help', Ellipsis, trigger => options.ruleMenu(code, trigger)).setAttribute('aria-haspopup', 'menu');
    }
    updateRowText(row, doc);
    button.addEventListener('click', () => {
      if (snapshot !== options.document() || !list.contains(button)) return;
      selected?.button.removeAttribute('aria-current');
      selected = row;
      currentFinding = row.resultIndex === undefined ? undefined : lint.findings[row.resultIndex];
      button.setAttribute('aria-current', 'true');
      if (overlaysEditor()) close();
      options.reveal(row.from, row.to);
    });
    return row;
  }
  function showResults(findings: Finding[], doc: Text) {
    const previous = selected;
    const focused = list.contains(document.activeElement);
    const restored = repair?.state === 'applied' ? reviewPosition : undefined;
    if (restored) reviewPosition = undefined;
    const oldScroll = restored && navigation.active === 1 ? restored.scroll : list.scrollTop;
    const next = findings.map((finding, index) => {
      const old = rows[index];
      if (old && old.from === finding.from && old.to === finding.to && old.kind === finding.kind &&
          old.message === finding.message && old.severity === finding.severity &&
          old.source === finding.source && old.code === finding.code && old.fixable === finding.fixable &&
          old.resultIndex === finding.resultIndex && old.fixSide === finding.fixSide) {
        if (old.fixButton && repair?.trigger !== old.fixButton) old.fixButton.disabled = !lint.findings.length;
        if (old.kind === 'headingLevel' || old.severity === 2) updateDetail(old, doc);
        return old;
      }
      return createRow(finding, doc);
    });
    if (restored || next.length !== rows.length || next.some((row, index) => row !== rows[index])) {
      rows = next;
      previous?.button.removeAttribute('aria-current');
      selected = previous && rows.find(row => row.from === previous.from && row.kind === previous.kind &&
        row.code === previous.code && row.message === previous.message && row.fixSide === previous.fixSide);
      if (restored && !selected) {
        const visible = rows.filter(isMarkdownlint);
        selected = visible[Math.min(restored.index, visible.length - 1)];
      }
      currentFinding = selected?.resultIndex === undefined ? undefined : lint.findings[selected.resultIndex];
      selected?.button.setAttribute('aria-current', 'true');
      cancelReview?.();
      navigation.groups.forEach(({ body }, index) => {
        body.replaceChildren(...rows.filter(row => groupOf(row) === index).map(row => row.element));
      });
      list.scrollTop = oldScroll;
      if (focused) {
        const row = selected && groupOf(selected) === navigation.active ? selected : rows.find(item => groupOf(item) === navigation.active);
        (row?.button ?? navigation.groups[navigation.active].tab).focus({ preventScroll: true });
      }
    }
    if (initialGroup) {
      initialGroup = false;
      navigation.select(rows.some(isMarkdownlint) && lint.mode !== 'off' ? 1 : rows.length ? groupOf(rows[0]) : 0);
    } else summary();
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
    cancelReview?.();
    completedScan = undefined;
    snapshot = null; rows = []; selected = undefined;
    navigation.clear();
    initialGroup = true; repair = undefined; reviewPosition = undefined;
  }
  async function inspect(text: string | null, exporting = false, checkRules?: Promise<void>): Promise<Report> {
    // Style-only rules should never interrupt an export.
    const before = exporting ? options.known() : undefined;
    const doc = exporting ? undefined : options.document();
    const enabledWriting = writing;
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
    if (checkRules) await checkRules;
    if (doc && issues && doc === options.document() && !panel.hidden && enabledWriting === writing) {
      completedScan = { doc, writing, issues };
    }
    if (!before) return combine(options.known(), issues, tooLarge);
    const report = combine(before.filter(item => !isMarkdownlint(item)), issues, tooLarge, true);
    report.panelReport = combine(before, issues, tooLarge);
    return report;
  }
  function combine(findings: Finding[], issues: readonly DocumentIssue[] | null, tooLarge: boolean, exporting = false): Report {
    let limited = tooLarge;
    // The engine already limits a page. Other diagnostics must not crowd out
    // its last rows or remove actions for findings still marked in the editor.
    const builtin = !exporting && lint.mode !== 'off';
    const visible: readonly Finding[] = !builtin ? [] : lint.findings.length ? lint.findings
      : lint.hasFindings && (lint.state === 'checking' || lint.state === 'changed') && snapshot === options.document()
        ? rows.filter(row => row.resultIndex !== undefined) : [];
    if (builtin) findings = findings.filter(item => !isMarkdownlint(item));
    const headingLines = builtin && lint.page ? new Set(lint.page.headingLines) : undefined;
    const skippedHeadings = (builtin ? visible : findings).filter(item => isMarkdownlint(item) && item.code === 'MD001');
    for (const item of issues ?? []) {
      if (item.kind === 'partial') { limited = true; continue; }
      if (item.kind === 'headingLevel' && (skippedHeadings.some(d => d.from < item.to && d.to > item.from) ||
        (headingLines && snapshot && item.from <= snapshot.length && headingLines.has(snapshot.lineAt(item.from).number)))) continue;
      const severity = item.kind === 'missingImage' ? 0 : ['todo', 'spacing', 'punctuation'].includes(item.kind) ? 2 : 1;
      findings.push({ from: item.from, to: item.to, severity, kind: item.kind, message: item.detail });
    }
    findings.sort((a, b) => groupOf(a) - groupOf(b) || a.severity - b.severity || a.from - b.from);
    if (findings.length > maxDocumentIssues) {
      findings.length = maxDocumentIssues;
      limited = true;
    }
    if (visible.length) {
      const pageRows = [...visible].sort((a, b) => a.severity - b.severity || a.from - b.from);
      findings.push(...pageRows);
    }
    return { findings, state: !tooLarge && !issues ? 'failed' : limited ? 'partial' : 'ready' };
  }
  function showPanel() {
    localize();
    if (panel.hidden) {
      options.layout(() => {
        options.root.classList.add('has-document-check');
        panel.hidden = false;
      });
      if (overlaysEditor()) dismiss.focus({ preventScroll: true });
    }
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
      const displayed = report.panelReport ?? report;
      state = displayed.state;
      snapshot = active;
      showResults(displayed.findings, active);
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
        title: item.kind ? t(...labels[item.kind]) : diagnosticLabel(item),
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
      const result = current === text ? report.panelReport ?? report : await inspect(current);
      if (!panel.hidden && doc === options.document()) {
        state = result.state;
        showResults(result.findings, doc);
        list.scrollTop = 0;
        if (rows.length) {
          const first = rows.find(row => !isMarkdownlint(row)) ?? rows[0];
          navigation.select(groupOf(first));
          first.button.click();
        }
        else retry.focus({ preventScroll: true });
      }
    }
    return false;
  }
  async function refresh(manual = false, force = false) {
    if (panel.hidden) return;
    cancelPending();
    if (running) { queued = true; return; }
    const job = generation;
    const doc = snapshot = options.document();
    state = 'checking'; summary();
    running = true;
    try {
      const rules = manual && lint.mode !== 'off' ? lint.check(true, force) : undefined;
      const report = await inspect(doc.length > maxCheckCharacters ? null : options.text(), false, rules);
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
      timer = window.setTimeout(() => { timer = undefined; void refresh(); }, 900);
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
    cancelReview?.();
    repair = undefined;
    completedScan = undefined;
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
        row.element.remove();
        return false;
      }
      if (row.fixButton && !row.fixButton.disabled) row.fixButton.disabled = true;
      row.from = from; row.to = to;
      return true;
    });
    snapshot = doc;
    scheduleCheck();
  }
  function close() {
    cancelPending();
    if (panel.hidden) return;
    quick.close();
    finishWidth();
    clear();
    options.layout(() => {
      panel.hidden = true;
      options.root.classList.remove('has-document-check');
    });
  }
  function invalidate() {
    if (!panel.hidden) scheduleCheck();
  }
  retry.addEventListener('click', () => {
    if (repair?.state !== 'applied') repair = undefined;
    void refresh(true, true);
  });
  dismiss.addEventListener('click', () => { close(); options.focusEditor(); });
  panel.addEventListener('keydown', event => {
    if (event.key === 'Escape') {
      event.preventDefault(); event.stopPropagation(); close(); options.focusEditor();
    } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      const visible = rows.filter(row => groupOf(row) === navigation.active);
      const index = visible.findIndex(row => row.button === event.target);
      if (index < 0) return;
      event.preventDefault(); event.stopPropagation();
      visible[index + (event.key === 'ArrowDown' ? 1 : -1)]?.button.focus();
    }
  });
  return {
    open() { showPanel(); void refresh(true); },
    presentSettings: quick.present,
    setWriting(value: boolean) {
      if (value === writing) return;
      writing = value;
      completedScan = undefined;
      void refresh();
    },
    repaired(count: number | undefined) {
      if (panel.hidden) return;
      repair = { state: 'applied', doc: options.document() };
      if (count) options.toast(t('已修复 ' + count + ' 个问题', 'Fixed ' + count + (count === 1 ? ' issue' : ' issues')), 'success');
      else options.toast(t('已应用修改', 'Changes applied'), 'info');
      summary();
    },
    lintChanged(refreshResults: boolean) {
      if (panel.hidden) return;
      if (!lint.findings.length) cancelReview?.();
      if (lint.mode === 'off') repair = undefined;
      summary();
      // A confirmed fix has already finished its own lint pass. Don't leave the list
      // empty for the typing debounce while the summary shows the new count.
      if (refreshResults && repair?.state === 'applied' && timer !== undefined) {
        void refresh();
        return;
      }
      if (!refreshResults || running || timer !== undefined) return;
      // Rule results never invalidate the local file/anchor scan of the same immutable draft.
      if (completedScan?.doc === options.document() && completedScan.writing === writing) {
        const report = combine(options.known(), completedScan.issues, false);
        state = report.state;
        showResults(report.findings, completedScan.doc);
      } else void refresh();
    },
    showRuleActions(position: number) {
      const finding = currentFinding?.from === position && lint.findings[currentFinding.resultIndex] === currentFinding
        ? currentFinding : lint.findings.find(item => item.from <= position && item.to >= position);
      if (!finding) return false;
      showPanel();
      const focus = () => {
        const row = rows.find(item => item.from === finding.from && item.code === finding.code && item.resultIndex === finding.resultIndex);
        if (!panel.hidden && row && snapshot === options.document()) {
          navigation.select(groupOf(row));
          row.element.querySelector<HTMLButtonElement>('.format-button')?.focus();
        }
      };
      if (snapshot && rows.some(row => row.resultIndex === finding.resultIndex)) focus();
      else void refresh().then(focus);
      return true;
    },
    navigate(position: number, previous: boolean) {
      const findings = [...lint.findings].sort((a, b) => a.from - b.from);
      if (!findings.length) return false;
      // Different fixes can share the same editor selection, including with the dock closed.
      const index = currentFinding?.from === position ? findings.indexOf(currentFinding) : -1;
      const target = index >= 0 ? findings[(index + (previous ? -1 : 1) + findings.length) % findings.length]
        : previous ? [...findings].reverse().find(item => item.from < position) ?? findings[findings.length - 1]
        : findings.find(item => item.from > position) ?? findings[0];
      currentFinding = target;
      if (!panel.hidden) {
        navigation.select(1);
        const row = rows.find(item => item.from === target.from && item.code === target.code && item.resultIndex === target.resultIndex);
        if (row) {
          selected?.button.removeAttribute('aria-current');
          selected = row; row.button.setAttribute('aria-current', 'true');
          const bounds = list.getBoundingClientRect(), rect = row.button.getBoundingClientRect();
          if (rect.top < bounds.top) list.scrollTop += rect.top - bounds.top;
          else if (rect.bottom > bounds.bottom) list.scrollTop += rect.bottom - bounds.bottom;
        }
      }
      if (!panel.hidden && overlaysEditor()) close();
      options.reveal(target.from, target.to);
      return true;
    },
    reviewExport, edited, localize, reset: close, invalidate,
    dispose() { lifecycle.abort(); quick.close(); finishWidth(); cancelPending(); clear(); panel.hidden = true; panel.remove(); }
  };
}
