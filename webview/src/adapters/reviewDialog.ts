import { createElement, X } from 'lucide';

export function reviewButton(text: string, className = '') {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = className;
  button.textContent = text;
  return button;
}

export function createReviewDialog(name: string, icon: typeof X, title: string, cancelLabel: string, cancel: () => void) {
  const dialog = document.createElement('dialog');
  dialog.classList.add('meo-review', name);
  const header = document.createElement('header');
  const heading = document.createElement('h2');
  heading.id = name + '-heading';
  heading.textContent = title;
  dialog.setAttribute('aria-labelledby', heading.id);
  const close = reviewButton('', 'format-button');
  close.setAttribute('aria-label', cancelLabel);
  close.append(createElement(X, { width: 16, height: 16 }));
  header.append(createElement(icon, { width: 19, height: 19, 'aria-hidden': 'true' }), heading, close);
  const body = document.createElement('div');
  body.classList.add('meo-review-body', name + '-body');
  const footer = document.createElement('footer');
  dialog.append(header, body, footer);
  // Like toolbar buttons, commands should not move the document's native range.
  dialog.addEventListener('mousedown', event => {
    if (event.target instanceof Element && event.target.closest('button')) event.preventDefault();
  });
  close.addEventListener('click', cancel);
  dialog.addEventListener('cancel', event => { event.preventDefault(); cancel(); });
  return {
    dialog, body, footer,
    show() { document.body.append(dialog); dialog.showModal(); },
    dispose() { dialog.close(); dialog.remove(); }
  };
}
