import { CLOSE_WORK_EVENT, HIRE_HREF, markHireIntent } from '@/lib/hireIntent';
import { scheduleScrollToHomeSection } from '@/lib/scrollHomeSection';

export function goToHireContact(event: Event) {
  event.preventDefault();
  window.dispatchEvent(new Event(CLOSE_WORK_EVENT));
  if (!document.querySelector('.split-shell[data-home-shell]') && window.location.pathname !== '/') {
    window.location.assign(HIRE_HREF);
    return;
  }
  markHireIntent();
  scheduleScrollToHomeSection('contact');
}

function nativeScrollMotion() {
  return CSS.supports('animation-timeline: scroll(root block)') &&
    CSS.supports('animation-range: 0px 50px') &&
    CSS.supports('transform: scale(calc(10px / 5px))');
}

export function navProgress(scroll: number, distance: number, reduced: boolean): number {
  const t = Math.max(0, Math.min(1, scroll / Math.max(1, distance)));
  return reduced && t < 1 ? 0 : t;
}

/** Near the end, allow a few displayed frames rather than a sub-frame snap. */
export function previewDockDuration(progress: number): number {
  if (progress >= 1) return 0;
  return Math.max(110, Math.round(220 * (1 - Math.max(0, progress))));
}

type DockStart = () => void;
let readPreviewDock: (() => DockStart | undefined) | undefined;
let clearPreviewDock: (() => void) | undefined;

export function cancelPreviewDock() {
  const clear = clearPreviewDock;
  clearPreviewDock = undefined;
  clear?.();
}

export function capturePreviewDock(): DockStart | undefined {
  return readPreviewDock?.();
}

const dockPoses = [
  ['.site-header-row', 'transform', 'translate3d(0px, 0px, 0px)'],
  ['.site-header-title', 'transform', 'scale(1)'],
  ['.site-header-action', 'transform', 'translate3d(var(--site-header-gap), -50%, 0)'],
  ['.site-header-bg', 'opacity', '1'],
] as const;

/** Fallback: one progress update per scroll frame, no geometry reads on scroll. */
export function initHireMe() {
  const nav = document.querySelector<HTMLElement>('[data-site-header][data-home-nav]');
  const slot = document.querySelector<HTMLElement>('[data-nav-hero]');
  const row = nav?.querySelector<HTMLElement>('.site-header-row');
  if (!nav || !slot || !row || nav.hasAttribute('data-nav-ready')) return;
  const header = nav;
  const hero = slot;
  const headerRow = row;
  const motion = matchMedia('(prefers-reduced-motion: reduce)');
  const native = nativeScrollMotion();
  let distance = 1;
  let last = -1;
  let raf = 0;

  function update() {
    raf = 0;
    if (native && !motion.matches) return;
    const t = navProgress(window.scrollY, distance, motion.matches);
    if (t === last) return;
    last = t;
    header.style.setProperty('--nav-scroll', String(t));
  }

  function schedule() {
    if (!raf) raf = requestAnimationFrame(update);
  }

  function resize() {
    const r = hero.getBoundingClientRect();
    distance = r.top + window.scrollY + (r.height - headerRow.offsetHeight) / 2;
    if (!CSS.supports('transform: scale(calc(10px / 5px))')) {
      const compact = header.querySelector('.site-header-title');
      const base = compact && parseFloat(getComputedStyle(compact).fontSize);
      if (base) header.style.setProperty('--nav-title-scale', String(parseFloat(getComputedStyle(hero).fontSize) / base));
    }
    cancelAnimationFrame(raf);
    update();
  }

  function bindMode() {
    if (motion.matches) cancelPreviewDock();
    if (!native || motion.matches) window.addEventListener('scroll', schedule, { passive: true });
    else window.removeEventListener('scroll', schedule);
    resize();
  }

  readPreviewDock = () => {
    if (motion.matches || typeof header.animate !== 'function') return;
    // The on-screen transform and scrollY can disagree at the end of a touch
    // gesture. Use the pose that was rendered, not an inferred scroll fraction.
    const rowTransform = getComputedStyle(headerRow).transform;
    const travel = rowTransform === 'none' ? 0 : new DOMMatrixReadOnly(rowTransform).m42;
    if (travel < 0.25) return;
    const lift = header.getBoundingClientRect().top;
    const progress = 1 - navProgress(travel + lift, distance, false);
    const duration = previewDockDuration(progress);

    const poses = dockPoses.flatMap(([selector, property, to]) => {
      const element = header.querySelector<HTMLElement>(selector);
      if (!element) return [];
      const value = element === headerRow ? rowTransform : getComputedStyle(element)[property];
      const from = element === headerRow && lift
        ? 'translateY(' + lift + 'px)' + (value === 'none' ? '' : ' ' + value)
        : value;
      return [{ element, property, to, from }];
    });
    return () => {
      cancelPreviewDock();
      // The pane is already visible. Hold the old pose even if WebKit drops
      // the scroll timeline one commit before the time-based animation starts.
      const animations = poses.map(({ element, property, from, to }) => {
        element.style.setProperty(property, from);
        const frames: Keyframe[] = [{ [property]: from }, { [property]: to }];
        if (property === 'opacity' && progress < 0.75) {
          frames.splice(1, 0, { opacity: from, offset: (0.75 - progress) / (1 - progress) });
        }
        const animation = element.animate(frames, {
          id: 'preview-dock',
          duration,
          easing: 'cubic-bezier(.2, .4, .25, 1)',
          fill: 'both',
        });
        animation.pause();
        animation.currentTime = 0;
        return animation;
      });

      const start = requestAnimationFrame(timestamp => {
        // Start all properties on the same document-timeline sample.
        for (const animation of animations) animation.startTime = timestamp;
        void Promise.all(animations.map(animation => animation.finished)).then(() => {
          if (clearPreviewDock === clear) cancelPreviewDock();
        }, () => {});
      });
      const clear = () => {
        cancelAnimationFrame(start);
        for (const { element, property } of poses) element.style.removeProperty(property);
        for (const animation of animations) animation.cancel();
      };
      clearPreviewDock = clear;
    };
  };

  bindMode();
  header.setAttribute('data-nav-ready', '');
  window.addEventListener('resize', resize, { passive: true });
  window.addEventListener('pageshow', resize, { passive: true });
  motion.addEventListener('change', bindMode);
}
