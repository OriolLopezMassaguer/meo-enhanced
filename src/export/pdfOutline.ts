import { PDFArray, PDFDict, PDFHexString, PDFName, PDFParser, PDFWriter, type PDFRef } from 'pdf-lib/es/core';
import type { ExportContentsEntry } from './renderMarkdown';

export async function addPdfOutline(pdf: Uint8Array, entries: readonly ExportContentsEntry[]): Promise<Uint8Array> {
  const context = await PDFParser.forBytesWithOptions(pdf, 500, true).parseDocument();
  const catalog = context.lookup(context.trailerInfo.Root, PDFDict);
  const destinations = catalog.lookupMaybe(PDFName.of('Dests'), PDFDict);
  if (!destinations) return pdf;

  type ResolvedEntry = { title: string; destination: PDFArray; children: ResolvedEntry[] };
  const resolveEntries = (items: readonly ExportContentsEntry[]): ResolvedEntry[] => items.flatMap(item => {
    const children = resolveEntries(item.children);
    // Chromium encodes the fragment in the destination name, including non-ASCII IDs.
    const destination = destinations.lookup(PDFName.of(encodeURIComponent(item.id)));
    // A heading omitted by print styles has no destination in the printed document.
    return destination instanceof PDFArray ? [{ title: item.title, destination, children }] : children;
  });
  const outline = resolveEntries(entries);
  if (!outline.length) return pdf;

  function writeEntries(items: readonly ResolvedEntry[], parent: PDFDict, parentRef: PDFRef): number {
    const refs = items.map(() => context.nextRef());
    parent.set(PDFName.of('First'), refs[0]);
    parent.set(PDFName.of('Last'), refs[refs.length - 1]);
    let count = items.length;
    items.forEach((item, index) => {
      const node = context.obj({
        Title: PDFHexString.fromText(item.title),
        Dest: item.destination,
        Parent: parentRef,
        Prev: refs[index - 1],
        Next: refs[index + 1]
      });
      if (item.children.length) count += writeEntries(item.children, node, refs[index]);
      context.assign(refs[index], node);
    });
    parent.set(PDFName.of('Count'), context.obj(count));
    return count;
  }

  const root = context.obj({ Type: 'Outlines' });
  const rootRef = context.register(root);
  writeEntries(outline, root, rootRef);
  catalog.set(PDFName.of('Outlines'), rootRef);
  catalog.set(PDFName.of('PageMode'), PDFName.of('UseOutlines'));
  return PDFWriter.forContext(context, 500).serializeToBuffer();
}
