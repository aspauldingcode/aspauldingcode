/** A load event can arrive before the first usable decoded pixels. */
export function revealDecodedImage(image: HTMLImageElement) {
  if (!image.closest('[data-work-pane]')) return;
  void image.decode().then(() => {
    if (image.isConnected && image.naturalWidth) image.dataset.coverReady = '';
  }).catch(() => {});
}
