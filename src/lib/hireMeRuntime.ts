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
let readPreviewReturn: (() => DockStart | undefined) | undefined;
let clearPreviewDock: (() => void) | undefined;

export function cancelPreviewDock() {
  const clear = clearPreviewDock;
  clearPreviewDock = undefined;
  clear?.();
}

export function capturePreviewDock(): DockStart | undefined {
  return readPreviewDock?.();
}

export function capturePreviewReturn(): DockStart | undefined {
  return readPreviewReturn?.();
}

const dockPoses = [
  ['.site-header-pair', 'transform', 'translate3d(0px, 0px, 0px)'],
  ['.site-header-title', 'transform', 'scale(var(--nav-title-min-scale))'],
  ['.site-header-action', 'transform', 'translate3d(calc(var(--site-header-gap) + (var(--nav-title-min-scale) - 1) * var(--nav-title-width)), -50%, 0)'],
  ['.site-header-bg', 'opacity', '1'],
] as const;

type NavPose = {
  element: HTMLElement;
  property: 'opacity' | 'transform';
  from: string;
  docked: string;
};

function holdNavPose(poses: NavPose[], onClear?: () => void) {
  cancelPreviewDock();
  const animations: Animation[] = [];
  let nextFrame = 0;
  function write(up: boolean) {
    for (const { element, property, from } of poses) {
      if (up) element.style.setProperty(property, from);
      else element.style.removeProperty(property);
    }
  }
  const clear = () => {
    cancelAnimationFrame(nextFrame);
    write(false);
    for (const animation of animations) animation.cancel();
    onClear?.();
  };
  const finish = () => {
    if (clearPreviewDock === clear) cancelPreviewDock();
  };
  const afterFrame = (callback: FrameRequestCallback) => {
    nextFrame = requestAnimationFrame(callback);
  };
  function play(id: 'preview-dock' | 'preview-return', duration: number, target: string[], fadeHold = 0) {
    poses.forEach(({ element, property, from }, i) => {
      const frames: Keyframe[] = [{ [property]: from }, { [property]: target[i] }];
      if (property === 'opacity' && fadeHold > 0) {
        frames.splice(1, 0, { opacity: from, offset: fadeHold });
      }
      const animation = element.animate(frames, {
        id,
        duration,
        easing: 'cubic-bezier(.2, .4, .25, 1)',
        fill: 'both',
      });
      animation.pause();
      animation.currentTime = 0;
      animations.push(animation);
    });
    afterFrame(timestamp => {
      // A busy frame can carry an older timestamp. Don't spend the motion
      // budget before the browser has had a chance to show the held pose.
      const startTime = Math.max(timestamp, performance.now());
      for (const animation of animations) animation.startTime = startTime;
      void Promise.all(animations.map(animation => animation.finished)).then(finish, () => {});
    });
  }
  // Pin the visible pose even if the compositor releases the old timeline
  // a frame before installing the new one.
  write(true);
  clearPreviewDock = clear;
  return { write, finish, afterFrame, play };
}

function addLift(transform: string, lift: number) {
  return lift ? 'translateY(' + lift + 'px)' + (transform === 'none' ? '' : ' ' + transform) : transform;
}

/** Fallback: one progress update per scroll frame, no geometry reads on scroll. */
export function initHireMe() {
  const nav = document.querySelector<HTMLElement>('[data-site-header][data-home-nav]');
  const slot = document.querySelector<HTMLElement>('[data-nav-hero]');
  const row = nav?.querySelector<HTMLElement>('.site-header-row');
  const pair = nav?.querySelector<HTMLElement>('.site-header-pair');
  const title = nav?.querySelector<HTMLElement>('.site-header-title');
  if (!nav || !slot || !row || !pair || !title || nav.hasAttribute('data-nav-ready')) return;
  const header = nav;
  const hero = slot;
  const headerRow = row;
  const headerPair = pair;
  const headerTitle = title;
  const motion = matchMedia('(prefers-reduced-motion: reduce)');
  const native = nativeScrollMotion();
  let distance = 1;
  let last = -1;
  let raf = 0;
  let expanded = false;

  function markTitleRest(t: number) {
    const atHero = t === 0;
    if (atHero !== expanded) {
      expanded = atHero;
      header.toggleAttribute('data-title-expanded', atHero);
    }
  }

  function update() {
    raf = 0;
    const t = navProgress(window.scrollY, distance, motion.matches);
    // Native engines still animate on the compositor. Only endpoint crossings
    // update this attribute, never write animation progress or measure layout.
    markTitleRest(t);
    if (native && !motion.matches) return;
    if (t === last) return;
    last = t;
    header.style.setProperty('--nav-scroll', String(t));
  }

  function schedule() {
    if (native && !motion.matches) {
      // No per-frame JavaScript progress or requestAnimationFrame on native
      // timelines. Only switch the resting text layer at the top boundary.
      markTitleRest(window.scrollY <= 0 ? 0 : 1);
      return;
    }
    if (!raf) raf = requestAnimationFrame(update);
  }

  let titleWidth = 0;
  function setTitleWidth(width: number) {
    if (width > 0 && Math.abs(width - titleWidth) > .01) {
      titleWidth = width;
      header.style.setProperty('--nav-title-width', `${width}px`);
    }
  }

  function resize() {
    const width = parseFloat(getComputedStyle(headerTitle).width);
    const r = hero.getBoundingClientRect();
    distance = r.top + window.scrollY + (r.height - headerRow.offsetHeight) / 2;
    if (!CSS.supports('transform: scale(calc(10px / 5px))')) {
      // The title itself is now laid out at hero size; resolve the compact
      // rem token rather than measuring the largest raster as its own base.
      const compactRem = parseFloat(getComputedStyle(header).getPropertyValue('--nav-title-size'));
      const base = compactRem * parseFloat(getComputedStyle(document.documentElement).fontSize);
      if (base) header.style.setProperty('--nav-title-scale', String(parseFloat(getComputedStyle(hero).fontSize) / base));
    }
    setTitleWidth(width);
    cancelAnimationFrame(raf);
    update();
  }

  function bindMode() {
    if (motion.matches) cancelPreviewDock();
    window.addEventListener('scroll', schedule, { passive: true });
    resize();
  }

  function snapshot(pairTransform?: string): NavPose[] {
    return dockPoses.flatMap(([selector, property, docked]) => {
      const element = header.querySelector<HTMLElement>(selector);
      if (!element) return [];
      const from = element === headerPair && pairTransform !== undefined
        ? pairTransform
        : getComputedStyle(element)[property];
      return [{ element, property, from, docked }];
    });
  }

  readPreviewDock = () => {
    if (motion.matches || typeof header.animate !== 'function') return;
    // A touch gesture can leave scrollY and the visible transform out of sync.
    const pairTransform = getComputedStyle(headerPair).transform;
    const travel = pairTransform === 'none' ? 0 : new DOMMatrixReadOnly(pairTransform).m42;
    if (travel < 0.25) return;
    const lift = header.getBoundingClientRect().top;
    const progress = 1 - navProgress(travel + lift, distance, false);
    const poses = snapshot(addLift(pairTransform, lift));
    return () => {
      const held = holdNavPose(poses);
      const fadeHold = progress < 0.75 ? (0.75 - progress) / (1 - progress) : 0;
      held.play('preview-dock', previewDockDuration(progress), poses.map(pose => pose.docked), fadeHold);
    };
  };

  readPreviewReturn = () => {
    if (motion.matches || typeof header.animate !== 'function') return;
    const poses = snapshot();
    const origin = header.getBoundingClientRect().top;
    const initial = headerPair.getBoundingClientRect();
    const initialPair = poses.find(pose => pose.element === headerPair)?.from ?? 'none';
    const alignOrigin = () => {
      const delta = origin - header.getBoundingClientRect().top;
      for (const pose of poses) {
        if (pose.element === headerPair) pose.from = addLift(initialPair, delta);
      }
    };

    return () => {
      alignOrigin();
      let onScroll: (() => void) | undefined;
      const held = holdNavPose(poses, () => {
        header.removeAttribute('data-nav-return');
        if (onScroll) window.removeEventListener('scroll', onScroll);
      });
      // Old timeline must not outrank the held inline pose on the first home
      // frame. Wait for the browser's history scroll restoration before sampling.
      header.setAttribute('data-nav-return', '');
      held.afterFrame(() => {
        const landingScroll = window.scrollY;
        last = navProgress(landingScroll, distance, false);
        markTitleRest(last);
        header.style.setProperty('--nav-scroll', String(last));
        alignOrigin();

        // With the native timeline suspended, the ordinary CSS fallback
        // resolves the exact home pose at this scroll offset. No intervening paint.
        held.write(false);
        const destination = headerPair.getBoundingClientRect();
        const targets = poses.map(({ element, property }) => getComputedStyle(element)[property]);
        held.write(true);
        const remaining = Math.max(Math.abs(destination.top - initial.top), Math.abs(destination.left - initial.left));
        if (remaining < 0.25) {
          held.finish();
          return;
        }
        onScroll = () => {
          if (Math.abs(window.scrollY - landingScroll) > 1) held.finish();
        };
        window.addEventListener('scroll', onScroll, { passive: true });
        const duration = previewDockDuration(1 - navProgress(Math.abs(destination.top - initial.top), distance, false));
        held.play('preview-return', duration || 110, targets);
      });
    };
  };

  bindMode();
  header.setAttribute('data-nav-ready', '');
  // Font loading and responsive layout can alter intrinsic width. A ResizeObserver
  // watches the untransformed content box, so scrolling never triggers this.
  if (typeof ResizeObserver === 'function') {
    new ResizeObserver(([entry]) => setTitleWidth(entry.contentRect.width)).observe(headerTitle);
  }
  window.addEventListener('resize', resize, { passive: true });
  window.addEventListener('pageshow', resize, { passive: true });
  motion.addEventListener('change', bindMode);
}
