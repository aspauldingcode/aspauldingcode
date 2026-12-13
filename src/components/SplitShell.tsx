'use client';

import { hasHireIntent } from '@/lib/hireIntent';
import { bootHome } from '@/scripts/boot-home';
import { bootContributionGraph } from '@/scripts/contribution-graph';
import { useEffect, useRef, type ReactNode } from 'react';
import type { Root } from 'react-dom/client';

/** Direct detail shell. The desktop project rail is the only visible home column. */
export default function SplitShell({ children, pathname }: { children: ReactNode; pathname: string }) {
  const active = pathname === '/view' ? 'view' : pathname.slice('/work/'.length).split('/')[0];
  const shell = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const main = shell.current?.querySelector('.split-main');
    if (!(main instanceof HTMLElement)) return;
    const narrow = window.matchMedia('(max-width: 63.999rem)');
    const abort = new AbortController();
    let started = false;
    let contact: Root | null = null;

    const sync = () => {
      const showHomeRail = active !== 'view' && !narrow.matches;
      main.toggleAttribute('inert', !showHomeRail);
      if (showHomeRail) main.removeAttribute('aria-hidden');
      else main.setAttribute('aria-hidden', 'true');
      if (!showHomeRail || started) return;
      started = true;
      void (async () => {
        const response = await fetch('/home-fragment', { signal: abort.signal });
        if (!response.ok) throw new Error('home-fragment');
        const doc = new DOMParser().parseFromString(await response.text(), 'text/html');
        if (abort.signal.aborted) return;
        doc.querySelectorAll('script').forEach(el => el.remove());
        main.replaceChildren(...Array.from(doc.body.childNodes, node => document.importNode(node, true)));
        bootContributionGraph();
        const mount = main.querySelector('#contact-form-root');
        if (!mount) return;
        const [{ default: ContactForm }, { createRoot }] = await Promise.all([
          import('@/components/ContactForm'), import('react-dom/client'),
        ]);
        if (abort.signal.aborted) return;
        mount.replaceChildren();
        contact = createRoot(mount);
        contact.render(<ContactForm initialHiring={hasHireIntent()} />);
      })().catch(() => { started = false; });
    };

    bootHome(main);
    window.scrollTo(0, 0);
    const detail = shell.current?.querySelector('.split-detail');
    if (detail instanceof HTMLElement) detail.scrollTop = 0;
    sync();
    narrow.addEventListener('change', sync);
    return () => {
      abort.abort();
      narrow.removeEventListener('change', sync);
      contact?.unmount();
    };
  }, [active]);

  return (
    <div ref={shell} className="split-shell" data-react-shell="" data-open="" data-active={active}>
      <div className="split-main" />
      <div className="split-detail">
        <div className="split-detail-slot">{children}</div>
      </div>
    </div>
  );
}
