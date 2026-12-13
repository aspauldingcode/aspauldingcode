import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const src = (name: string) => readFileSync(new URL('../src/' + name, import.meta.url), 'utf8');

describe('persistent site header', () => {
  it('renders the same chrome once at the document root on home, projects, and external previews', () => {
    expect(src('layouts/Base.astro')).toMatch(/<body>\s*\{header && <SiteHeader /);
    expect(src('pages/index.astro')).toContain('header="home"');
    expect(src('pages/work/[slug].astro')).toContain('header="detail"');
    expect(src('pages/view.astro')).toContain('header="detail"');
    expect(src('components/SplitShell.tsx')).not.toContain('Header');
    expect(src('components/HomePage.astro')).not.toContain('<SiteHeader');
    expect(src('pages/home-fragment.astro')).toContain('<HomePage showHomeChrome={false} />');
    expect(src('scripts/work-route.ts')).toContain("node.hasAttribute('data-site-header')");
    const nav = src('components/SiteHeader.astro');
    expect(nav.match(/class="hire-me"/g)).toHaveLength(1);
    expect(nav.match(/href="\/"/g)).toHaveLength(1);
  });

  it('uses one static offset for the nav and the scrollport', () => {
    const css = src('styles/globals.css');
    expect(css).toContain('top: var(--site-header-height)');
    expect(css).toContain('height: var(--site-header-height)');
    expect(css).toMatch(/body\.work-open > \.site-header \{ --nav-expand: 0; \}/);
    expect(src('styles/work.css')).toContain('height: calc(100dvh - var(--site-header-height))');
  });

  it('animates transforms but never hides the title or the button', () => {
    const css = src('styles/globals.css');
    expect(css).toContain('animation-timeline: scroll(root block)');
    expect(css).toMatch(/@keyframes nav-size \{[^}]+transform: scale/);
    expect(css).toMatch(/@keyframes nav-action \{[^}]+transform: translate3d/);
    expect(css).not.toContain('hire-group-fly');
    expect(css).not.toContain('is-group-hidden');
    expect(src('styles/work.css')).toMatch(/\.split-shell\[data-open\] \.split-detail > \.split-detail-slot \{\s*isolation: isolate;\s*\}/);
  });
});
