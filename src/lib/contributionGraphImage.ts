/** Export the entire SVG, not just the horizontally scrolled viewport. */
export async function contributionGraphPng(svg: SVGSVGElement): Promise<Blob> {
  const { width, height } = svg.viewBox.baseVal;
  const copy = svg.cloneNode(true) as SVGSVGElement;
  copy.setAttribute('width', String(width));
  copy.setAttribute('height', String(height));
  const source = svg.querySelectorAll('rect, text');
  const target = copy.querySelectorAll<SVGElement>('rect, text');
  const styles = new Map<string, string>();
  source.forEach((node, i) => {
    const key = node.getAttribute('class') ?? '';
    let style = styles.get(key);
    if (!style) {
      const computed = getComputedStyle(node);
      style = `fill:${computed.fill};`;
      if (node.localName === 'text') {
        // A standalone SVG cannot load the site's font; use a portable fallback.
        style += `font:${computed.fontWeight} ${computed.fontSize} system-ui,sans-serif;`;
      }
      styles.set(key, style);
    }
    target[i]?.setAttribute('style', style);
  });

  const canvas = document.createElement('canvas');
  canvas.width = width * 2;
  canvas.height = height * 2;
  const context = canvas.getContext('2d');
  if (!context) throw new Error('Canvas unavailable');
  context.fillStyle = getComputedStyle(svg).getPropertyValue('--bg').trim() || '#fff';
  context.fillRect(0, 0, canvas.width, canvas.height);

  const xml = new XMLSerializer().serializeToString(copy);
  const image = new Image();
  // Safari can taint canvas when drawing SVG backed by a blob URL.
  image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(xml)}`;
  await image.decode();
  context.drawImage(image, 0, 0, canvas.width, canvas.height);
  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) resolve(blob);
      else reject(new Error('PNG export failed'));
    }, 'image/png');
  });
}
