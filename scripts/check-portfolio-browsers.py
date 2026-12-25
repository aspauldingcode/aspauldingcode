#!/usr/bin/env python3
"""Smoke-test a built portfolio and compare its subsets with the full fonts."""
import argparse
import os
import re
from pathlib import Path
from urllib.parse import urlsplit

from playwright.sync_api import sync_playwright

ROUTES = ("/", "/work/wawona", "/work/modernorange-band")
FONT_RULE = re.compile(r"@font-face\s*\{[^}]+\}")


def main():
    args = argparse.ArgumentParser(description=__doc__)
    args.add_argument("engine", choices=("chromium", "firefox", "webkit"))
    args.add_argument("--origin", default="http://127.0.0.1:3000")
    args = args.parse_args()
    origin = args.origin.rstrip("/")

    def request(route, fonts=None):
        url = urlsplit(route.request.url)
        if f"{url.scheme}://{url.netloc}" != origin:
            return route.abort()
        if fonts and url.path.endswith(".css"):
            css = route.fetch()

            def rule(match):
                value = match[0]
                if "ibm-plex-sans-" not in value:
                    return value
                if fonts == "full" and "ibm-plex-sans-core-" in value:
                    return ""
                if fonts == "full":
                    value = re.sub(r";\s*unicode-range:[^;}]+", "", value)
                return value.replace("font-display:optional", "font-display:block")

            return route.fulfill(response=css, body=FONT_RULE.sub(rule, css.text()))
        return route.continue_()

    def mobile(browser, width):
        return browser.new_context(
            viewport={"width": width, "height": 844 if width == 390 else 900},
            # Firefox supports a narrow viewport and touch, not is_mobile emulation.
            is_mobile=width == 390 and args.engine != "firefox",
            has_touch=width == 390,
            service_workers="block",
        )

    with sync_playwright() as pw:
        engine = getattr(pw, args.engine)
        browser = engine.launch(executable_path=os.getenv("BROWSER_EXECUTABLE") or None)
        print(f"{args.engine} {browser.version}", flush=True)
        with mobile(browser, 390) as ctx:
            ctx.route("**/*", request)
            page = ctx.new_page()
            paths = []
            page.on("request", lambda req: paths.append(urlsplit(req.url).path))
            page.goto(origin + "/", wait_until="load")
            fonts = page.evaluate("""() => performance.getEntriesByType('resource')
              .filter(e => new URL(e.name).pathname.includes('ibm-plex-sans-'))
              .map(e => [e.name, e.encodedBodySize])""")
            assert len(fonts) == 3 and all("-core-" in url for url, _ in fonts), fonts
            total = sum(size for _, size in fonts)
            assert 0 < total <= 54 * 1024, fonts
            link = page.locator('a[href="/work/wawona"]').first
            link.scroll_into_view_if_needed()
            (link.click if args.engine == "firefox" else link.tap)()
            page.wait_for_url("**/work/wawona")
            page.locator("#wawona-rootless-portable-wayland-compositor").wait_for(state="visible")
            page.wait_for_function("""() => [...document.images].some(i =>
              i.classList.contains('carousel-img') && i.naturalWidth &&
              i.getBoundingClientRect().width > 0 && getComputedStyle(i).visibility === 'visible')""")
            atlas = page.locator('.project-detail a[href="https://wawona.io/compatibility/"]').filter(visible=True)
            assert atlas.count() == 1
            assert atlas.get_attribute("target") == "_blank"
            assert set(atlas.get_attribute("rel").split()) == {"noopener", "noreferrer"}
            body = page.locator(".project-body").filter(visible=True)
            assert "where implemented" in body.inner_text()
            assert "Weston is not bundled in current Wawona" in body.inner_text()
            assert page.locator('img[alt="Historical Wawona experiment running Weston on macOS"]').count() >= 1
            assert paths.count("/work/wawona") == 1, paths
            page.go_back(wait_until="domcontentloaded")
            page.wait_for_url(origin + "/")
            page.locator("a.hire-me").filter(visible=True).first.click()
            page.locator("#contact-name").wait_for(state="visible")
            page.goto(origin + "/view?u=https%3A%2F%2Fwww.ewu.edu%2F")
            page.locator("[data-direct-preview]").get_by_text("Eastern Washington University", exact=True).first.wait_for()
            print(f"cold fonts {total} bytes; project, Back, Hire me, and EWU passed", flush=True)

        for width in (390, 1440):
            shots = {}
            widths = {}
            for mode in ("full", "split"):
                with mobile(browser, width) as ctx:
                    ctx.route("**/*", lambda r: request(r, mode))
                    p = ctx.new_page()
                    for path in ROUTES:
                        p.goto(origin + path, wait_until="load")
                        if width >= 1024 and path.startswith("/work/"):
                            # The desktop rail is fetched after idle hydration.
                            p.locator(".split-main ul.projects").wait_for(state="attached")
                        p.evaluate("""async () => {
                          await document.fonts.ready;
                          await Promise.all([...document.images].filter(i => i.complete && i.naturalWidth)
                            .map(i => i.decode().catch(() => {})));
                        }""")
                        p.evaluate("() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)))")
                        # Compare text and page chrome, not the timing of media decode.
                        # Masked media still occupies its real space; work artwork is
                        # verified separately in the navigation check above.
                        shot = p.screenshot(
                            animations="disabled", caret="hide",
                            style="img, video, iframe { visibility: hidden !important; }",
                        )
                        rects = p.evaluate("""() => [...document.querySelectorAll('h1,h2,h3,p,a,button')]
                          .filter(el => {
                            const r = el.getBoundingClientRect();
                            return r.width && r.bottom > 0 && r.top < innerHeight &&
                              r.right > 0 && r.left < innerWidth &&
                              getComputedStyle(el).visibility === 'visible';
                          }).map(el => {
                              const r = document.createRange();
                              r.selectNodeContents(el);
                              return [el.innerText, ...[...r.getClientRects()].map(
                                ({x,y,width,height}) => [x,y,width,height]
                              )];
                            })""")
                        if mode == "full":
                            shots[path] = (shot, rects)
                        elif shots[path] != (shot, rects):
                            root = Path("browser-diffs")
                            root.mkdir(exist_ok=True)
                            stem = f"{width}-{path.strip('/').replace('/', '-') or 'home'}"
                            (root / f"{stem}-full.png").write_bytes(shots[path][0])
                            (root / f"{stem}-split.png").write_bytes(shot)
                            raise AssertionError(
                                f"Font rendering changed: {width}px {path}; "
                                f"text geometry equal: {shots[path][1] == rects}"
                            )
                    # Force a glyph outside the compact range and check the original face.
                    widths[mode] = p.evaluate("""async () => {
                      await document.fonts.load('400 24px "IBM Plex Sans"', 'a§¥');
                      const t = document.createElement('canvas').getContext('2d');
                      t.font = '400 24px "IBM Plex Sans"';
                      return t.measureText('a§¥').width;
                    }""")
                    assert p.evaluate("""() => performance.getEntriesByType('resource').some(e =>
                        new URL(e.name).pathname.includes('ibm-plex-sans-latin-400'))"""), mode
            assert widths["full"] == widths["split"], widths
            print(f"{width}px: {len(ROUTES)} screenshots and fallback glyphs match", flush=True)
        browser.close()


if __name__ == "__main__":
    main()
