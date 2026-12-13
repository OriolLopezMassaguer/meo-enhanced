import { Download } from 'lucide';
import { getUiStrings, type UiLanguage } from '../application/uiLanguage';
import { blockAction, reportBlockFailure } from './blockActions';
import { captureExportSvg } from './blockExport';
import type { ExportBlockArtifact } from '../../../src/protocol/blockExport';

let save: ((artifact: ExportBlockArtifact) => void) | undefined;

export function initializeDiagramExport(handler: (artifact: ExportBlockArtifact) => void): void {
  save = handler;
}

export function diagramExportAction(actions: HTMLElement, language: UiLanguage, resolve: () => HTMLElement | null): HTMLElement {
  const strings = getUiStrings(language);
  const item = blockAction(actions.ownerDocument, Download, strings.exportSvg, () => {
    const svg = resolve()?.querySelector<SVGSVGElement>(
      '.meo-export-mermaid-svg > svg, .meo-mermaid-svg-wrapper > svg, .meo-contributed-content > svg'
    );
    try {
      if (!svg || !save) throw new Error('No current diagram');
      save(captureExportSvg(svg));
    } catch {
      reportBlockFailure(actions, strings.exportSvgFailed);
    }
  });
  item.className = 'meo-export-svg-btn';
  return item;
}
