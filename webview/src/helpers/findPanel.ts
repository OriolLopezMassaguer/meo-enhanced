import { createElement, CaseSensitive, Regex, ArrowUp, ArrowDown, ListFilter, Replace, ReplaceAll, WholeWord, X } from 'lucide';
import { startRegexSearch } from '../adapters/regexWorker';
import { prepareRegexReplacements, type PreparedRegex, type SearchSnapshot, type RegexResult } from '../application/regexSearch';
import type { SearchMatchAnchor } from '../application/searchMatchAnchor';
import type { ReplaceReview } from '../application/replaceReview';
import { getUiStrings, type UiLanguage, type UiStrings } from '../application/uiLanguage';
import { createReplaceReviewDialog } from './replaceReviewDialog';

export interface FindPanelElements {
  panel: HTMLDivElement;
  findInput: HTMLInputElement;
  findClearBtn: HTMLButtonElement;
  wholeWordBtn: HTMLButtonElement;
  regexBtn: HTMLButtonElement;
  caseSensitiveBtn: HTMLButtonElement;
  replaceInput: HTMLInputElement;
  replaceClearBtn: HTMLButtonElement;
  findStatus: HTMLSpanElement;
  findPrevBtn: HTMLButtonElement;
  findNextBtn: HTMLButtonElement;
  closeBtn: HTMLButtonElement;
  replaceBtn: HTMLButtonElement;
  replaceAllBtn: HTMLButtonElement;
  replaceReviewBtn: HTMLButtonElement;
  toggleBtn: HTMLButtonElement;
  applyUiStrings: (strings: UiStrings) => void;
}

export interface FindPanelContext {
  getEditor: () => any;
  isVisible: () => boolean;
}

export const createFindPanel = (toggleBtn: HTMLButtonElement, uiLanguage: UiLanguage): FindPanelElements => {
  const uiStrings = getUiStrings(uiLanguage);
  const panel = document.createElement('div');
  panel.className = 'find-panel';
  panel.setAttribute('role', 'search');
  panel.setAttribute('aria-label', uiStrings.findAndReplacePanel);

  const findRow = document.createElement('div');
  findRow.className = 'find-row';

  const findInputWrap = document.createElement('div');
  findInputWrap.className = 'find-input-wrap find-input-wrap-with-status';

  const findInput = document.createElement('input');
  findInput.type = 'text';
  findInput.className = 'find-input';
  findInput.placeholder = uiStrings.find;
  findInput.setAttribute('aria-label', uiStrings.find);

  const findStatus = document.createElement('span');
  findStatus.className = 'find-status';
  findStatus.setAttribute('role', 'status');

  const findClearBtn = document.createElement('button');
  findClearBtn.type = 'button';
  findClearBtn.className = 'format-button find-clear-button';
  findClearBtn.setAttribute('aria-label', uiStrings.clearFind);
  findClearBtn.appendChild(createElement(X, { width: 16, height: 16 }));

  const wholeWordBtn = document.createElement('button');
  wholeWordBtn.type = 'button';
  wholeWordBtn.className = 'format-button toggle-button find-option-button';
  wholeWordBtn.dataset.tooltip = uiStrings.wholeWord;
  wholeWordBtn.appendChild(createElement(WholeWord, { width: 16, height: 16 }));
  wholeWordBtn.setAttribute('aria-label', uiStrings.wholeWord);
  wholeWordBtn.setAttribute('aria-pressed', 'false');

  const caseSensitiveBtn = document.createElement('button');
  caseSensitiveBtn.type = 'button';
  caseSensitiveBtn.className = 'format-button toggle-button find-option-button';
  caseSensitiveBtn.dataset.tooltip = uiStrings.caseSensitive;
  caseSensitiveBtn.appendChild(createElement(CaseSensitive, { width: 16, height: 16 }));
  caseSensitiveBtn.setAttribute('aria-label', uiStrings.caseSensitive);
  caseSensitiveBtn.setAttribute('aria-pressed', 'false');

  const regexBtn = document.createElement('button');
  regexBtn.type = 'button';
  regexBtn.className = 'format-button toggle-button find-option-button find-regex';
  regexBtn.dataset.tooltip = uiStrings.regex.label;
  regexBtn.setAttribute('aria-label', uiStrings.regex.label);
  regexBtn.setAttribute('aria-pressed', 'false');
  regexBtn.appendChild(createElement(Regex, { width: 16, height: 16 }));

  const findPrevBtn = document.createElement('button');
  findPrevBtn.type = 'button';
  findPrevBtn.className = 'format-button find-prev';
  findPrevBtn.dataset.tooltip = uiStrings.previousMatch;
  findPrevBtn.appendChild(createElement(ArrowUp, { width: 16, height: 16 }));

  const findNextBtn = document.createElement('button');
  findNextBtn.type = 'button';
  findNextBtn.className = 'format-button find-next';
  findNextBtn.dataset.tooltip = uiStrings.nextMatch;
  findNextBtn.appendChild(createElement(ArrowDown, { width: 16, height: 16 }));

  const closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.className = 'format-button find-close-button';
  closeBtn.setAttribute('aria-label', uiStrings.closeFind);
  closeBtn.appendChild(createElement(X, { width: 16, height: 16 }));

  findInputWrap.append(findInput, findStatus, findClearBtn);
  findRow.append(findInputWrap, wholeWordBtn, caseSensitiveBtn, regexBtn, findPrevBtn, findNextBtn);

  const replaceRow = document.createElement('div');
  replaceRow.className = 'find-row find-replace-row';

  const replaceInputWrap = document.createElement('div');
  replaceInputWrap.className = 'find-input-wrap';

  const replaceInput = document.createElement('input');
  replaceInput.type = 'text';
  replaceInput.className = 'find-input';
  replaceInput.placeholder = uiStrings.replace;
  replaceInput.setAttribute('aria-label', uiStrings.replace);

  const replaceClearBtn = document.createElement('button');
  replaceClearBtn.type = 'button';
  replaceClearBtn.className = 'format-button find-clear-button';
  replaceClearBtn.setAttribute('aria-label', uiStrings.clearReplace);
  replaceClearBtn.appendChild(createElement(X, { width: 16, height: 16 }));

  replaceInputWrap.append(replaceInput, replaceClearBtn);

  const replaceBtn = document.createElement('button');
  replaceBtn.type = 'button';
  replaceBtn.className = 'format-button';
  replaceBtn.dataset.tooltip = uiStrings.replaceCurrentMatch;
  replaceBtn.appendChild(createElement(Replace, { width: 16, height: 16 }));

  const replaceAllBtn = document.createElement('button');
  replaceAllBtn.type = 'button';
  replaceAllBtn.className = 'format-button';
  replaceAllBtn.dataset.tooltip = uiStrings.replaceAllMatches;
  replaceAllBtn.appendChild(createElement(ReplaceAll, { width: 16, height: 16 }));

  const replaceReviewBtn = document.createElement('button');
  replaceReviewBtn.type = 'button';
  replaceReviewBtn.className = 'format-button find-review-replacements';
  replaceReviewBtn.dataset.tooltip = uiStrings.reviewReplacements;
  replaceReviewBtn.setAttribute('aria-label', uiStrings.reviewReplacements);
  replaceReviewBtn.setAttribute('aria-haspopup', 'dialog');
  replaceReviewBtn.append(createElement(ListFilter, { width: 16, height: 16, 'aria-hidden': 'true' }));

  replaceRow.append(replaceInputWrap, replaceBtn, replaceAllBtn, replaceReviewBtn, closeBtn);
  panel.append(findRow, replaceRow);

  const applyUiStrings = (strings: UiStrings): void => {
    panel.setAttribute('aria-label', strings.findAndReplacePanel);
    findInput.placeholder = strings.find;
    findInput.setAttribute('aria-label', strings.find);
    findClearBtn.setAttribute('aria-label', strings.clearFind);
    wholeWordBtn.dataset.tooltip = strings.wholeWord;
    wholeWordBtn.setAttribute('aria-label', strings.wholeWord);
    caseSensitiveBtn.dataset.tooltip = strings.caseSensitive;
    caseSensitiveBtn.setAttribute('aria-label', strings.caseSensitive);
    regexBtn.setAttribute('aria-label', strings.regex.label);
    regexBtn.dataset.tooltip = strings.regex.label;
    findPrevBtn.dataset.tooltip = strings.previousMatch;
    findPrevBtn.setAttribute('aria-label', strings.previousMatch);
    findNextBtn.dataset.tooltip = strings.nextMatch;
    findNextBtn.setAttribute('aria-label', strings.nextMatch);
    closeBtn.setAttribute('aria-label', strings.closeFind);
    replaceInput.placeholder = strings.replace;
    replaceInput.setAttribute('aria-label', strings.replace);
    replaceClearBtn.setAttribute('aria-label', strings.clearReplace);
    replaceBtn.dataset.tooltip = strings.replaceCurrentMatch;
    replaceAllBtn.dataset.tooltip = strings.replaceAllMatches;
    replaceBtn.setAttribute('aria-label', strings.replaceCurrentMatch);
    replaceAllBtn.setAttribute('aria-label', strings.replaceAllMatches);
    replaceReviewBtn.dataset.tooltip = strings.reviewReplacements;
    replaceReviewBtn.setAttribute('aria-label', strings.reviewReplacements);
  };

  applyUiStrings(uiStrings);
  return {
    panel,
    findInput,
    findClearBtn,
    wholeWordBtn,
    regexBtn,
    caseSensitiveBtn,
    replaceInput,
    replaceClearBtn,
    findStatus,
    findPrevBtn,
    findNextBtn,
    closeBtn,
    replaceBtn,
    replaceAllBtn,
    replaceReviewBtn,
    toggleBtn,
    applyUiStrings
  };
};

export const createFindPanelController = (
  elements: FindPanelElements,
  getEditor: () => any,
  toolbar: HTMLElement,
  modeGroup: HTMLElement,
  getSelectedSurfaceText: (() => string) | undefined,
  initialUiLanguage: UiLanguage,
  clearSurfaceSearch: () => void = () => getEditor()?.setSearchQuery('')
) => {
  let uiStrings = getUiStrings(initialUiLanguage);
  let visible = false;
  let surfaceRefreshFrame: number | null = null;
  let surfaceRefreshTimer: number | null = null;
  let activeSearchAnchor: SearchMatchAnchor | null = null;
  let searchSignature = '';
  let regexActive = false;
  let regexTask: { key: unknown; signature: string; cancel(): void; result?: RegexResult; onReady?: () => void } | undefined;
  const cancelRegex = () => { regexTask?.cancel(); regexTask = undefined; };
  const replacementReview = createReplaceReviewDialog(() => uiStrings, replaced => {
    setFindStatus(replaced === null ? uiStrings.replacementReviewStale : uiStrings.replacedMatches(replaced), replaced === null);
  });

  const cancelSurfaceRefresh = (): void => {
    if (surfaceRefreshFrame !== null) window.cancelAnimationFrame(surfaceRefreshFrame);
    if (surfaceRefreshTimer !== null) window.clearTimeout(surfaceRefreshTimer);
    surfaceRefreshFrame = surfaceRefreshTimer = null;
  };

  const isWholeWordEnabled = (): boolean => {
    return elements.wholeWordBtn.classList.contains('is-active');
  };

  const setWholeWordEnabled = (enabled: boolean): void => {
    elements.wholeWordBtn.classList.toggle('is-active', enabled);
    elements.wholeWordBtn.setAttribute('aria-pressed', enabled ? 'true' : 'false');
  };

  const isCaseSensitiveEnabled = (): boolean => {
    return elements.caseSensitiveBtn.classList.contains('is-active');
  };

  const setCaseSensitiveEnabled = (enabled: boolean): void => {
    elements.caseSensitiveBtn.classList.toggle('is-active', enabled);
    elements.caseSensitiveBtn.setAttribute('aria-pressed', enabled ? 'true' : 'false');
  };

  const getSearchOptions = (): { wholeWord: boolean; caseSensitive: boolean } => {
    return {
      wholeWord: isWholeWordEnabled(),
      caseSensitive: isCaseSensitiveEnabled()
    };
  };

  const setSearchOptions = (
    options: { wholeWord?: boolean; caseSensitive?: boolean } = {}
  ): void => {
    setWholeWordEnabled(options.wholeWord === true);
    setCaseSensitiveEnabled(options.caseSensitive === true);
  };

  const setFindStatus = (text: string, isError = false): void => {
    elements.findStatus.textContent = text;
    elements.panel.classList.toggle('has-find-message', text.length > 10 || (regexActive && isError));
    elements.findStatus.classList.toggle('is-error', isError);
  };

  const updateFindPanelAnchor = (): void => {
    const toolbarRect = toolbar.getBoundingClientRect();
    const modeGroupRect = modeGroup.getBoundingClientRect();
    const rightOffset = Math.max(0, toolbarRect.right - modeGroupRect.right);
    elements.panel.style.right = `${rightOffset}px`;
  };

  const optionsForOperation = (editor: ReturnType<typeof getEditor>, replacing = false):
    { caseSensitive: boolean; wholeWord: boolean; regex?: PreparedRegex } | null => {
    const query = elements.findInput.value;
    const options = getSearchOptions();
    const available = !!editor?.getSearchSnapshot;
    elements.regexBtn.disabled = !available && !regexActive;
    elements.regexBtn.dataset.tooltip = available ? uiStrings.regex.label : uiStrings.regex.preview;
    if (regexActive) elements.replaceInput.dataset.tooltip = uiStrings.regex.replacement;
    else delete elements.replaceInput.dataset.tooltip;
    if (!query || !regexActive) {
      cancelRegex();
      return options;
    }
    const snapshot: SearchSnapshot | undefined = editor?.getSearchSnapshot?.();
    if (!snapshot) {
      cancelRegex();
      clearSurfaceSearch();
      setFindStatus(uiStrings.regex.preview, true);
      return null;
    }
    const signature = JSON.stringify([query, options.caseSensitive]);
    if (!regexTask || regexTask.key !== snapshot.key || regexTask.signature !== signature) {
      cancelRegex();
      clearSurfaceSearch();
      const task: NonNullable<typeof regexTask> = {
        key: snapshot.key, signature,
        cancel: startRegexSearch(snapshot, query, options.caseSensitive, result => {
          if (regexTask !== task || !visible) return;
          task.result = result;
          const current = getEditor();
          if (current !== editor || current?.getSearchSnapshot?.().key !== task.key) {
            updateFindStatusSummary();
            return;
          }
          updateFindStatusSummary();
          if ('matches' in result) {
            editor.setSearchAnchor?.(activeSearchAnchor);
            task.onReady?.();
          }
          task.onReady = undefined;
        })
      };
      regexTask = task;
    }
    const result = regexTask.result;
    if (!result) { setFindStatus(uiStrings.regex.pending); return null; }
    if ('error' in result) { setFindStatus(uiStrings.regex[result.error], true); return null; }
    const index = { key: snapshot.key, matches: result.matches };
    const regex = replacing ? prepareRegexReplacements(index, elements.replaceInput.value) : index;
    if (!regex) { setFindStatus(uiStrings.regex.limit, true); return null; }
    return { caseSensitive: options.caseSensitive, wholeWord: false, regex };
  };

  const updateFindStatusSummary = (): void => {
    const editor = getEditor();
    if (!editor || !visible) {
      return;
    }

    const query = elements.findInput.value;
    const signature = JSON.stringify([query, getSearchOptions(), regexActive]);
    if (signature !== searchSignature) {
      searchSignature = signature;
      activeSearchAnchor = null;
    }
    const searchOptions = optionsForOperation(editor);
    if (!searchOptions) return;
    editor.setSearchQuery(query, searchOptions);
    if (!query) {
      clearSurfaceSearch();
      setFindStatus('');
      return;
    }

    if (editor.isSearchPending?.()) {
      setFindStatus('');
      return;
    }
    const total = editor.countMatches(query, searchOptions);
    if (!total) {
      setFindStatus(uiStrings.noMatches, true);
      return;
    }
    setFindStatus(uiStrings.findMatches(total));
  };

  const refreshForModeChange = (): void => {
    cancelSurfaceRefresh();
    if (!visible) return;
    // The mode owner reveals and paints the target surface before search work.
    const refresh = () => {
      surfaceRefreshTimer = null;
      if (!visible) return;
      const editor = getEditor();
      if (!editor || editor.isSearchReady?.() === false) return;
      updateFindStatusSummary();
      editor.setSearchAnchor?.(activeSearchAnchor);
    };
    surfaceRefreshFrame = window.requestAnimationFrame(() => {
      surfaceRefreshFrame = window.requestAnimationFrame(() => {
        surfaceRefreshFrame = null;
        surfaceRefreshTimer = window.setTimeout(refresh, 0);
      });
    });
  };

  const close = (): void => {
    replacementReview.close();
    cancelSurfaceRefresh();
    activeSearchAnchor = null;
    cancelRegex();
    visible = false;
    elements.panel.classList.remove('is-visible');
    elements.toggleBtn.classList.remove('is-active');
    setFindStatus('');
    clearSurfaceSearch();
    const editor = getEditor();
    if (editor) {
      editor.setSearchQuery('', getSearchOptions());
      editor.focus();
    }
  };

  const getSelectedEditorText = (): string => {
    // An empty surface selection is authoritative; do not fall back to a
    // suspended body range behind a cell or a different editor mode.
    return getSelectedSurfaceText?.() ?? getEditor()?.getSelectedText?.() ?? '';
  };

  const open = (target: 'find' | 'replace' = 'find'): void => {
    const fromPanel = elements.panel.contains(document.activeElement);
    updateFindPanelAnchor();
    visible = true;
    elements.panel.classList.add('is-visible');
    elements.toggleBtn.classList.add('is-active');
    const selectedText = fromPanel ? '' : getSelectedEditorText();
    // The current control is single-line. Preserve whitespace exactly, but
    // never let the browser silently remove newlines from a selected block.
    if (selectedText && !/[\r\n]/.test(selectedText)) {
      elements.findInput.value = selectedText;
    }
    updateFindStatusSummary();
    const input = target === 'replace' ? elements.replaceInput : elements.findInput;
    input.focus();
    input.select();
  };

  const applyFindResult = (result: { found?: boolean; current?: number; total?: number } | null): boolean => {
    if (!result?.found) {
      setFindStatus(uiStrings.noMatches, true);
      return false;
    }
    setFindStatus(`${result.current}/${result.total}`);
    return true;
  };

  const deferJump = (editor: ReturnType<typeof getEditor>, jump: () => void) => {
    if (!regexTask || regexTask.result) return;
    const focus = document.activeElement;
    const selection = editor.getSearchSnapshot().selection;
    regexTask.onReady = () => {
      // A later click or caret move takes precedence over a pending search.
      if (document.activeElement === focus && editor.getSearchSnapshot().selection === selection) jump();
    };
  };

  const runFind = (backward = false, options: Record<string, unknown> = {}): boolean => {
    const editor = getEditor();
    if (!editor) {
      return false;
    }

    const query = elements.findInput.value;
    if (!query) {
      setFindStatus(uiStrings.enterText, true);
      return false;
    }

    const resolved = optionsForOperation(editor);
    if (!resolved) {
      deferJump(editor, () => runFind(backward, options));
      return false;
    }
    const searchOptions = { ...options, ...resolved };
    const result = backward ? editor.findPrevious(query, searchOptions) : editor.findNext(query, searchOptions);
    activeSearchAnchor = editor.getSearchAnchor?.() ?? null;
    return applyFindResult(result);
  };

  const runReplace = (): boolean => {
    const editor = getEditor();
    if (!editor) {
      return false;
    }

    const query = elements.findInput.value;
    if (!query) {
      setFindStatus(uiStrings.enterText, true);
      return false;
    }

    const options = optionsForOperation(editor, true);
    if (!options) return false;
    const result = editor.replaceCurrent(query, elements.replaceInput.value, options);
    activeSearchAnchor = editor.getSearchAnchor?.() ?? null;
    if (!result.replaced) {
      return applyFindResult(result);
    }

    if (options.regex) {
      updateFindStatusSummary();
      deferJump(editor, () => runFind(false, { focusEditor: false }));
      return true;
    }
    if (result.found) {
      setFindStatus(uiStrings.replacedCurrent(result.current ?? 0, result.total ?? 0));
      return true;
    }

    setFindStatus(result.total ? uiStrings.replacedRemaining(result.total) : uiStrings.replaced);
    return true;
  };

  const runReplaceAll = (): boolean => {
    const editor = getEditor();
    if (!editor) {
      return false;
    }

    const query = elements.findInput.value;
    if (!query) {
      setFindStatus(uiStrings.enterText, true);
      return false;
    }

    const options = optionsForOperation(editor, true);
    if (!options) return false;
    const result = editor.replaceAll(query, elements.replaceInput.value, options);
    if (!result.replaced) {
      setFindStatus(uiStrings.noMatches, true);
      return false;
    }

    setFindStatus(uiStrings.replacedMatches(result.replaced));
    return true;
  };

  elements.replaceReviewBtn.addEventListener('click', () => {
    const query = elements.findInput.value;
    if (!query) { setFindStatus(uiStrings.enterText, true); return; }
    const editor = getEditor();
    if (editor?.isSearchReady?.() === false) return;
    const options = optionsForOperation(editor, true);
    if (!options) return;
    const review: ReplaceReview | undefined = editor?.reviewReplacements?.(query, elements.replaceInput.value, options);
    if (!review?.count) { setFindStatus(uiStrings.noMatches, true); return; }
    replacementReview.open(review);
  });

  const clearFind = (): void => {
    elements.findInput.value = '';
    updateFindStatusSummary();
    elements.findInput.focus();
  };

  const clearReplace = (): void => {
    elements.replaceInput.value = '';
    elements.replaceInput.focus();
  };

  const isVisible = () => visible;

  const updateAnchor = () => {
    if (visible) {
      updateFindPanelAnchor();
    }
  };

  elements.regexBtn.addEventListener('click', () => {
    regexActive = !regexActive;
    elements.regexBtn.classList.toggle('is-active', regexActive);
    elements.regexBtn.setAttribute('aria-pressed', String(regexActive));
    elements.wholeWordBtn.disabled = regexActive;
    updateFindStatusSummary();
  });

  const toggleWholeWord = (): void => {
    setWholeWordEnabled(!isWholeWordEnabled());
    if (visible) {
      updateFindStatusSummary();
    }
  };

  const toggleCaseSensitive = (): void => {
    setCaseSensitiveEnabled(!isCaseSensitiveEnabled());
    if (visible) {
      updateFindStatusSummary();
    }
  };

  return {
    open,
    close,
    isVisible,
    getSearchOptions,
    setSearchOptions,
    updateAnchor,
    updateFindStatusSummary,
    refreshForModeChange,
    closeReplacementReview: replacementReview.close,
    setUiLanguage(language: UiLanguage) {
      uiStrings = getUiStrings(language);
      elements.applyUiStrings(uiStrings);
      updateFindStatusSummary();
    },
    toggleWholeWord,
    toggleCaseSensitive,
    runFind,
    runReplace,
    runReplaceAll,
    clearFind,
    clearReplace,
    elements
  };
};

export type FindPanelController = ReturnType<typeof createFindPanelController>;
