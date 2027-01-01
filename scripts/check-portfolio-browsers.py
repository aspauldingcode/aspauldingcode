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



MUSIC_LINKS = {
    "Spotify": "https://open.spotify.com/artist/1E32wLOibjqY9busMJu8qD",
    "Apple Music": "https://music.apple.com/us/artist/modernorange/1653675874",
    "TIDAL": "https://tidal.com/artist/modernorange/53689256",
    "Deezer": "https://www.deezer.com/artist/189665957",
    "Pandora": "https://www.pandora.com/artist/modernorange/ARh6hK9pXmhZpKg",
    "Amazon Music": "https://music.amazon.com/artists/B0BLV3PCSN/modernorange",
    "YouTube": "https://www.youtube.com/channel/UCYBV5McH1UKrvOOC4PciOwA",
    "iHeartRadio": "https://www.iheart.com/artist/modernorange-39132965/",
}

LINK_STATE = """e=>({
    href:location.href, history:history.length, state:JSON.stringify(history.state),
    scroll:[scrollX,scrollY,...Array.from((function*(n){while(n){yield n;n=n.parentElement}})(e))
      .filter(n=>n.scrollHeight>n.clientHeight||n.scrollWidth>n.clientWidth)
      .flatMap(n=>[n.scrollLeft,n.scrollTop])],
    slide:e.closest('article')?.querySelector('.carousel-slide:not([aria-hidden=true])')?.getAttribute('aria-label')
})"""


def check_music_links(browser_type, engine, origin):
    proof = Path("music-link-proof")
    proof.mkdir(exist_ok=True)
    # A fresh context per service avoids stale popup targets. The intercept
    # is installed before navigation, including the popup's first request.
    for width, entry, theme in (
        (1440, "direct", "light"), (1440, "overlay", "dark"),
        (390, "direct", "dark"), (390, "overlay", "light"),
    ):
        browser = browser_type.launch(executable_path=os.getenv("BROWSER_EXECUTABLE") or None)
        try:
            for label, url in MUSIC_LINKS.items():
                hit = []
                with browser.new_context(
                    viewport={"width": width, "height": 844 if width == 390 else 900},
                    is_mobile=width == 390 and engine != "firefox",
                    has_touch=width == 390, color_scheme=theme,
                    service_workers="block", reduced_motion="reduce",
                ) as ctx:
                    def route_external(route):
                        destination = route.request.url
                        if destination in MUSIC_LINKS.values():
                            hit.append(destination)
                            return route.fulfill(status=200, content_type="text/html",
                                body="<title>Mock external destination</title><p id=mock>synthetic</p>")
                        parts = urlsplit(destination)
                        if f"{parts.scheme}://{parts.netloc}" != origin:
                            return route.abort()
                        if parts.path.startswith("/api/tidal"):
                            return route.fulfill(status=503, content_type="application/json", body='{"error":"Mock only"}')
                        return route.continue_()

                    ctx.route("**/*", route_external)
                    page = ctx.new_page()
                    page.goto(origin + ("/work/modernorange-band" if entry == "direct" else "/"), wait_until="domcontentloaded")
                    if entry == "overlay":
                        page.locator("[data-home-shell][data-instant]").wait_for(state="attached")
                        project = page.get_by_role("link", name="ModernOrange Band", exact=True)
                        project.scroll_into_view_if_needed()
                        project.hover()
                        page.locator('[data-work-pane="modernorange-band"]').wait_for(state="attached")
                        (project.tap if width == 390 and engine != "firefox" else project.click)()
                        page.wait_for_url("**/work/modernorange-band")
                        pane = page.locator('[data-work-pane="modernorange-band"][data-show]')
                        pane.wait_for(state="visible")
                        page.wait_for_function("()=>history.state?.workRoute==='modernorange-band'")
                    else:
                        pane = page.locator("article.project-detail").filter(visible=True)
                    assert pane.count() == 1
                    page.evaluate("()=>document.fonts.ready")
                    row = pane.locator(".music-service-links")
                    row.wait_for(state="visible")
                    assert row.get_by_role("link").count() == len(MUSIC_LINKS)
                    link = row.get_by_role("link", name=label, exact=True)
                    assert link.get_attribute("href") == url
                    assert link.get_attribute("target") == "_blank"
                    assert set(link.get_attribute("rel").split()) == {"noopener", "noreferrer"}
                    assert link.get_attribute("title") == label
                    if label in ("Amazon Music", "iHeartRadio"):
                        image = link.locator("img.music-service-artwork")
                        assert image.count() == 1
                        image.evaluate("img => img.decode()")
                        assert image.evaluate("img => img.naturalWidth === img.naturalHeight")
                    else:
                        assert link.locator("svg path").count() == 1
                        palette = {"Spotify": "rgb(30, 215, 96)", "Apple Music": "rgb(250, 36, 60)",
                                   "TIDAL": "rgb(255, 255, 255)" if theme == "dark" else "rgb(0, 0, 0)",
                                   "Deezer": "rgb(162, 56, 255)", "Pandora": "rgb(34, 64, 153)",
                                   "YouTube": "rgb(255, 0, 0)"}
                        assert link.locator("svg").evaluate("e=>getComputedStyle(e).fill") == palette[label]
                    if label == "Apple Music":
                        mark = link.locator(".music-service-mark").bounding_box()
                        assert mark and abs(mark["width"] - 30) <= .1 and abs(mark["height"] - 30) <= .1, mark
                    assert link.locator(".music-service-mark").get_attribute("aria-hidden") == "true"
                    assert link.locator(".music-service-label").text_content() == label
                    link.scroll_into_view_if_needed()
                    geometry = row.evaluate("""row=>{
                      const style=e=>{const s=getComputedStyle(e),r=e.getBoundingClientRect();
                        return [r.width,r.height,s.borderRadius,s.borderWidth]};
                      const article=row.closest('article');
                      const control=article.querySelector('.carousel-block .ctrl');
                      return {controls:style(control),links:[...row.querySelectorAll('a')].map(style),
                        width:row.getBoundingClientRect().width,scrollWidth:row.scrollWidth,
                        pageWidth:document.documentElement.scrollWidth,viewport:innerWidth};
                    }""")
                    assert all(x == geometry["controls"] for x in geometry["links"]), geometry
                    assert geometry["scrollWidth"] <= geometry["width"] + 2, geometry
                    assert geometry["pageWidth"] <= geometry["viewport"] + 2, geometry
                    if label == "Spotify":
                        page.mouse.move(0, 0)
                        row.scroll_into_view_if_needed()
                        row.screenshot(path=str(proof / f"{engine}-{width}-{entry}-{theme}.png"))
                        if width == 390:
                            page.set_viewport_size({"width": 320, "height": 844})
                            row.scroll_into_view_if_needed()
                            assert row.evaluate("r=>r.scrollWidth<=r.getBoundingClientRect().width+2")
                            assert page.evaluate("()=>document.documentElement.scrollWidth<=innerWidth+2")
                            row.screenshot(path=str(proof / f"{engine}-320-{entry}-{theme}.png"))
                            page.set_viewport_size({"width": width, "height": 844})
                    if width == 1440:
                        link.hover()
                        assert link.locator(".music-service-label").evaluate("e=>getComputedStyle(e).visibility") == "visible"
                        if label == "Apple Music":
                            page.screenshot(path=str(proof / f"{engine}-{width}-{entry}-{theme}-hover.png"), animations="disabled")
                        page.mouse.move(0, 0)
                        link.press("Tab")
                        page.keyboard.press("Shift+Tab")
                        assert link.evaluate("e=>document.activeElement===e&&e.matches(':focus-visible')")
                        assert link.locator(".music-service-label").evaluate("e=>getComputedStyle(e).visibility") == "visible"
                        if label == "Apple Music":
                            page.screenshot(path=str(proof / f"{engine}-{width}-{entry}-{theme}-focus.png"), animations="disabled")
                    link.scroll_into_view_if_needed()
                    before = link.evaluate(LINK_STATE)
                    with ctx.expect_page(timeout=10000) as new_tab:
                        if width == 1440 and label == "Apple Music":
                            link.press("Enter")
                        elif width == 390 and engine != "firefox":
                            link.tap()
                        else:
                            link.click()
                    popup = new_tab.value
                    popup.wait_for_url(url, wait_until="commit", timeout=10000)
                    popup.locator("#mock").wait_for(state="visible", timeout=10000)
                    assert popup.url == url, (engine, width, entry, label, popup.url)
                    assert popup.title() == "Mock external destination"
                    assert popup.evaluate("()=>window.opener===null&&document.referrer===''" )
                    popup.close()
                    page.bring_to_front()
                    assert before == link.evaluate(LINK_STATE), (engine, width, entry, label, before, link.evaluate(LINK_STATE))
                    assert hit == [url], hit
                    assert not page.locator("template[data-prepared-view]").evaluate_all(
                        "(nodes, urls)=>nodes.some(n=>urls.includes(n.dataset.preparedView))", list(MUSIC_LINKS.values()))
                    if entry == "overlay" and label == "iHeartRadio":
                        page.go_back()
                        page.wait_for_url(origin + "/")
                        page.locator("#selected-work").wait_for(state="visible")
                        ewu = page.get_by_role("link", name="Eastern Washington University", exact=True)
                        ewu.scroll_into_view_if_needed()
                        ewu.click()
                        page.wait_for_url("**/view?u=*")
                        page.go_back()
                        page.wait_for_url(origin + "/")
                        page.go_forward()
                        page.wait_for_url("**/view?u=*")
                    print(f"{engine} {width}px {entry} {label}: separate tab, route and scroll preserved", flush=True)
        finally:
            browser.close()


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
        check_music_links(engine, args.engine, origin)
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
