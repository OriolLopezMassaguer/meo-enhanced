import { readMarkdownListItems } from '../shared/markdownListItems';
import { scanDocument } from '../application/documentCheck';
import { documentReferences, isLocalReference } from '../application/documentReferences';
import { parentPort } from 'node:worker_threads';
import { isDeepStrictEqual } from 'node:util';
import { renderPreviewDocument } from './runtime';
import { renderDocumentContent } from './documentContent';
import { createPreviewDocument, preparePreviewWindow } from './previewDocument';
import { encodePreviewDocumentManifest } from '../protocol/previewDocument';
import type { BackgroundPreviewOptions, PreviewWorkerRequest, PreviewWorkerResponse } from '../host/previewRenderWorker';

if (!parentPort) throw new Error('Preview renderer requires a worker port');
const documents = new Map<string, { owner: string; characters: number; document: ReturnType<typeof createPreviewDocument> }>();
// A speculative index is unpublished. It must not evict another reader or
// outlive an abandoned opening. The first real open consumes or drops it.
let pendingWindow: { owner: string; options: BackgroundPreviewOptions; bind: ReturnType<typeof preparePreviewWindow>;
  expiry: ReturnType<typeof setTimeout> } | undefined;
function takePendingWindow() {
  const entry = pendingWindow;
  if (entry) clearTimeout(entry.expiry);
  pendingWindow = undefined;
  return entry;
}
const documentKey = (owner: string, id: string) => `${owner.length}:${owner}${id}`;
parentPort.on('message', async (request: PreviewWorkerRequest) => {
  let response: PreviewWorkerResponse;
  try {
    if (request.kind === 'check') {
      const value = scanDocument(request.text, request.writing, () => {
        if (Atomics.load(request.cancelled, 0)) throw new Error('Document check cancelled');
      });
      response = { id: request.id, value };
    } else if (request.kind === 'attachments') {
      const { references } = documentReferences(request.text);
      response = { id: request.id, value: references.filter(ref => isLocalReference(ref.target)) };
    } else if (request.kind === 'lists') response = { id: request.id, value: readMarkdownListItems(request.text) };
    else if (request.kind === 'content') response = { id: request.id, value: renderDocumentContent(request.text) };
    else if (request.kind === 'render') response = { id: request.id, value: renderPreviewDocument(request.options) };
    else if (request.kind === 'prepare') {
      if (!documents.size && !pendingWindow) {
        const bind = preparePreviewWindow(request.options);
        pendingWindow = { owner: request.owner, options: request.options, bind,
          expiry: setTimeout(takePendingWindow, 15_000) };
      }
      response = { id: request.id, value: null };
    } else if (request.kind === 'release') {
      if (pendingWindow?.owner === request.owner) takePendingWindow();
      for (const [key, entry] of documents) if (entry.owner === request.owner) {
        entry.document.dispose(); documents.delete(key);
      }
      response = { id: request.id, value: null };
    } else if (request.kind === 'open') {
      const key = documentKey(request.owner, request.documentId);
      documents.get(key)?.document.dispose(); documents.delete(key);
      const pending = takePendingWindow();
      const document = pending?.owner === request.owner && isDeepStrictEqual(pending.options, request.options)
        ? pending.bind(request.documentId) : createPreviewDocument(request.documentId, request.options);
      const value = document.open(request.anchorLine);
      documents.set(key, { owner: request.owner, characters: request.options.markdownText.length, document });
      let characters = [...documents.values()].reduce((sum, entry) => sum + entry.characters, 0);
      while ((characters > 4 * 1024 * 1024 || documents.size > 4) && documents.size > 1) {
        const oldest = documents.keys().next().value!;
        const entry = documents.get(oldest)!;
        characters -= entry.characters; entry.document.dispose(); documents.delete(oldest);
      }
      response = { id: request.id, value: { ...value, document: encodePreviewDocumentManifest(value.document) } };
    } else {
      const key = documentKey(request.owner, request.documentId);
      const entry = documents.get(key);
      if (!entry) throw new Error('Preview document expired');
      documents.delete(key); documents.set(key, entry);
      response = { id: request.id, value: await entry.document.run(request.operation) };
    }
  }
  catch (error) { response = { id: request.id, error: error instanceof Error ? error.message : String(error) }; }
  parentPort!.postMessage(response);
});
