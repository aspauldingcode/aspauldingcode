# Site cost reference

Re-measure before treating these as law. Commands: `npm test`, `npm run build`, `npm run bench`, `npm run resume:check`, `npm run frameworks:check`.

## Bench scores (2026-09-07, Astro)

| Lab | Score | Badge |
| --- | ---: | --- |
| On-site search engine optimization | 100 | Portfolio SEO |
| First-load JS/CSS vs static-first budget | 100 | Portfolio speed |
| Site frameworks (current major) | up to date | Portfolio frameworks |
| Homepage script | 21 KB | (Next.js was 427 KB) |

Lighthouse in CI is warn-only. Do not copy a Lighthouse or old Next number onto the speed shield.

## Typical transfer (post AVIF + icon shrink)

- `/` first-load JS: ~21 KB (budget 25 KB). `work-route` is an idle chunk, not first-load.
- `/` HTML: ~57 KB (current-year contribution SVG ~32 KB)
- `/` CSS: ~20 KB globals
- Work/view CSS: globals + work.css ~35 KB
- Work idle: React ~185 KB + `/home-fragment` ~47 KB
- `hls.js`: ~523 KB, ModernOrange play on Chromium only
- `contributions.json`: ~107 KB, idle after first paint
- Favicon ICO: ~9 KB. `favicon-32.png`: ~3 KB. Apple touch: ~60 KB
- OG JPEG: ~120 KB. Avatar AVIF: ~3 KB

## Work navigation (localhost static preview, 2026-09-07)

MPA document fetch (fallback, cmd-click, first visit before idle):

| Path | Time | Bytes |
| --- | ---: | ---: |
| `/work/wawona` | 8-33 ms | 15 KB |
| `/work/apple-sharpener` | 5-6 ms | 13 KB |
| `/work/whisperer` | 23-46 ms | 24 KB |
| `/work/modernorange-band` | 6-10 ms | 29 KB |
| `/work/sentinel-pc-building-club` | 6-24 ms | 45 KB |

Then the old MPA path still fetched `/home-fragment` (~47-58 KB) and rebuilt home. That is what felt slow on a low-end phone.

After idle, panes are parked in one grid cell (`content-visibility: hidden`). From `/`, the home-born shell opens a fixed overlay (visibility), not a 0fr grid lerp. Click cost is `data-show` / `data-open`. Parse and `innerHTML` happen during idle or hover park. Island hydrate runs after the shown flip, one pane only. `npm run bench:work` times the document fetch, not the click.

## Hosting

Prerendered CDN: `/`, `/work/*`, `/home-fragment`, legal, sitemap, robots, manifest.
`/view` is a prerendered shell. Functions: contact, preview, TIDAL. First-party and `wawona.io` project links stay on `/work/*` (do not iframe them: local hosts entries refuse the TCP connection). Vercel invoice barely moves if you shrink HTML/JS. Favicon was the worst every-page blob.

## Leftover optional wins (do not start unless asked)

- Current-year graph as a cacheable `img` (drops ~32 KB HTML)
- Vanilla ContactForm (drops React on contact / work remount)
- Dedupe shared rules between `globals.css` and `work.css`

Contribution graph export: call clipboard write in the original click handler
with a promise-backed PNG ClipboardItem (WebKit activation). Rasterize the full
SVG viewBox with resolved theme colors, not the current scroll viewport.

## Gallery fit geometry

The source image is not the crop: native `object-fit: contain` preserves the ratio inside the image element, not the bounds of an overgrown parent grid. In live Chromium on the old site, a 410×502 Whisperer image reached 598×732 inside a 598×448 slide; the ModernOrange 1200×1600 portrait reached 598×797 inside the same slide. Both lost the bottom of the source. The five first-image thumbnails are width-only derivatives, not crops. Audit all images in `content/work/*.md`; the current five galleries reference 46 AVIFs, spanning 0.5625–1.778 aspect ratios.

Use one viewport-bounded stage per album and one definite, slide-sized image box for both thumbnail and decoded image. Uniform portrait and square albums retain their natural ratio; mixed albums keep the neutral 4:3 stage. Center native contain, preserve existing corner and background styling, keep scroll-snap and accessible Prev/Next controls. Nothing loads eagerly just to correct sizing. At each browser profile the stage and controls remain fixed across slides; rotation recalculates the stage but preserves the selected image. The existing rounded frame masks only its tiny decorative corner pixels, not the image content rectangle.

References: [MDN object-fit](https://developer.mozilla.org/en-US/docs/Web/CSS/Reference/Properties/object-fit), [MDN aspect ratios](https://developer.mozilla.org/en-US/docs/Web/CSS/Guides/Box_sizing/Aspect_ratios), [W3C ARIA carousel](https://www.w3.org/WAI/ARIA/apg/patterns/carousel/), [web.dev CLS](https://web.dev/articles/optimize-cls). `scripts/check-gallery-fit.py` checks actual Astro baseline and candidate builds, source hashes/dimensions, native route and overlay, visible geometry, pixel edges, keyboard, wheel, emulated Chromium touch, rotation, preview handoff and transfer bounds. Physical touch hardware remains a separate check.

## TIDAL token reliability and monitoring

ModernOrange uses TIDAL's official OAuth 2.0 client-credentials grant, not a browser token or a manual token pasted into the website. Keep the production environment variables `TIDAL_CLIENT_ID` and `TIDAL_CLIENT_SECRET` server-only in Vercel. Do not read, print, log, expose, persist, or copy their values into GitHub, browser code, diagnostics, or artifacts. `src/lib/tidalAuth.ts` shares a single in-flight mint per warm server instance, refreshes before the stated expiry, and retries one resource 401 with a fresh token. A subsequent 401 is a temporary failure, not a retry loop. Transient rate limits respect Retry-After; no long sleeps in the serverless request. The preview API admits only the track IDs authored in the ModernOrange project file and never caches a rejected, missing, or known-expired manifest. A cold server instance mints on demand, with no timer, external cache or extra service.

**Verification:** `npm test -- tests/tidal-auth.test.ts` is a non-audio health regression, automatically included in the existing portfolio CI. It uses synthetic token, metadata and manifest responses only, with network calls mocked. Never fetch or download real previews, manifests, or audio as part of authentication testing. Check Vercel's aggregate /api/tidal-tracks response statuses and latency (especially sustained 503s) in its normal dashboard; do not collect response bodies, Authorization headers, or secret-bearing logs, and do not create a public token-mint diagnostic route. A short provider interruption should resolve without a deployment. Sustained failure warrants checking the TIDAL developer application's status and the presence of its production environment variables, then an authorized credential rotation if the provider has revoked them. Do not infer actual market/track availability from the mocked tests; the provider, licensing, network, and credential validity remain outside the application's control. An expired access token is self-renewing; a revoked client secret is not.

Reference: [TIDAL authorization documentation](https://developer.tidal.com/documentation/api-sdk/api-sdk-authorization).
