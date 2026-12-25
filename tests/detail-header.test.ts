import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const src = (name: string) => readFileSync(new URL('../src/' + name, import.meta.url), 'utf8');

describe('persistent site header', () => {
  it('renders the same chrome once at the document root on home, projects, and external previews', () => {
    expect(src('layouts/Base.astro')).toMatch(/<body>\s*\{header && <SiteHeader /);
    expect(src('pages/index.astro')).toContain('header="home"');
    expect(src('pages/work/[slug].astro')).toContain('header="detail"');
    expect(src('pages/view.astro')).toContain('header="detail"');
    expect(src('components/SplitShell.astro')).not.toContain('Header');
    expect(src('components/HomePage.astro')).not.toContain('<SiteHeader');
    expect(src('pages/home-fragment.astro')).toContain('<HomePage showHomeChrome={false} />');
    const route = src('scripts/work-route.ts');
    expect(route).toContain("querySelector('body > [data-site-header]')");
    expect(route).toContain('if (header) header.after(shell)');
    expect(route).toContain('if (node === header) continue');
    const nav = src('components/SiteHeader.astro');
    expect(nav.match(/class="hire-me"/g)).toHaveLength(1);
    expect(nav.match(/href="\/"/g)).toHaveLength(1);
  });

  it('uses one static offset for the nav and the scrollport', () => {
    const css = src('styles/globals.css');
    expect(css).toContain('top: var(--site-header-height)');
    expect(css).toContain('height: var(--site-header-height)');
    expect(css).toMatch(/body\.work-open > \.site-header \{[^}]*--nav-expand: 0;/);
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
  it('never magnifies a compact text raster and releases the expanded layer at rest', () => {
    const css = src('styles/globals.css');
    const runtime = src('lib/hireMeRuntime.ts');
    expect(css).toContain('--nav-title-raster-size: var(--hero-title-size)');
    expect(css).toMatch(/\.site-header-action \{[^}]+width: max-content;[^}]+var\(--nav-title-width\)/);
    expect(css).toMatch(/\.site-header-pair \{[^}]+transform: translate3d/);
    expect(runtime).toContain('observe(headerTitle)');
    expect(css).toContain('font-size: var(--nav-title-raster-size)');
    expect(css).toMatch(/@keyframes nav-size \{\s*from \{ transform: scale\(1\); \}\s*to \{ transform: scale\(var\(--nav-title-min-scale\)\)/);
    expect(css).toMatch(/\[data-title-expanded\][^{]+\{\s*animation: none;\s*transform: none;/);
    expect(runtime).toContain("header.toggleAttribute('data-title-expanded', atHero)");
    expect(runtime).toContain("'scale(var(--nav-title-min-scale))'");
    expect(css).toContain('.site-header:not([data-home-nav]) .site-header-title { transform: none; }');
  });

  it('shows the pane before completing the navbar and cancels docking on close', () => {
    const router = src('scripts/work-route.ts');
    expect(router).toMatch(/capturePreviewDock\(\)[\s\S]+syncChrome\(slug[^\n]+true\);\s+dock\?\.\(\)/);
    expect(router).toContain('if (homeShell && open !== wasOpen) cancelPreviewDock()');
    const runtime = src('lib/hireMeRuntime.ts');
    expect(runtime).toContain("held.play('preview-dock'");
    expect(runtime).toContain('if (motion.matches ||');
  });

  it('keeps the natural start of home chrome in the root scrollport', () => {
    const css = src('styles/globals.css');
    expect(css).toMatch(/\.site-header\[data-nav-ready\] \{ position: sticky; \}/);
    expect(css).toMatch(/\.site-header\[data-home-nav\] \{[^}]+height: 0;/);
    expect(css).toMatch(/body\.work-open > \.site-header \{[^}]*position: fixed;/);
    expect(css).toContain('body:has(.split-shell[data-home-shell]:not([data-open])) { overflow: visible; }');
  });

  it('pins the rendered pose while the animation switches timelines', () => {
    const nav = src('lib/hireMeRuntime.ts');
    expect(nav).toContain('new DOMMatrixReadOnly(pairTransform).m42');
    expect(nav).toMatch(/setProperty\(property, from\)[\s\S]+animation\.currentTime = 0[\s\S]+animation\.startTime = startTime/);
    expect(nav).toContain('removeProperty(property)');
  });

  it('returns the homepage first, animates to restored scroll, and skips the Hire me jump', () => {
    const router = src('scripts/work-route.ts');
    expect(router).toMatch(/capturePreviewReturn\(\)[\s\S]+classList.toggle\('work-open', open\)[\s\S]+resume\?\.\(\)/);
    expect(router).toContain('if (startedOnHome) closeToHome(false, false)');
    expect(src('lib/hireMeRuntime.ts')).toMatch(/landingScroll = window.scrollY[\s\S]+held.play\('preview-return'/);
    expect(src('styles/globals.css')).toMatch(/body > \[data-nav-return\][^{]+\{\s*animation: none !important;/);
  });

});
