import { writeExportFile } from './exportFile';

export type WriteHtmlExportOptions = {
  htmlDocument: string;
  outputHtmlPath: string;
};

export async function writeHtmlExport(options: WriteHtmlExportOptions): Promise<void> {
  await writeExportFile(options.outputHtmlPath, options.htmlDocument);
}
