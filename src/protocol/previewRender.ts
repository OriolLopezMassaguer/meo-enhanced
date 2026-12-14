import { decodeRequestResult, type RequestResult } from './requestResult';
import { decodeEditorStyleEnvironment, type EditorStyleEnvironment } from './editorStyleEnvironment';
import { isUiLanguage, type UiLanguage } from '../foundation/uiLanguage';
import { isPreviewPresetId, type PreviewPresetId, type PreviewContentWidth } from '../foundation/previewPresets';
import type { PreviewDocumentManifest } from '../foundation/previewDocument';
import { decodePreviewDocumentManifest, type PreviewManifestPayload } from './previewDocument';

export const PREVIEW_RENDER_TIMEOUT_MS = 15_000;

export type PreviewAppearance = 'dark' | 'light';

export type PreviewStyles = Record<PreviewAppearance, string>;

export type PreviewStyleEnvironment = EditorStyleEnvironment;

export type PreviewRevision = { readonly documentId: string; readonly version: number };

export type PreviewRenderSource =
  | { readonly text: string; readonly revision?: never }
  | { readonly text?: never; readonly revision: PreviewRevision };

export type PreviewRenderOptions = {
  readonly latexDelimiters?: boolean;
  readonly uiLanguage: UiLanguage;
  readonly environment: PreviewStyleEnvironment;
  readonly preset?: PreviewPresetId;
  readonly presetRevision?: string;
  readonly contentWidth?: PreviewContentWidth;
  readonly layout?: 'side' | 'full';
  readonly window?: { readonly anchorLine: number };
};

// The default, full-width opening section has no window or preset revision.
// Hash the complete render inputs so a speculative result cannot override
// the new Webview's actual theme, font settings or document text.
export async function openingPreviewKey(text: string, options: PreviewRenderOptions): Promise<string | undefined> {
  try {
    const bytes = new TextEncoder().encode(JSON.stringify([text, options.uiLanguage, options.latexDelimiters === true,
      options.preset, options.contentWidth, options.layout, options.environment]));
    const hash = await globalThis.crypto.subtle.digest('SHA-256', bytes);
    return Array.from(new Uint8Array(hash), byte => byte.toString(16).padStart(2, '0')).join('');
  } catch {
    return undefined;
  }
}

export type PreviewRenderRequest = PreviewRenderOptions & PreviewRenderSource & {
  readonly type: 'requestPreviewRender';
  readonly requestId: string;
};

export type PreviewRenderValue = {
  readonly html: string;
  readonly hasMermaid: boolean;
  readonly styles: PreviewStyles;
  readonly preset?: PreviewPresetId;
  readonly presetRevision?: string;
  readonly document?: PreviewDocumentManifest;
};

export type PreviewRenderResolution = RequestResult<PreviewRenderValue>;

export type PreviewRenderPayload = Omit<PreviewRenderValue, 'document'> & { readonly document?: PreviewManifestPayload };

export type PreviewRenderResponse<T = PreviewRenderValue> = {
  readonly type: 'previewRenderResult';
  readonly requestId: string;
  readonly result: RequestResult<T>;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0;
}

export function decodePreviewRenderRequest(value: unknown): PreviewRenderRequest | null {
  if (!isRecord(value)
    || value.type !== 'requestPreviewRender'
    || !isNonEmptyString(value.requestId)
    || (value.latexDelimiters !== undefined && typeof value.latexDelimiters !== 'boolean')
    || !isUiLanguage(value.uiLanguage)
    || (value.preset !== undefined && !isPreviewPresetId(value.preset))
    || (value.presetRevision !== undefined && (typeof value.presetRevision !== 'string' || !/^[a-f0-9]{64}$/.test(value.presetRevision)))
    || (value.contentWidth !== undefined && value.contentWidth !== 'responsive' && value.contentWidth !== 'reference')
    || (value.layout !== undefined && value.layout !== 'side' && value.layout !== 'full')
    || (value.window !== undefined && (!isRecord(value.window) || !Number.isSafeInteger(value.window.anchorLine)
      || Number(value.window.anchorLine) < 1))) return null;
  const environment = decodeEditorStyleEnvironment(value.environment);
  if (environment === null) return null;
  let source: PreviewRenderSource;
  if (typeof value.text === 'string' && value.revision === undefined) source = { text: value.text };
  else if (value.text === undefined && isRecord(value.revision) && isNonEmptyString(value.revision.documentId)
    && typeof value.revision.version === 'number' && Number.isSafeInteger(value.revision.version)
    && value.revision.version >= 0) {
    source = { revision: { documentId: value.revision.documentId, version: value.revision.version } };
  } else return null;
  return {
    type: 'requestPreviewRender',
    requestId: value.requestId,
    ...source,
    ...(value.latexDelimiters === undefined ? {} : { latexDelimiters: value.latexDelimiters }),
    uiLanguage: value.uiLanguage,
    environment,
    ...(value.layout === undefined ? {} : { layout: value.layout as 'side' | 'full' }),
    ...(value.window === undefined ? {} : { window: value.window as { anchorLine: number } }),
    ...(value.presetRevision === undefined ? {} : { presetRevision: value.presetRevision as string }),
    ...(value.preset === undefined ? {} : { preset: value.preset as PreviewPresetId }),
    ...(value.contentWidth === undefined ? {} : { contentWidth: value.contentWidth as PreviewContentWidth })
  };
}

export function decodePreviewRenderResponse(value: unknown): PreviewRenderResponse | null {
  const result = isRecord(value)
    ? decodeRequestResult(value.result, (candidate): PreviewRenderValue | null => {
        if (!isRecord(candidate)
          || typeof candidate.html !== 'string'
          || typeof candidate.hasMermaid !== 'boolean'
          || !isRecord(candidate.styles)
          || typeof candidate.styles.dark !== 'string'
          || typeof candidate.styles.light !== 'string'
          || (candidate.preset !== undefined && !isPreviewPresetId(candidate.preset))
          || (candidate.presetRevision !== undefined && (typeof candidate.presetRevision !== 'string' || !/^[a-f0-9]{64}$/.test(candidate.presetRevision)))) return null;
        const document = candidate.document === undefined ? undefined : decodePreviewDocumentManifest(candidate.document);
        if (document === null) return null;
        return {
          html: candidate.html,
          hasMermaid: candidate.hasMermaid,
          styles: { dark: candidate.styles.dark, light: candidate.styles.light },
          ...(document === undefined ? {} : { document }),
          ...(candidate.presetRevision === undefined ? {} : { presetRevision: candidate.presetRevision as string }),
          ...(candidate.preset === undefined ? {} : { preset: candidate.preset as PreviewPresetId })
        };
      })
    : null;
  if (!isRecord(value)
    || value.type !== 'previewRenderResult'
    || !isNonEmptyString(value.requestId)
    || result === null) return null;
  return { type: 'previewRenderResult', requestId: value.requestId, result };
}
