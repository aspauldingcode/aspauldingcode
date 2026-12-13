// The homepage can start a request before the router chunk has loaded.
// Hand the existing body promise to the router instead of requesting it again.
export function createWorkDocuments(load: (path: string) => Promise<string | null>) {
  const prefetched = new Map<string, Promise<string | null>>();

  function start(slug: string) {
    if (prefetched.has(slug)) return;
    const request = load(`/work/${slug}`);
    prefetched.set(slug, request);
    void request.then((html) => {
      if (html === null && prefetched.get(slug) === request) prefetched.delete(slug);
    });
  }

  function take(slug: string) {
    const request = prefetched.get(slug);
    prefetched.delete(slug);
    const path = `/work/${slug}`;
    return request ? request.then((html) => html ?? load(path)) : load(path);
  }

  return { start, take };
}

export const workDocuments = createWorkDocuments(async (path) => {
  try {
    const response = await fetch(path, { credentials: 'same-origin' });
    return response.ok ? await response.text() : null;
  } catch {
    return null;
  }
});

// Start only the chosen full cover, in parallel with the document and CSS.
const primedCovers = new Set<string>();
export function primeWorkCover(anchor: HTMLAnchorElement) {
  const src = anchor.closest<HTMLElement>('.project-row[data-cover]')?.dataset.cover;
  if (!src || primedCovers.has(src)) return;
  primedCovers.add(src);
  const preload = document.createElement('link');
  preload.rel = 'preload';
  preload.as = 'image';
  preload.href = src;
  preload.fetchPriority = 'high';
  preload.addEventListener('error', () => {
    primedCovers.delete(src);
    preload.remove();
  }, { once: true });
  document.head.append(preload);
}
