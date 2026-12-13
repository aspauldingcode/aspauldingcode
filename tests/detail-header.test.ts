import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const src = (name: string) => readFileSync(new URL(`../src/${name}`, import.meta.url), 'utf8');

describe('detail header', () => {
  it('shares an in-flow name and Hire me header between the overlay and direct routes', () => {
    expect(src('components/HomePage.astro')).toContain('<template data-detail-header><DetailHeader /></template>');
    expect(src('components/SplitShell.tsx')).toContain('<DetailHeader />');
    expect(src('scripts/work-route.ts')).toMatch(/data-detail-header[^\n]+\n[^\n]+cloneNode\(true\)[^\n]+\n\s+detail.append\(cache\)/);
    const header = src('components/DetailHeader.tsx');
    expect(header).toContain('href="/"');
    expect(header).toContain('href={HIRE_HREF}>Hire me');
  });

  it('keeps one in-flow detail navbar at every width and no floating navbar in fragments', () => {
    const css = src('styles/work.css');
    expect(css).toMatch(/^\.detail-header \{\s*position: sticky;\s*top: 0;/m);
    expect(css).not.toContain('--hire-chrome');
    expect(css).toContain('body.work-open > :is([data-hire-host], [data-hire-fly])');
    expect(src('pages/home-fragment.astro')).toContain('<HomePage showHomeChrome={false} />');
    expect(src('components/HomePage.astro')).toContain('showHomeChrome && <HireBar');
  });

  it('does not fade out the only title during fast docking', () => {
    const css = src('styles/globals.css');
    const bar = css.match(/^\.hire-bar \{[^}]+\}/m)?.[0];
    expect(bar).toContain('visibility: hidden');
    expect(bar).not.toMatch(/transition|opacity/);
  });

  it('keeps positioned gallery controls in a stacking context below the navbar', () => {
    const css = src('styles/work.css');
    expect(css).toMatch(/\.detail-header \{[^}]*position: sticky;[^}]*z-index: [1-9]\d*;/);
    expect(css).toMatch(/\.split-shell\[data-open\] \.split-detail > \.split-detail-slot \{\s*isolation: isolate;\s*\}/);
  });

});
