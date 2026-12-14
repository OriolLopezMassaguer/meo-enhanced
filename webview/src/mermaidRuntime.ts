// Keep Mermaid's official diagram loaders split from its core. Reading one
// flowchart must not parse every diagram engine on the editor's main thread.
export { default } from 'mermaid';
export { prepareMermaidElkLayoutWorker } from './adapters/mermaidElkLayout';
export { hasOpeningRenderBudget } from './adapters/mermaidRenderTask';
