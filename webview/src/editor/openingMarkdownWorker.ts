import { cancelPreloadedClassicWorker, createClassicWorkerTransport } from '../adapters/classicWorkerTransport';
import type { MarkdownParseRequest, MarkdownParseResponse } from './markdownParseProtocol';
import { normalizeDocumentText } from '../../../src/foundation/documentText';
import { exceedsLargeDocumentTextBudget } from '../../../src/foundation/largeDocument';
import type { OpeningTextBytes } from '../../../src/foundation/repeatedText';

type Receive = (response: MarkdownParseResponse) => void;
type Fail = (error: Error) => void;
const create = createClassicWorkerTransport<MarkdownParseRequest, MarkdownParseResponse>;

// A Webview opens one document. The first parse can overlap theme and
// editor initialization, but only the attached editor may accept its results.
let opening: ReturnType<typeof start> | undefined;

function start(uri: string, text: string, latexDelimiters: boolean, blocks: boolean, binary?: OpeningTextBytes) {
  let first: MarkdownParseRequest | undefined = { id: 1, base: 0, text, tabSize: 4, blocks, latexDelimiters };
  const pending: MarkdownParseResponse[] = [];
  let receive: Receive = data => pending.push(data);
  let failed: Error | undefined;
  let fail: Fail = error => { failed = error; };
  let disposed = false;
  const launch = () => create(uri, data => receive(data), error => fail(error), undefined, send => {
    if (disposed || !first) return;
    // The validated Host buffer is no longer needed on the main thread.
    // Transfer ownership instead of cloning a second giant JS string.
    if (binary) {
      const { id, base, tabSize, blocks } = first;
      send({ id, base, tabSize, blocks, latexDelimiters, binary, textLength: text.length }, [binary.bytes]);
    } else send(first);
    performance.mark('meo.open.parse');
  });
  // A compact snapshot expands into the same large string on both threads.
  // Let the editor finish constructing its document first. For an
  // uncompressed transfer the worker can take the buffer immediately.
  const ready = (binary?.repeat
    ? Promise.resolve().then(() => disposed ? undefined : launch())
    : launch()).catch(() => undefined); // The ordinary loader retries a failed start.
  return {
    uri, ready,
    dispose() {
      disposed = true;
      void ready.then(worker => worker?.dispose());
    },
    attach(request: MarkdownParseRequest, onMessage: Receive, onFailure: Fail) {
      const sent = first;
      first = undefined;
      if (failed || !sent || request.id !== sent.id || request.base !== sent.base || request.text !== sent.text
        || request.tabSize !== sent.tabSize || request.blocks !== sent.blocks
        || request.latexDelimiters !== sent.latexDelimiters) {
        pending.length = 0;
        return false;
      }
      receive = onMessage;
      fail = onFailure;
      for (const data of pending) receive(data);
      pending.length = 0;
      return true;
    }
  };
}

export function prepareOpeningMarkdown(uri: string | undefined, text: string, latexDelimiters: boolean,
  binary?: OpeningTextBytes, mode: 'live' | 'source' | 'preview' = 'live'): void {
  if (uri && !opening && exceedsLargeDocumentTextBudget(text.length, 1)) {
    if (mode !== 'live' && !binary) return;
    const normalized = normalizeDocumentText(text);
    if (mode !== 'live' && normalized !== text) return;
    // Preview starts with a hidden Source editor. Both need only syntax and
    // references until a Live transition actually requests rendered blocks.
    opening = start(uri, normalized, latexDelimiters, mode === 'live', normalized === text ? binary : undefined);
  }
}

export function cancelOpeningMarkdown(): void {
  cancelPreloadedClassicWorker();
  opening?.dispose();
  opening = undefined;
}

export async function createMarkdownWorker(uri: string, receive: Receive, fail: Fail) {
  const candidate = opening;
  if (!candidate || candidate.uri !== uri) return create(uri, receive, fail);
  opening = undefined;
  const worker = await candidate.ready;
  if (!worker) return create(uri, receive, fail);
  // The editor queues edits behind the first request. Match that exact request
  // before delivering even a buffered reply to the usual revision validator.
  let first = true, disposed = false;
  let current = worker;
  return {
    send(request: MarkdownParseRequest) {
      if (!first) return current.send(request);
      first = false;
      if (candidate.attach(request, receive, fail)) return;
      worker.dispose();
      void create(uri, receive, fail).then(replacement => {
        if (disposed) { replacement.dispose(); return; }
        current = replacement;
        replacement.send(request);
      }).catch(fail);
    },
    dispose() { disposed = true; current.dispose(); }
  };
}
