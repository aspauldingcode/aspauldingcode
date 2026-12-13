import { CLOSE_WORK_EVENT, HIRE_HREF, markHireIntent } from '@/lib/hireIntent';
import { scheduleScrollToHomeSection } from '@/lib/scrollHomeSection';

export const HIRE_COPY =
  'Available for internships or full-time. Systems Software Engineer, Platform Engineer, or Developer Tools Engineer.';

const IDLE = 0;
const TRAVEL = 1;
const DOCKED = 2;

type Box = { left: number; top: number; width: number; height: number };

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

function lerp(a: number, b: number, t: number) {
  return a + (b - a) * t;
}

function boxOf(el: Element): Box {
  const r = el.getBoundingClientRect();
  return { left: r.left, top: r.top, width: r.width, height: r.height };
}

type PinRect = { left: number; width: number };

/** Sticky hire bar matches the centered wrap. Overlay must not go 100vw. */
export function hireBarPin(
  wrap: PinRect | null,
  main: PinRect | null,
  overlay: boolean
): { left: string; width: string } {
  if (wrap && wrap.width >= 2) {
    return { left: `${wrap.left}px`, width: `${wrap.width}px` };
  }
  if (!overlay && main && main.width >= 2) {
    return { left: `${main.left}px`, width: `${main.width}px` };
  }
  return { left: '0px', width: '100%' };
}

export type HireMeEls = {
  host: HTMLElement;
  destLead: HTMLElement;
  destHire: HTMLElement;
  heroHire: HTMLElement;
  fly: HTMLElement;
};

/** Hire me next to the name. The pair rides into the banner as one group. */
export function initHireMe(els: HireMeEls): () => void {
  const { host, destLead, destHire, heroHire, fly } = els;
  const bar = host.querySelector('.hire-bar');
  const dest = destLead.querySelector('.hire-bar-name');
  const flyName = fly.querySelector('.hire-group-fly-name');
  const flyHire = fly.querySelector('.hire-me');
  const hero = document.querySelector('h1.hero-title');
  const heroRow = hero?.closest('.hero-name');
  const flyHireEl = flyHire;

  // This is the actual homepage; direct routes do not render this component.
  const wrap = hero?.closest('.wrap');
  if (
    !(dest instanceof HTMLElement) ||
    !(bar instanceof HTMLElement) ||
    !(flyName instanceof HTMLElement) ||
    !(flyHireEl instanceof HTMLElement) ||
    !(hero instanceof HTMLElement) ||
    !(heroRow instanceof HTMLElement) ||
    !(wrap instanceof HTMLElement)
  ) {
    return () => {};
  }

  const homeWrap = wrap;
  const hostEl = host;
  const destLeadEl = destLead;
  const destEl = dest;
  const destHireEl = destHire;
  const heroHireEl = heroHire;
  const barEl = bar;
  const flyEl = fly;
  const flyNameEl = flyName;
  const flyHireNode = flyHireEl;
  const heroEl = hero;
  const heroRowEl = heroRow;

  const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
  let phase = -1;
  let raf = 0;
  let geometry: { from: Box; to: Box; hire: Box; toHire: Box; distance: number } | null = null;
  let stackBarW = -1;

  const probe = document.createElement('p');
  probe.className = 'hire-bar-copy';
  probe.replaceChildren(
    document.createTextNode(`${HIRE_COPY} `),
    Object.assign(document.createElement('a'), {
      className: 'ctrl-link resume-print',
      textContent: 'Resume',
    })
  );
  const measure = document.createElement('div');
  measure.setAttribute('aria-hidden', 'true');
  measure.style.cssText =
    'position:fixed;left:0;top:0;width:0;height:0;overflow:hidden;clip-path:inset(50%);pointer-events:none;';
  measure.append(probe);
  document.body.append(measure);

  function countLines(el: HTMLElement) {
    const range = document.createRange();
    range.selectNodeContents(el);
    const tops = new Set<number>();
    for (const rect of range.getClientRects()) {
      if (rect.width < 2 || rect.height < 2) continue;
      tops.add(Math.round(rect.top));
    }
    if (tops.size) return tops.size;
    const lh = parseFloat(getComputedStyle(el).lineHeight) || 16;
    return Math.max(1, Math.round(el.getBoundingClientRect().height / lh));
  }

  function syncStack() {
    const width = barEl.clientWidth;
    if (width === stackBarW) return;
    stackBarW = width;
    const cs = getComputedStyle(barEl);
    const pad = parseFloat(cs.paddingLeft) + parseFloat(cs.paddingRight);
    const gap = parseFloat(cs.columnGap) || 0;
    const leadGap =
      parseFloat(getComputedStyle(destLeadEl).columnGap) ||
      parseFloat(getComputedStyle(destLeadEl).gap) ||
      0;
    const available = width - pad - destEl.offsetWidth - destHireEl.offsetWidth - leadGap - gap;
    probe.style.width = `${Math.max(available, 0)}px`;
    const stack = available < 8 || countLines(probe) >= 3;
    barEl.classList.toggle('is-stack', stack);
    hostEl.classList.toggle('is-stack', stack);
  }

  function measureGeometry(scroll: number) {
    const { left, width } = hireBarPin(boxOf(homeWrap), null, false);
    if (hostEl.style.left !== left) hostEl.style.left = left;
    if (hostEl.style.width !== width) hostEl.style.width = width;
    syncStack();
    const from = boxOf(heroEl);
    const to = boxOf(destEl);
    if (from.width < 2 || to.width < 2) return null;
    from.top += scroll;
    return {
      from, to, hire: boxOf(heroHireEl), toHire: boxOf(destHireEl),
      distance: Math.max(1, from.top - to.top),
    };
  }

  function setPhase(next: number) {
    if (next === phase) return;
    phase = next;
    hostEl.classList.toggle('is-on', next !== IDLE);
    if (next === IDLE) hostEl.setAttribute('aria-hidden', 'true');
    else hostEl.removeAttribute('aria-hidden');
    heroRowEl.classList.toggle('is-group-hidden', next !== IDLE);
    destLeadEl.classList.toggle('is-group-hidden', next !== DOCKED);
    flyEl.classList.toggle('is-live', next === TRAVEL);
    destEl.tabIndex = destHireEl.tabIndex = next === DOCKED ? 0 : -1;
    if (next !== TRAVEL) {
      flyEl.style.transform = '';
      flyNameEl.style.transform = '';
      flyHireNode.style.transform = '';
    }
  }

  /** One t drives name and Hire me. Scroll keeps Y on the live title. */
  function place(
    t: number,
    from: Box,
    scroll: number,
    to: Box,
    fromHire: Box,
    toHire: Box
  ) {
    if (from.width < 2 || to.width < 2) return;
    const u = Math.min(1, Math.max(0, t));
    const scale = lerp(1, to.width / Math.max(from.width, 1), u);
    const gap = lerp(
      fromHire.left - from.left - from.width,
      toHire.left - to.left - to.width,
      u
    );
    flyEl.style.transform = `translate3d(${lerp(from.left, to.left, u)}px,${
      from.top - scroll
    }px,0)`;
    flyNameEl.style.transform = `scale(${scale})`;
    flyHireNode.style.transform = `translate3d(${from.width * scale + gap}px,${
      (from.height * scale - fromHire.height) / 2
    }px,0)`;
  }

  function sync() {
    raf = 0;
    if (document.body.classList.contains('work-open')) return;
    const scroll = Math.max(0, window.scrollY);
    geometry ??= measureGeometry(scroll);
    if (!geometry || scroll <= 1 || (motion.matches && scroll < geometry.distance)) {
      setPhase(IDLE);
    } else if (scroll >= geometry.distance) {
      setPhase(DOCKED);
    } else {
      const { from, to, hire, toHire, distance } = geometry;
      place(scroll / distance, from, scroll, to, hire, toHire);
      setPhase(TRAVEL);
    }
  }

  function onScroll() {
    if (!raf) raf = requestAnimationFrame(sync);
  }

  function onResize() {
    geometry = null;
    stackBarW = -1;
    onScroll();
  }

  const ro = new ResizeObserver(onResize);
  for (const element of [wrap, heroEl, heroHireEl, destEl, destHireEl]) ro.observe(element);

  // Route chrome is switched by CSS. Restore the homepage's scroll phase before
  // the next paint; never measure a bar while the detail pane is covering it.
  const routeMo = new MutationObserver(() => {
    if (raf) cancelAnimationFrame(raf);
    sync();
  });
  routeMo.observe(document.body, { attributes: true, attributeFilter: ['class'] });

  window.addEventListener('scroll', onScroll, { passive: true });
  window.addEventListener('resize', onResize, { passive: true });
  motion.addEventListener('change', onScroll);
  const fonts = document.fonts;
  fonts?.addEventListener('loadingdone', onResize);
  sync();

  return () => {
    cancelAnimationFrame(raf);
    window.removeEventListener('scroll', onScroll);
    window.removeEventListener('resize', onResize);
    motion.removeEventListener('change', onScroll);
    fonts?.removeEventListener('loadingdone', onResize);
    routeMo.disconnect();
    ro.disconnect();
    measure.remove();
    heroRowEl.classList.remove('is-group-hidden');
  };
}
