/** DOM-only helpers shared by the overlay and direct /view entry point. */
export function findPreviewTemplate(href: string, root: ParentNode = document) {
  return [...root.querySelectorAll<HTMLTemplateElement>('template[data-prepared-view]')]
    .find((node) => node.dataset.preparedView === href);
}

export function loadPreviewFrame(pane: ParentNode) {
  const stage = pane.querySelector<HTMLElement>('[data-preview-embed]');
  if (!stage?.dataset.previewEmbed || stage.querySelector('iframe')) return;
  const frame = document.createElement('iframe');
  frame.className = 'embed-frame';
  frame.title = stage.dataset.previewTitle || 'Music preview';
  frame.referrerPolicy = 'strict-origin-when-cross-origin';
  frame.allow = 'autoplay; clipboard-write; encrypted-media; fullscreen; picture-in-picture';
  frame.allowFullscreen = true;
  frame.src = stage.dataset.previewEmbed;
  frame.addEventListener('load', () => frame.setAttribute('data-loaded', ''), { once: true });
  stage.append(frame);
}

export function unloadPreviewFrames(root: ParentNode) {
  root.querySelectorAll('[data-preview-embed] iframe').forEach((frame) => frame.remove());
}

export function previewPaneIcon(pane: ParentNode) {
  return pane.querySelector('.profile-card-favicon')?.getAttribute('src') ?? null;
}
