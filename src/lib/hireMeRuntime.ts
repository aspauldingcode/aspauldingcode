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

/** Fallback: one progress update per scroll frame, no geometry reads on scroll. */
export function initHireMe() {
  const nav = document.querySelector<HTMLElement>('[data-site-header][data-home-nav]');
  const slot = document.querySelector<HTMLElement>('[data-nav-hero]');
  if (!nav || !slot || nav.hasAttribute('data-nav-ready')) return;
  const header = nav;
  const hero = slot;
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
    if (native && !motion.matches) return;
    const r = hero.getBoundingClientRect();
    distance = r.top + window.scrollY + (r.height - header.offsetHeight) / 2;
    if (!CSS.supports('transform: scale(calc(10px / 5px))')) {
      const compact = header.querySelector('.site-header-title');
      const base = compact && parseFloat(getComputedStyle(compact).fontSize);
      if (base) header.style.setProperty('--nav-title-scale', String(parseFloat(getComputedStyle(hero).fontSize) / base));
    }
    cancelAnimationFrame(raf);
    update();
  }

  function bindMode() {
    if (!native || motion.matches) window.addEventListener('scroll', schedule, { passive: true });
    else window.removeEventListener('scroll', schedule);
    resize();
  }

  bindMode();
  header.setAttribute('data-nav-ready', '');
  window.addEventListener('resize', resize, { passive: true });
  window.addEventListener('pageshow', resize, { passive: true });
  motion.addEventListener('change', bindMode);
}
