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

function scrollTop(main: Element | null) {
  const pane = main instanceof HTMLElement ? main.scrollTop : 0;
  return Math.max(pane, window.scrollY);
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

  const shellEl = () => {
    const el = document.querySelector('.split-shell');
    return el instanceof HTMLElement ? el : null;
  };
  const mainEl = () => {
    const el = document.querySelector('.split-main');
    return el instanceof HTMLElement ? el : null;
  };
  const wrapEl = () => {
    const main = mainEl();
    const el = main?.querySelector('.wrap') ?? document.querySelector('.wrap');
    return el instanceof HTMLElement ? el : null;
  };
  if (
    !(dest instanceof HTMLElement) ||
    !(bar instanceof HTMLElement) ||
    !(flyName instanceof HTMLElement) ||
    !(flyHireEl instanceof HTMLElement) ||
    !(hero instanceof HTMLElement) ||
    !(heroRow instanceof HTMLElement)
  ) {
    return () => {};
  }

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

  const narrow = window.matchMedia('(max-width: 63.999rem)');
  const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
  let phase = -1;
  let restGap = 1;
  let raf = 0;
  let settle = 0;
  let scrolling = false;
  let destBox: Box | null = null;
  let destHireBox: Box | null = null;
  let wasDetail = false;
  let pinnedLeft = '';
  let pinnedWidth = '';
  let stackBarW = -1;
  let chromeH = '';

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

  const columnOpen = () => Boolean(shellEl()?.hasAttribute('data-open'));
  const overlayOpen = () => {
    const shell = shellEl();
    return Boolean(shell?.hasAttribute('data-home-shell') && shell.hasAttribute('data-open'));
  };

  // Narrow detail routes have their own in-flow header; only the wide overlay
  // needs the floating hire bar or its measured height.
  const mobileDetailOpen = () => narrow.matches && columnOpen();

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

  function pinWrap() {
    if (overlayOpen()) {
      const pane = document.querySelector('[data-work-pane][data-show]');
      const workWrap = pane?.querySelector('.wrap');
      if (workWrap instanceof HTMLElement && workWrap.clientWidth >= 2) return workWrap;
    }
    return wrapEl();
  }

  function pin() {
    if (mobileDetailOpen()) return;
    hostEl.hidden = false;
    const main = mainEl();
    const wrap = pinWrap();
    const wrapBox = wrap && wrap.clientWidth >= 2 ? wrap.getBoundingClientRect() : null;
    const { left, width } = hireBarPin(
      wrapBox ? { left: wrapBox.left, width: wrapBox.width } : null,
      main && main.clientWidth >= 2
        ? { left: main.getBoundingClientRect().left, width: main.clientWidth }
        : null,
      overlayOpen()
    );
    if (pinnedLeft !== left) {
      pinnedLeft = left;
      hostEl.style.left = left;
    }
    if (pinnedWidth !== width) {
      pinnedWidth = width;
      hostEl.style.width = width;
    }
    syncStack();
    writeChrome();
  }

  function rowHeight(el: Element | null) {
    if (!(el instanceof HTMLElement)) return 0;
    if (getComputedStyle(el).display === 'none') return 0;
    return el.offsetHeight;
  }

  function writeChrome() {
    if (narrow.matches || !overlayOpen() || !hostEl.classList.contains('is-on')) {
      if (!chromeH) return;
      chromeH = '';
      document.documentElement.style.removeProperty('--hire-chrome');
      return;
    }
    const h = Math.min(rowHeight(barEl), 220);
    const next = h > 8 ? `${h}px` : '';
    if (next === chromeH) return;
    chromeH = next;
    if (next) document.documentElement.style.setProperty('--hire-chrome', next);
    else document.documentElement.style.removeProperty('--hire-chrome');
  }

  function measureRest() {
    pin();
    const a = heroEl.getBoundingClientRect();
    const destNow = readDest();
    if (a.width > 2 && destNow) restGap = Math.max(a.top - destNow.to.top, 1);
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

  function readDest() {
    const to = boxOf(destEl);
    const hire = boxOf(destHireEl);
    if (to.width > 2) {
      destBox = to;
      destHireBox = hire;
    }
    return destBox && destHireBox ? { to: destBox, hire: destHireBox } : null;
  }

  /** One t drives name and Hire me. Scroll keeps Y on the live title. */
  function place(
    t: number,
    from: Box,
    to: Box,
    fromHire: Box,
    toHire: Box,
    stickY = false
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
      stickY ? from.top : lerp(from.top, to.top, u)
    }px,0)`;
    flyNameEl.style.transform = `scale(${scale})`;
    flyHireNode.style.transform = `translate3d(${from.width * scale + gap}px,${
      (from.height * scale - fromHire.height) / 2
    }px,0)`;
  }

  function sync() {
    if (mobileDetailOpen()) {
      setPhase(IDLE);
      writeChrome();
      return;
    }
    pin();

    if (overlayOpen()) {
      wasDetail = true;
      if (phase !== DOCKED) setPhase(DOCKED);
      writeChrome();
      return;
    }
    if (wasDetail) wasDetail = false;

    const st = scrollTop(mainEl());
    if (st <= 1) {
      if (phase !== IDLE) {
        setPhase(IDLE);
        measureRest();
      }
      return;
    }
    const from = boxOf(heroEl);
    const destNow = readDest();
    if (!destNow || from.width < 2) return;
    const { to, hire: toHire } = destNow;
    if (motion.matches && from.top > to.top) {
      if (phase !== IDLE) {
        setPhase(IDLE);
        measureRest();
      }
      return;
    }
    if (from.top <= to.top) {
      setPhase(DOCKED);
      return;
    }
    if (motion.matches) {
      if (phase !== IDLE) setPhase(IDLE);
      return;
    }
    const t = Math.min(1, Math.max(0, 1 - (from.top - to.top) / restGap));
    if (t <= 0) {
      if (phase !== IDLE) {
        setPhase(IDLE);
        measureRest();
      }
      return;
    }
    setPhase(TRAVEL);
    place(t, from, to, boxOf(heroHireEl), toHire, true);
  }

  function onScroll() {
    scrolling = true;
    window.clearTimeout(settle);
    settle = window.setTimeout(() => {
      scrolling = false;
      sync();
    }, 120);
    if (raf) return;
    const tick = () => {
      sync();
      raf = scrolling ? requestAnimationFrame(tick) : 0;
    };
    raf = requestAnimationFrame(tick);
  }

  function onResize() {
    stackBarW = -1;
    pinnedLeft = '';
    pinnedWidth = '';
    destBox = null;
    destHireBox = null;
    measureRest();
    sync();
  }

  let listenedMain: HTMLElement | null = null;
  let observedShell: HTMLElement | null = null;
  const mo = new MutationObserver(sync);
  const ro = new ResizeObserver(onResize);
  const chromeRo = new ResizeObserver(() => writeChrome());

  function bindShell() {
    const shell = shellEl();
    const main = mainEl();
    const wrap = wrapEl();
    if (shell && shell !== observedShell) {
      mo.disconnect();
      mo.observe(shell, {
        attributes: true,
        attributeFilter: ['data-open', 'data-home-shell'],
      });
      observedShell = shell;
    }
    if (main !== listenedMain) {
      if (listenedMain) {
        listenedMain.removeEventListener('scroll', onScroll);
        listenedMain.removeEventListener('scrollend', onScroll);
        ro.unobserve(listenedMain);
      }
      listenedMain = main;
      if (main) {
        main.addEventListener('scroll', onScroll, { passive: true });
        main.addEventListener('scrollend', onScroll, { passive: true });
        ro.observe(main);
      }
    }
    if (wrap) ro.observe(wrap);
    const workWrap = pinWrap();
    if (workWrap && workWrap !== wrap) ro.observe(workWrap);
  }

  measureRest();
  window.addEventListener('scroll', onScroll, { passive: true });
  window.addEventListener('scrollend', onScroll, { passive: true });
  window.addEventListener('resize', onResize, { passive: true });
  narrow.addEventListener('change', sync);
  chromeRo.observe(hostEl);
  bindShell();
  const bodyMo = new MutationObserver(() => {
    bindShell();
    sync();
  });
  bodyMo.observe(document.body, { childList: true });
  const fonts = document.fonts;
  fonts?.ready.then(() => {
    stackBarW = -1;
    syncStack();
  });
  sync();

  return () => {
    cancelAnimationFrame(raf);
    window.clearTimeout(settle);
    window.removeEventListener('scroll', onScroll);
    window.removeEventListener('scrollend', onScroll);
    if (listenedMain) {
      listenedMain.removeEventListener('scroll', onScroll);
      listenedMain.removeEventListener('scrollend', onScroll);
    }
    window.removeEventListener('resize', onResize);
    narrow.removeEventListener('change', sync);
    mo.disconnect();
    bodyMo.disconnect();
    ro.disconnect();
    chromeRo.disconnect();
    document.documentElement.style.removeProperty('--hire-chrome');
    measure.remove();
    heroRowEl.classList.remove('is-group-hidden');
  };
}
