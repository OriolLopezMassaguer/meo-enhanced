export const maxAttachmentFiles = 512;
export const maxAttachmentBytes = 256 * 1024 * 1024;
export const maxAttachmentEdits = 10_000;
export const maxAttachmentEditCharacters = 5_000_000;

export type AttachmentItem = {
  readonly kind: 'image' | 'media' | 'other';
  readonly bytes: number;
  readonly references: number;
  readonly externalPath?: string;
  readonly inPlace?: boolean;
};

export function attachmentSelection(items: readonly AttachmentItem[], selected: ReadonlySet<number>,
  relative: string | null, textLength: number) {
  let image = 0, media = 0, other = 0, inPlace = 0, bytes = 0, references = 0;
  items.forEach((item, index) => {
    if (item.externalPath !== undefined && !selected.has(index)) return;
    if (item.inPlace) inPlace++;
    if (item.kind === 'image') image++;
    else if (item.kind === 'media') media++;
    else other++;
    bytes += item.bytes;
    references += item.references;
  });
  const maxLength = references * ((relative?.length ?? 0) * 3 + 256) + textLength;
  const issue = relative === null ? 'folder' : references > maxAttachmentEdits ||
    maxLength > maxAttachmentEditCharacters ? 'references' : bytes > maxAttachmentBytes ? 'size' : undefined;
  return { image, media, other, inPlace, count: image + media + other, bytes, issue };
}
