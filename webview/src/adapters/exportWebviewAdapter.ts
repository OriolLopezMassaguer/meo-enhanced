import type { DocumentViewDescriptor } from '../../../src/protocol/documentViews';
import type { EditorStyleEnvironment } from '../../../src/protocol/editorStyleEnvironment';
import type { HostToWebviewMessage, WebviewToHostMessage } from '../../../src/protocol/messages';
import type { PreviewAppearance } from '../../../src/protocol/previewRender';
import type { ExportFileFormat, ExportSnapshotResolution } from '../../../src/protocol/exportSnapshot';
import { createExportSnapshotResponder } from './exportSnapshotTransport';
import type { UiLanguage } from '../../../src/foundation/uiLanguage';
import type { CodeThemeDto } from '../../../src/protocol/hostConfigurationEvents';
import type { PreviewPresetId } from '../../../src/foundation/previewPresets';

export type ExportWebviewAdapterDependencies = {
  readonly postMessage: (message: WebviewToHostMessage) => void;
  readonly getBlockRenderers?: () => readonly DocumentViewDescriptor[];
  readonly getCurrentText: () => string;
  readonly getLatexDelimiters?: () => boolean;
  readonly whenDocumentIdle: () => Promise<void>;
  readonly reviewExport?: (text: string, format: ExportFileFormat, waiting: () => void) => Promise<boolean>;
  readonly getPreviewAppearance: () => PreviewAppearance;
  readonly getUiLanguage: () => UiLanguage;
  readonly getStyleEnvironment: () => EditorStyleEnvironment;
  readonly getCodeTheme: () => CodeThemeDto;
  readonly getPreset?: () => PreviewPresetId;
  readonly getPresetRevision?: () => string | undefined;
  readonly getPresetFontFamily?: () => string | undefined;
  readonly getPresetCodeFontFamily?: () => string | undefined;
};

export type ExportWebviewAdapter = {
  requestExport(
    format: ExportFileFormat,
    options: { readonly includeTableOfContents: boolean }
  ): void;
  accept(message: HostToWebviewMessage): boolean;
  dispose(): void;
};

const closedResult = (): ExportSnapshotResolution => ({
  ok: false,
  error: {
    code: 'operation-failed',
    message: 'The editor was closed before export completed.'
  }
});

/** Owns Export command and snapshot collection ordering for one Webview lifecycle. */
export function createExportWebviewAdapter(
  dependencies: ExportWebviewAdapterDependencies
): ExportWebviewAdapter {
  const responder = createExportSnapshotResponder(dependencies.postMessage);
  const pendingSnapshots = new Set<string>();
  const seenRequestIds = new Set<string>();
  let disposed = false;

  const settle = (requestId: string, result: ExportSnapshotResolution): void => {
    if (!pendingSnapshots.delete(requestId)) return;
    responder.respond(requestId, result);
  };

  const getIdleBarrier = (): Promise<void> => {
    try {
      return dependencies.whenDocumentIdle();
    } catch (error) {
      return Promise.reject(error);
    }
  };

  const handleSnapshotRequest = (requestId: string, format?: ExportFileFormat): void => {
    if (seenRequestIds.has(requestId)) return;
    seenRequestIds.add(requestId);
    if (disposed) {
      responder.respond(requestId, closedResult());
      return;
    }

    pendingSnapshots.add(requestId);
    void getIdleBarrier().then(
      async () => {
        if (!pendingSnapshots.has(requestId) || disposed) return;
        try {
          const environment = structuredClone(dependencies.getStyleEnvironment());
          const codeTheme = structuredClone(dependencies.getCodeTheme());
          const revision = dependencies.getPresetRevision?.();
          const presetFontFamily = dependencies.getPresetFontFamily?.();
          const presetCodeFontFamily = dependencies.getPresetCodeFontFamily?.();
          const snapshot = Object.freeze({
            snapshotId: requestId,
            ...(dependencies.getBlockRenderers ? { blockRenderers: structuredClone(dependencies.getBlockRenderers()) } : {}),
            text: dependencies.getCurrentText(),
            latexDelimiters: dependencies.getLatexDelimiters?.() === true,
            appearance: dependencies.getPreviewAppearance(),
            uiLanguage: dependencies.getUiLanguage(),
            environment: Object.freeze(environment),
            codeTheme: Object.freeze(codeTheme),
            ...(dependencies.getPreset ? { preset: dependencies.getPreset() } : {}),
            ...(revision ? { presetRevision: revision } : {}),
            ...(presetFontFamily !== undefined ? { presetFontFamily } : {}),
            ...(presetCodeFontFamily !== undefined ? { presetCodeFontFamily } : {})
          });
          if (format) {
            if (!dependencies.reviewExport) throw new Error('Export review is unavailable.');
            const proceed = await dependencies.reviewExport(snapshot.text, format, () => {
              if (pendingSnapshots.has(requestId)) dependencies.postMessage({ type: 'exportSnapshotReview', requestId, state: 'pending' });
            });
            if (!pendingSnapshots.has(requestId) || disposed) return;
            if (!proceed) {
              pendingSnapshots.delete(requestId);
              dependencies.postMessage({ type: 'exportSnapshotReview', requestId, state: 'cancelled' });
              return;
            }
          }
          settle(requestId, { ok: true, value: snapshot });
        } catch (error) {
          settle(requestId, {
            ok: false,
            error: {
              code: 'operation-failed',
              message: error instanceof Error ? error.message : 'Failed to collect export snapshot'
            }
          });
        }
      },
      (error) => {
        settle(requestId, {
          ok: false,
          error: {
            code: 'operation-failed',
            message: error instanceof Error ? error.message : 'Failed to collect export snapshot'
          }
        });
      }
    );
  };

  return {
    requestExport(format, options) {
      if (disposed) return;
      dependencies.postMessage({
        type: 'exportDocument',
        format,
        includeTableOfContents: options.includeTableOfContents
      });
    },
    accept(message) {
      if (message.type !== 'requestExportSnapshot') return false;
      handleSnapshotRequest(message.requestId, message.format);
      return true;
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      for (const requestId of Array.from(pendingSnapshots)) {
        settle(requestId, closedResult());
      }
    }
  };
}
