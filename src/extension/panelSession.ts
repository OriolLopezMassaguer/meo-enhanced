import type { createVscodeDocumentStatistics } from '../host/vscodeDocumentStatistics';
import type { createVscodeSidebarOutline } from '../host/vscodeSidebarOutline';
import { DEFAULT_EDITOR_LINE_HEIGHT } from '../foundation/editorLineHeight';
import { createMarkdownlintSession } from '../host/markdownlint';
import { createEditorServiceSession } from '../host/editorServices';
import { organizeDocumentAttachments } from '../host/organizeAttachments';
import type { DocumentReference } from '../application/documentReferences';
import type { DocumentScanner } from '../application/documentCheck';
import { resolveDocumentHtmlStyles } from '../shared/documentLinks';
import type { createImageDimensionCatalog } from '../host/imageDimensions';
import { onDidChangeWikiResources } from '../host/wikiResources';
import { collectWikiReferences } from '../foundation/wikiReference';
import * as path from 'node:path';
import * as vscode from 'vscode';
import { createDocumentOffsetMapper, normalizeDocumentText } from '../foundation/documentText';
import type { AgentReviewHandoffController } from '../agents/reviewHandoff';
import type { DraftRecoveryCandidate, PendingDraftRecovery } from '../application/pendingDraftRecovery';
import { createDraftRecoveryReceiver } from '../host/draftRecoveryReceiver';
import { createDocumentEditEchoFilter } from '../host/documentEditEcho';
import {
  createGitBaselineRefreshCoordinator,
  type GitBaselineRefreshOptions,
  type GitBaselineRefreshTimer
} from '../application/gitBaselineRefreshCoordinator';
import {
  createSavedRevisionLifecycle,
  type SavedRevisionFileAdapter,
  type SavedRevisionRefreshTimer
} from '../application/savedRevisionLifecycle';
import {
  createDiffBaselineSelection,
  type DiffBaselineOutput
} from '../application/diffBaselineSelection';
import type { HostViewNavigationPort } from '../application/hostViewNavigationLifecycle';
import type { ReadingPositionPort } from '../application/readingPositionMemory';
import type { createDocumentSaveAsViewStateHandoff } from '../application/documentSaveAsViewState';
import {
  EXTENSION_CONFIG_SECTION,
  MARKDOWN_EDITOR_VIEW_TYPE,
  GIT_CHANGES_GUTTER_SETTING_KEY,
  GIT_DIFF_DETAILS_VISIBLE_SETTING_KEY,
  DIFF_BASELINE_MODE_SETTING_KEY,
  CONTENT_MAX_WIDTH_SETTING_KEY,
  CONTENT_MAX_WIDTH_VALUE_SETTING_KEY,
  getContentMaxWidth,
  LARGE_DOCUMENT_OPTIMIZATION_SETTING_KEY,
  TABLE_STICKY_HEADER_SETTING_KEY,
  LATEX_DELIMITERS_SETTING_KEY,
  getLatexDelimitersEnabled,
  BOLD_HEADINGS_SETTING_KEY,
  CRITIC_MARKUP_SETTING_KEY,
  RESTORE_READING_POSITION_SETTING_KEY,
  OUTLINE_WIDTH_KEY,
  getContentMaxWidthEnabled,
  getTableStickyHeaderEnabled,
  getBoldHeadingsEnabled,
  getCriticMarkupAuthor,
  getCriticMarkupDates,
  getCriticMarkupEnabled,
  getRestoreReadingPositionOnOpen,
  getGitChangesGutterEnabled,
  getGitDiffDetailsVisible,
  getGitDiffLineHighlightsEnabled,
  getDiffBaselineMode,
  getLargeDocumentOptimizationEnabled,
  getOutlinePosition,
  getOutlineVisible,
  getOutlineWidth,
  normalizeOutlineWidth,
  getCurrentVscodeCodeTheme
} from '../shared/extensionConfig';
import { selectInitialEditorMode } from '../application/largeDocumentPolicy';
import { openingMermaidHints, shouldPrepareOpeningMath } from './webviewResourceHints';
import {
  openImageExternally,
  openLink,
  resolveImageSearchRoots,
  resolveLocalImageTargetUri,
  resolveLocalLinkTargets,
  resolveWebviewImageSrc,
  resolveWikiLinkTargets
} from '../shared/documentLinks';
import { GitDocumentState } from '../git/documentState';
import type { GitBaselinePayload } from '../git/types';
import { SavedRevisionTracker } from '../diff/savedRevisionTracker';
import type { ExportStyleEnvironment } from '../export/runtime';
import type { PreviewAppearance } from '../shared/preview';
import { PREVIEW_PRESET_STATE_KEY } from '../shared/preview';
import { isPreviewPresetId } from '../foundation/previewPresets';
import type { EditorAppearance } from '../shared/editorAppearance';
import type { RawVscodeTheme } from '../shared/vscodeTheme';
import type { EditorFontSizePreference } from '../foundation/editorFontSize';
import type { UiColors } from '../foundation/uiColors';
import type { OutlinePosition } from '../shared/extensionConfig';
import { encodeInitMessage, prepareInitText, type InitMessage, type SourceLineNumberMode } from '../protocol/readyInit';
import type {
  AppliedMessage,
  ApplyChangesMessage,
  DraftRecoveryMessage,
  DocumentChangedMessage,
  DocumentReloadFromDiskFailedMessage,
  DocumentReloadedFromDiskMessage
} from '../protocol/documentSync';
import type { ResolvedImageSrcResponse } from '../protocol/imageResolution';
import type { ResolvedWikiLinksResponse } from '../protocol/wikiLinkResolution';
import type { ResolvedLocalLinksResponse } from '../protocol/localLinkResolution';
import type { SaveImageFromClipboardRequest, SavedImagePathResponse } from '../protocol/clipboardImageSave';
import { openingPreviewSection } from '../foundation/openingMarkdown';
import { openingPreviewKey, type PreviewRenderOptions, type PreviewRenderPayload, type PreviewRenderResponse } from '../protocol/previewRender';
import type { PreviewDocumentResponse } from '../protocol/previewDocument';
import type { PreviewDocumentOperation, PreviewDocumentResult } from '../foundation/previewDocument';
import type { ExportFileFormat, ReadingSnapshot } from '../protocol/exportSnapshot';
import type { SourceSelection, SourceSelectionRequest } from '../protocol/sourceSelection';
import { createBlockExportTransport } from '../host/blockExportTransport';
import type { BlockExportPayload, BlockExportResult } from '../protocol/blockExport';
import { createExportSnapshotTransport } from '../host/exportSnapshotTransport';
import { respondToDocumentSessionRequest } from '../host/documentSessionRequestHandler';
import { createVscodeDocumentReloadAdapter } from '../host/vscodeDocumentReloadAdapter';
import { createVscodeDocumentCopyAdapter } from '../host/vscodeDocumentCopyAdapter';
import { createVscodeDocumentSaveAsAdapter } from '../host/vscodeDocumentSaveAsAdapter';
import { showSavedDocumentCopyFeedback } from '../host/vscodeDocumentCopyFeedback';
import { createVscodeDocumentSaveLifecycleAdapter } from '../host/vscodeDocumentSaveLifecycleAdapter';
import { createVscodeLocalLinkWatcher } from '../host/vscodeLocalLinkWatcher';
import type { createImageStorageHost } from '../host/imageStorage';
import { readVscodeImageStorage } from '../host/vscodeImageStorage';
import { saveClipboardImageFile } from '../host/clipboardImageSave';
import type { DocumentRevisionDto, DocumentRevisionResolution } from '../protocol/documentSession';
import type { HostEditorEvent } from '../protocol/hostEditorEvents';
import type { DiagnosticsChangedEvent, SerializedDiagnostic } from '../protocol/diagnostics';
import { decodeWebviewToHostMessage, type WebviewToHostMessage } from '../protocol/messages';
import { normalizeUiLanguagePreference, resolveUiLanguage } from '../foundation/uiLanguage';
import { defaultInputAssistance } from '../foundation/editingPreferences';
import type { createEditingPreferencesHost } from '../host/editingPreferences';
export type EditorMode = 'live' | 'source' | 'preview';
export type ExportFormat = ExportFileFormat;
export type ExportOptions = Readonly<{
  format: ExportFormat;
  includeTableOfContents: boolean;
}>;

const EDITOR_MODE_STATE_KEY = 'editorMode';

function isEditorMode(value: unknown): value is EditorMode {
  return value === 'live' || value === 'source' || value === 'preview';
}

type FindOptions = {
  wholeWord: boolean;
  caseSensitive: boolean;
};

const GIT_BASELINE_STARTUP_DELAY_MS = 350;
const GIT_BASELINE_REFRESH_DELAY_MS = 150;
type PanelDiagnostics = {
  read(skipMarkdownlint?: boolean): SerializedDiagnostic[];
};

type PanelSessionControllerParams = {
  documentStatistics?: ReturnType<typeof createVscodeDocumentStatistics>;
  sidebarOutline?: ReturnType<ReturnType<typeof createVscodeSidebarOutline>['attach']>;
  panel: vscode.WebviewPanel;
  document: vscode.TextDocument;
  documentUri: vscode.Uri;
  imageDimensions?: ReturnType<typeof createImageDimensionCatalog>;
  context: vscode.ExtensionContext;
  imageStorage?: ReturnType<typeof createImageStorageHost>;
  editingPreferences?: ReturnType<typeof createEditingPreferencesHost>;
  diagnostics: PanelDiagnostics;
  agentReviewHandoff: AgentReviewHandoffController;
  pendingDraftRecovery: PendingDraftRecovery;
  gitBaselineRefreshTimer: GitBaselineRefreshTimer;
  savedRevisionFile: SavedRevisionFileAdapter;
  savedRevisionRefreshTimer: SavedRevisionRefreshTimer;
  diffBaselineOutput: DiffBaselineOutput<GitBaselinePayload>;
  viewNavigation: HostViewNavigationPort<vscode.TextEditor>;
  readingPosition: ReadingPositionPort;
  saveAsViewStateHandoff?: ReturnType<typeof createDocumentSaveAsViewStateHandoff>;
  saveDocument: () => Promise<boolean>;
  onExportDocument: (session: PanelSession, options: ExportOptions) => Promise<void>;
  getCustomPreviewPresets?: () => readonly import('../foundation/previewPresets').PreviewPresetDefinition[];
  getPreviewPresetPreferences?: () => Promise<import('../foundation/previewPresets').PreviewPresetPreferences | undefined>;
  setPreviewPresetPreference?: (preset: import('../foundation/previewPresets').PreviewPresetId, preference: import('../foundation/previewPresets').PreviewPresetPreferencePatch, initialPreference: import('../foundation/previewPresets').PreviewPresetPreference, onlyIfMissing?: boolean) => Promise<void>;
  getPreviewPresetDiagnostics?: () => readonly import('../foundation/previewPresets').PreviewPresetDiagnostic[];
  managePreviewPresets?: () => Promise<void>;
  getDisabledPreviewPresets?: () => readonly import('../foundation/previewPresets').PreviewPresetId[];
  performPreviewPresetAction?: (request: import('../protocol/previewPresets').PreviewPresetRequest) => Promise<import('../protocol/previewPresets').PreviewPresetResponse>;
  previewHint?: { options?: PreviewRenderOptions };
  preparePreviewWindow?: (text: string, options: PreviewRenderOptions) => Promise<void>;
  renderPreview: (options: {
    markdownText: string;
    sourceDocumentPath: string;
    uiLanguage: InitMessage['uiLanguage'];
    styleEnvironment?: ExportStyleEnvironment;
    latexDelimiters?: boolean;
    preset?: import('../foundation/previewPresets').PreviewPresetId;
    presetRevision?: string;
    contentWidth?: import('../foundation/previewPresets').PreviewContentWidth;
    layout?: 'side' | 'full';
    window?: { documentId: string; anchorLine: number };
  }) => Promise<PreviewRenderPayload>;
  renderDocumentContent?: (text: string) => Promise<{ html: string }>;
  scanDocument?: DocumentScanner;
  readAttachments?: (text: string) => Promise<readonly DocumentReference[]>;
  operatePreviewDocument?: (documentId: string, operation: PreviewDocumentOperation) => Promise<PreviewDocumentResult>;
  getFindOptions: () => FindOptions;
  getUiLanguage: () => InitMessage['uiLanguage'];
  getSourceLineNumbers: () => SourceLineNumberMode;
  getScrollBeyondLastLine?: () => boolean;
  setFindOptions: (options: FindOptions) => Promise<void>;
  getPreviewAppearance: () => PreviewAppearance;
  setPreviewAppearance: (appearance: PreviewAppearance) => Promise<void>;
  getPreviewFontFamily: () => string;
  getPreviewCodeFontFamily?: () => string;
  setPreviewCodeFontFamily?: (fontFamily: string) => Promise<void>;
  getPreviewFonts?: (refresh: boolean) => Promise<readonly import('../foundation/previewFonts').PreviewFont[]>;
  setPreviewFontFamily: (fontFamily: string) => Promise<void>;
  getPreviewSourceColoring: () => boolean;
  setPreviewSourceColoring: (enabled: boolean) => Promise<void>;
  getPreviewShowComments?: () => boolean;
  setPreviewShowComments?: (enabled: boolean) => Promise<void>;
  getLiveStrongColoring?: () => boolean;
  setLiveStrongColoring?: (enabled: boolean) => Promise<void>;
  getEditorAppearance: () => EditorAppearance;
  setEditorAppearance: (appearance: EditorAppearance) => Promise<void>;
  getUiColors?: () => UiColors;
  setUiColors?: (colors: UiColors) => Promise<UiColors>;
  getEditorLineHeight?: () => number;
  setEditorLineHeight?: (value: number) => Promise<void>;
  getEditorFontSizePreference: () => EditorFontSizePreference;
  setEditorFontSizePreference: (preference: EditorFontSizePreference) => Promise<void>;
  getEditorMouseWheelZoom?: () => boolean;
  setEditorMouseWheelZoom?: (enabled: boolean) => Promise<void>;
  setOutlineVisible: (visible: boolean) => Promise<void>;
  onPanelActivated: (panel: vscode.WebviewPanel) => void;
  onPanelViewStateChanged: () => void;
  onPanelDisposed: (panel: vscode.WebviewPanel) => void;
};

export type PanelSession = {
  panel: vscode.WebviewPanel;
  document: vscode.TextDocument;
  documentUri: vscode.Uri;
  gitDocumentState: GitDocumentState;
  ensureInitDelivered: () => Promise<void>;
  requestExportSnapshot: (format: ExportFormat) => Promise<ReadingSnapshot | null>;
  ownsWebviewPage: (pageId: string) => boolean;
  requestSourceSelection: (requestId: string) => Promise<SourceSelection | null>;
  withNativeSelectionHandoff: (operation: () => Promise<boolean>) => Promise<boolean>;
  renderExportBlocks: (payload: BlockExportPayload) => Promise<readonly BlockExportResult[]>;
  refreshGitBaseline: (options?: GitBaselineRefreshOptions) => void;
  getGitRepoRoot: () => string | null;
};

export type PanelSessionController = {
  session: PanelSession;
  readonly preloadMermaid: boolean;
  readonly prepareOpeningFlowchart: boolean;
  readonly prepareOpeningMath: boolean;
  handleMessage: (raw: WebviewToHostMessage) => Promise<void>;
  dispose: () => void;
};

export function createPanelSessionController(params: PanelSessionControllerParams, openingRevision?: DocumentRevisionDto): PanelSessionController {
  const {
    panel,
    document,
    documentUri,
    context,
    diagnostics,
    agentReviewHandoff,
    pendingDraftRecovery,
    gitBaselineRefreshTimer,
    savedRevisionFile,
    savedRevisionRefreshTimer,
    diffBaselineOutput,
    viewNavigation,
    readingPosition,
    saveDocument,
    onExportDocument,
    renderPreview,
    getFindOptions,
    getUiLanguage,
    getSourceLineNumbers,
    setFindOptions,
    getPreviewAppearance,
    setPreviewAppearance,
    getPreviewFontFamily,
    setPreviewFontFamily,
    getPreviewSourceColoring,
    setPreviewSourceColoring,
    getPreviewShowComments = () => false,
    setPreviewShowComments = async () => undefined,
    getLiveStrongColoring = () => false,
    setLiveStrongColoring = async () => undefined,
    getEditorAppearance,
    setEditorAppearance,
    getEditorFontSizePreference,
    setEditorFontSizePreference,
    setOutlineVisible,
    onPanelActivated,
    onPanelViewStateChanged,
    onPanelDisposed
  } = params;

  const documentKey = document.uri.toString();
  const documentStatistics = params.documentStatistics;
  const sidebarOutline = params.sidebarOutline;
  const saveAsViewState = params.saveAsViewStateHandoff?.take(documentKey, () => document.getText()) ?? null;
  const persistedMode = context.globalState.get(EDITOR_MODE_STATE_KEY);
  const persistedEditorMode: EditorMode | null = isEditorMode(persistedMode) ? persistedMode : null;
  // Only remember style inputs, never a previous document or its HTML. Use
  // the otherwise idle worker while the new page loads. A different page,
  // version or set of options cannot consume the result.
  let preparingPreview: Promise<void> | undefined;
  let preparedPreview: InitMessage['openingPreview'];
  const hint = params.previewHint?.options;
  const openingVersion = openingRevision?.version;
  const readPreviewPreset = () => {
    const stored = context.globalState.get(PREVIEW_PRESET_STATE_KEY);
    return isPreviewPresetId(stored)
      && (!stored.startsWith('user:') || params.getCustomPreviewPresets?.().some(preset => preset.id === stored))
      && !params.getDisabledPreviewPresets?.().includes(stored) ? stored : stored === undefined ? undefined : 'default';
  };
  if (persistedEditorMode === 'preview' && hint && !saveAsViewState && openingRevision
    && openingRevision.text.length >= 1_000_000 && !getLargeDocumentOptimizationEnabled()) {
    const section = openingPreviewSection(normalizeDocumentText(openingRevision.text));
    if (section) {
      preparingPreview = Promise.all([openingPreviewKey(section, hint), renderPreview({
        markdownText: section, sourceDocumentPath: documentUri.fsPath, uiLanguage: hint.uiLanguage,
        styleEnvironment: hint.environment, latexDelimiters: hint.latexDelimiters,
        preset: 'default', contentWidth: hint.contentWidth, layout: 'full'
      })]).then(([requestId, { document: manifest, ...value }]) => {
        if (requestId && !manifest && !disposed && openingRevision && document.version === openingVersion) {
          preparedPreview = { type: 'previewRenderResult', requestId, result: { ok: true, value } };
          // The section has released the worker. Build the unpublished index
          // while VS Code loads the page and transfers the document. The worker
          // still checks the owner and every actual render input at open time.
          if (params.preparePreviewWindow && (readPreviewPreset() ?? 'default') === 'default'
            && hint.uiLanguage === getUiLanguage() && !!hint.latexDelimiters === getLatexDelimitersEnabled(documentUri)
            && !(getRestoreReadingPositionOnOpen() && !viewNavigation.hasPendingExplicitNavigation() && readingPosition.readInitial())
            && !openingRevision.text.includes('[[')) {
            void params.preparePreviewWindow(normalizeDocumentText(openingRevision.text), hint)
              .catch(() => { /* Normal open retries independently. */ });
          }
        }
      }).catch(() => { /* The normal render request owns error reporting. */ });
    }
  }
  let applyQueue: Promise<void> = Promise.resolve();
  // Flush responses wait only for preceding TextDocument I/O, never for a manual save
  // that may itself be inside applyQueue and awaiting VS Code's will-save lifecycle.
  let latestDocumentApplyCompletion: Promise<void> = Promise.resolve();
  let webviewReady = false;
  let initDelivered = false;
  let initDelivery: { readonly pageId: string; readonly promise: Promise<void> } | null = null;
  let activePageId: string | null = null;
  let activePageEpoch = 0;
  let pageActivation: { readonly pageId: string; readonly promise: Promise<void> } | null = null;
  let disposed = false;
  const workspaceRoot = vscode.workspace.getWorkspaceFolder(document.uri)?.uri.fsPath;
  const gitDocumentState = new GitDocumentState(documentUri.fsPath, workspaceRoot);
  const savedRevisionTracker = new SavedRevisionTracker();
  const documentReload = createVscodeDocumentReloadAdapter(document, {
    isTargetEditorActive: () => !disposed && panel.active
  });
  let nextDiskReloadId = 1;
  let draftRecoveryReceiptVersion = 0;
  let activeRecoveryOwnerReceiptVersion = 0;
  let nextRecoveryOwnerReceiptVersion = 1;
  // Page activation history is independent of Application-owned settlement:
  // a failed/expired receipt must not make a retired page active again.
  const retiredPageIds: string[] = [];
  const documentEditEcho = createDocumentEditEchoFilter();
  const pendingDiskReloadPresentations = new Map<number, {
    readonly pageId: string;
    readonly receiptVersion: number;
    readonly ownerReceiptVersion: number;
    readonly text: string;
  }>();
  const enqueue = (task: () => Promise<void>): Promise<void> => {
    applyQueue = applyQueue.then(task, task);
    return applyQueue;
  };
  let contentWidthSaveQueue = Promise.resolve();
  let contentWidthSaveGeneration = 0;

  const reportBackgroundError = (contextLabel: string, error: unknown): void => {
    if (disposed) {
      return;
    }
    console.error(`[MEO panelSession] ${contextLabel}`, error);
  };

  const runBackground = (promise: PromiseLike<unknown>, contextLabel: string): void => {
    void Promise.resolve(promise).catch((error) => {
      reportBackgroundError(contextLabel, error);
    });
  };

  const postToWebview = async (message: Record<string, unknown>): Promise<boolean> => {
    if (disposed) {
      return false;
    }
    try {
      return await panel.webview.postMessage(message);
    } catch {
      return false;
    }
  };
  let pendingSourceSelection: {
    requestId: string;
    timer: ReturnType<typeof setTimeout>;
    resolve: (selection: SourceSelection | null) => void;
  } | undefined;
  const settleSourceSelection = (requestId: string, selection: SourceSelection | null): void => {
    if (pendingSourceSelection?.requestId !== requestId) return;
    const { resolve, timer } = pendingSourceSelection;
    pendingSourceSelection = undefined;
    clearTimeout(timer);
    resolve(selection);
  };
  const requestSourceSelection = (requestId: string): Promise<SourceSelection | null> => {
    if (disposed || !initDelivered || pendingSourceSelection) return Promise.resolve(null);
    return new Promise(resolve => {
      const timer = setTimeout(() => settleSourceSelection(requestId, null), 5_000);
      pendingSourceSelection = { requestId, timer, resolve };
      void postToWebview({ type: 'requestSourceSelection', requestId } satisfies SourceSelectionRequest).then(posted => {
        if (!posted) settleSourceSelection(requestId, null);
      });
    });
  };
  let nativeSelectionHandoff = false;
  const withNativeSelectionHandoff = async (operation: () => Promise<boolean>): Promise<boolean> => {
    if (disposed || nativeSelectionHandoff) return false;
    nativeSelectionHandoff = true;
    try { return await operation(); }
    finally { nativeSelectionHandoff = false; }
  };
  type DraftRecoveryReceiver = ReturnType<typeof createDraftRecoveryReceiver>;
  type PageRecoveryChannel = {
    readonly pageId: string;
    readonly receiver: DraftRecoveryReceiver;
  };
  let activePageRecovery: PageRecoveryChannel | null = null;
  const createPageRecoveryChannel = (pageId: string): PageRecoveryChannel => {
    const receiver = createDraftRecoveryReceiver({
      remember(candidate, receiptVersion) {
        activeRecoveryOwnerReceiptVersion = nextRecoveryOwnerReceiptVersion;
        nextRecoveryOwnerReceiptVersion += 1;
        return pendingDraftRecovery.remember(candidate, activeRecoveryOwnerReceiptVersion, {
          ownerId: pageId,
          receiptVersion
        });
      }
    }, () => activePageId === pageId
      ? postToWebview({ type: 'requestDraftRecoverySnapshot', pageId })
      : false);
    return { pageId, receiver };
  };
  const preserveOrphanedTerminalRecovery = (message: Extract<DraftRecoveryMessage, {
    readonly type: 'draftChanged'; readonly text: string;
  }>): void => {
    if (message.terminal !== true) return;
    const candidate: DraftRecoveryCandidate = message.conflictBaseText === undefined
      ? { type: 'draft', baseVersion: message.baseVersion, text: message.text }
      : { type: 'conflict', baseVersion: message.baseVersion, baseText: message.conflictBaseText, text: message.text };
    runBackground(pendingDraftRecovery.preserveRetired(candidate, {
      ownerId: message.pageId,
      receiptVersion: message.receiptVersion
    }), 'orphanedTerminalDraftRecovery');
  };

  type ExternalFileStatus = Extract<HostEditorEvent, { type: 'externalFileStatusChanged' }>['status'];
  let externalFileStatus: ExternalFileStatus = 'current';
  let publishedExternalFileStatus: ExternalFileStatus = 'current';
  const publishExternalFileStatus = (status: ExternalFileStatus, force = false): void => {
    externalFileStatus = status;
    if (!initDelivered || (!force && publishedExternalFileStatus === status)) return;
    publishedExternalFileStatus = status;
    const message: HostEditorEvent = { type: 'externalFileStatusChanged', status };
    runBackground(postToWebview(message), 'externalFileStatusChanged');
  };

  let notifySavedRevisionChanged = (): void => undefined;
  const currentDocumentText = () => openingRevision?.version === document.version
    ? openingRevision.text : document.getText();
  const savedRevisionLifecycle = createSavedRevisionLifecycle({
    file: savedRevisionFile,
    timer: savedRevisionRefreshTimer,
    readDocumentRevision: () => ({ version: document.version, text: currentDocumentText() }),
    readDocumentVersion: () => document.version,
    saveDocument,
    onRefresh: async ({ result, previousUnavailableReason, recoveredFromUnavailable }) => {
      if (!result.ok) {
        if (result.reason === 'error' && document.isDirty
          && externalFileStatus !== 'deleted-while-dirty') {
          publishExternalFileStatus('unreadable-while-dirty');
        } else if (!document.isDirty && externalFileStatus === 'unreadable-while-dirty') {
          publishExternalFileStatus('current');
        }
        // Resolving an unavailable comparison may itself request this read.
        // Only a changed failure state can invalidate the comparison again.
        if (previousUnavailableReason !== result.reason) notifySavedRevisionChanged();
        return;
      }
      const hadDiskRevision = savedRevisionTracker.getCurrentEditBaseline() !== null;
      const changed = hadDiskRevision
        ? savedRevisionTracker.noteDiskRevision(result.text)
        : savedRevisionTracker.initialize(result.text);
      if (!document.isDirty || normalizeDocumentText(result.text) === normalizeDocumentText(currentDocumentText())) {
        publishExternalFileStatus('current');
      } else if ((hadDiskRevision && changed) || recoveredFromUnavailable) {
        publishExternalFileStatus('modified-while-dirty', true);
      }
      if (changed || recoveredFromUnavailable) {
        notifySavedRevisionChanged();
      }
    }
  });
  const refreshSavedRevisionNow = (): Promise<void> => savedRevisionLifecycle.refreshNow();
  const scheduleSavedRevisionRefresh = (delayMs?: number): void => {
    savedRevisionLifecycle.scheduleRefresh(delayMs);
  };

  const documentCopyAdapter = createVscodeDocumentCopyAdapter(documentUri, {
    getUiLanguage,
    onSaved: (uri) => { void showSavedDocumentCopyFeedback(uri, getUiLanguage()); },
    onFailure: (message) => {
      void vscode.window.showErrorMessage(
        getUiLanguage() === 'zh-CN' ? '另存副本失败：' + message : 'Could not save copy: ' + message
      );
    }
  });
  const documentSaveLifecycle = createVscodeDocumentSaveLifecycleAdapter({
    document,
    postMessage: postToWebview,
    showFailure: (message) => { void vscode.window.showWarningMessage(message); }
  });
  const documentSaveAsAdapter = createVscodeDocumentSaveAsAdapter(document, {
    getUiLanguage,
    markdownEditorViewType: MARKDOWN_EDITOR_VIEW_TYPE,
    isTargetEditorActive: () => !disposed && panel.active,
    runPreparedSave: save => documentSaveLifecycle.runPreparedSave(save),
    stageViewState: (target, text, state) => params.saveAsViewStateHandoff?.stage(target.toString(), text, state) ?? (() => undefined),
    onFailure: message => { void vscode.window.showErrorMessage(message); }
  });
  let requestDiffBaselineRefresh = (_options: GitBaselineRefreshOptions): void => undefined;
  const diffBaselineSelection = createDiffBaselineSelection<GitBaselinePayload>({
    initialMode: getDiffBaselineMode(),
    readEnabled: () => getGitChangesGutterEnabled(context),
    canPublish: () => initDelivered,
    saved: {
      getPinned: () => savedRevisionTracker.getPinnedBaseline(),
      getPinnedUpdatedAt: () => savedRevisionTracker.getPinnedBaselineUpdatedAt(),
      pinLatest: async () => {
        const existing = savedRevisionTracker.getPinnedBaseline();
        if (existing) return existing;
        await refreshSavedRevisionNow();
        return savedRevisionLifecycle.getUnavailableReason()
          ? null
          : savedRevisionTracker.pinLatestSavedBaseline();
      },
      replacePinned: async () => {
        await refreshSavedRevisionNow();
        return savedRevisionLifecycle.getUnavailableReason()
          ? null
          : savedRevisionTracker.pinLatestSavedBaseline();
      },
      releasePinned: () => savedRevisionTracker.releasePinnedBaseline(),
      resolve: async (baselineMode) => {
        if (!savedRevisionTracker.getCurrentEditBaseline()) await refreshSavedRevisionNow();
        const reason = savedRevisionLifecycle.getUnavailableReason();
        if (reason) return { ok: false, reason };
        const snapshot = savedRevisionTracker.getDiffBaseline(baselineMode);
        return snapshot
          ? { ok: true, text: snapshot.text }
          : { ok: false, reason: 'no-baseline' };
      }
    },
    git: {
      resolve: async (forceReload) => {
        const payload = await gitDocumentState.resolveBaseline({ includeText: true, force: forceReload });
        gitDocumentState.noteBaselinePayload(payload);
        return payload;
      }
    },
    output: diffBaselineOutput,
    persistMode: async (baselineMode) => {
      await vscode.workspace
        .getConfiguration(EXTENSION_CONFIG_SECTION)
        .update(DIFF_BASELINE_MODE_SETTING_KEY, baselineMode, vscode.ConfigurationTarget.Global);
    },
    warnNoSavedRevision: () => {
      void vscode.window.showWarningMessage('No saved version is available to pin as the Changes baseline.');
    },
    requestRefresh: (options) => requestDiffBaselineRefresh(options)
  });
  notifySavedRevisionChanged = () => diffBaselineSelection.savedRevisionChanged();
  const retryDiffComparison = (): void => {
    diffBaselineSelection.requestRefresh({
      forcePost: true,
      forceReload: diffBaselineSelection.getState().mode === 'git-head'
    });
  };

  const readInitialSavedText = async (): Promise<string | null> => {
    let snapshot = savedRevisionTracker.getCurrentEditBaseline();
    if (snapshot === null) {
      const initial = await savedRevisionLifecycle.readInitial();
      if (initial === null) return null;
      savedRevisionTracker.initialize(initial.text);
      snapshot = savedRevisionTracker.getCurrentEditBaseline();
    }
    return snapshot === null ? null : normalizeDocumentText(snapshot.text);
  };

  // Let VS Code receive the Webview HTML before doing the large text
  // conversion. The live version, preferences and saved baseline are still
  // captured together at send time. Never retain a payload across pages.
  let preparedText: ReturnType<typeof prepareInitText>;
  if (openingRevision && openingRevision.text.length >= 1_048_576 && panel.active) {
    runBackground(new Promise<void>(resolve => setImmediate(resolve)).then(() => {
      if (disposed || !openingRevision || openingRevision.version !== document.version || !panel.active) return;
      preparedText = prepareInitText(normalizeDocumentText(openingRevision.text), text => {
        // V8 can copy wide strings directly. Limit any IPC growth to 25%
        // and never expose bytes from an unrelated pooled Node buffer.
        if (text.length < 4_194_304 || text.length * 2 > Buffer.byteLength(text) * 1.25) return;
        const data = Buffer.from(text, 'utf16le');
        return data.byteOffset === 0 && data.byteLength === data.buffer.byteLength ? data.buffer : undefined;
      });
    }), 'prepareInitText');
  }
  const sendInit = async (pageId: string): Promise<boolean> => {
    const savedText = await readInitialSavedText();
    // Finish asynchronous preparation before capturing the live text, version and mode.
    const previewPresetPreferences = await params.getPreviewPresetPreferences?.();
    // Encoding a large, non-repeating UTF-8 payload can hold the event loop
    // past the worker reply. Give it a bounded turn before capturing the live
    // revision. A busy worker must never hold init for its full render timeout.
    if (preparingPreview && !preparedPreview && openingRevision) {
      const pending = preparingPreview;
      await new Promise<void>(resolve => {
        const timer = setTimeout(resolve, 40);
        void pending.then(() => { clearTimeout(timer); resolve(); });
      });
    }
    preparingPreview = undefined;
    const diffBaselineState = diffBaselineSelection.getState();
    const editorFontSizePreference = getEditorFontSizePreference();
    // Preview compares render responses with CodeMirror's LF-normalized text.
    // Resource discovery already flattened the Host document. Release that
    // one-shot snapshot even when the version changed during initialization.
    const currentOpening = openingRevision?.version === document.version ? openingRevision : undefined;
    const payload = currentOpening ? preparedText : undefined;
    const initialText = payload?.text ?? normalizeDocumentText(currentOpening?.text ?? document.getText());
    preparedText = undefined;
    openingRevision = undefined;
    const savedRevision = savedText === null ? null : {
      version: savedText === initialText ? document.version : null, text: savedText
    };
    const initialMode = saveAsViewState?.mode ?? selectInitialEditorMode({
      text: initialText,
      persistedMode: persistedEditorMode,
      optimizationEnabled: getLargeDocumentOptimizationEnabled()
    });
    const restoreReadingPositionOnOpen = getRestoreReadingPositionOnOpen();
    const readingPositionRestore = restoreReadingPositionOnOpen
      && !viewNavigation.hasPendingExplicitNavigation()
      ? readingPosition.readInitial()
      : null;
    const message: InitMessage = {
      type: 'init',
      ...(initialText.length >= 262_144 && activePageRecovery?.pageId === pageId
        && activePageRecovery.receiver.seed(document.version, initialText) ? { initialDraftCheckpoint: true } : {}),
      ...(initialMode === 'preview' && preparedPreview && openingVersion === document.version && !readingPositionRestore
        ? { openingPreview: preparedPreview } : {}),
      pageId,
      previewPreset: readPreviewPreset(),
      customPreviewPresets: params.getCustomPreviewPresets?.() ?? [],
      previewPresetPreferences,
      previewPresetDiagnostics: params.getPreviewPresetDiagnostics?.() ?? [],
      disabledPreviewPresets: params.getDisabledPreviewPresets?.() ?? [],
      documentId: documentKey,
      imageIntrinsicSizes: params.imageDimensions?.snapshot() ?? [],
      text: initialText,
      version: document.version,
      savedRevision,
      diagnostics: diagnostics.read(markdownlint.enabled()),
      mode: initialMode,
      uiLanguage: getUiLanguage(),
      uiLanguagePreference: normalizeUiLanguagePreference(
        vscode.workspace.getConfiguration(EXTENSION_CONFIG_SECTION).get('language', 'auto')
      ),
      automaticUiLanguage: resolveUiLanguage('auto', vscode.env.language),
      sourceLineNumbers: getSourceLineNumbers(),
      scrollBeyondLastLine: params.getScrollBeyondLastLine?.(),
      editingPreferencesRevision: params.editingPreferences?.snapshot().revision ?? 0,
      editingPreferences: params.editingPreferences?.read() ?? { input: { ...defaultInputAssistance }, shortcuts: {} },
      previewAppearance: getPreviewAppearance(),
      previewFontFamily: getPreviewFontFamily(),
      previewCodeFontFamily: params.getPreviewCodeFontFamily?.() ?? '',
      previewSourceColoring: getPreviewSourceColoring(),
      previewShowComments: getPreviewShowComments(),
      liveStrongColoring: getLiveStrongColoring(),
      editorAppearance: getEditorAppearance(),
      uiColors: params.getUiColors?.() ?? { light: {}, dark: {} },
      editorFontSizeMode: editorFontSizePreference.mode,
      editorLineHeight: params.getEditorLineHeight?.() ?? DEFAULT_EDITOR_LINE_HEIGHT,
      editorFontSize: editorFontSizePreference.value,
      editorMouseWheelZoom: params.getEditorMouseWheelZoom?.() ?? true,
      gitChangesGutter: getGitChangesGutterEnabled(context),
      gitDiffLineHighlights: getGitDiffLineHighlightsEnabled(),
      gitDiffDetailsVisible: getGitDiffDetailsVisible(),
      diffBaselineMode: diffBaselineState.mode,
      fixedBaselinePinned: diffBaselineState.fixedPinned,
      fixedBaselineActive: diffBaselineState.fixedActive,
      fixedBaselineUpdatedAt: diffBaselineState.fixedUpdatedAt,
      contentMaxWidthEnabled: getContentMaxWidthEnabled(context),
      contentMaxWidth: getContentMaxWidth(),
      largeDocumentOptimizationEnabled: getLargeDocumentOptimizationEnabled(),
      tableStickyHeaderEnabled: getTableStickyHeaderEnabled(),
      latexDelimiters: getLatexDelimitersEnabled(documentUri),
      boldHeadingsEnabled: getBoldHeadingsEnabled(),
      criticMarkupEnabled: getCriticMarkupEnabled(),
      criticMarkupAuthor: getCriticMarkupAuthor(),
      criticMarkupDates: getCriticMarkupDates(),
      restoreReadingPositionOnOpen,
      readingPositionRestore,
      ...(saveAsViewState ? { saveAsViewState } : {}),
      findOptions: getFindOptions(),
      outlinePosition: getOutlinePosition(),
      outlineVisible: getOutlineVisible(context),
      outlineWidth: getOutlineWidth(context),
      vscodeTheme: getCurrentVscodeCodeTheme(),
    };
    if (disposed || activePageId !== pageId) return false;
    preparedPreview = undefined;
    const posted = await postToWebview(encodeInitMessage(message, payload));
    if (posted && activePageId === pageId) {
      markdownlint.ready();
      await postToWebview({ type: 'hostWindowFocusChanged', focused: vscode.window.state.focused } satisfies HostEditorEvent);
    }
    if (posted && activePageId === pageId && params.imageDimensions) {
      void params.imageDimensions.ready.then(() => {
        if (!disposed && activePageId === pageId) {
          return postToWebview({ type: 'imageIntrinsicSizes', documentId: documentKey, entries: params.imageDimensions!.snapshot() });
        }
      });
    }
    return posted;
  };

  const sendDiagnosticsChanged = async (): Promise<boolean> => {
    const message: DiagnosticsChangedEvent = {
      type: 'diagnosticsChanged',
      diagnostics: diagnostics.read(markdownlint.enabled())
    };
    return postToWebview(message);
  };

  const sendDocChanged = async (rejectedRequestId?: string): Promise<boolean> => {
    const message: DocumentChangedMessage = {
      type: 'docChanged',
      ...(rejectedRequestId ? { rejectedRequestId } : {}),
      text: document.getText(),
      version: document.version
    };
    return postToWebview(message);
  };

  let publishedIsDirty: boolean | undefined;
  const publishSaveState = (force = false): void => {
    if (!initDelivered) return;
    const isDirty = document.isDirty;
    if (!force && publishedIsDirty === isDirty) return;
    publishedIsDirty = isDirty;
    runBackground(postToWebview({ type: 'documentSaveStateChanged', isDirty }), 'documentSaveStateChanged');
  };

  const sendApplied = async (requestId: string, version: number): Promise<boolean> => {
    const message: AppliedMessage = {
      type: 'applied', requestId,
      version
    };
    return postToWebview(message);
  };

  const readCurrentDocumentRevision = (): DocumentRevisionDto => ({
    version: document.version,
    text: document.getText().replace(/\r\n/g, '\n')
  });

  const saveExactDocumentRevision = async (
    expected: DocumentRevisionDto
  ): Promise<DocumentRevisionResolution> => {
    if (!savedRevisionTracker.getCurrentEditBaseline()) {
      await refreshSavedRevisionNow();
    }
    const current = readCurrentDocumentRevision();
    if (current.version !== expected.version || current.text !== expected.text) {
      return {
        ok: false,
        error: { code: 'stale-revision', message: 'Document Revision changed before save' }
      };
    }
    const previousDisk = savedRevisionTracker.getCurrentEditBaseline();
    const readBack = await documentSaveLifecycle.runPreparedSave(
      () => savedRevisionLifecycle.saveAndReadBack(expected)
    );
    if (!readBack.ok && readBack.reason === 'save-rejected') {
      return { ok: false, error: { code: 'save-rejected', message: 'VS Code rejected the document save' } };
    }
    if (!readBack.ok && readBack.reason === 'read-failed') {
      return { ok: false, error: { code: 'save-read-failed', message: 'Saved document could not be read back' } };
    }
    if (!readBack.ok) {
      return { ok: false, error: { code: 'save-mismatch', message: 'Saved text differs from the requested Revision' } };
    }
    if (readBack.text !== null) {
      savedRevisionTracker.getCurrentEditBaseline()
        ? savedRevisionTracker.noteExplicitSave(readBack.text, previousDisk)
        : savedRevisionTracker.initialize(readBack.text);
    }
    retryDiffComparison();
    return { ok: true, value: { revision: expected } };
  };

  // A later ready may mean the previous post was lost during Webview startup.
  const ensureInitDelivered = (pageId = activePageId, retry = false): Promise<void> => {
    if (disposed || !webviewReady || pageId === null || activePageId !== pageId) return Promise.resolve();
    if (initDelivery) {
      return initDelivery.pageId === pageId
        ? initDelivery.promise
        : initDelivery.promise.then(() => ensureInitDelivered(pageId, retry));
    }
    if (initDelivered && !retry) return Promise.resolve();
    const delivery: { pageId: string; promise: Promise<void> } = { pageId, promise: Promise.resolve() };
    const work = (async () => {
      try {
        const posted = await sendInit(pageId);
        if (!posted || disposed || activePageId !== pageId) return;
        if (!initDelivered) {
          initDelivered = true;
          if (externalFileStatus !== 'current') {
            publishExternalFileStatus(externalFileStatus, true);
          }
          await viewNavigation.ready({ preserveInitialView: saveAsViewState !== null });
        }
        publishSaveState(true);
        sidebarOutline?.setReady(true);
      } finally {
        if (initDelivery === delivery) initDelivery = null;
      }
    })();
    delivery.promise = work;
    initDelivery = delivery;
    return work;
  };

  const activateWebviewPage = (pageId: string): Promise<void> => {
    const switchingPage = activePageId !== pageId;
    if (!switchingPage && activePageRecovery !== null) {
      return pageActivation?.pageId === pageId
        ? pageActivation.promise
        : ensureInitDelivered(pageId, true);
    }
    if (pageActivation?.pageId === pageId) return pageActivation.promise;
    if (switchingPage) {
      if (pendingSourceSelection) settleSourceSelection(pendingSourceSelection.requestId, null);
      if (activePageId !== null) {
        editorServices.close();
        exportSnapshotTransport.close('The editor was reloaded before export completed.');
        retiredPageIds.push(activePageId);
        if (retiredPageIds.length > 16) retiredPageIds.shift();
      }
      activePageRecovery = null;
      activePageId = pageId;
      activePageEpoch += 1;
      initDelivered = false;
    }
    const epoch = activePageEpoch;
    const activation: { pageId: string; promise: Promise<void> } = { pageId, promise: Promise.resolve() };
    const work = enqueue(async () => {
      // A replacement iframe may arrive while its predecessor's beforeunload
      // message is still in transport. Settle the prior candidate first; a
      // late predecessor message goes through its bounded retired copy path.
      await pendingDraftRecovery.settleForTermination();
      if (disposed || activePageId !== pageId || activePageEpoch !== epoch) return;
      if (pendingDraftRecovery.hasPending()) return;
      draftRecoveryReceiptVersion = 0;
      activeRecoveryOwnerReceiptVersion = 0;
      activePageRecovery = createPageRecoveryChannel(pageId);
      await ensureInitDelivered(pageId, true);
    });
    activation.promise = work.finally(() => {
      if (pageActivation === activation) pageActivation = null;
    });
    pageActivation = activation;
    return activation.promise;
  };

  const requestExportSnapshot = async (format: ExportFormat): Promise<ReadingSnapshot | null> => {
    await ensureInitDelivered();
    if (disposed) {
      throw new Error('The editor was closed before export completed.');
    }
    const result = await exportSnapshotTransport.request(format);
    if (result.ok === false) {
      if (result.error.code === 'cancelled') return null;
      throw new Error(result.error.message);
    }
    return result.value;
  };

  const gitBaselineRefresh = createGitBaselineRefreshCoordinator({
    timer: gitBaselineRefreshTimer,
    canRun: () => webviewReady,
    invalidateGitHead: () => gitDocumentState.invalidate(),
    prepare: async () => {
      await ensureInitDelivered();
      return initDelivered;
    },
    publish: async (options) => {
      await diffBaselineSelection.publish(options);
    }
  });
  requestDiffBaselineRefresh = (options) => gitBaselineRefresh.request(options);
  const refreshGitBaseline = (options: GitBaselineRefreshOptions = {}): void => {
    diffBaselineSelection.requestRefresh(options);
  };

  const exportSnapshotTransport = createExportSnapshotTransport(postToWebview);
  const readImageStorage = () => params.imageStorage
    ? params.imageStorage.read(params.documentUri.toString()) : readVscodeImageStorage(params.documentUri);
  const markdownlint = createMarkdownlintSession(documentUri, workspaceRoot, context, postToWebview,
    () => runBackground(sendDiagnosticsChanged(), 'markdownlint.diagnostics'));
  const editorServices = createEditorServiceSession(params.documentUri, params.scanDocument, async (text, signal, review) => {
    if (!params.readAttachments) throw new Error('Document scanner unavailable');
    return organizeDocumentAttachments({
      document: params.documentUri, language: getUiLanguage(), text, signal, review, readImageStorage,
      readReferences: params.readAttachments, imageRoots: () => resolveImageSearchRoots(params.documentUri)
    });
  }, postToWebview, markdownlint);
  const blockExportTransport = createBlockExportTransport(postToWebview);

  const postFocusEditor = async (): Promise<void> => {
    if (!webviewReady) {
      return;
    }
    await ensureInitDelivered();
    if (!initDelivered) {
      return;
    }
    const message: HostEditorEvent = { type: 'focusEditor' };
    await postToWebview(message);
  };

  const session: PanelSession = {
    panel,
    document,
    documentUri,
    gitDocumentState,
    ensureInitDelivered,
    requestExportSnapshot,
    ownsWebviewPage: pageId => activePageId === pageId,
    requestSourceSelection,
    withNativeSelectionHandoff,
    renderExportBlocks: blockExportTransport.request,
    refreshGitBaseline,
    getGitRepoRoot: () => gitDocumentState.getRepoRoot()
  };

  const refreshLocalLinks = (): void => {
    runBackground(postToWebview({ type: 'localLinkResourcesChanged' } satisfies HostEditorEvent), 'localLinks.refresh');
  };
  const localLinkWatcher = createVscodeLocalLinkWatcher(documentUri, refreshLocalLinks);

  const handleMessage = async (raw: WebviewToHostMessage): Promise<void> => {
    if (disposed) {
      return;
    }
    switch (raw.type) {
      case 'sourceSelectionResult':
        await latestDocumentApplyCompletion;
        settleSourceSelection(raw.requestId, raw.selection);
        return;
      case 'documentStatistics':
        documentStatistics?.update(raw.statistics);
        return;
      case 'sidebarOutline':
        sidebarOutline?.update(raw);
        return;
      case 'requestWebviewVisibility':
        await postToWebview({ type: 'webviewVisibilityResult', requestId: raw.requestId, visible: panel.visible });
        return;
      case 'extensionFeaturesRequest':
        // The extension feature owner handles this on the same validated channel.
        return;
      case 'previewPresetRequest':
        await postToWebview(params.performPreviewPresetAction ? await params.performPreviewPresetAction(raw) : {
          type: 'previewPresetResult', requestId: raw.requestId,
          result: { ok: false, error: { code: 'operation-failed', message: 'Preview preset owner is unavailable' } }
        });
        return;
      case 'managePreviewPresets':
        await params.managePreviewPresets?.();
        return;
      case 'openFileTree':
      case 'resetWindowZoom':
        if (panel.active) {
          await vscode.commands.executeCommand(raw.type === 'openFileTree' ? 'workbench.view.explorer' : 'workbench.action.zoomReset');
        }
        return;
      case 'imageLocation':
        await postToWebview(params.imageStorage ? await params.imageStorage.handle(raw, documentUri.toString()) : {
          type: 'imageLocationResult', requestId: raw.requestId,
          result: { ok: false, error: { code: 'operation-failed', message: 'Image storage owner is unavailable' } }
        });
        return;
      case 'editorService': {
        let roots: Promise<string[]> | undefined;
        const result = await editorServices.handle(raw, async target => {
          roots ??= resolveImageSearchRoots(params.documentUri);
          return !!await resolveLocalImageTargetUri(target, params.documentUri, await roots);
        });
        if (result) await postToWebview(result);
        return;
      }
      case 'updateEditingPreferences': {
        const response = params.editingPreferences ? await params.editingPreferences.update(raw) : {
          type: 'updatedEditingPreferences' as const, requestId: raw.requestId, revision: 0,
          result: { ok: false as const, error: { code: 'operation-failed' as const, message: 'Editing preferences owner is unavailable' } }
        };
        await postToWebview(response);
        return;
      }
      case 'updateUiColors': {
        try {
          if (!params.setUiColors) throw new Error('Appearance settings owner is unavailable.');
          const saved = await params.setUiColors(raw.colors);
          // Read at delivery: another panel may have updated configuration during the save.
          const colors = params.getUiColors?.() ?? saved;
          await postToWebview({ type: 'uiColorsChanged', colors });
          await postToWebview({ type: 'uiColorsResult', requestId: raw.requestId, result: { ok: true, value: colors } });
        } catch (error) {
          await postToWebview({ type: 'uiColorsResult', requestId: raw.requestId, result: { ok: false, error: { code: 'operation-failed', message: error instanceof Error ? error.message : String(error) } } });
        }
        return;
      }
      case 'ready':
        if (retiredPageIds.includes(raw.pageId)) return;
        sidebarOutline?.setReady(false);
        webviewReady = true;
        await activateWebviewPage(raw.pageId);
        refreshGitBaseline({ forcePost: true, delayMs: GIT_BASELINE_STARTUP_DELAY_MS });
        return;
      case 'setMode':
        if (!isEditorMode(raw.mode)) {
          return;
        }
        await context.globalState.update(EDITOR_MODE_STATE_KEY, raw.mode);
        return;
      case 'setGitChangesGutter': {
        const visible = raw.visible ?? raw.enabled;
        if (typeof visible !== 'boolean') {
          return;
        }
        await enqueue(async () => {
          await vscode.workspace
            .getConfiguration(EXTENSION_CONFIG_SECTION)
            .update(GIT_CHANGES_GUTTER_SETTING_KEY, visible, vscode.ConfigurationTarget.Global);
          requestDiffBaselineRefresh({ forcePost: true, delayMs: 0 });
        });
        return;
      }
      case 'setGitDiffDetailsVisible':
        await vscode.workspace
          .getConfiguration(EXTENSION_CONFIG_SECTION)
          .update(GIT_DIFF_DETAILS_VISIBLE_SETTING_KEY, raw.visible, vscode.ConfigurationTarget.Global);
        return;
      case 'setDiffBaselineMode':
        await enqueue(() => diffBaselineSelection.setMode(raw.mode));
        return;
      case 'setFixedBaseline':
        await enqueue(async () => {
          await diffBaselineSelection.setFixed(raw.enabled);
        });
        return;
      case 'updateFixedBaseline':
        await enqueue(async () => {
          await diffBaselineSelection.updateFixed();
        });
        return;
      case 'releaseFixedBaseline':
        await enqueue(async () => {
          await diffBaselineSelection.releaseFixed();
        });
        return;
      case 'setOutlineVisible':
        await setOutlineVisible(raw.visible);
        return;
      case 'setOutlinePosition':
        await vscode.workspace
          .getConfiguration(EXTENSION_CONFIG_SECTION)
          .update('outline.position', raw.position === 'left' ? 'left' : 'right', vscode.ConfigurationTarget.Global);
        return;
      case 'setOutlineWidth':
        if (Number.isFinite(raw.width)) {
          await context.globalState.update(OUTLINE_WIDTH_KEY, normalizeOutlineWidth(raw.width));
        }
        return;
      case 'setContentMaxWidth': {
        const generation = ++contentWidthSaveGeneration;
        const save = async () => {
          try {
            const configuration = vscode.workspace.getConfiguration(EXTENSION_CONFIG_SECTION);
            if (raw.width !== undefined) await configuration.update(CONTENT_MAX_WIDTH_VALUE_SETTING_KEY, raw.width, vscode.ConfigurationTarget.Global);
            await configuration.update(CONTENT_MAX_WIDTH_SETTING_KEY, raw.enabled, vscode.ConfigurationTarget.Global);
          } catch (error) {
            if (generation !== contentWidthSaveGeneration || disposed) return;
            await postToWebview({ type: 'contentMaxWidthChanged', enabled: getContentMaxWidthEnabled(context), width: getContentMaxWidth() });
            void vscode.window.showErrorMessage((getUiLanguage() === 'zh-CN' ? '内容宽度保存失败：' : 'Unable to save content width: ') + (error instanceof Error ? error.message : String(error)));
          }
        };
        contentWidthSaveQueue = contentWidthSaveQueue.then(save, save);
        await contentWidthSaveQueue;
        return;
      }
      case 'setLargeDocumentOptimization':
        await vscode.workspace
          .getConfiguration(EXTENSION_CONFIG_SECTION)
          .update(LARGE_DOCUMENT_OPTIMIZATION_SETTING_KEY, raw.enabled === true, vscode.ConfigurationTarget.Global);
        return;
      case 'setLatexDelimiters': {
        const configuration = vscode.workspace.getConfiguration(EXTENSION_CONFIG_SECTION, documentUri);
        const inspected = configuration.inspect(LATEX_DELIMITERS_SETTING_KEY);
        const target = inspected?.workspaceFolderValue !== undefined ? vscode.ConfigurationTarget.WorkspaceFolder
          : vscode.workspace.workspaceFolders?.length ? vscode.ConfigurationTarget.Workspace : vscode.ConfigurationTarget.Global;
        try { await configuration.update(LATEX_DELIMITERS_SETTING_KEY, raw.enabled, target); }
        finally { void panel.webview.postMessage({ type: 'latexDelimitersChanged', enabled: getLatexDelimitersEnabled(documentUri) }); }
        return;
      }
      case 'setTableStickyHeader':
        await vscode.workspace
          .getConfiguration(EXTENSION_CONFIG_SECTION)
          .update(TABLE_STICKY_HEADER_SETTING_KEY, raw.enabled === true, vscode.ConfigurationTarget.Global);
        return;
      case 'setBoldHeadings':
        await vscode.workspace
          .getConfiguration(EXTENSION_CONFIG_SECTION)
          .update(BOLD_HEADINGS_SETTING_KEY, raw.enabled === true, vscode.ConfigurationTarget.Global);
        return;
      case 'setCriticMarkup':
        await vscode.workspace
          .getConfiguration(EXTENSION_CONFIG_SECTION)
          .update(CRITIC_MARKUP_SETTING_KEY, raw.enabled === true, vscode.ConfigurationTarget.Global);
        return;
      case 'setRestoreReadingPositionOnOpen':
        await vscode.workspace
          .getConfiguration(EXTENSION_CONFIG_SECTION)
          .update(RESTORE_READING_POSITION_SETTING_KEY, raw.enabled === true, vscode.ConfigurationTarget.Global);
        return;
      case 'readingPositionChanged':
        await readingPosition.remember(raw.position);
        return;
      case 'setFindOptions': {
        const wholeWord = raw.findOptions?.wholeWord ?? raw.wholeWord;
        const caseSensitive = raw.findOptions?.caseSensitive ?? raw.caseSensitive;
        await setFindOptions({
          wholeWord: wholeWord === true,
          caseSensitive: caseSensitive === true
        });
        return;
      }
      case 'exportDocument':
        await onExportDocument(session, {
          format: raw.format,
          includeTableOfContents: raw.includeTableOfContents
        });
        return;
      case 'setPreviewAppearance':
        await setPreviewAppearance(raw.appearance);
        return;
      case 'getPreviewFonts': {
        try {
          const fonts = await params.getPreviewFonts?.(raw.refresh);
          if (!fonts) throw new Error('Unavailable');
          await postToWebview({ type: 'previewFontsResult', requestId: raw.requestId, result: { ok: true, value: fonts } });
        } catch {
          await postToWebview({ type: 'previewFontsResult', requestId: raw.requestId, result: { ok: false, error: { code: 'operation-failed', message: 'System font list unavailable' } } });
        }
        return;
      }
      case 'setPreviewCodeFontFamily':
        await params.setPreviewCodeFontFamily?.(raw.fontFamily);
        return;
      case 'setPreviewFontFamily':
        await setPreviewFontFamily(raw.fontFamily);
        return;
      case 'setPreviewPreset':
        if ((!raw.preset.startsWith('user:') || params.getCustomPreviewPresets?.().some(preset => preset.id === raw.preset))
          && !params.getDisabledPreviewPresets?.().includes(raw.preset)) {
          await context.globalState.update(PREVIEW_PRESET_STATE_KEY, raw.preset);
        }
        return;
      case 'setPreviewPresetPreference':
        await params.setPreviewPresetPreference?.(raw.preset, raw.preference, raw.initialPreference, raw.onlyIfMissing);
        return;
      case 'setPreviewSourceColoring':
        await setPreviewSourceColoring(raw.enabled);
        return;
      case 'setPreviewShowComments':
        await setPreviewShowComments(raw.enabled);
        return;
      case 'setLiveStrongColoring':
        await setLiveStrongColoring(raw.enabled);
        return;
      case 'setEditorAppearance':
        await setEditorAppearance(raw.appearance);
        return;
      case 'setEditorLineHeight':
        try {
          await params.setEditorLineHeight?.(raw.value);
        } catch (error) {
          await postToWebview({ type: 'editorLineHeightChanged', value: params.getEditorLineHeight?.() ?? DEFAULT_EDITOR_LINE_HEIGHT });
          void vscode.window.showErrorMessage((getUiLanguage() === 'zh-CN' ? '行间距保存失败：' : 'Unable to save line spacing: ') + (error instanceof Error ? error.message : String(error)));
        }
        return;
      case 'setEditorFontSize':
        try {
          await setEditorFontSizePreference({ mode: raw.mode, value: raw.value });
        } catch (error) {
          void vscode.window.showErrorMessage((getUiLanguage() === 'zh-CN' ? '字号保存失败：' : 'Unable to save font size: ') + (error instanceof Error ? error.message : String(error)));
        }
        return;
      case 'setEditorMouseWheelZoom':
        try {
          await params.setEditorMouseWheelZoom?.(raw.enabled);
        } catch (error) {
          await postToWebview({ type: 'editorMouseWheelZoomChanged', enabled: params.getEditorMouseWheelZoom?.() ?? true });
          void vscode.window.showErrorMessage((getUiLanguage() === 'zh-CN' ? '滚轮字号设置保存失败：' : 'Unable to save mouse wheel zoom: ') + (error instanceof Error ? error.message : String(error)));
        }
        return;
      case 'setUiLanguagePreference':
        await vscode.workspace
          .getConfiguration(EXTENSION_CONFIG_SECTION)
          .update('language', raw.language, vscode.ConfigurationTarget.Global);
        return;
      case 'setSourceLineNumbers':
        await vscode.workspace
          .getConfiguration('editor', documentUri)
          .update('lineNumbers', raw.mode, vscode.ConfigurationTarget.Global);
        return;
      case 'openLink': {
        if (!await viewNavigation.revealDocumentLink(raw.href)) await openLink(raw.href, documentUri);
        refreshLocalLinks();
        return;
      }
      case 'saveDiagramSvg': {
        const zh = getUiLanguage() === 'zh-CN';
        const uri = await vscode.window.showSaveDialog({
          defaultUri: vscode.Uri.joinPath(documentUri, '..', 'diagram.svg'),
          filters: { SVG: ['svg'] },
          saveLabel: zh ? '导出 SVG' : 'Export SVG'
        });
        if (!uri) return;
        try {
          if (!/\.svg$/i.test(uri.path)) throw new Error(zh ? '请选择 .svg 文件' : 'Choose an .svg file');
          await vscode.workspace.fs.writeFile(uri, Buffer.from(raw.artifact.data, 'utf8'));
        } catch (error) {
          void vscode.window.showErrorMessage((zh ? '导出 SVG 失败 ' : 'Could not export SVG ') + String(error));
        }
        return;
      }
      case 'openImageExternally':
        await openImageExternally(raw.url, documentUri);
        return;
      case 'resolveHtmlStyles': {
        try {
          const css = await resolveDocumentHtmlStyles(raw.css, documentUri);
          await postToWebview({ type: 'resolvedHtmlStyles', requestId: raw.requestId, result: { ok: true, value: { css } } });
        } catch (error) {
          await postToWebview({ type: 'resolvedHtmlStyles', requestId: raw.requestId, result: { ok: false,
            error: { code: 'operation-failed', message: error instanceof Error ? error.message : 'Failed to resolve document styles' } } });
        }
        return;
      }
      case 'resolveImageSrc': {
        let response: ResolvedImageSrcResponse;
        try {
          response = {
            type: 'resolvedImageSrc',
            requestId: raw.requestId,
            result: {
              ok: true,
              value: {
                resolvedUrl: await resolveWebviewImageSrc(raw.url, documentUri, panel.webview, {
                  delivery: raw.delivery
                })
              }
            }
          };
        } catch (error) {
          response = {
            type: 'resolvedImageSrc',
            requestId: raw.requestId,
            result: {
              ok: false,
              error: {
                code: 'operation-failed',
                message: error instanceof Error ? error.message : 'Failed to resolve image source'
              }
            }
          };
        }
        await postToWebview(response);
        return;
      }
      case 'resolveWikiLinks': {
        let response: ResolvedWikiLinksResponse;
        try {
          response = {
            type: 'resolvedWikiLinks',
            requestId: raw.requestId,
            result: { ok: true, value: { results: await resolveWikiLinkTargets(raw.targets, documentUri) } }
          };
        } catch (error) {
          response = {
            type: 'resolvedWikiLinks',
            requestId: raw.requestId,
            result: {
              ok: false,
              error: { code: 'operation-failed', message: error instanceof Error ? error.message : 'Failed to resolve Wiki Links' }
            }
          };
        }
        await postToWebview(response);
        return;
      }
      case 'resolveLocalLinks': {
        let response: ResolvedLocalLinksResponse;
        try {
          await localLinkWatcher.update(raw.targets);
          response = {
            type: 'resolvedLocalLinks',
            requestId: raw.requestId,
            result: { ok: true, value: { results: await resolveLocalLinkTargets(raw.targets, documentUri) } }
          };
        } catch (error) {
          response = {
            type: 'resolvedLocalLinks',
            requestId: raw.requestId,
            result: {
              ok: false,
              error: { code: 'operation-failed', message: error instanceof Error ? error.message : 'Failed to resolve local links' }
            }
          };
        }
        await postToWebview(response);
        return;
      }
      case 'blockExportResult':
        blockExportTransport.accept(raw);
        return;
      case 'exportSnapshotReview':
      case 'exportSnapshotResult':
        exportSnapshotTransport.accept(raw);
        return;
      case 'requestDocumentContent': {
        try {
          if (!params.renderDocumentContent) throw new Error('Document content renderer unavailable');
          const value = await params.renderDocumentContent(raw.text);
          await postToWebview({ type: 'documentContentResult', requestId: raw.requestId, result: { ok: true, value } });
        } catch (error) {
          await postToWebview({ type: 'documentContentResult', requestId: raw.requestId,
            result: { ok: false, error: { code: 'operation-failed', message: error instanceof Error ? error.message : 'Content rendering failed' } } });
        }
        return;
      }
      case 'requestPreviewRender': {
        if (raw.revision && (raw.revision.documentId !== documentKey || raw.revision.version !== document.version)) {
          await postToWebview({ type: 'previewRenderResult', requestId: raw.requestId,
            result: { ok: false, error: { code: 'stale-revision', message: 'Preview document revision is unavailable' } } } satisfies PreviewRenderResponse);
          return;
        }
        let response: PreviewRenderResponse<PreviewRenderPayload>;
        try {
          const rendered = await renderPreview({
            markdownText: raw.text ?? normalizeDocumentText(document.getText()),
            sourceDocumentPath: documentUri.fsPath,
            uiLanguage: raw.uiLanguage,
            styleEnvironment: raw.environment,
            latexDelimiters: raw.latexDelimiters,
            preset: raw.preset,
            presetRevision: raw.presetRevision,
            contentWidth: raw.contentWidth,
            layout: raw.layout,
            ...(raw.window ? { window: { documentId: raw.requestId, anchorLine: raw.window.anchorLine } } : {})
          });
          if (params.previewHint && raw.preset === 'default' && raw.layout === 'full') {
            params.previewHint.options = {
              environment: raw.environment, uiLanguage: raw.uiLanguage, latexDelimiters: raw.latexDelimiters,
              preset: raw.preset, contentWidth: raw.contentWidth, layout: raw.layout
            };
          }
          response = {
            type: 'previewRenderResult',
            requestId: raw.requestId,
            result: { ok: true, value: rendered }
          };
        } catch (error) {
          response = {
            type: 'previewRenderResult',
            requestId: raw.requestId,
            result: {
              ok: false,
              error: {
                code: 'operation-failed',
                message: error instanceof Error ? error.message : 'Failed to render Preview'
              }
            }
          };
        }
        await postToWebview(response);
        return;
      }
      case 'requestPreviewDocument': {
        let response: PreviewDocumentResponse;
        try {
          if (!params.operatePreviewDocument) throw new Error('Preview document transport is unavailable');
          const value = await params.operatePreviewDocument(raw.documentId, raw.operation);
          response = { type: 'previewDocumentResult', requestId: raw.requestId, documentId: raw.documentId,
            result: { ok: true, value } };
        } catch (error) {
          response = { type: 'previewDocumentResult', requestId: raw.requestId, documentId: raw.documentId,
            result: { ok: false, error: { code: 'operation-failed',
              message: error instanceof Error ? error.message : 'Preview document operation failed' } } };
        }
        await postToWebview(response);
        return;
      }
      case 'applyChanges':
        // Admission is synchronous. A later ready message changes activePageId
        // immediately, but its Init is queued behind edits we already accepted.
        if (!activePageId || !raw.requestId.startsWith(activePageId + ':')) return;
        agentReviewHandoff.noteRecentMEOOwnedFileChangeForUri(document.uri);
        const applyCompletion = enqueue(async () => {
          let version: number | null;
          try {
            version = await applyDocumentChanges(document, raw, documentEditEcho);
          } catch (error) {
            console.error('Workspace edit failed', error);
            version = null;
          }
          if (version === null) await sendDocChanged(raw.requestId);
          else await sendApplied(raw.requestId, version);
        });
        latestDocumentApplyCompletion = applyCompletion.then(() => undefined, () => undefined);
        await applyCompletion;
        return;
      case 'draftChanged':
      case 'draftPatched':
        if (raw.pageId === activePageId && activePageRecovery !== null) {
          draftRecoveryReceiptVersion = activePageRecovery.receiver.accept(raw);
        } else if (raw.type === 'draftChanged' && raw.text !== null) {
          preserveOrphanedTerminalRecovery(raw);
        }
        return;
      case 'documentReloadPresentationCompleted': {
        const pendingReload = pendingDiskReloadPresentations.get(raw.reloadId);
        if (!pendingReload) return;
        pendingDiskReloadPresentations.delete(raw.reloadId);
        if (raw.presented && pendingReload.pageId === activePageId) {
          savedRevisionTracker.acceptDiskReload(pendingReload.text);
          retryDiffComparison();
        }
        if (raw.presented
          && pendingReload.pageId === activePageId
          && raw.receiptVersion === draftRecoveryReceiptVersion
          && pendingReload.receiptVersion === raw.receiptVersion
          && pendingReload.ownerReceiptVersion === activeRecoveryOwnerReceiptVersion) {
          // Application records this actual presentation acknowledgement in the
          // same settlement owner used by active and retired recovery receipts.
          pendingDraftRecovery.discardIfCurrent(pendingReload.ownerReceiptVersion);
        }
        return;
      }
      case 'saveDocumentRevision':
      case 'requestDocumentRevision':
        await enqueue(async () => {
          const response = await respondToDocumentSessionRequest(raw, {
            readRevision: readCurrentDocumentRevision,
            saveRevision: saveExactDocumentRevision
          });
          await postToWebview(response);
        });
        return;
      case 'flushDocumentEditsResult':
        await latestDocumentApplyCompletion;
        documentSaveLifecycle.accept(raw);
        return;
      case 'reloadDocumentFromDisk':
        if (activePageId === null) return;
        {
          const requestedPageId = activePageId;
        await enqueue(async () => {
          try {
            const revision = await documentReload.reloadFromDisk();
            await refreshSavedRevisionNow();
            const reloadId = nextDiskReloadId;
            nextDiskReloadId += 1;
            pendingDiskReloadPresentations.set(reloadId, {
              pageId: requestedPageId,
              receiptVersion: draftRecoveryReceiptVersion,
              ownerReceiptVersion: activeRecoveryOwnerReceiptVersion,
              text: revision.text
            });
            const message: DocumentReloadedFromDiskMessage = {
              type: 'documentReloadedFromDisk',
              reloadId,
              text: revision.text,
              version: revision.version,
              topLine: raw.topLine,
              topLineOffset: raw.topLineOffset ?? 0
            };
            await postToWebview(message);
          } catch (error) {
            const message: DocumentReloadFromDiskFailedMessage = {
              type: 'documentReloadFromDiskFailed',
              message: error instanceof Error ? error.message : 'Could not reload the document from disk'
            };
            await postToWebview(message);
          }
        });
        return;
        }
      case 'saveDocumentCopy': {
        const response = await documentCopyAdapter.handle(raw);
        await postToWebview(response);
        return;
      }
      case 'saveDocumentAs': {
        const response = await documentSaveAsAdapter.handle(raw);
        await postToWebview(response);
        return;
      }
      case 'saveImageFromClipboard': {
        const response = await handleSaveImageFromClipboard(raw, readImageStorage);
        await postToWebview(response);
        return;
      }
    }
  };

  const messageSubscription = panel.webview.onDidReceiveMessage((raw: unknown) => {
    const message = decodeWebviewToHostMessage(raw);
    if (!message) {
      return;
    }
    runBackground(
      handleMessage(message),
      'handleMessage'
    );
  });

  const documentChangeSubscription = vscode.workspace.onDidChangeTextDocument((event) => {
    if (event.document.uri.toString() !== documentKey) {
      return;
    }

    publishSaveState();

    if (!event.document.isDirty) {
      publishExternalFileStatus('current');
    }

    // Save/dirty-state transitions can emit document events without text edits.
    if (event.contentChanges.length === 0) {
      return;
    }
    if (documentEditEcho.accept(event.document.version, event.contentChanges)) return;

    runBackground(enqueue(async () => {
      await sendDocChanged();
    }), 'sendDocChanged');
  });

  const documentSaveSubscription = vscode.workspace.onDidSaveTextDocument((savedDocument) => {
    if (/\.css$/i.test(savedDocument.uri.path ?? '')) runBackground(postToWebview({ type: 'htmlStylesChanged' }), 'htmlStylesChanged');
    if (savedDocument.uri.toString() !== documentKey) {
      return;
    }
    markdownlint.saved();
    publishSaveState();
    publishExternalFileStatus('current');
    runBackground(enqueue(async () => {
      await sendDocChanged();
    }), 'sendDocChanged.save');
    refreshGitBaseline({ forceReload: true, delayMs: GIT_BASELINE_REFRESH_DELAY_MS });
    scheduleSavedRevisionRefresh(0);
  });

  const savedFileWatcher = documentUri.scheme === 'file'
    ? vscode.workspace.createFileSystemWatcher(new vscode.RelativePattern(
        path.dirname(documentUri.fsPath),
        path.basename(documentUri.fsPath)
      ))
    : null;
  const savedFileChangeSubscription = savedFileWatcher?.onDidChange(() => {
    scheduleSavedRevisionRefresh();
  });
  const savedFileCreateSubscription = savedFileWatcher?.onDidCreate(() => {
    scheduleSavedRevisionRefresh();
  });
  const savedFileDeleteSubscription = savedFileWatcher?.onDidDelete(() => {
    if (document.isDirty && externalFileStatus !== 'deleted-while-dirty') {
      publishExternalFileStatus('deleted-while-dirty');
    }
    runBackground(savedRevisionLifecycle.markUnavailable('error'), 'markSavedRevisionUnavailable');
  });

  const diagnosticsSubscription = vscode.languages.onDidChangeDiagnostics((event) => {
    if (!event.uris.some((uri) => uri.toString() === documentKey)) {
      return;
    }
    runBackground(sendDiagnosticsChanged(), 'sendDiagnosticsChanged');
  });

  const textEditorSelectionSubscription = vscode.window.onDidChangeTextEditorSelection((event) => {
    if (nativeSelectionHandoff) return;
    runBackground(viewNavigation.revealSelectionForEditor(event.textEditor), 'viewNavigation.selection');
  });

  const activeTextEditorSubscription = vscode.window.onDidChangeActiveTextEditor((textEditor) => {
    if (nativeSelectionHandoff) return;
    runBackground(viewNavigation.revealSelectionForEditor(textEditor), 'viewNavigation.activeEditor');
  });

  const visibleTextEditorsSubscription = vscode.window.onDidChangeVisibleTextEditors(() => {
    if (nativeSelectionHandoff) return;
    runBackground(viewNavigation.revealCurrentEditorSelection(), 'viewNavigation.visibleEditors');
  });

  const viewStateSubscription = panel.onDidChangeViewState((event) => {
    runBackground(postToWebview({ type: 'webviewVisibilityChanged', visible: event.webviewPanel.visible }), 'webview.visibility');
    if (event.webviewPanel.active) {
      refreshLocalLinks();
      onPanelActivated(event.webviewPanel);
      refreshGitBaseline({ forcePost: true, delayMs: GIT_BASELINE_REFRESH_DELAY_MS });
      runBackground(enqueue(async () => {
        await sendDocChanged();
      }), 'sendDocChanged.viewState');
      runBackground(viewNavigation.flush(), 'viewNavigation.flush');
      if (!nativeSelectionHandoff) {
        runBackground(viewNavigation.revealCurrentEditorSelection(), 'viewNavigation.viewState');
        runBackground(postFocusEditor(), 'postFocusEditor');
      }
    }
    onPanelViewStateChanged();
  });

  let windowWasFocused = vscode.window.state.focused;
  const windowStateSubscription = vscode.window.onDidChangeWindowState(({ focused }) => {
    const changed = focused !== windowWasFocused;
    const returnedToWindow = focused && !windowWasFocused;
    windowWasFocused = focused;
    if (changed && webviewReady && initDelivered) {
      runBackground(postToWebview({ type: 'hostWindowFocusChanged', focused } satisfies HostEditorEvent), 'hostWindowFocusChanged');
    }
    // WindowState can change for user activity while focus stays in a menu.
    if (returnedToWindow && panel.active) {
      refreshLocalLinks();
      runBackground(postFocusEditor(), 'postFocusEditor.windowState');
    }
  });

  const disposeSubscription = panel.onDidDispose(() => {
    dispose();
  });

  refreshGitBaseline({ forcePost: true, delayMs: GIT_BASELINE_STARTUP_DELAY_MS });
  scheduleSavedRevisionRefresh(0);
  runBackground(viewNavigation.revealCurrentEditorSelection(), 'viewNavigation.startup');

  const wikiResourcesSubscription = onDidChangeWikiResources((candidatesOnly) => {
    if (disposed) return;
    if (candidatesOnly || !collectWikiReferences(document.getText()).length) {
      void panel.webview.postMessage({ type: 'wikiCandidatesChanged' } satisfies HostEditorEvent);
      return;
    }
    void panel.webview.postMessage({ type: 'wikiResourcesChanged' } satisfies HostEditorEvent);
  });

  const dispose = (): void => {
    if (disposed) {
      return;
    }
    disposed = true;
    markdownlint.dispose();
    preparedText = undefined;
    openingRevision = undefined;
    editorServices.close();
    if (pendingSourceSelection) settleSourceSelection(pendingSourceSelection.requestId, null);
    documentStatistics?.dispose();
    sidebarOutline?.dispose();
    params.imageDimensions?.dispose();
    localLinkWatcher.dispose();
    wikiResourcesSubscription.dispose();
    viewNavigation.dispose();
    diffBaselineSelection.dispose();
    gitBaselineRefresh.dispose();
    savedRevisionLifecycle.dispose();
    documentSaveLifecycle.dispose();
    documentCopyAdapter.dispose();
    documentSaveAsAdapter.dispose();

    runBackground(enqueue(async () => {
      try {
        // Best-effort recovery for edits that never made it through the debounce/apply round-trip.
        await pendingDraftRecovery.settleForTermination();
      } catch {
        // Ignore dispose-time recovery failures to avoid surfacing noisy teardown errors.
      }
    }), 'disposeDraftRecovery');

    exportSnapshotTransport.close('The editor was closed before export completed.');
    blockExportTransport.close();
    messageSubscription.dispose();
    documentChangeSubscription.dispose();
    documentSaveSubscription.dispose();
    savedFileChangeSubscription?.dispose();
    savedFileCreateSubscription?.dispose();
    savedFileDeleteSubscription?.dispose();
    savedFileWatcher?.dispose();
    diagnosticsSubscription.dispose();
    textEditorSelectionSubscription.dispose();
    activeTextEditorSubscription.dispose();
    visibleTextEditorsSubscription.dispose();
    viewStateSubscription.dispose();
    windowStateSubscription.dispose();
    disposeSubscription.dispose();
    onPanelDisposed(panel);
  };

  const openingText = openingRevision?.text ?? '';
  const optimization = !saveAsViewState && getLargeDocumentOptimizationEnabled();
  const hints = openingMermaidHints(openingText, saveAsViewState?.mode ?? persistedEditorMode, optimization);
  return {
    session,
    preloadMermaid: hints.preloadMermaid,
    prepareOpeningFlowchart: !saveAsViewState && hints.prepareOpeningFlowchart,
    prepareOpeningMath: !saveAsViewState && shouldPrepareOpeningMath(openingText, persistedEditorMode, optimization),
    handleMessage,
    dispose
  };
}

async function applyDocumentChanges(
  document: vscode.TextDocument,
  message: ApplyChangesMessage,
  echoFilter: ReturnType<typeof createDocumentEditEchoFilter>
): Promise<number | null> {
  if (message.baseVersion !== document.version) return null;

  const edit = new vscode.WorkspaceEdit();
  const sortedChanges = [...message.changes].sort((a, b) => b.from - a.from);
  const mapOffset = createDocumentOffsetMapper(document.getText());
  const expectedChanges: Array<{ rangeOffset: number; rangeLength: number; text: string }> = [];

  for (const change of sortedChanges) {
    // Webview offsets are LF-normalized; remap to real document offsets before applying edits.
    const mappedFrom = mapOffset(change.from);
    const mappedTo = mapOffset(change.to);
    const startOffset = Math.min(mappedFrom, mappedTo);
    const endOffset = Math.max(mappedFrom, mappedTo);
    const range = new vscode.Range(
      document.positionAt(startOffset),
      document.positionAt(endOffset)
    );
    edit.replace(document.uri, range, change.insert);
    expectedChanges.push({ rangeOffset: startOffset, rangeLength: endOffset - startOffset, text: change.insert });
  }

  const receipt = echoFilter.expect(document.version, expectedChanges);
  let acceptedVersion: number | null = null;
  let applied: boolean;
  try {
    applied = await vscode.workspace.applyEdit(edit);
  } finally {
    acceptedVersion = receipt.close();
  }

  const version = acceptedVersion ?? document.version;
  return applied && version > message.baseVersion ? version : null;
}

async function handleSaveImageFromClipboard(
  message: SaveImageFromClipboardRequest,
  readImageStorage: () => ReturnType<typeof readVscodeImageStorage>
): Promise<SavedImagePathResponse> {
  try {
    const storage = readImageStorage();
    if (!storage.documentFsPath) throw new Error('Save the document as a local Markdown file before pasting images.');
    const base64Data = message.imageData.replace(/^data:image\/[^;]+;base64,/, '');
    const imageBuffer = Buffer.from(base64Data, 'base64');

    const saved = await saveClipboardImageFile({
      ...storage,
      documentFsPath: storage.documentFsPath,
      extension: message.extension,
      contents: imageBuffer
    });

    return {
      type: 'savedImagePath',
      requestId: message.requestId,
      result: {
        ok: true,
        value: { path: saved.relativePath, fileName: saved.fileName }
      }
    };
  } catch (error) {
    const errorMessage = error instanceof Error ? error.message : 'Failed to save image';
    return {
      type: 'savedImagePath',
      requestId: message.requestId,
      result: {
        ok: false,
        error: { code: 'operation-failed', message: errorMessage }
      }
    };
  }
}
