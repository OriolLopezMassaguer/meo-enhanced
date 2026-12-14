// No runtime imports. The production HTML also loads this small module ahead
// of the shell. ES module identity keeps one API and one page ID in both paths.
type CompatibleVsCodeWebviewApi = {
  postMessage: (message: WebviewMessage) => void;
  getState: () => unknown;
  setState: (state: unknown) => void;
};

function createCompatibleVsCodeApi(): CompatibleVsCodeWebviewApi {
  const hostApi = acquireVsCodeApi();
  let fallbackState: unknown;

  const getState = (): unknown => {
    if (typeof hostApi.getState !== 'function') {
      return fallbackState;
    }

    try {
      const hostState = hostApi.getState();
      if (hostState !== undefined) {
        fallbackState = hostState;
      }
      return hostState;
    } catch {
      return fallbackState;
    }
  };

  const setState = (state: unknown): void => {
    fallbackState = state;
    if (typeof hostApi.setState !== 'function') {
      return;
    }

    try {
      hostApi.setState(state);
    } catch {
      // Keep session-local fallback state when host persistence is unavailable.
    }
  };

  return {
    postMessage: (message: WebviewMessage) => hostApi.postMessage(message),
    getState,
    setState
  };
}

export const vscode = createCompatibleVsCodeApi();

// This value is created once per iframe evaluation. It distinguishes a ready
// retransmission from Developer: Reload Webviews, whose Host panel survives.
export const webviewPageId = `page_${typeof globalThis.crypto?.randomUUID === 'function'
  ? globalThis.crypto.randomUUID()
  : `${Date.now().toString(36)}_${Math.random().toString(36).slice(2)}`}`;

// The Host can reply before the shell or its dependencies finish loading.
// Preserve order (including updates following init), and leave all protocol
// decoding, page checks and acknowledgements to the regular message handler.
const pending: unknown[] = [];
const buffer = (event: MessageEvent) => { pending.push(event.data); };
function stopBuffering(): void {
  pending.length = 0;
  window.removeEventListener('message', buffer);
}
window.addEventListener('message', buffer);
// The module scripts finish before load. Release the buffer even if the
// main entry failed to load and nobody could claim the document.
window.addEventListener('load', stopBuffering, { once: true });
vscode.postMessage({ type: 'ready', pageId: webviewPageId });

export function connectHostMessages(receive: (data: unknown) => void): void {
  // Keep buffering reentrant responses until all earlier messages have run.
  for (const data of pending) {
    try { receive(data); }
    catch (error) { reportError(error); }
  }
  stopBuffering();
  window.addEventListener('message', event => receive(event.data));
}
