import { collectRegexMatches, type RegexResult, type SearchSnapshot } from '../application/regexSearch';

export function startRegexSearch(
  snapshot: SearchSnapshot, query: string, caseSensitive: boolean, complete: (outcome: RegexResult) => void
): () => void {
  let worker: Worker | undefined;
  let closed = false;
  const cancel = () => {
    closed = true;
    window.clearTimeout(timer);
    worker?.terminate();
  };
  const finish = (outcome: RegexResult) => {
    if (closed) return;
    cancel();
    complete(outcome);
  };
  let timer = window.setTimeout(() => {
    if (snapshot.length > 2_000_000 || query.length > 1024) { finish({ error: 'limit' }); return; }
    try {
      const code = 'self.onmessage = e => self.postMessage((' + collectRegexMatches.toString() + ')(e.data))';
      const url = URL.createObjectURL(new Blob([code], { type: 'text/javascript' }));
      try { worker = new Worker(url); } finally { URL.revokeObjectURL(url); }
      worker.onmessage = (event: MessageEvent<RegexResult>) => finish(event.data);
      worker.onerror = event => { event.preventDefault(); finish({ error: 'unavailable' }); };
      worker.postMessage({ text: snapshot.read(), query, caseSensitive });
      timer = window.setTimeout(() => finish({ error: 'timeout' }), 900);
    } catch { finish({ error: 'unavailable' }); }
  }, 120);
  return cancel;
}
