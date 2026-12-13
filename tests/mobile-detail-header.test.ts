import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const src = (name: string) => readFileSync(new URL(`../src/${name}`, import.meta.url), 'utf8');

describe('narrow detail header', () => {
  it('shares an in-flow name and Hire me header between the overlay and direct routes', () => {
    expect(src('components/HomePage.astro')).toContain('<template data-mobile-detail-header><MobileDetailHeader /></template>');
    expect(src('components/SplitShell.tsx')).toContain('<MobileDetailHeader />');
    expect(src('scripts/work-route.ts')).toMatch(/data-mobile-detail-header[^\n]+\n[^\n]+cloneNode\(true\)[^\n]+\n\s+detail.append\(cache\)/);
    const header = src('components/MobileDetailHeader.tsx');
    expect(header).toContain('href="/"');
    expect(header).toContain('href={HIRE_HREF}>Hire me');
  });

  it('does not size the mobile scrollport from the floating banner', () => {
    const css = src('styles/work.css');
    expect(css).toMatch(/@media screen and \(max-width: 63\.999rem\) \{[^@]+\.mobile-detail-header \{\s*position: sticky;\s*top: 0;/);
    expect(css).not.toContain('padding-top: var(--hire-chrome');
    const runtime = src('lib/hireMeRuntime.ts');
    expect(runtime).toContain('if (mobileDetailOpen()) return;');
    expect(runtime).toContain("if (narrow.matches || !overlayOpen() || !hostEl.classList.contains('is-on'))");
  });
  it('keeps positioned gallery controls in a stacking context below the navbar', () => {
    const css = src('styles/work.css');
    expect(css).toMatch(/\.mobile-detail-header \{[^}]*position: sticky;[^}]*z-index: [1-9]\d*;/);
    expect(css).toMatch(/\.split-shell\[data-open\] \.split-detail > \.split-detail-slot \{\s*isolation: isolate;\s*\}/);
  });

});
