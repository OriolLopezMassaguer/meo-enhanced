import { decodeDocumentViewsChanged, type DocumentViewDescriptor } from './documentViews';
import { decodeEditorStyleEnvironment, normalizePreviewFontFamily, type EditorStyleEnvironment } from './editorStyleEnvironment';
import type { PreviewAppearance } from './previewRender';
import { decodeRequestResult, type RequestResult } from './requestResult';
import { isUiLanguage, type UiLanguage } from '../foundation/uiLanguage';
import { decodeCodeTheme, type CodeThemeDto } from './hostConfigurationEvents';
import { isPreviewPresetId, type PreviewPresetId } from '../foundation/previewPresets';

export const EXPORT_SNAPSHOT_TIMEOUT_MS = 20_000;
export type ExportFileFormat = 'html' | 'pdf' | 'docx' | 'zip';

export type ExportSnapshotRequest = {
  readonly type: 'requestExportSnapshot';
  readonly requestId: string;
  /** Only actual exports request a check. A plain reading snapshot has no UI. */
  readonly format?: ExportFileFormat;
};

export type ExportSnapshotReview = {
  readonly type: 'exportSnapshotReview';
  readonly requestId: string;
  readonly state: 'pending' | 'cancelled';
};

export type ReadingSnapshot = {
  readonly snapshotId: string;
  readonly blockRenderers?: readonly DocumentViewDescriptor[];
  readonly text: string;
  readonly latexDelimiters?: boolean;
  readonly appearance: PreviewAppearance;
  readonly uiLanguage: UiLanguage;
  readonly environment: EditorStyleEnvironment;
  readonly codeTheme?: CodeThemeDto;
  readonly preset?: PreviewPresetId;
  readonly presetRevision?: string;
  /** Independent body font for HTML/PDF; environment keeps Default's font for Word. */
  readonly presetFontFamily?: string;
  readonly presetCodeFontFamily?: string;
};

export type ExportSnapshotValue = ReadingSnapshot;

export type ExportSnapshotResolution = RequestResult<ExportSnapshotValue>;

export type ExportSnapshotResponse = {
  readonly type: 'exportSnapshotResult';
  readonly requestId: string;
  readonly result: ExportSnapshotResolution;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0;
}

export function decodeExportSnapshotRequest(value: unknown): ExportSnapshotRequest | null {
  if (!isRecord(value) || value.type !== 'requestExportSnapshot' || !isNonEmptyString(value.requestId)) return null;
  const format = value.format;
  if (format !== undefined && format !== 'html' && format !== 'pdf' && format !== 'docx' && format !== 'zip') return null;
  return { type: 'requestExportSnapshot', requestId: value.requestId, ...(format ? { format } : {}) };
}

export function decodeExportSnapshotReview(value: unknown): ExportSnapshotReview | null {
  if (!isRecord(value) || value.type !== 'exportSnapshotReview' || !isNonEmptyString(value.requestId)
    || (value.state !== 'pending' && value.state !== 'cancelled')) return null;
  return { type: value.type, requestId: value.requestId, state: value.state };
}

export function decodeExportSnapshotResponse(value: unknown): ExportSnapshotResponse | null {
  const result = isRecord(value)
    ? decodeRequestResult(value.result, (candidate): ExportSnapshotValue | null => {
        if (!isRecord(candidate)
          || !isNonEmptyString(candidate.snapshotId)
          || typeof candidate.text !== 'string'
          || (candidate.latexDelimiters !== undefined && typeof candidate.latexDelimiters !== 'boolean')
          || !isUiLanguage(candidate.uiLanguage)
          || (candidate.appearance !== 'dark' && candidate.appearance !== 'light')) return null;
        const catalog = candidate.blockRenderers === undefined ? undefined : decodeDocumentViewsChanged({ type: 'documentViewsChanged', views: candidate.blockRenderers });
        if (catalog === null) return null;
        const environment = decodeEditorStyleEnvironment(candidate.environment);
        if (environment === null) return null;
        if (candidate.preset !== undefined && !isPreviewPresetId(candidate.preset)) return null;
        if (candidate.presetRevision !== undefined && (typeof candidate.presetRevision !== 'string' || !/^[a-f0-9]{64}$/.test(candidate.presetRevision))) return null;
        const presetFontFamily = candidate.presetFontFamily === undefined ? undefined : normalizePreviewFontFamily(candidate.presetFontFamily);
        const presetCodeFontFamily = candidate.presetCodeFontFamily === undefined ? undefined : normalizePreviewFontFamily(candidate.presetCodeFontFamily);
        if (presetFontFamily === null || presetCodeFontFamily === null) return null;
        const codeTheme = decodeCodeTheme(candidate.codeTheme);
        if (codeTheme === false || codeTheme === null) return null;
        return {
          snapshotId: candidate.snapshotId,
          ...(catalog ? { blockRenderers: catalog.views } : {}),
          text: candidate.text,
          ...(candidate.latexDelimiters === undefined ? {} : { latexDelimiters: candidate.latexDelimiters }),
          appearance: candidate.appearance,
          uiLanguage: candidate.uiLanguage,
          environment,
          ...(candidate.preset ? { preset: candidate.preset } : {}),
          ...(candidate.presetRevision ? { presetRevision: candidate.presetRevision } : {}),
          ...(presetFontFamily !== undefined ? { presetFontFamily } : {}),
          ...(presetCodeFontFamily !== undefined ? { presetCodeFontFamily } : {}),
          ...(codeTheme ? { codeTheme } : {})
        };
      })
    : null;
  if (!isRecord(value)
    || value.type !== 'exportSnapshotResult'
    || !isNonEmptyString(value.requestId)
    || result === null
    || (result.ok && result.value.snapshotId !== value.requestId)) return null;
  return { type: 'exportSnapshotResult', requestId: value.requestId, result };
}
