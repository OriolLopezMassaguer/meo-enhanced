import { decodeDiagnosticsChangedEvent, type SerializedDiagnostic } from './diagnostics';
import { DEFAULT_EDITOR_CONTENT_WIDTH, isEditorContentWidth } from '../foundation/editorContentWidth';
import { decodeImageIntrinsicSizes } from './imageDimensions';
import type { ImageIntrinsicSize } from '../foundation/imageDimensions';
import {
  decodeCodeTheme,
  type CodeThemeDto
} from './hostConfigurationEvents';
import { normalizePreviewFontFamily } from './editorStyleEnvironment';
import { decodeOpeningText, maxRepeatedLength, repeatedTextRun, type OpeningTextBytes } from '../foundation/repeatedText';
import {
  isUiLanguage,
  isUiLanguagePreference,
  type UiLanguage,
  type UiLanguagePreference
} from '../foundation/uiLanguage';
import {
  DEFAULT_EDITOR_FONT_SIZE,
  normalizeEditorFontSize,
  type EditorFontSizeMode
} from '../foundation/editorFontSize';
import { decodeReadingPosition, type ReadingPositionDto } from './readingPosition';
import { DEFAULT_EDITOR_LINE_HEIGHT, normalizeEditorLineHeight } from '../foundation/editorLineHeight';
import { decodeDocumentViewState } from './documentSaveAs';
import type { DocumentViewState } from '../foundation/documentViewState';
import { defaultInputAssistance, isEditingPreferences, type EditingPreferences } from '../foundation/editingPreferences';
import { decodeUiColors, type UiColors } from '../foundation/uiColors';
import { decodeCustomPreviewPresets } from '../foundation/customPreviewPreset';
import { decodePreviewPresetPreferences, isPreviewPresetId, type PreviewPresetDefinition, type PreviewPresetDiagnostic, type PreviewPresetId, type PreviewPresetPreferences } from '../foundation/previewPresets';
import { decodePreviewPresetDiagnostics, decodeDisabledPreviewPresets } from './previewPresets';
import { decodePreviewRenderResponse, type PreviewRenderResponse } from './previewRender';

export type EditorMode = 'live' | 'source' | 'preview';
export type PreviewAppearance = 'auto' | 'dark' | 'light';
export type SourceLineNumberMode = 'on' | 'off' | 'relative' | 'interval';

export type ReadyMessage = {
  readonly type: 'ready';
  /** New per iframe/page evaluation identity; retries reuse the same value. */
  readonly pageId: string;
};

export type SavedRevisionDto = {
  readonly version: number | null;
  readonly text: string;
};

export type InitMessage = {
  readonly customPreviewPresets?: readonly PreviewPresetDefinition[];
  readonly previewPresetDiagnostics?: readonly PreviewPresetDiagnostic[];
  readonly disabledPreviewPresets?: readonly import('../foundation/previewPresets').PreviewPresetId[];
  readonly previewPreset?: PreviewPresetId;
  readonly previewPresetPreferences?: PreviewPresetPreferences;
  readonly type: 'init';
  readonly openingPreview?: PreviewRenderResponse;
  /** This page can patch the exact Init revision using recovery receipt zero. */
  readonly initialDraftCheckpoint?: true;
  /** Binds this Host initialization to exactly one Webview page evaluation. */
  readonly pageId: string;
  readonly documentId: string;
  readonly imageIntrinsicSizes?: readonly ImageIntrinsicSize[];
  readonly text: string;
  readonly version: number;
  readonly savedRevision: SavedRevisionDto | null;
  readonly diagnostics: readonly SerializedDiagnostic[];
  readonly mode: EditorMode;
  readonly uiLanguage: UiLanguage;
  readonly uiLanguagePreference: UiLanguagePreference;
  readonly automaticUiLanguage: UiLanguage;
  readonly sourceLineNumbers: SourceLineNumberMode;
  readonly editingPreferences: EditingPreferences;
  readonly editingPreferencesRevision?: number;
  readonly previewAppearance: PreviewAppearance;
  readonly previewFontFamily: string;
  readonly previewCodeFontFamily?: string;
  readonly previewSourceColoring: boolean;
  readonly previewShowComments: boolean;
  readonly liveStrongColoring: boolean;
  readonly editorAppearance: PreviewAppearance;
  readonly uiColors: UiColors;
  readonly editorFontSizeMode: EditorFontSizeMode;
  readonly editorFontSize: number;
  readonly editorMouseWheelZoom?: boolean;
  readonly scrollBeyondLastLine?: boolean;
  readonly editorLineHeight?: number;
  readonly gitChangesGutter: boolean;
  readonly gitDiffLineHighlights: boolean;
  readonly gitDiffDetailsVisible: boolean;
  readonly diffBaselineMode: 'current-edit' | 'recent-save' | 'git-head';
  readonly fixedBaselinePinned: boolean;
  readonly fixedBaselineActive: boolean;
  readonly fixedBaselineUpdatedAt?: number | null;
  readonly contentMaxWidthEnabled: boolean;
  readonly contentMaxWidth: number;
  readonly largeDocumentOptimizationEnabled: boolean;
  readonly tableStickyHeaderEnabled: boolean;
  readonly latexDelimiters?: boolean;
  readonly boldHeadingsEnabled: boolean;
  readonly criticMarkupEnabled: boolean;
  readonly criticMarkupAuthor: string;
  readonly criticMarkupDates: boolean;
  readonly restoreReadingPositionOnOpen: boolean;
  readonly readingPositionRestore: ReadingPositionDto | null;
  readonly saveAsViewState?: DocumentViewState;
  readonly findOptions: { readonly wholeWord: boolean; readonly caseSensitive: boolean };
  readonly outlinePosition: 'left' | 'right';
  readonly outlineVisible: boolean;
  readonly outlineWidth: number;
  readonly vscodeTheme: CodeThemeDto | null;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function isEditorMode(value: unknown): value is EditorMode {
  return value === 'live' || value === 'source' || value === 'preview';
}

function isPreviewAppearance(value: unknown): value is PreviewAppearance {
  return value === 'auto' || value === 'dark' || value === 'light';
}

export function isWebviewPageId(value: unknown): value is string {
  return typeof value === 'string' && value.length >= 8 && value.length <= 128
    && /^[A-Za-z0-9_-]+$/.test(value);
}

export function decodeReadyMessage(value: unknown): ReadyMessage | null {
  return isRecord(value) && value.type === 'ready' && isWebviewPageId(value.pageId)
    ? { type: 'ready', pageId: value.pageId } : null;
}

function compactOpeningText(text: string) {
  if (text.length > maxRepeatedLength) return;
  const repeat = repeatedTextRun(text);
  if (!repeat || repeat.count > 128) return;
  const { start, period, count } = repeat;
  return { text: text.slice(0, start + period) + text.slice(start + count * period), repeat };
}

// Older extension runtimes lack String.prototype.isWellFormed. The Unicode
// regex treats valid surrogate pairs as a single non-surrogate code point.
function canEncodeUtf8(text: string & { isWellFormed?(): boolean }): boolean {
  return text.isWellFormed?.() ?? !/[\ud800-\udfff]/u.test(text);
}

/** Only the binary text payload can be prepared before the page is ready.
 * Keep the source for an exact identity check, never on the wire. */
export function prepareInitText(text: string, encodeWide?: (text: string) => ArrayBuffer | undefined):
  (OpeningTextBytes & { text: string }) | undefined {
  if (text.length < 1_048_576 || !canEncodeUtf8(text)) return;
  const compact = compactOpeningText(text);
  const wide = !compact && encodeWide?.(text);
  if (wide) return { text, encoding: 'utf-16le', bytes: wide };
  return { text, encoding: 'utf-8', bytes: new TextEncoder().encode(compact?.text ?? text).buffer, repeat: compact?.repeat };
}

/** A clean large file otherwise crosses the JSON bridge twice. The wire
 * reference is valid only for the very same version and has no text field. */
export function encodeInitMessage(message: InitMessage, prepared?: ReturnType<typeof prepareInitText>) {
  const saved = message.savedRevision;
  if (message.text.length < 300_000) return message;
  const wire = saved?.version === message.version && saved.text === message.text
    ? { ...message, savedRevision: { version: saved.version, sameAsDocument: true } } : message;
  // VS Code transports ArrayBuffers separately from the JSON envelope.
  // Keep lone UTF-16 surrogates on the lossless string path.
  const payload = prepared?.text === message.text && prepared.bytes.byteLength ? prepared : prepareInitText(message.text);
  if (!payload) return wire;
  const { text, ...header } = wire;
  if (payload.encoding === 'utf-16le') return { ...header, utf16le: payload.bytes, textLength: text.length };
  return { ...header, utf8: payload.bytes, textLength: text.length, ...(payload.repeat ? { repeat: payload.repeat } : {}) };
}

export function decodeInitMessage(value: unknown): InitMessage | null {
  if (isRecord(value) && value.type === 'init' && ('utf8' in value || 'utf16le' in value)) {
    const { utf8, utf16le, textLength, repeat, ...header } = value;
    const wide = 'utf16le' in value;
    const bytes = wide ? utf16le : utf8;
    if ('text' in header || (wide && ('utf8' in value || 'repeat' in value))
      || !(bytes instanceof ArrayBuffer) || typeof textLength !== 'number' || !Number.isSafeInteger(textLength)) return null;
    try {
      value = { ...header, text: decodeOpeningText({ bytes, encoding: wide ? 'utf-16le' : 'utf-8', repeat }, textLength) };
    } catch { return null; }
  }
  if (isRecord(value) && isRecord(value.savedRevision) && 'sameAsDocument' in value.savedRevision) {
    const saved = value.savedRevision;
    if (saved.sameAsDocument !== true || saved.version !== value.version || 'text' in saved) return null;
    value = { ...value, savedRevision: { version: saved.version, text: value.text } };
  }
  if (isRecord(value) && value.initialDraftCheckpoint !== undefined && value.initialDraftCheckpoint !== true) return null;
  if (isRecord(value) && value.latexDelimiters !== undefined && typeof value.latexDelimiters !== 'boolean') return null;
  if (isRecord(value) && value.imageIntrinsicSizes !== undefined && decodeImageIntrinsicSizes(value.imageIntrinsicSizes) === null) return null;
  if (isRecord(value) && value.editorMouseWheelZoom !== undefined && typeof value.editorMouseWheelZoom !== 'boolean') return null;
  if (isRecord(value) && value.scrollBeyondLastLine !== undefined && typeof value.scrollBeyondLastLine !== 'boolean') return null;
  if (isRecord(value) && value.editorLineHeight !== undefined
    && (typeof value.editorLineHeight !== 'number' || !Number.isFinite(value.editorLineHeight)
      || normalizeEditorLineHeight(value.editorLineHeight) !== value.editorLineHeight)) return null;
  if (isRecord(value) && value.saveAsViewState !== undefined && !decodeDocumentViewState(value.saveAsViewState)) return null;
  if (isRecord(value) && value.previewPreset !== undefined && !isPreviewPresetId(value.previewPreset)) return null;
  if (isRecord(value) && value.previewPresetPreferences !== undefined && decodePreviewPresetPreferences(value.previewPresetPreferences) === null) return null;
  if (isRecord(value) && value.customPreviewPresets !== undefined && decodeCustomPreviewPresets(value.customPreviewPresets) === null) return null;
  if (isRecord(value) && value.previewPresetDiagnostics !== undefined && decodePreviewPresetDiagnostics(value.previewPresetDiagnostics) === null) return null;
  if (isRecord(value) && value.disabledPreviewPresets !== undefined && decodeDisabledPreviewPresets(value.disabledPreviewPresets) === null) return null;
  const previewFontFamily = isRecord(value) && typeof value.previewFontFamily === 'string'
    ? normalizePreviewFontFamily(value.previewFontFamily)
    : null;
  const editorFontSizeMode = isRecord(value) && value.editorFontSizeMode === undefined
    ? 'auto'
    : isRecord(value) && (value.editorFontSizeMode === 'auto' || value.editorFontSizeMode === 'custom')
      ? value.editorFontSizeMode
      : null;
  const editorFontSize = isRecord(value) && value.editorFontSize === undefined
    ? DEFAULT_EDITOR_FONT_SIZE
    : isRecord(value) && typeof value.editorFontSize === 'number'
      && normalizeEditorFontSize(value.editorFontSize) === value.editorFontSize
      ? value.editorFontSize
      : null;
  const tableStickyHeaderEnabled = isRecord(value) && value.tableStickyHeaderEnabled === undefined
    ? true
    : isRecord(value) && typeof value.tableStickyHeaderEnabled === 'boolean'
      ? value.tableStickyHeaderEnabled
      : null;
  const boldHeadingsEnabled = isRecord(value) && value.boldHeadingsEnabled === undefined
    ? true
    : isRecord(value) && typeof value.boldHeadingsEnabled === 'boolean'
      ? value.boldHeadingsEnabled
      : null;
  const criticMarkupEnabled = isRecord(value) && value.criticMarkupEnabled === undefined
    ? false
    : isRecord(value) && typeof value.criticMarkupEnabled === 'boolean'
      ? value.criticMarkupEnabled
      : null;
  const criticMarkupAuthor = isRecord(value) && value.criticMarkupAuthor === undefined
    ? ''
    : isRecord(value) && typeof value.criticMarkupAuthor === 'string' && value.criticMarkupAuthor.length <= 80
      ? value.criticMarkupAuthor
      : null;
  const criticMarkupDates = isRecord(value) && value.criticMarkupDates === undefined
    ? false
    : isRecord(value) && typeof value.criticMarkupDates === 'boolean'
      ? value.criticMarkupDates
      : null;
  const largeDocumentOptimizationEnabled = isRecord(value) && value.largeDocumentOptimizationEnabled === undefined
    ? false
    : isRecord(value) && typeof value.largeDocumentOptimizationEnabled === 'boolean'
      ? value.largeDocumentOptimizationEnabled
      : null;
  const liveStrongColoring = isRecord(value) && value.liveStrongColoring === undefined
    ? false
    : isRecord(value) && typeof value.liveStrongColoring === 'boolean'
      ? value.liveStrongColoring
      : null;
  const restoreReadingPositionOnOpen = isRecord(value) && value.restoreReadingPositionOnOpen === undefined
    ? true
    : isRecord(value) && typeof value.restoreReadingPositionOnOpen === 'boolean'
      ? value.restoreReadingPositionOnOpen
      : null;
  const readingPositionRestore = isRecord(value) && value.readingPositionRestore === undefined
    ? null
    : isRecord(value) ? decodeReadingPosition(value.readingPositionRestore) : null;
  if (!isRecord(value)
    || value.type !== 'init'
    || !isWebviewPageId(value.pageId)
    || 'theme' in value
    || 'shikiCodeBlocks' in value
    || 'codeTheme' in value
    || 'lineNumbers' in value
    || 'restoreTopLine' in value
    || 'restoreTopLineOffset' in value
    || 'previewFontFamilyName' in value
    || 'previewFontFamilyFallback' in value
    || 'previewFontFamilies' in value
    || typeof value.documentId !== 'string'
    || value.documentId.length === 0
    || typeof value.text !== 'string'
    || typeof value.version !== 'number'
    || !Number.isInteger(value.version)
    || value.version < 0
    || !isSavedRevision(value.savedRevision, value.version, value.text)
    || !isEditorMode(value.mode)
    || !isUiLanguage(value.uiLanguage)
    || (value.uiLanguagePreference !== undefined && !isUiLanguagePreference(value.uiLanguagePreference))
    || (value.automaticUiLanguage !== undefined && !isUiLanguage(value.automaticUiLanguage))
    || !isSourceLineNumberMode(value.sourceLineNumbers)
    || !isPreviewAppearance(value.previewAppearance)
    || previewFontFamily === null
    || value.previewCodeFontFamily !== undefined && normalizePreviewFontFamily(value.previewCodeFontFamily) === null
    || typeof value.previewSourceColoring !== 'boolean'
    || (value.previewShowComments !== undefined && typeof value.previewShowComments !== 'boolean')
    || liveStrongColoring === null
    || !isPreviewAppearance(value.editorAppearance)
    || (value.uiColors !== undefined && decodeUiColors(value.uiColors) === null)
    || editorFontSizeMode === null
    || editorFontSize === null
    || !Array.isArray(value.diagnostics)
    || decodeDiagnosticsChangedEvent({ type: 'diagnosticsChanged', diagnostics: value.diagnostics }) === null
    || typeof value.gitChangesGutter !== 'boolean'
    || typeof value.gitDiffLineHighlights !== 'boolean'
    || typeof value.gitDiffDetailsVisible !== 'boolean'
    || (value.diffBaselineMode !== 'current-edit'
      && value.diffBaselineMode !== 'recent-save'
      && value.diffBaselineMode !== 'git-head')
    || typeof value.fixedBaselinePinned !== 'boolean'
    || typeof value.fixedBaselineActive !== 'boolean'
    || (value.fixedBaselineUpdatedAt !== undefined
      && value.fixedBaselineUpdatedAt !== null
      && (typeof value.fixedBaselineUpdatedAt !== 'number' || !Number.isFinite(value.fixedBaselineUpdatedAt)))
    || typeof value.contentMaxWidthEnabled !== 'boolean'
    || (value.contentMaxWidth !== undefined && !isEditorContentWidth(value.contentMaxWidth))
    || (value.editingPreferencesRevision !== undefined && (!Number.isSafeInteger(value.editingPreferencesRevision) || Number(value.editingPreferencesRevision) < 0))
    || (value.editingPreferences !== undefined && !isEditingPreferences(value.editingPreferences))
    || largeDocumentOptimizationEnabled === null
    || tableStickyHeaderEnabled === null
    || boldHeadingsEnabled === null
    || criticMarkupEnabled === null
    || criticMarkupAuthor === null
    || criticMarkupDates === null
    || restoreReadingPositionOnOpen === null
    || (value.readingPositionRestore !== undefined
      && value.readingPositionRestore !== null
      && readingPositionRestore === null)
    || !isRecord(value.findOptions)
    || typeof value.findOptions.wholeWord !== 'boolean'
    || typeof value.findOptions.caseSensitive !== 'boolean'
    || (value.outlinePosition !== 'left' && value.outlinePosition !== 'right')
    || typeof value.outlineVisible !== 'boolean'
    || typeof value.outlineWidth !== 'number'
    || !Number.isFinite(value.outlineWidth)
    || value.outlineWidth <= 0
    || decodeCodeTheme(value.vscodeTheme) === false
    || decodeCodeTheme(value.vscodeTheme) === undefined) {
    return null;
  }
  return {
    ...value,
    ...(value.openingPreview === undefined ? {} : { openingPreview: decodePreviewRenderResponse(value.openingPreview) ?? undefined }),
    contentMaxWidth: value.contentMaxWidth ?? DEFAULT_EDITOR_CONTENT_WIDTH,
    ...(value.previewPresetPreferences === undefined ? {} : { previewPresetPreferences: decodePreviewPresetPreferences(value.previewPresetPreferences)! }),
    uiColors: decodeUiColors(value.uiColors) ?? { light: {}, dark: {} },
    ...(value.customPreviewPresets === undefined ? {} : { customPreviewPresets: decodeCustomPreviewPresets(value.customPreviewPresets) ?? [] }),
    previewPresetDiagnostics: decodePreviewPresetDiagnostics(value.previewPresetDiagnostics ?? []) ?? [],
    disabledPreviewPresets: decodeDisabledPreviewPresets(value.disabledPreviewPresets ?? []) ?? [],
    uiLanguagePreference: value.uiLanguagePreference ?? 'auto',
    editingPreferencesRevision: value.editingPreferencesRevision === undefined ? 0 : Number(value.editingPreferencesRevision),
    editingPreferences: value.editingPreferences ?? { input: { ...defaultInputAssistance }, shortcuts: {} },
    automaticUiLanguage: value.automaticUiLanguage ?? value.uiLanguage,
    previewFontFamily,
    ...(value.previewCodeFontFamily === undefined ? {} : { previewCodeFontFamily: normalizePreviewFontFamily(value.previewCodeFontFamily)! }),
    previewShowComments: value.previewShowComments ?? false,
    liveStrongColoring,
    editorFontSizeMode,
    editorFontSize,
    editorLineHeight: value.editorLineHeight === undefined ? DEFAULT_EDITOR_LINE_HEIGHT : value.editorLineHeight as number,
    largeDocumentOptimizationEnabled,
    tableStickyHeaderEnabled,
    latexDelimiters: value.latexDelimiters === true,
    boldHeadingsEnabled,
    criticMarkupEnabled,
    criticMarkupAuthor,
    criticMarkupDates,
    restoreReadingPositionOnOpen,
    readingPositionRestore
  } as unknown as InitMessage;
}

function isSourceLineNumberMode(value: unknown): value is SourceLineNumberMode {
  return value === 'on' || value === 'off' || value === 'relative' || value === 'interval';
}

function isSavedRevision(value: unknown, currentVersion: number, currentText: string): value is SavedRevisionDto | null {
  if (value === null) return true;
  if (!isRecord(value) || typeof value.text !== 'string') return false;
  if (value.version === null) return true;
  return typeof value.version === 'number'
    && Number.isInteger(value.version)
    && value.version >= 0
    && value.version <= currentVersion
    && (value.version !== currentVersion || value.text === currentText);
}
