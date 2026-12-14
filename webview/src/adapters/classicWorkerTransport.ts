let source: { uri: string; promise: Promise<string> } | undefined;
let opening: { uri: string; worker?: Worker } | undefined;

async function fetchSource(uri: string): Promise<string> {
  const response = await fetch(uri, { signal: AbortSignal.timeout(20_000) });
  if (!response.ok) throw new Error('Could not load parser worker');
  return response.text();
}

function preloadClassicWorkerSource(uri: string, loadSource = fetchSource): Promise<string> {
  if (source?.uri !== uri) {
    const promise = loadSource(uri);
    source = { uri, promise };
    void promise.catch(() => { if (source?.promise === promise) source = undefined; });
  }
  return source.promise;
}

function launch(script: string): Worker {
  const url = URL.createObjectURL(new Blob([script], { type: 'text/javascript' }));
  try { return new Worker(url); } finally { URL.revokeObjectURL(url); }
}

export function cancelPreloadedClassicWorker(): void {
  opening?.worker?.terminate();
  opening = undefined;
}

/** Start the packaged parser while the Host transfers the document. No
 * document data or grammar settings cross this boundary before init. */
export async function preloadClassicWorker(uri: string): Promise<void> {
  cancelPreloadedClassicWorker();
  const slot: NonNullable<typeof opening> = { uri };
  opening = slot;
  try {
    const script = await preloadClassicWorkerSource(uri);
    if (opening !== slot) return;
    slot.worker = launch(script);
    slot.worker.onerror = event => {
      event.preventDefault();
      if (opening === slot) cancelPreloadedClassicWorker();
    };
  } catch {
    // A failed speculative fetch or launch leaves the ordinary loader usable.
    if (opening === slot) cancelPreloadedClassicWorker();
  }
}

/** Load a packaged classic worker under the webview CSP. The caller owns its
 * request/revision policy; this adapter owns browser resources and wire events. */
export async function createClassicWorkerTransport<Request, Response>(uri: string,
  receive: (response: Response) => void, fail: (error: Error) => void,
  loadSource: (uri: string) => Promise<string> = fetchSource,
  start?: (send: (request: Request, transfer?: Transferable[]) => void) => void
): Promise<{ send(request: Request, transfer?: Transferable[]): void; dispose(): void }> {
  // Claim before awaiting. If the fetch is still pending, the ordinary
  // path shares it and the speculative continuation must not launch twice.
  const slot = opening?.uri === uri && loadSource === fetchSource ? opening : undefined;
  if (slot) opening = undefined;
  const worker = slot?.worker ?? launch(await preloadClassicWorkerSource(uri, loadSource));
  worker.onmessage = ({ data }: MessageEvent<Response>) => receive(data);
  worker.onerror = event => { event.preventDefault(); fail(new Error(event.message || 'Parser worker failed')); };
  worker.onmessageerror = () => fail(new Error('Parser worker response could not be read'));
  const send = (request: Request, transfer?: Transferable[]) => worker.postMessage(request, transfer ?? []);
  try { start?.(send); }
  catch (error) { worker.terminate(); throw error; }
  return { send, dispose: () => worker.terminate() };
}
