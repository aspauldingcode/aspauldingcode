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

/** Opening a preview completes only the part of the flyout not yet traveled. */
export function previewDockDuration(progress: number): number {
  return Math.round(220 * (1 - Math.max(0, Math.min(1, progress))));
}

type DockStart = () => void;
let readPreviewDock: (() => DockStart | undefined) | undefined;
const previewAnimations = new Set<Animation>();

export function cancelPreviewDock() {
  for (const animation of previewAnimations) animation.cancel();
  previewAnimations.clear();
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
    const progress = native ? navProgress(window.scrollY, distance, false) : Math.max(0, last);
    const duration = previewDockDuration(progress);
    // Normal scrolled project clicks should not read styles or start any motion.
    if (!duration) return;

    // An elastic pull can move the sticky origin down. Carry that origin into
    // the first frame of the viewport-fixed preview instead of snapping it up.
    const lift = header.getBoundingClientRect().top;
    const poses = dockPoses.flatMap(([selector, property, to]) => {
      const element = header.querySelector<HTMLElement>(selector);
      if (!element) return [];
      const value = getComputedStyle(element)[property];
      const from = element === headerRow && lift
        ? 'translateY(' + lift + 'px)' + (value === 'none' ? '' : ' ' + value)
        : value;
      return [{ element, property, to, from }];
    });
    return () => {
      // Work is already visible. Animate the same live navbar, not a snapshot
      // or an overlay that would cover the working preview controls.
      for (const { element, property, from, to } of poses) {
        const frames: Keyframe[] = [{ [property]: from }, { [property]: to }];
        if (property === 'opacity' && progress < 0.75) {
          frames.splice(1, 0, { opacity: from, offset: (0.75 - progress) / (1 - progress) });
        }
        const animation = element.animate(frames, {
          id: 'preview-dock',
          duration,
          easing: 'cubic-bezier(.2, .7, .3, 1)',
        });
        previewAnimations.add(animation);
        animation.onfinish = animation.oncancel = () => previewAnimations.delete(animation);
      }
    };
  };

  bindMode();
  header.setAttribute('data-nav-ready', '');
  window.addEventListener('resize', resize, { passive: true });
  window.addEventListener('pageshow', resize, { passive: true });
  motion.addEventListener('change', bindMode);
}
