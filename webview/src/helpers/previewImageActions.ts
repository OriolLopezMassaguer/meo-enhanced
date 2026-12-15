import { addBlockMenu } from './blockActions';
import { markdownLanguage } from '@codemirror/lang-markdown';
import { imageAsMarkdown, imageCopyActions, imageMarkdownRange } from './imageActions';
import { previewMarkdown } from './previewCodeSource';
import { createLinkOpenIcon } from './linkOpenButton';
import { AppWindow, createElement, Maximize2, RefreshCw } from 'lucide';
import { getUiStrings, type UiLanguage } from '../application/uiLanguage';
import { openImageFullscreen, type ImageFullscreenViewer } from './imageFullscreen';
import { placeImageToolbar } from './imageToolbarPlacement';
import { focusRenderedBlockAction, suppressRenderedBlockPointerFocus } from './renderedBlockActionFocus';

type ImageActions = {
  image: HTMLImageElement;
  controls: HTMLElement;
  linkHref: string;
  refresh: HTMLElement;
  retry: HTMLElement;
  copy: HTMLElement;
  fullscreen: HTMLElement;
  events: AbortController;
};

function imageLinkHref(image: HTMLImageElement): string {
  const link = image.closest('a');
  return link?.dataset.meoPreviewHref ?? link?.getAttribute('href')?.trim() ?? '';
}

function previewImageMarkdown(image: HTMLImageElement, source: string): string {
  const block = image.closest<HTMLElement>('[data-source-line]');
  const text = block && previewMarkdown(block);
  if (block && text?.includes('![')) {
    // Match by position, including repeated URLs and labels. Only parse the
    // owning block on demand, and avoid guessing when HTML images are mixed in.
    const images = Array.from(block.querySelectorAll('img'));
    const ranges: { from: number; to: number }[] = [];
    markdownLanguage.parser.parse(text).iterate({ enter(node) {
      if (node.name !== 'Image') return;
      ranges.push(imageMarkdownRange(node.node));
      return false;
    } });
    const range = ranges[images.indexOf(image)];
    if (range && ranges.length === images.length) return text.slice(range.from, range.to);
  }
  return imageAsMarkdown(source, image.alt, imageLinkHref(image), image.title);
}

/** Reading controls remain outside image layout and are limited to mounted images. */
export function createPreviewImageActions(owner: Document, options: {
  language: () => UiLanguage;
  refresh: (image: HTMLImageElement) => Promise<void>;
  openExternally: (source: string) => void;
  reveal: (image: HTMLImageElement) => void;
}) {
  const records = new Map<HTMLImageElement, ImageActions>();
  const events = new AbortController();
  let viewer: ImageFullscreenViewer | null = null;
  let viewing: ImageActions | null = null;
  let hovered: ImageActions | null = null;
  let frame: number | null = null;
  const source = (image: HTMLImageElement) => image.dataset.meoPreviewImageSource ?? image.dataset.meoDeferredImageSrc ?? '';
  const strings = () => getUiStrings(options.language());
  const externalLabel = (image: HTMLImageElement) => /^https?:/i.test(source(image))
    ? strings().openImageInBrowser : strings().openWithSystemApp;
  const canOpenExternally = (image: HTMLImageElement) => !/^(?:data:|blob:)/i.test(source(image));
  const ready = (image: HTMLImageElement) => image.complete && image.naturalWidth > 0
    && !image.hasAttribute('data-meo-deferred-image-src') && image.dataset.meoPreviewImageReady === 'true';
  const position = (record: ImageActions) => {
    record.controls.hidden = !placeImageToolbar(record.image, record.controls, null, 4);
  };
  const schedulePosition = () => {
    if (frame !== null) return;
    frame = owner.defaultView!.requestAnimationFrame(() => {
      frame = null;
      for (const record of records.values()) if (record === hovered || record.controls.contains(owner.activeElement)) position(record);
    });
  };
  const resize = new (owner.defaultView as Window & typeof globalThis).ResizeObserver(schedulePosition);
  const hover = (record: ImageActions | null) => {
    if (hovered === record) return;
    if (hovered) { hovered.controls.removeAttribute('data-meo-image-hover'); resize.unobserve(hovered.image); }
    hovered = record;
    if (record) {
      position(record); resize.observe(record.image);
      record.controls.dataset.meoImageHover = 'true';
    }
  };
  owner.addEventListener('scroll', schedulePosition, { capture: true, passive: true, signal: events.signal });
  owner.defaultView!.addEventListener('resize', schedulePosition, { signal: events.signal });
  const remove = (record: ImageActions) => {
    if (viewing === record) viewer?.close();
    if (hovered === record) hover(null);
    record.events.abort(); record.controls.remove(); records.delete(record.image);
  };
  const reportFailure = (record: ImageActions) => {
    record.controls.querySelector('[role="status"]')?.remove();
    const status = owner.createElement('span');
    status.className = 'meo-preview-action-status'; status.setAttribute('role', 'status');
    status.textContent = strings().refreshImageFailed; record.controls.append(status);
  };
  const attach = (image: HTMLImageElement) => {
    const controls = owner.createElement('span');
    controls.className = 'meo-preview-code-actions meo-preview-image-actions';
    controls.lang = options.language();
    const imageEvents = new AbortController();
    const { signal } = imageEvents;
    const button = (icon: typeof RefreshCw | SVGElement, label: string, action: (pointer: boolean) => void) => {
      const element = owner.createElement('span');
      element.setAttribute('role', 'button'); element.tabIndex = 0;
      element.dataset.tooltip = label; element.setAttribute('aria-label', label);
      const glyph = Array.isArray(icon) ? createElement(icon, { width: 15, height: 15, 'aria-hidden': 'true' }) : icon;
      element.append(owner.importNode(glyph, true));
      const activate = (event: Event) => {
        event.preventDefault(); event.stopPropagation();
        if (element.getAttribute('aria-disabled') !== 'true') action(event.type === 'click' && (event as MouseEvent).detail > 0);
      };
      element.addEventListener('mousedown', event => event.preventDefault(), { signal });
      element.addEventListener('click', activate, { signal });
      element.addEventListener('keydown', event => { if (event.key === 'Enter' || event.key === ' ') activate(event); }, { signal });
      controls.append(element);
      return element;
    };
    const runRefresh = () => {
      controls.querySelector('[role="status"]')?.remove();
      refresh.setAttribute('aria-disabled', 'true');
      retry.setAttribute('aria-disabled', 'true');
      void options.refresh(record.image).catch(() => {
        if (!signal.aborted) reportFailure(record);
      }).finally(() => {
        if (!signal.aborted) { refresh.setAttribute('aria-disabled', 'false'); update(record); }
      });
    };
    const linkHref = imageLinkHref(image);
    if (linkHref) {
      const fragment = linkHref.startsWith('#');
      const link = button(createLinkOpenIcon(fragment, 15), fragment ? strings().jumpWithinDocument : strings().openLink,
        () => image.closest('a')?.click());
      link.dataset.tooltipLinkHref = linkHref;
      link.dataset.tooltipKind = 'description';
      link.dataset.tooltip = linkHref;
    }
    const refresh = button(RefreshCw, strings().refreshImage, runRefresh);
    const external = button(AppWindow, externalLabel(image), () => options.openExternally(source(record.image)));
    external.setAttribute('aria-disabled', String(!canOpenExternally(image)));
    if (!canOpenExternally(image)) external.tabIndex = -1;
    const fullscreen = button(Maximize2, strings().fullscreenImage, pointerDriven => {
      if (!ready(record.image)) return;
      viewer = openImageFullscreen({
        src: record.image.currentSrc || record.image.src, alt: record.image.alt,
        uiLanguage: options.language(), pointerDriven,
        onClose: (userClosed, pointerExit) => {
          viewer = null; viewing = null;
          if (userClosed && record.image.isConnected) {
            position(record); focusRenderedBlockAction(fullscreen, pointerExit);
          }
        }
      });
      viewing = record;
    });
    const retry = button(RefreshCw, strings().refreshImage, runRefresh);
    const [copy, address, markdown] = imageCopyActions(controls, options.language(), () => ready(image) ? image : null,
      () => source(image), () => previewImageMarkdown(image, source(image)));
    const record: ImageActions = { image, controls, linkHref, refresh, retry, copy, fullscreen, events: imageEvents };
    addBlockMenu(controls, options.language(), [refresh, external, copy, address, markdown]);
    const enter = () => hover(record);
    const leave = (event: PointerEvent) => {
      const next = event.relatedTarget as Node | null;
      if (next && (record.image.contains(next) || controls.contains(next))) return;
      if (hovered === record) hover(null);
    };
    image.addEventListener('pointerenter', enter, { signal });
    image.addEventListener('pointerleave', leave, { signal });
    controls.addEventListener('pointerenter', enter, { signal });
    controls.addEventListener('pointerleave', leave, { signal });
    controls.addEventListener('focusin', event => {
      if (!(event.target as HTMLElement).hasAttribute('data-meo-pointer-focus')) options.reveal(record.image);
      position(record);
    }, { signal });
    controls.addEventListener('pointerdown', event => {
      if (event.button === 0) event.preventDefault();
      suppressRenderedBlockPointerFocus(controls);
      const button = (event.target as Element).closest<HTMLElement>('[role="button"]');
      if (button) focusRenderedBlockAction(button, true);
    }, { signal });
    image.addEventListener('load', () => update(record), { signal });
    image.addEventListener('error', () => update(record), { signal });
    const anchor = image.closest('a') ?? image.closest('picture') ?? image;
    anchor.after(controls);
    records.set(image, record); update(record);
  };
  const update = (record: ImageActions) => {
    record.refresh.setAttribute('aria-disabled', String(record.image.dataset.meoPreviewImageRefreshing === 'true'));
    const enabled = ready(record.image);
    record.fullscreen.setAttribute('aria-disabled', String(!enabled));
    record.fullscreen.tabIndex = enabled ? 0 : -1;
    record.fullscreen.hidden = !enabled;
    record.retry.hidden = enabled;
    record.retry.setAttribute('aria-disabled', record.refresh.getAttribute('aria-disabled')!);
    record.refresh.hidden = !enabled;
    record.copy.setAttribute('aria-disabled', String(!enabled));
  };
  return {
    sync() {
      for (const record of records.values()) {
        if (!record.image.isConnected || !record.controls.isConnected || record.controls.lang !== options.language()
          || record.linkHref !== imageLinkHref(record.image)) remove(record);
      }
      for (const image of owner.querySelectorAll<HTMLImageElement>('main.meo-export-doc img')) {
        if (source(image) && !records.has(image)) attach(image);
      }
      for (const record of records.values()) update(record);
      schedulePosition();
    },
    replace(previous: HTMLImageElement, next: HTMLImageElement) {
      const record = records.get(previous);
      const focused = record?.controls.contains(owner.activeElement)
        ? Array.from(record.controls.children).indexOf(owner.activeElement!) : -1;
      const pointerDriven = owner.activeElement?.hasAttribute('data-meo-pointer-focus') ?? false;
      if (record) remove(record);
      attach(next);
      if (next.matches(':hover')) hover(records.get(next)!);
      if (focused >= 0) focusRenderedBlockAction(records.get(next)!.controls.children[focused] as HTMLElement, pointerDriven);
    },
    closeFullscreen() { viewer?.close(); hover(null); },
    reportRefreshFailure(image: HTMLImageElement) {
      const record = records.get(image);
      if (record) reportFailure(record);
    },
    dispose() {
      viewer?.close(); events.abort(); resize.disconnect();
      if (frame !== null) owner.defaultView!.cancelAnimationFrame(frame);
      for (const record of records.values()) remove(record);
    }
  };
}

export const previewImageActionStyles = `
.meo-preview-image-actions { position: fixed; top: 0; left: 0; right: auto; box-sizing: border-box;
  width: max-content; flex-wrap: wrap; padding: 2px; border-radius: 6px; background: var(--meo-bg); }
.meo-preview-image-actions > [role="button"] { flex: none; }
.meo-preview-image-actions > .meo-preview-action-status { top: calc(100% + 1px); }
.meo-preview-image-actions[data-meo-image-hover] { opacity: 1; pointer-events: auto; }
.meo-preview-image-actions[hidden], .meo-preview-image-actions > [role=button][hidden] { display: none; }
`;
