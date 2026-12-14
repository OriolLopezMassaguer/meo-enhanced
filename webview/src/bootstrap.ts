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
