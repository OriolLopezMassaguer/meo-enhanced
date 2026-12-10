import { normalizeDocumentText } from '../src/foundation/documentText';
import type { PreviewRenderSource, PreviewRevision } from '../src/protocol/previewRender';
import type { RequestResult } from '../src/protocol/requestResult';

export function readPreviewFixtureText(
  request: PreviewRenderSource,
  current: PreviewRevision & { text: string }
): RequestResult<string> {
  if (request.text !== undefined) return { ok: true, value: request.text };
  if (request.revision.documentId === current.documentId && request.revision.version === current.version) {
    return { ok: true, value: normalizeDocumentText(current.text) };
  }
  return { ok: false, error: { code: 'stale-revision', message: 'Preview document revision is unavailable' } };
}
