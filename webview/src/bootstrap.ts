// Separate HTML entry so the Host can prepare the document while index.js loads.
import './adapters/webviewBootstrap';
import { preloadClassicWorker } from './adapters/classicWorkerTransport';
import { prepareOpeningFlowchart } from './adapters/mermaidOpening';

// The module runs after HTML parsing. Start the empty worker here and
// leave the document and grammar choice to the validated init message.
const uri = document.body.dataset.meoMarkdownWorkerSrc;
if (uri && document.documentElement.hasAttribute('data-meo-preload-markdown')) {
  void preloadClassicWorker(uri);
}
prepareOpeningFlowchart();
// Start decoding the embedded display-math fonts before widget measurements
// or a diagram's font readiness check. A hint never changes parsing.
if (document.documentElement.hasAttribute('data-meo-prepare-math')) {
  for (const font of ['16px KaTeX_Main', 'italic 16px KaTeX_Math', '16px KaTeX_Size2']) {
    void document.fonts?.load(font).catch(() => {});
  }
}
