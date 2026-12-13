/** Replace only browser-tab icons; pinned and home-screen icons stay unchanged. */
export function setPreviewTabIcon(href: string | null, head: HTMLHeadElement = document.head) {
  const preview = head.querySelector<HTMLLinkElement>('link[data-preview-tab-icon]');
  if (!href) {
    if (!preview) return;
    for (const link of head.querySelectorAll<HTMLLinkElement>('link[data-portfolio-icon-rel]')) {
      link.rel = link.dataset.portfolioIconRel ?? 'icon';
      delete link.dataset.portfolioIconRel;
    }
    preview.remove();
    return;
  }

  if (preview) {
    if (preview.getAttribute('href') !== href) preview.href = href;
    return;
  }

  const icon = head.ownerDocument.createElement('link');
  icon.rel = 'icon';
  icon.type = 'image/png';
  icon.sizes.add('48x48');
  icon.href = href;
  icon.dataset.previewTabIcon = '';
  for (const link of head.querySelectorAll<HTMLLinkElement>('link[rel~="icon"]')) {
    link.dataset.portfolioIconRel = link.rel;
    link.removeAttribute('rel');
  }
  head.append(icon);
}
