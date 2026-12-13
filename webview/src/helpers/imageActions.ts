import { Image, Link } from 'lucide';
import { getUiStrings, type UiLanguage } from '../application/uiLanguage';
import type { SyntaxNode } from '@lezer/common';
import { wikiTargetFromImageSrc } from '../../../src/foundation/wikiReference';
import { blockAction, copyBlockText, copyMarkdown, reportBlockFailure } from './blockActions';

export function imageMarkdownRange(image: SyntaxNode): SyntaxNode {
  const link = image.parent;
  // Include a surrounding link only when the image is its entire label.
  return link?.name === 'Link' && link.from + 1 === image.from && image.nextSibling?.from === image.to
    && image.nextSibling.name === 'LinkMark' ? link : image;
}

// HTML images have no Markdown token. Use the authored destinations, never
// the resolved webview URL or the transient image used for a refresh.
export function imageAsMarkdown(url: string, alt: string, link?: string | null, title?: string): string {
  const wiki = wikiTargetFromImageSrc(url);
  if (wiki !== null) return '![[' + wiki + ']]';
  const destination = (value: string) => value.replace(/[\s()<>]/g, char => '%' + char.charCodeAt(0).toString(16).toUpperCase());
  const label = alt.replace(/[\\[\]]/g, '\\$&').replace(/[\r\n]+/g, ' ');
  const caption = title ? ' "' + title.replace(/[\\"]/g, '\\$&') + '"' : '';
  const image = '![' + label + '](' + destination(url) + caption + ')';
  return link ? '[' + image + '](' + destination(link) + ')' : image;
}

function imagePng(image: HTMLImageElement): Promise<Blob> {
  return new Promise((resolve, reject) => {
    const canvas = image.ownerDocument.createElement('canvas');
    const width = image.naturalWidth, height = image.naturalHeight;
    if (!width || !height) throw new Error('Image unavailable');
    const scale = Math.min(1, 8192 / Math.max(width, height), Math.sqrt(16_000_000 / (width * height)));
    canvas.width = Math.max(1, Math.round(width * scale));
    canvas.height = Math.max(1, Math.round(height * scale));
    const context = canvas.getContext('2d');
    if (!context) throw new Error('Canvas unavailable');
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error('Image encoding failed')), 'image/png');
  });
}

export function imageCopyActions(actions: HTMLElement, language: UiLanguage, getImage: () => HTMLImageElement | null,
  source: () => string, markdown: () => string, resolveForCopy?: () => Promise<string>): HTMLElement[] {
  const strings = getUiStrings(language);
  const copy = blockAction(actions.ownerDocument, Image, strings.copyImage, async () => {
    const image = getImage();
    if (!image) return;
    try {
      const png = imagePng(image).catch(async error => {
        // Display-only Webview resource URLs can taint canvas. Local originals can
        // use the same embedded delivery as Preview. Remote servers must allow CORS.
        if (error?.name !== 'SecurityError') throw error;
        const url = resolveForCopy ? await resolveForCopy() : image.currentSrc || image.src;
        if (!url || !actions.isConnected || getImage() !== image) throw error;
        const readable = document.createElement('img');
        readable.crossOrigin = 'anonymous';
        readable.src = url;
        await readable.decode();
        return imagePng(readable);
      });
      void png.catch(() => undefined);
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': png })]);
    } catch { reportBlockFailure(actions, strings.copyImageFailed); }
  });
  copy.className = 'meo-copy-picture-btn';
  copy.setAttribute('aria-disabled', String(!getImage()));
  const address = blockAction(actions.ownerDocument, Link, strings.copyImageAddress, () => void copyBlockText(source()));
  address.className = 'meo-copy-image-address-btn';
  return [copy, address, copyMarkdown(actions.ownerDocument, language, markdown)];
}
