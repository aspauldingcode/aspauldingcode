#!/usr/bin/env python3
"""Verify the same responsive project shell at first paint, after history and resize."""
import argparse
import json
import os
from pathlib import Path
from urllib.parse import urlsplit

from playwright.sync_api import sync_playwright


GEOMETRY = """() => {
  const shell = document.querySelector('.split-shell');
  const main = shell.querySelector('.split-main');
  const detail = shell.querySelector('.split-detail');
  const visible = el => el.getBoundingClientRect().width > 0 &&
    getComputedStyle(el).visibility === 'visible';
  return {
    active: shell.dataset.active,
    viewport: innerWidth,
    width: shell.getBoundingClientRect().width,
    left: main.getBoundingClientRect().width,
    right: detail.getBoundingClientRect().width,
    mainVisible: visible(main),
    mainInert: main.inert,
    mainScroll: main.scrollTop,
    detailScroll: detail.scrollTop,
    rootScroll: scrollY,
    panes: [...detail.querySelectorAll('.project-detail')].filter(visible).length,
    rail: !!main.querySelector('ul.projects'),
    rowCount: main.querySelectorAll('.project-row').length,
    overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    currentRows: [...main.querySelectorAll('[aria-current="page"]')].map(e => e.pathname),
    activeIds: [...document.querySelectorAll('[id]')].filter(el =>
      !el.closest('[hidden], [inert], template, [aria-hidden="true"]') && visible(el)).map(el => el.id)
  };
}"""


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("engine", choices=("chromium", "firefox", "webkit"))
    parser.add_argument("--origin", default="http://127.0.0.1:3000")
    parser.add_argument("--output", type=Path, default=Path("split-layout-proof"))
    args = parser.parse_args()
    origin = args.origin.rstrip("/")
    args.output.mkdir(parents=True, exist_ok=True)
    observations = []
    errors = []

    def route(req):
        if not req.request.url.startswith(origin + "/"):
            return req.abort()
        if urlsplit(req.request.url).path.startswith("/api/tidal"):
            return req.fulfill(status=503, content_type="application/json", body="{}")
        # A real project route never requires the old asynchronous rail.
        if urlsplit(req.request.url).path == "/home-fragment":
            errors.append("unexpected home-fragment request")
            return req.abort()
        return req.continue_()

    def wait_route(page, pathname):
        try:
            page.wait_for_function("(path) => location.pathname === path", arg=pathname)
        except Exception:
            print("route failure", page.url, page.locator(".split-shell").get_attribute("data-active"),
                  page.evaluate("scrollY"), flush=True)
            page.screenshot(path=args.output / "route-failure.png")
            raise

    def check(page, width, phase, slug="whisperer", js=True):
        # Require expected visible geometry, not simply data-active.
        page.wait_for_function(
            """([slug, wide, js]) => {
              const s = document.querySelector('.split-shell');
              const m = s?.querySelector('.split-main');
              const d = s?.querySelector('.split-detail');
              return s?.dataset.active === slug && !!m?.querySelector('ul.projects') &&
                  d?.getBoundingClientRect().width > 0 && (!js || m.inert === !wide) &&
                  (getComputedStyle(m).visibility === 'visible' && m.getBoundingClientRect().width > 0) === wide;
            }""", arg=[slug, width >= 1024, js],
        )
        g = page.evaluate(GEOMETRY)
        assert g["panes"] == 1 and g["rail"] and g["overflow"] <= 1, g
        assert g["mainVisible"] == (width >= 1024), g
        assert len(g["activeIds"]) == len(set(g["activeIds"])), g
        if width >= 1024:
            assert abs(g["left"] - g["right"]) <= 2, g
            if js:
                assert not g["mainInert"], g
        else:
            assert abs(g["right"] - g["width"]) <= 2, g
            if js:
                assert g["mainInert"], g
        assert g["currentRows"] == ["/work/" + slug], g
        observations.append({"phase": phase, "dpr": page.evaluate("devicePixelRatio"), **g})
        return g

    with sync_playwright() as p:
        browser = getattr(p, args.engine).launch(
            executable_path=os.getenv("BROWSER_EXECUTABLE") or None
        )
        print(args.engine, browser.version, flush=True)
        # A user may scroll before the lazy router creates the shell. Control
        # idle delivery to test the actual reparenting path without a timing race.
        for width, dpr in [(390, 3), (1440, 2)]:
            with browser.new_context(viewport={"width": width, "height": 900},
                                     device_scale_factor=dpr, reduced_motion="reduce") as ctx:
                ctx.add_init_script("""(() => {
                    const q = [];
                    window.requestIdleCallback = callback => { q.push(callback); return q.length; };
                    window.__releaseIdle = () => q.splice(0).forEach(cb =>
                        cb({didTimeout:false,timeRemaining:()=>10}));
                })()""")
                ctx.route("**/*", route)
                page = ctx.new_page()
                page.goto(origin + "/")
                page.locator("[data-nav-ready]").wait_for(state="attached")
                assert page.locator(".split-shell").count() == 0
                page.evaluate("scrollTo({top:53,behavior:'instant'})")
                page.wait_for_function("Math.abs(scrollY-53)<=1")
                page.evaluate("window.__releaseIdle()")
                page.locator(".split-shell[data-home-shell]").wait_for(state="attached")
                page.evaluate("() => new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))")
                assert abs(page.evaluate("scrollY") - 53) <= 1
                observations.append({"phase":"pre-idle-root-scroll","viewport":width,"dpr":dpr,"rootScroll":page.evaluate("scrollY")})
        # SSR independently of runtime and network; each width crosses the same 64rem breakpoint.
        for width, dpr in [(390, 3), (1023, 1), (1024, 2), (1025, 3), (1440, 1)]:
            with browser.new_context(viewport={"width": width, "height": 900},
                                     device_scale_factor=dpr, java_script_enabled=False,
                                     reduced_motion="reduce") as ctx:
                ctx.route("**/*", route)
                page = ctx.new_page()
                page.goto(origin + "/work/whisperer")
                check(page, width, "first-paint-no-js", js=False)
                if width in (390, 1440):
                    page.screenshot(path=args.output / f"first-paint-{width}.png")
        for width, dpr in [(390, 3), (1023, 1), (1024, 2), (1025, 3), (1440, 1)]:
            with browser.new_context(viewport={"width": width, "height": 900},
                                     device_scale_factor=dpr, reduced_motion="reduce",
                                     has_touch=width == 390,
                                     is_mobile=width == 390 and args.engine != "firefox") as ctx:
                ctx.route("**/*", route)
                print(f"interactive {width}px DPR{dpr}", flush=True)
                page = ctx.new_page()
                page.on("pageerror", lambda error: errors.append(str(error)))
                page.goto(origin + "/work/whisperer")
                # Wait for direct router without allowing a later layout-dependent switch.
                page.wait_for_function("document.querySelector('[data-direct-slot]') !== null")
                direct = check(page, width, "direct")
                for _ in range(2):
                    page.reload(wait_until="domcontentloaded")
                    check(page, width, "reload")
                page.goto(origin + "/")
                link = page.locator('a[href="/work/whisperer"]').first
                # Wait for the lazy router itself, not speculative hover prefetch;
                # some touch/desktop engines decline prefetch. The real click must
                # succeed even without a prepared pane.
                page.locator(".split-shell[data-home-shell]").wait_for(state="attached")
                link.evaluate("(el) => el.scrollIntoView({block:'center',behavior:'instant'})")
                original = page.evaluate("scrollY")
                (link.tap if width == 390 and args.engine != "firefox" else link.click)()
                wait_route(page, "/work/whisperer")
                home = check(page, width, "home")
                assert page.locator(".split-shell[data-home-shell]").count() == 1
                assert abs(home["right"] - direct["right"]) <= 2, (direct, home)
                if width >= 1024:
                    page.locator(".split-main").evaluate("""el => new Promise(resolve => {
                        el.addEventListener('scroll', () => requestAnimationFrame(resolve), {once:true});
                        el.scrollTo({top:500,behavior:'instant'});
                    })""")
                    page.wait_for_function("document.querySelector('.split-main').scrollTop >= 450")
                    page.locator(".split-detail").evaluate("(el) => el.scrollTop = 100")
                    page.wait_for_function("document.querySelector('.split-detail').scrollTop > 0")
                    saved = page.locator(".split-main").evaluate("(el) => el.scrollTop")
                    page.set_viewport_size({"width": 900, "height": 900})
                    check(page, 900, "shrink")
                    page.set_viewport_size({"width": width, "height": 900})
                    try:
                        page.wait_for_function("(saved) => Math.abs(document.querySelector('.split-main').scrollTop - saved) <= 2", arg=saved)
                    except Exception:
                        print("resize scroll failure", saved, page.evaluate(GEOMETRY), flush=True)
                        page.screenshot(path=args.output / "resize-scroll-failure.png")
                        raise
                    wide = check(page, width, "expand")
                    page.locator('.split-main a[href="/work/wawona"]').first.click()
                    wait_route(page, "/work/wawona")
                    check(page, width, "different-project", "wawona")
                    page.go_back(wait_until="domcontentloaded")
                    wait_route(page, "/work/whisperer")
                    check(page, width, "back-project")
                    page.go_forward(wait_until="domcontentloaded")
                    wait_route(page, "/work/wawona")
                    check(page, width, "forward-project", "wawona")
                    page.go_back(wait_until="domcontentloaded")
                    wait_route(page, "/work/whisperer")
                    check(page, width, "back-project-again")
                if width in (390, 1440):
                    page.screenshot(path=args.output / f"home-route-{width}.png")
                page.go_back(wait_until="domcontentloaded")
                wait_route(page, "/")
                page.wait_for_function("!document.body.classList.contains('work-open')")
                page.wait_for_function("(saved) => Math.abs(scrollY - saved) <= 2", arg=original)
                page.evaluate("() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))")
                assert abs(page.evaluate("scrollY") - original) <= 2, (page.evaluate("scrollY"), original)
                page.go_forward(wait_until="domcontentloaded")
                wait_route(page, "/work/whisperer")
                check(page, width, "forward-from-home")
        # A direct work document retains its original hydrated detail, not duplicate copies.
        with browser.new_context(viewport={"width": 1440, "height": 900},
                                 reduced_motion="reduce") as ctx:
            ctx.route("**/*", route)
            page = ctx.new_page()
            page.goto(origin + "/work/whisperer")
            page.locator("[data-work-cache]").wait_for(state="attached")
            check(page, 1440, "direct-before-resize")
            page.locator(".split-main").evaluate("""el => new Promise(resolve => {
                el.addEventListener('scroll', () => requestAnimationFrame(resolve), {once:true});
                el.scrollTo({top:500,behavior:'instant'});
            })""")
            saved = page.locator(".split-main").evaluate("el => el.scrollTop")
            page.set_viewport_size({"width": 900, "height": 900})
            check(page, 900, "direct-shrink")
            page.set_viewport_size({"width": 1440, "height": 900})
            try:
                page.wait_for_function("(saved) => Math.abs(document.querySelector('.split-main').scrollTop - saved) <= 2", arg=saved)
            except Exception:
                print("direct resize scroll failure", saved, page.evaluate(GEOMETRY), flush=True)
                page.screenshot(path=args.output / "direct-resize-scroll-failure.png")
                raise
            check(page, 1440, "direct-expand")
            page.locator('.split-main a[href="/work/wawona"]').first.click()
            wait_route(page, "/work/wawona")
            check(page, 1440, "direct-other-project", "wawona")
            page.go_back(wait_until="domcontentloaded")
            wait_route(page, "/work/whisperer")
            check(page, 1440, "direct-back")
            assert page.locator("[data-direct-slot]:not([hidden])").count() == 1
        browser.close()
    # Match the existing title-raster gate: this browser-native ResizeObserver
    # warning is documented on the unchanged WebKit baseline during resizing.
    known = "ResizeObserver loop completed with undelivered notifications."
    warnings = [e for e in errors if args.engine == "webkit" and e == known]
    unexpected = [e for e in errors if args.engine != "webkit" or e != known]
    assert not unexpected, unexpected
    (args.output / "results.json").write_text(json.dumps({"engine": args.engine,
        "observations": observations, "errors": unexpected, "known_warnings": warnings}, indent=2))
    print(f"{len(observations)} responsive first-paint/history/resize observations; {len(warnings)} known browser warnings", flush=True)


if __name__ == "__main__":
    main()
