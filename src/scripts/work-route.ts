import { canPrefetch, enqueueImages, paneImageSrcs } from '@/lib/prefetchImages';
import { revealDecodedImage } from '@/lib/revealImage';
import { CLOSE_WORK_EVENT } from '@/lib/hireIntent';
import { cancelPreviewDock, capturePreviewDock, capturePreviewReturn, goToHireContact } from '@/lib/hireMeRuntime';
import { VIEW_CLOSE_EVENT, VIEW_EVENT } from '@/lib/viewEvent';
import { findPreviewTemplate, loadPreviewFrame, previewPaneIcon, unloadPreviewFrames } from '@/lib/preparedPreviewPane';
import { viewQueryFromHref } from '@/lib/viewHref';
import { setPreviewTabIcon } from '@/lib/previewTabIcon';
import {
  WORK_STATE,
  extractWorkDetail,
  normalizeSheetPath,
  overlayHomeAction,
  sheetsToInject,
  shouldInterceptViewClick,
  shouldInterceptWorkClick,
  workPath,
  workSlugFromHref,
  workSlugFromPathname,
} from '@/lib/workRoute';
import { hydrateWorkIslands, retargetWorkIslands } from '@/scripts/hydrate-islands';
import workSheet from '@/styles/work.css?url';
import { primeWorkCover, workDocuments } from '@/lib/workDocuments';

const VIEW_PANE = 'view';
const previewKey = (raw: string) => `view:${new URL(raw).href}`;
const panes = new Map<string, HTMLElement>();
const titles = new Map<string, string>();
const inflight = new Map<string, Promise<HTMLElement | null>>();
const sheetLoads = new Map<string, Promise<void>>();
let booted = false;
let startedOnHome = false;
let homeTitle = '';
let viewMounted = false;
let navigation = 0;
const initialHref = window.location.href;
const initialSlug = workSlugFromPathname(window.location.pathname);
const initialTitle = document.title;
const narrow = window.matchMedia('(max-width: 63.999rem)');
let homeReturnScroll = 0;
let railScroll = 0;
let railActive = false;
let railRestoreFrame = 0;

function currentWideRail(shell: HTMLElement): boolean {
  return shell.hasAttribute('data-open') && shell.dataset.active !== VIEW_PANE && !narrow.matches;
}

function syncRail(shell: HTMLElement, wasWide: boolean) {
  const main = shell.querySelector('.split-main');
  if (!(main instanceof HTMLElement)) return;
  const open = shell.hasAttribute('data-open');
  const wide = currentWideRail(shell);
  if (!wide || wide !== wasWide) {
    // CSS can reset scrollTop before the media-query change callback arrives.
    // Don't let a queued layout scroll event overwrite the saved wide offset.
    cancelAnimationFrame(railRestoreFrame);
    railRestoreFrame = 0;
    railActive = false;
    if (wide) {
      const saved = railScroll;
      const restore = () => main.scrollTo({ top: saved, behavior: 'instant' });
      restore();
      railRestoreFrame = requestAnimationFrame(() => {
        if (!currentWideRail(shell)) { railRestoreFrame = 0; return; }
        restore();
        railRestoreFrame = requestAnimationFrame(() => {
          railRestoreFrame = 0;
          railActive = currentWideRail(shell);
        });
      });
    }
  } else if (!railRestoreFrame) {
    railActive = true;
  }
  const hide = open && !wide;
  main.toggleAttribute('inert', hide);
  if (hide) main.setAttribute('aria-hidden', 'true');
  else main.removeAttribute('aria-hidden');
}

function warmNearbyProjects() {
  if (!canPrefetch() || typeof IntersectionObserver === 'undefined') return;
  const observer = new IntersectionObserver((entries) => {
    for (const { target, isIntersecting } of entries) {
      if (!(target instanceof HTMLElement) || !isIntersecting) continue;
      observer.unobserve(target);
      if (target.dataset.slug) void prepareSlug(target.dataset.slug);
    }
  }, { rootMargin: '720px 0px' });
  document.querySelectorAll('.project-row[data-slug]').forEach((row) => observer.observe(row));
}

function waitLink(link: HTMLLinkElement): Promise<void> {
  if (link.sheet) return Promise.resolve();
  return new Promise((resolve) => {
    link.addEventListener('load', () => resolve(), { once: true });
    link.addEventListener('error', () => resolve(), { once: true });
  });
}

function ensureSheet(href: string): Promise<void> {
  const path = normalizeSheetPath(href);
  const pending = sheetLoads.get(path);
  if (pending) return pending;
  const existing = [...document.querySelectorAll('link[rel="stylesheet"]')].find(
    (l) => normalizeSheetPath(l.href) === path
  );
  const work = existing
    ? waitLink(existing)
    : (() => {
        const link = document.createElement('link');
        link.rel = 'stylesheet';
        link.href = href;
        document.head.append(link);
        return waitLink(link);
      })();
  sheetLoads.set(path, work);
  return work;
}

function ensureShell(): HTMLElement | null {
  const existing = document.querySelector('.split-shell');
  if (existing instanceof HTMLElement) return existing;

  // The home router is lazy. Reparenting an already-scrolled document
  // momentarily collapses its scrollport in WebKit; preserve the user's offset.
  const rootScroll = window.scrollY;
  const shell = document.createElement('div');
  shell.className = 'split-shell';
  shell.setAttribute('data-home-shell', '');
  shell.setAttribute('data-instant', '');
  const main = document.createElement('div');
  main.className = 'split-main';
  const detail = document.createElement('div');
  detail.className = 'split-detail';
  const cache = document.createElement('div');
  cache.className = 'split-detail-slot';
  cache.setAttribute('data-work-cache', '');
  detail.append(cache);
  const kids = [...document.body.childNodes];
  const header = document.querySelector('body > [data-site-header]');
  // Its natural position must stay at the start of the root scrollport.
  if (header) header.after(shell);
  else document.body.prepend(shell);
  shell.append(main, detail);
  for (const node of kids) {
    if (node.nodeName === 'ASTRO-DEV-TOOLBAR') continue;
    // The actual title and Hire me link stay above both scrollports.
    if (node === header) continue;
    main.append(node);
  }
  if (rootScroll) window.scrollTo({ top: rootScroll, behavior: 'instant' });
  return shell;
}

function cacheHost(): HTMLElement | null {
  const shell = ensureShell();
  if (!shell) return null;
  const detail = shell.querySelector('.split-detail');
  if (!(detail instanceof HTMLElement)) return null;
  let host = detail.querySelector('[data-work-cache]');
  if (host instanceof HTMLElement) return host;
  host = document.createElement('div');
  host.className = 'split-detail-slot';
  host.setAttribute('data-work-cache', '');
  detail.append(host);
  return host;
}

function hideDirectSlot(hide: boolean) {
  document
    .querySelectorAll('.split-shell[data-direct-shell] [data-direct-slot]')
    .forEach((el) => {
      if (!(el instanceof HTMLElement)) return;
      el.hidden = hide;
      el.toggleAttribute('inert', hide);
      if (hide) el.setAttribute('aria-hidden', 'true');
      else el.removeAttribute('aria-hidden');
    });
}

function syncChrome(slug: string | null, open: boolean, animateReturn = true) {
  const shell = document.querySelector('.split-shell');
  if (!(shell instanceof HTMLElement)) return;
  const homeShell = shell.hasAttribute('data-home-shell');
  const wasOpen = shell.hasAttribute('data-open');
  const wasWide = currentWideRail(shell);
  const main = shell.querySelector('.split-main');
  if (wasWide && railActive && main instanceof HTMLElement) railScroll = main.scrollTop;
  if (homeShell && open && !wasOpen) {
    homeReturnScroll = window.scrollY;
    railScroll = homeReturnScroll;
  }
  const resume = homeShell && wasOpen && !open && animateReturn ? capturePreviewReturn() : undefined;
  if (homeShell && open !== wasOpen) cancelPreviewDock();
  if (open) {
    shell.setAttribute('data-open', '');
    if (slug) shell.dataset.active = slug;
  } else {
    shell.removeAttribute('data-open');
    delete shell.dataset.active;
  }
  if (homeShell) {
    document.documentElement.classList.toggle('work-open', open);
    document.body.classList.toggle('work-open', open);
    if (wasOpen && !open) {
      // CSS smooth scrolling is for intentional navigation, not history restore.
      window.scrollTo({ top: homeReturnScroll, behavior: 'instant' });
    }
  }
  resume?.();

  const detail = shell.querySelector('.split-detail');
  syncRail(shell, wasWide);
  if (detail instanceof HTMLElement) {
    detail.toggleAttribute('inert', !open);
    if (open) detail.removeAttribute('aria-hidden');
    else detail.setAttribute('aria-hidden', 'true');
  }

  document.querySelectorAll<HTMLElement>('.project-row[data-slug]').forEach((row) => {
    const on = Boolean(slug && row.dataset.slug === slug);
    row.classList.toggle('is-active', on);
    const link = row.querySelector<HTMLElement>('h3 a');
    if (!link) return;
    if (on) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  });
}

function setPaneShown(pane: HTMLElement, show: boolean) {
  if (show) {
    pane.setAttribute('data-show', '');
    pane.removeAttribute('aria-hidden');
    pane.removeAttribute('inert');
    return;
  }
  pane.removeAttribute('data-show');
  pane.setAttribute('aria-hidden', 'true');
  pane.setAttribute('inert', '');
}

/** After the flip. Never block showPrepared. */
function queuePaneHydrate(pane: HTMLElement) {
  if (pane.dataset.islands === 'ready' || pane.dataset.islands === 'busy') return;
  pane.dataset.islands = 'busy';
  const run = () => {
    for (const img of pane.querySelectorAll<HTMLImageElement>('img[data-parked-src]')) {
      if (img.closest('.carousel-slide:first-child')) {
        img.addEventListener('load', () => revealDecodedImage(img), { once: true });
      }
      img.src = img.dataset.parkedSrc!;
      delete img.dataset.parkedSrc;
    }
    void hydrateWorkIslands(pane).finally(() => {
      pane.dataset.islands = 'ready';
    });
  };
  requestAnimationFrame(run);
}

/** One compositor frame: visibility / data-open. No parse, no fetch, no innerHTML. */
function showPrepared(slug: string): boolean {
  const directSlot = slug === initialSlug && !startedOnHome
    ? document.querySelector<HTMLElement>('[data-direct-slot]')
    : null;
  const pane = panes.get(slug);
  const host = cacheHost();
  if ((!pane && !directSlot) || !host) return false;
  const dock = startedOnHome && !document.body.classList.contains('work-open')
    ? capturePreviewDock()
    : undefined;
  if (slug !== VIEW_PANE && panes.get(VIEW_PANE)?.hasAttribute('data-show')) {
    window.dispatchEvent(new Event(VIEW_CLOSE_EVENT));
  }
  const direct = document.querySelector('[data-direct-preview]');
  if (direct) unloadPreviewFrames(direct);
  hideDirectSlot(!directSlot);
  const shell = host.closest('.split-shell');
  if (shell instanceof HTMLElement && !shell.hasAttribute('data-direct-shell')) {
    shell.setAttribute('data-instant', '');
  }
  for (const child of host.children) {
    if (!(child instanceof HTMLElement)) continue;
    setPaneShown(child, child === pane);
    if (child !== pane) unloadPreviewFrames(child);
  }
  syncChrome(slug.startsWith('view:') ? VIEW_PANE : slug, true);
  dock?.();
  const title = directSlot ? initialTitle : titles.get(slug);
  if (title) document.title = title;
  setPreviewTabIcon(slug.startsWith('view:') && pane ? previewPaneIcon(pane) : null);
  const scroller = host.closest('.split-detail');
  if (scroller instanceof HTMLElement) scroller.scrollTop = 0;
  return true;
}

async function prepareSlug(slug: string, force = false): Promise<HTMLElement | null> {
  if (slug === initialSlug && !startedOnHome) return null;
  const ready = panes.get(slug);
  if (ready) return ready;
  const pending = inflight.get(slug);
  if (pending) return pending;
  if (!force && !canPrefetch()) return null;

  const work = (async () => {
    try {
      const html = await workDocuments.take(slug);
      if (!html) return null;
      const detail = extractWorkDetail(html);
      if (!detail) return null;
      const wrap = document.createElement('div');
      wrap.dataset.workPane = slug;
      const template = document.createElement('template');
      template.innerHTML = detail.pane;
      template.content.querySelectorAll('script, link[rel=preload][as=image]').forEach((el) => el.remove());
      for (const img of template.content.querySelectorAll<HTMLImageElement>('.carousel-img[src]:not(.carousel-peek)')) {
        img.dataset.parkedSrc = img.getAttribute('src')!;
        img.removeAttribute('src');
      }
      wrap.append(template.content);
      retargetWorkIslands(wrap);
      const loaded = [...document.querySelectorAll('link[rel="stylesheet"]')].map((l) => l.href);
      await Promise.all(sheetsToInject(detail.stylesheets, loaded).map((href) => ensureSheet(href)));
      const host = cacheHost();
      if (!host) return null;
      setPaneShown(wrap, false);
      host.append(wrap);
      panes.set(slug, wrap);
      titles.set(slug, detail.title);
      return wrap;
    } catch {
      return null;
    } finally {
      inflight.delete(slug);
    }
  })();

  inflight.set(slug, work);
  return work;
}

export function openPreparedWork(slug: string, push: boolean) {
  const token = ++navigation;
  const path = workPath(slug);
  // A direct external preview deliberately has no project rail.
  if (!startedOnHome && !initialSlug) {
    window.location.assign(path);
    return;
  }
  const show = () => {
    if (!showPrepared(slug)) return false;
    if (push && window.location.pathname !== path) {
      history.pushState({ [WORK_STATE]: slug }, '', path);
    }
    return true;
  };
  if (show()) {
    const pane = panes.get(slug);
    if (pane) queuePaneHydrate(pane);
    return;
  }
  void ensureSheet(workSheet);
  void prepareSlug(slug, true).then((pane) => {
    if (token !== navigation || (!push && workSlugFromPathname(window.location.pathname) !== slug)) return;
    if (pane && show()) queuePaneHydrate(pane);
    else if (push) window.location.assign(path);
  });
}

function preparePreviewPane(template: HTMLTemplateElement): HTMLElement | null {
  const raw = template.dataset.preparedView;
  if (!raw) return null;
  const key = previewKey(raw);
  const ready = panes.get(key);
  if (ready) return ready;
  const host = cacheHost();
  if (!host) return null;
  const wrap = document.createElement('div');
  wrap.dataset.workPane = key;
  wrap.append(template.content.cloneNode(true));
  setPaneShown(wrap, false);
  host.append(wrap);
  panes.set(key, wrap);
  titles.set(key, template.dataset.previewTitle || 'Preview');
  return wrap;
}

function warmPreviewImages(pane: HTMLElement) {
  if (canPrefetch()) {
    enqueueImages(paneImageSrcs(pane).filter((src) => src.startsWith('/ewu/')), { decode: true });
  }
}

function ensureViewPane(): HTMLElement | null {
  const ready = panes.get(VIEW_PANE);
  if (ready) return ready;
  const host = cacheHost();
  if (!host) return null;
  const wrap = document.createElement('div');
  wrap.dataset.workPane = VIEW_PANE;
  wrap.innerHTML = '<div class="detail-pane" data-view-mount></div>';
  setPaneShown(wrap, false);
  host.append(wrap);
  panes.set(VIEW_PANE, wrap);
  titles.set(VIEW_PANE, 'Preview');
  return wrap;
}

async function mountView(pane: HTMLElement) {
  const mount = pane.querySelector('[data-view-mount]');
  if (!(mount instanceof HTMLElement)) return;
  if (viewMounted) {
    window.dispatchEvent(new Event(VIEW_EVENT));
    return;
  }
  const [{ createElement }, { createRoot }, { default: EmbedViewer }] = await Promise.all([
    import('react'),
    import('react-dom/client'),
    import('@/components/EmbedViewer'),
  ]);
  if (viewMounted || !pane.hasAttribute('data-show')) return;
  createRoot(mount).render(createElement(EmbedViewer));
  viewMounted = true;
}

export function openPreparedView(href: string, push: boolean) {
  const raw = viewQueryFromHref(href, window.location.origin);
  if (!raw) return;
  const token = ++navigation;
  const key = previewKey(raw);
  const template = findPreviewTemplate(new URL(raw).href);
  const prepared = panes.get(key) ?? (template && preparePreviewPane(template));
  const show = () => {
    if (token !== navigation) return;
    const pane = prepared ?? ensureViewPane();
    if (!pane) return;
    const next = `/view?u=${encodeURIComponent(raw)}`;
    const here = `${window.location.pathname}${window.location.search}`;
    if (push && here !== next) history.pushState({ [WORK_STATE]: VIEW_PANE }, '', next);
    if (!showPrepared(prepared ? key : VIEW_PANE)) return;
    if (prepared && !prepared.querySelector('[data-preview-embed]')) return;
    requestAnimationFrame(() => {
      if (token !== navigation || !pane.hasAttribute('data-show')) return;
      if (prepared) loadPreviewFrame(pane);
      else void mountView(pane);
    });
  };

  const sheetPath = normalizeSheetPath(workSheet);
  const loaded = [...document.querySelectorAll<HTMLLinkElement>('link[rel="stylesheet"]')]
    .some((link) => normalizeSheetPath(link.href) === sheetPath && link.sheet);
  if (loaded) show();
  else void ensureSheet(workSheet).then(show);
}

function closeToHome(push: boolean, animateReturn = true) {
  ++navigation;
  if (viewMounted) window.dispatchEvent(new Event(VIEW_CLOSE_EVENT));
  const host = document.querySelector('[data-work-cache]');
  if (host) {
    const shell = host.closest('.split-shell');
    if (shell instanceof HTMLElement) shell.setAttribute('data-instant', '');
    for (const child of host.children) {
      if (child instanceof HTMLElement) {
        setPaneShown(child, false);
        unloadPreviewFrames(child);
      }
    }
  }
  hideDirectSlot(false);
  syncChrome(null, false, animateReturn);
  if (homeTitle) document.title = homeTitle;
  setPreviewTabIcon(null);
  if (push) history.pushState({ [WORK_STATE]: '' }, '', '/');
}

function onClick(event: Event) {
  if (!(event instanceof MouseEvent)) return;
  const target = event.target;
  if (!(target instanceof Element)) return;
  const anchor = target.closest('a[href]');
  if (!(anchor instanceof HTMLAnchorElement)) return;
  let url: URL;
  try {
    url = new URL(anchor.href, window.location.href);
  } catch {
    return;
  }

  if (
    shouldInterceptWorkClick({
      defaultPrevented: event.defaultPrevented,
      button: event.button,
      metaKey: event.metaKey,
      ctrlKey: event.ctrlKey,
      shiftKey: event.shiftKey,
      altKey: event.altKey,
      targetBlank: anchor.target === '_blank',
      download: anchor.hasAttribute('download'),
      origin: url.origin,
      pageOrigin: window.location.origin,
      pathname: url.pathname,
      href: url.href,
    })
  ) {
    const slug = workSlugFromHref(url.href, window.location.origin);
    if (!slug) return;
    event.preventDefault();
    const already = document.querySelector(
      `.split-shell[data-open][data-active="${slug}"]`
    );
    if (already && (panes.get(slug)?.hasAttribute('data-show') ||
      (slug === initialSlug && document.querySelector('[data-direct-slot]:not([hidden])')))) return;
    openPreparedWork(slug, true);
    return;
  }

  if (
    shouldInterceptViewClick({
      defaultPrevented: event.defaultPrevented,
      button: event.button,
      metaKey: event.metaKey,
      ctrlKey: event.ctrlKey,
      shiftKey: event.shiftKey,
      altKey: event.altKey,
      targetBlank: anchor.target === '_blank',
      download: anchor.hasAttribute('download'),
      origin: url.origin,
      pageOrigin: window.location.origin,
      pathname: url.pathname,
      href: url.href,
    })
  ) {
    event.preventDefault();
    openPreparedView(url.href, true);
    return;
  }

  if (
    startedOnHome &&
    url.origin === window.location.origin &&
    url.pathname === '/' &&
    !event.defaultPrevented &&
    event.button === 0 &&
    !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey &&
    anchor.target !== '_blank' && !anchor.hasAttribute('download') &&
    document.querySelector('.split-shell[data-open]')
  ) {
    event.preventDefault();
    const home = overlayHomeAction(url.href, window.location.origin);
    if (home === 'hire') {
      goToHireContact(event);
      return;
    }
    if (history.state && history.state[WORK_STATE]) history.back();
    else closeToHome(true);
  }
}

function onIntent(event: Event) {
  const target = event.target;
  if (!(target instanceof Element)) return;
  const anchor = target.closest('a[href]');
  if (!(anchor instanceof HTMLAnchorElement)) return;
  const slug = workSlugFromHref(anchor.href, window.location.origin);
  if (slug) {
    if (event.type !== 'pointerover') primeWorkCover(anchor);
    void ensureSheet(workSheet);
    void prepareSlug(slug, true);
  }
  const raw = viewQueryFromHref(anchor.href, window.location.origin);
  if (raw) {
    const template = findPreviewTemplate(new URL(raw).href);
    const pane = template && preparePreviewPane(template);
    if (pane) warmPreviewImages(pane);
    void ensureSheet(workSheet);
  }
}

function onPop() {
  const slug = workSlugFromPathname(window.location.pathname);
  if (slug) {
    openPreparedWork(slug, false);
    return;
  }
  if (viewQueryFromHref(window.location.href, window.location.origin)) {
    if (window.location.href === initialHref && !startedOnHome) {
      ++navigation;
      const host = cacheHost();
      for (const child of host?.children ?? []) {
        if (!(child instanceof HTMLElement)) continue;
        setPaneShown(child, false);
        unloadPreviewFrames(child);
      }
      hideDirectSlot(false);
      syncChrome(VIEW_PANE, true);
      const mount = document.querySelector('[data-direct-preview]');
      if (mount) {
        const title = findPreviewTemplate(new URLSearchParams(location.search).get('u') || '')?.dataset.previewTitle;
        if (title) document.title = title;
        setPreviewTabIcon(previewPaneIcon(mount));
        loadPreviewFrame(mount);
      }
    } else openPreparedView(window.location.href, false);
    return;
  }
  if (window.location.pathname === '/') closeToHome(false);
}

export function bootWorkRoute() {
  if (booted) return;
  booted = true;
  startedOnHome = window.location.pathname === '/';
  if (startedOnHome) {
    homeTitle = document.title;
    // Wide projects temporarily replace the root scrollport with two panes.
    // Native history would otherwise remember the clamped root offset (zero).
    history.scrollRestoration = 'manual';
    ensureShell();
  }
  const initial = workSlugFromPathname(window.location.pathname);
  const initialRail = document.querySelector<HTMLElement>('.split-main');
  // The static direct rail is usable before the lazy router starts.
  if (initial && initialRail && !narrow.matches) railScroll = initialRail.scrollTop;
  if (initial) syncChrome(initial, true);
  initialRail?.addEventListener('scroll', (event) => {
    const main = event.currentTarget;
    const shell = document.querySelector<HTMLElement>('.split-shell');
    if (main instanceof HTMLElement && shell && railActive && currentWideRail(shell)) {
      railScroll = main.scrollTop;
    }
  }, { passive: true });
  let previousWide = !narrow.matches;
  narrow.addEventListener('change', () => {
    const shell = document.querySelector<HTMLElement>('.split-shell');
    if (shell) {
      const wasWide = shell.hasAttribute('data-open') && shell.dataset.active !== VIEW_PANE && previousWide;
      syncRail(shell, wasWide);
    }
    previousWide = !narrow.matches;
  });

  window.addEventListener(CLOSE_WORK_EVENT, () => {
    if (startedOnHome) closeToHome(false, false);
  });
  document.addEventListener('click', onClick);
  document.addEventListener('pointerdown', onIntent, { passive: true });
  document.addEventListener('pointerover', onIntent, { passive: true });
  document.addEventListener('focusin', onIntent, { passive: true });
  window.addEventListener('popstate', onPop);

  const templates = [...document.querySelectorAll<HTMLTemplateElement>('template[data-prepared-view]')];
  if (templates.length) {
    if (canPrefetch()) void ensureSheet(workSheet);
    for (const template of templates) preparePreviewPane(template);
  }
  if (startedOnHome) {
    warmNearbyProjects();
    return;
  }
  if (initial) warmNearbyProjects();
}
