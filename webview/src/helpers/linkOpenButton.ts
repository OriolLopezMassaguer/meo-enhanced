import { createElement, ExternalLink, type IconNode } from 'lucide';
import { getUiStrings, type UiLanguage } from '../application/uiLanguage';

const documentJumpIcon: IconNode = [
  ['path', { d: 'M4.25 4.75 A2.25 2.25 0 0 0 4.25 9.25 L14 9.25' }],
  ['path', { d: 'M10.75 6 L14 9.25 L10.75 12.5' }]
];

export function createLinkOpenIcon(isDocumentFragment: boolean, size = 24): SVGElement {
  const attributes = { width: size, height: size, 'aria-hidden': 'true' };
  // Center the 16-unit artwork and match Lucide's 2/24 stroke ratio.
  return isDocumentFragment
    ? createElement(documentJumpIcon, { ...attributes, viewBox: '0 0.625 16 16', 'stroke-width': 2 * 16 / 24 })
    : createElement(ExternalLink, attributes);
}

export function createOpenLinkButton(href: string, language: UiLanguage): HTMLButtonElement {
  const isDocumentFragment = href.startsWith('#');
  const strings = getUiStrings(language);
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'meo-md-link-open-btn';
  button.dataset.tooltip = href;
  button.dataset.tooltipLinkHref = href;
  button.dataset.tooltipKind = 'description';
  button.setAttribute('aria-label', isDocumentFragment ? strings.jumpWithinDocument : strings.openLink);
  button.appendChild(createLinkOpenIcon(isDocumentFragment));
  button.addEventListener('pointerdown', (event) => {
    event.preventDefault();
    event.stopPropagation();
  });
  button.addEventListener('click', (event) => {
    event.preventDefault();
    event.stopPropagation();
    button.dispatchEvent(new CustomEvent('meo-open-link', {
      bubbles: true,
      detail: { href }
    }));
  });
  return button;
}
