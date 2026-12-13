import { renderContributionSvg, type ContribData } from '@/lib/contributionGraph';

/** Export the entire SVG, not just the horizontally scrolled viewport. */
async function contributionGraphPng(svg: SVGSVGElement): Promise<Blob> {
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

function bindGraphImageExport(panel: HTMLElement, link: HTMLElement, fill: () => Promise<void>) {
  const copy = panel.querySelector<HTMLButtonElement>('[data-graph-copy]');
  const download = panel.querySelector<HTMLAnchorElement>('[data-graph-download]');
  const status = panel.querySelector<HTMLElement>('[data-graph-copy-status]');
  if (!copy || !download || !status) return;
  copy.hidden = false;
  let downloadUrl: string | undefined;
  copy.addEventListener('click', () => {
    if (copy.getAttribute('aria-disabled') === 'true') return;
    if (downloadUrl) URL.revokeObjectURL(downloadUrl);
    download.hidden = true;
    download.removeAttribute('href');
    status.textContent = 'Preparing image…';
    copy.setAttribute('aria-disabled', 'true');
    const png = fill().then(() => {
      const svg = link.querySelector('svg');
      if (!svg) throw new Error('Graph unavailable');
      return contributionGraphPng(svg);
    });

    // Safari requires the write call itself in the tap handler, before any await.
    let write: Promise<void> | undefined;
    try {
      if (navigator.clipboard?.write && typeof ClipboardItem !== 'undefined') {
        write = navigator.clipboard.write([new ClipboardItem({ 'image/png': png })]);
      }
    } catch {
      // Unsupported clipboard; provide the PNG download below.
    }
    const offerDownload = async () => {
      downloadUrl = URL.createObjectURL(await png);
      download.href = downloadUrl;
      download.hidden = false;
      status.textContent = 'Couldn’t copy the image.';
    };
    void (write ? write.then(() => {
      status.textContent = 'Image copied.';
    }, offerDownload) : offerDownload()).catch(() => {
      status.textContent = 'Couldn’t prepare the image. Try again.';
    }).finally(() => { copy.removeAttribute('aria-disabled'); });
  });
}

async function loadYears(link: HTMLElement) {
  if (link.dataset.graphFull === '1') return;
  try {
    const res = await fetch('/github/contributions.json');
    if (!res.ok) return;
    const graph = (await res.json()) as ContribData;
    if (!graph.years?.length) {
      link.dataset.graphFull = '1';
      return;
    }
    const hasSvg = Boolean(link.querySelector('svg'));
    if (hasSvg && graph.years.length <= 1) {
      link.dataset.graphFull = '1';
      return;
    }
    link.innerHTML = renderContributionSvg(graph, graph.years);
    link.dataset.graphFull = '1';
  } catch {
    /* keep the current-year band when present */
  }
}

export function upgradeContributionGraph(panel: HTMLElement, link: HTMLElement, measure: () => void) {
  let years: Promise<void> | undefined;
  const fill = () => years ??= loadYears(link).then(measure).finally(() => { years = undefined; });
  bindGraphImageExport(panel, link, fill);
  measure();
  void fill();
}
