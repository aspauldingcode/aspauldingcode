#!/usr/bin/env python3
"""Audit every authored project slide against its actual source image.

Run against matched baseline and candidate prerendered Astro outputs. Source
geometry, visible crop, snap/index, resize, and decoded preview handoff are
checked in real browsers. Screenshots compare actual content to the AVIF source;
no synthetic replacement of project images.
"""
import argparse
import functools
import gzip
import hashlib
import http.server
import io
import json
import math
import os
from pathlib import Path
import re
import statistics
import threading
import time
from urllib.parse import urlsplit

from PIL import Image, ImageChops, ImageStat
from playwright.sync_api import sync_playwright

PROFILES = [('desktop-1', 1440, 900, 1), ('desktop-2', 1280, 800, 2),
            ('phone-3', 390, 844, 3), ('landscape-3', 844, 390, 3)]


class Static(http.server.SimpleHTTPRequestHandler):
    extensions_map = {**http.server.SimpleHTTPRequestHandler.extensions_map,
                      '.avif': 'image/avif', '.woff2': 'font/woff2',
                      '.js': 'text/javascript; charset=utf-8'}
    def translate_path(self, path):
        out = Path(super().translate_path(path))
        if out.is_dir() and (out / 'index.html').is_file():
            return str(out / 'index.html')
        return str(out)
    def log_message(self, *_):
        pass


def serve(root, port):
    server = http.server.ThreadingHTTPServer(('127.0.0.1', port), functools.partial(Static, directory=root))
    threading.Thread(target=server.serve_forever, daemon=True).start()
    return server


def manifest(root, base, final):
    projects = {}
    for md in sorted((root / 'content/work').glob('*.md')):
        section = re.search(r'^images:\n((?:  - .+\n)+)', md.read_text(), re.M)
        if not section: continue
        images = re.findall(r'^  - (.+)$', section[1], re.M)
        entries=[]
        for src in images:
            path = src.lstrip('/')
            source = (root / 'public' / path).read_bytes()
            assert source == (base / path).read_bytes() == (final / path).read_bytes(), src
            im = Image.open(io.BytesIO(source)); im.load()
            entries.append({'src':src, 'width':im.width, 'height':im.height,
                            'sha256':hashlib.sha256(source).hexdigest(),'bytes':len(source)})
        thumb = 'work-thumb/'+md.stem+'.avif'
        raw = (root/'public'/thumb).read_bytes()
        assert raw == (base/thumb).read_bytes() == (final/thumb).read_bytes(), thumb
        low = Image.open(io.BytesIO(raw)); first=entries[0]
        assert abs(low.height - low.width*first['height']/first['width']) <= 1.1, thumb
        projects[md.stem]=entries
    assert projects and all(projects.values())
    return projects


def crop_metrics(geometry):
    i, s, t = (geometry[k] for k in ('image','slide','track'))
    iw,ih=geometry['natural']
    scale=min(i['w']/iw,i['h']/ih)
    w,h=iw*scale,ih*scale
    x,y=i['x']+(i['w']-w)/2,i['y']+(i['h']-h)/2
    left=max(s['x'],t['x']); top=max(s['y'],t['y'])
    right=min(s['x']+s['w'],t['x']+t['w']); bottom=min(s['y']+s['h'],t['y']+t['h'])
    clip=[max(0,left-x),max(0,top-y),max(0,x+w-right),max(0,y+h-bottom)]
    visible=max(0,w-clip[0]-clip[2])*max(0,h-clip[1]-clip[3])/(w*h)
    return {'content':{'x':x-t['x'],'y':y-t['y'],'w':w,'h':h},'clip_css_px':clip,'visible_fraction':visible}


GEOMETRY = '''(track) => {
 const slide=track.querySelector('.carousel-slide:not([aria-hidden=true])');
 const img=slide.querySelector('.carousel-img:not(.carousel-peek)');
 const box=e=>{const r=e.getBoundingClientRect();return {x:r.x,y:r.y,w:r.width,h:r.height}};
 const frame=track.closest('.carousel-frame'); const controls=track.closest('.carousel-block').querySelector('.ctrl-row');
 const style=getComputedStyle(img);const parent=getComputedStyle(slide);
 return {image:box(img),slide:box(slide),track:box(track),frame:box(frame),
   controlsY:controls?box(controls).y-box(frame).y:null,natural:[img.naturalWidth,img.naturalHeight],
   declared:[Number(img.getAttribute('width')),Number(img.getAttribute('height'))],src:img.getAttribute('src'),
   fit:style.objectFit,position:style.objectPosition,slideOverflow:parent.overflow,
   loading:img.loading,scrollLeft:track.scrollLeft,slideOffset:slide.offsetLeft,
   scrollWidth:track.scrollWidth,clientWidth:track.clientWidth,trackScrollHeight:track.scrollHeight,trackClientHeight:track.clientHeight};
}'''


def active_track(page,slug=None):
    selector=f'[data-work-pane="{slug}"][data-show] .carousel-track:visible' if slug else '.carousel-track:visible'
    track=page.locator(selector)
    track.first.wait_for(state='visible')
    assert track.count()==1, 'Expected one visible carousel'
    return track


def settle(page, track, index, count):
    # Wait for selected slide, original image decode, and the visible overlay.
    active=track.locator('.carousel-slide:not([aria-hidden=true])')
    page.wait_for_function('''([index,count])=>{
      const t=[...document.querySelectorAll('.carousel-track')].find(e=>e.getClientRects().length && getComputedStyle(e).visibility==='visible' && !e.closest('[data-work-pane]:not([data-show])'));
      const s=t?.querySelector('.carousel-slide:not([aria-hidden=true])');
      const i=s?.querySelector('.carousel-img:not(.carousel-peek)');
      return s?.getAttribute('aria-label')===`${index+1} of ${count}` && i?.complete && i.naturalWidth>0 && getComputedStyle(i).visibility==='visible';
    }''',arg=[index,count],timeout=15000)
    active.locator('.carousel-img:not(.carousel-peek)').evaluate('i=>i.decode()')
    page.evaluate('()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))')


def measure(page, index, count):
    # An island can be replaced during hydration. Read the actual selected,
    # decoded, painted slide in the same poll instead of a stale locator.
    expression = """([index,count]) => {
      const track=[...document.querySelectorAll('.carousel-track')].find(e=>e.getClientRects().length&&getComputedStyle(e).visibility==='visible'&&!e.closest('[data-work-pane]:not([data-show])'));
      const slide=track?.querySelector('.carousel-slide:not([aria-hidden=true])');
      const img=slide?.querySelector('.carousel-img:not(.carousel-peek)');
      if(slide?.getAttribute('aria-label')!==`${index+1} of ${count}`||!img?.complete||!img.naturalWidth||getComputedStyle(img).visibility!=='visible'||img.getBoundingClientRect().width<1||img.getBoundingClientRect().height<1||track.getBoundingClientRect().width<1)return false;
      return ("""+GEOMETRY+""")(track);
    }"""
    handle=page.wait_for_function(expression,arg=[index,count],timeout=15000)
    value=handle.json_value();handle.dispose();return value


def pixel_proof(image_bytes, source_path, g, metrics):
    # Physical screenshot of actual track. Test interior plus every image edge
    # except the existing six-pixel frame's deliberately rounded corner pixels.
    screenshot=Image.open(io.BytesIO(image_bytes)).convert('RGB')
    sx=screenshot.width/g['track']['w']; sy=screenshot.height/g['track']['h']; c=metrics['content']
    x,y=round(c['x']*sx),round(c['y']*sy)
    w,h=round(c['w']*sx),round(c['h']*sy)
    source=Image.open(source_path).convert('RGBA').resize((w,h),Image.Resampling.LANCZOS)
    # CSSOM scroll offsets and screenshot clips round to physical pixels.
    # The DOM geometry separately caps real clipping at 1.5 CSS pixels.
    rounding=math.ceil(max(sx,sy)*1.5)
    if x < -rounding or y < -rounding or x+w > screenshot.width+rounding or y+h > screenshot.height+rounding:
        return {'complete_box':False}
    expect=source.convert('RGB')
    mask=source.getchannel('A').point(lambda a:255 if a>=240 else 0)
    inset=max(1,round(5*max(sx,sy)))
    # Skip the existing frame border and antialiasing. The geometry check
    # independently requires the entire content rectangle to be inside its slide.
    pad=max(1,math.ceil(2*max(sx,sy)))
    interior=(inset,inset,max(inset+1,w-inset),max(inset+1,h-inset))
    bands=[(inset,pad,w-inset,min(h-pad,inset+pad)),(inset,max(pad,h-inset-pad),w-inset,h-pad),
           (pad,inset,min(w-pad,inset+pad),h-inset),(max(pad,w-inset-pad),inset,w-pad,h-inset)]
    # A fractional CSS origin can round by one physical pixel in a capture.
    # Register the whole screenshot with one common offset (never per-edge).
    # This cannot conceal crop: the measured unshifted DOM rectangle is checked.
    best=None
    for dx in (-1,0,1):
        for dy in (-1,0,1):
            actual=screenshot.crop((x+dx,y+dy,x+dx+w,y+dy+h))
            diff=ImageChops.difference(actual,expect)
            def mae(box):
                d=diff.crop(box); m=mask.crop(box)
                if not m.getbbox():return None
                return round(sum(ImageStat.Stat(d,m).mean)/3,3)
            m=mae(interior)
            edges=[mae(box) for box in bands if box[2]>box[0] and box[3]>box[1]]
            vals=[e for e in edges if e is not None]
            score=(m or 0)+(sum(vals)/len(vals)*0.5 if vals else 0)
            if best is None or score<best[0]:best=(score,m,edges,[dx,dy])
    return {'complete_box':True,'interior_mae':best[1],'edge_mae':best[2],'registration_physical_pixels':best[3]}


def inspect(browser, engine, root, projects, origin, candidate, shots, profiles):
    rows=[]; timings=[]
    for name,width,height,dpr in profiles:
        for entry in ('direct','home-overlay'):
            for slug,images in projects.items():
                context=browser.new_context(viewport={'width':width,'height':height},device_scale_factor=dpr,
                    has_touch=name.startswith(('phone','landscape')),is_mobile=name.startswith(('phone','landscape')) and engine!='firefox',
                    reduced_motion='reduce',service_workers='block')
                context.route('**/*',lambda route: route.continue_() if route.request.url.startswith(origin) else route.abort())
                page=context.new_page(); errors=[]; requests=[]; page.on('pageerror',lambda error:errors.append(str(error))); page.on('request',lambda req:requests.append(urlsplit(req.url).path))
                if entry=='direct': page.goto(origin+'/work/'+slug,wait_until='domcontentloaded')
                else:
                    requests.clear();page.goto(origin+'/',wait_until='domcontentloaded')
                    page.locator('[data-home-shell][data-instant]').wait_for(state='attached',timeout=15000)
                    page.evaluate('()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))')
                    all_sources={item['src'] for album in projects.values() for item in album}
                    assert not all_sources.intersection(requests), ('cold home eagerly loaded a gallery original', requests)
                    cold=page.evaluate("()=>performance.getEntriesByType('resource').filter(e=>e.name.startsWith(location.origin)).reduce((a,e)=>a+e.encodedBodySize,0)")
                    link=page.locator(f'a[href="/work/{slug}"]').first
                    link.scroll_into_view_if_needed(); link.hover()
                    page.locator(f'[data-work-pane="{slug}"]').wait_for(state='attached',timeout=15000)
                    start=time.monotonic()
                    link.click(); page.wait_for_function('s=>location.pathname===`/work/${s}`',arg=slug,timeout=15000)
                    timings.append({'entry':entry,'profile':name,'slug':slug,'click_to_url_ms':round((time.monotonic()-start)*1000,2),'home_resource_bytes_observed':cold})
                track=active_track(page,slug if entry=='home-overlay' else None); stable=None
                if entry=='home-overlay':
                    assert page.evaluate('s=>history.state?.workRoute===s',slug),(name,slug)
                    page.locator(f'[data-work-pane="{slug}"][data-show][data-islands=ready]').wait_for(state='attached',timeout=15000)
                else:
                    # This assertion measures slide changes, not the one-time
                    # SSR-to-hydrated viewport/scrollbar adjustment. Wait for
                    # actual carousel/player islands before the first measure.
                    track.scroll_into_view_if_needed()
                    page.wait_for_function('''()=>{const t=document.querySelector('.carousel-track');
                      const article=t?.closest('article');return article&&!article.querySelector('astro-island[ssr]')&&
                        !t.closest('astro-island[ssr]')}''',timeout=15000)
                page.evaluate('()=>document.fonts.ready')
                page.evaluate('()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))')
                for idx,source in enumerate(images):
                    if idx:
                        track.locator('xpath=../../..').get_by_role('button',name='Next image',exact=True).click()
                    settle(page,track,idx,len(images))
                    g=measure(page,idx,len(images)); m=crop_metrics(g)
                    assert g['natural']==g['declared']==[source['width'],source['height']], (slug,idx,g)
                    assert g['src']==source['src'],(slug,idx,g['src'],source['src'])
                    assert g['loading']==('eager' if idx==0 else 'lazy'),g
                    assert g['fit']=='contain' and g['position']=='50% 50%',g
                    if candidate and idx==0 and entry=='direct':
                        peek=track.locator('.carousel-peek')
                        if peek.count():assert peek.evaluate('e=>getComputedStyle(e).display')=='none',(slug,g)
                    stage=[g['frame']['w'],g['frame']['h'],g['controlsY']]
                    if stable is None:stable=stage
                    assert all(a is None and b is None or a is not None and b is not None and abs(a-b)<1.1 for a,b in zip(stable,stage)),(slug,idx,stable,stage)
                    if candidate:
                        assert max(m['clip_css_px'])<=1.5 and m['visible_fraction']>=0.99,(slug,idx,entry,name,m,g)
                        assert abs(g['image']['w']-g['slide']['w'])<1.1 and abs(g['image']['h']-g['slide']['h'])<1.1,(slug,idx,g)
                        assert g['trackScrollHeight']<=g['trackClientHeight']+1,(slug,idx,g)
                    # Every source gets an actual screenshot in both builds, and
                    # representative slides are also captured in every other profile/entry.
                    capture=(name=='desktop-2' and entry=='home-overlay') or idx in (0,len(images)-1)
                    px=None
                    if capture:
                        image=track.screenshot(animations='disabled');
                        if shots:
                            shots.mkdir(parents=True,exist_ok=True); (shots/f'{"candidate" if candidate else "baseline"}-{name}-{entry}-{slug}-{idx+1:02d}.png').write_bytes(image)
                        px=pixel_proof(image,root/'public'/source['src'].lstrip('/'),g,m)
                        if candidate:
                            assert px['complete_box'],(slug,idx,name,entry,px)
                            # Native browser resampling is not a byte-identical
                            # reference; the pixel check detects an unrelated or
                            # cropped source without penalizing slight kernels.
                            assert px['interior_mae'] is None or px['interior_mae']<18,(slug,idx,name,entry,px)
                            assert all(e is None or e<28 for e in px['edge_mae']),(slug,idx,name,entry,px)
                    rows.append({'profile':name,'entry':entry,'slug':slug,'index':idx+1,**g,**m,'pixel_proof':px})
                # Real keyboard control, wrap-around, and orientation change.
                if len(images)>1:
                    track.press('ArrowRight'); settle(page,track,0,len(images))
                    track.press('ArrowLeft'); settle(page,track,len(images)-1,len(images))
                    if name=='phone-3':
                        page.set_viewport_size({'width':height,'height':width});settle(page,track,len(images)-1,len(images))
                        if candidate:assert max(crop_metrics(measure(page,len(images)-1,len(images)))['clip_css_px'])<=1.5
                        page.set_viewport_size({'width':width,'height':height})
                # Native horizontal wheel exercises the same scroll-snap as swipe.
                if len(images)>1 and name=='desktop-2':
                    track.scroll_into_view_if_needed();track.hover()
                    page.mouse.wheel(-track.evaluate('e=>e.clientWidth'),0)
                    settle(page,track,len(images)-2,len(images))
                    if candidate:assert max(crop_metrics(measure(page,len(images)-2,len(images)))['clip_css_px'])<=1.5
                if candidate and engine=='chromium' and name=='phone-3' and slug=='whisperer':
                    track.press('ArrowRight');settle(page,track,0,len(images))
                    track.scroll_into_view_if_needed();b=track.bounding_box();session=context.new_cdp_session(page)
                    x=b['x']+b['width']*.85;y=b['y']+b['height']*.5
                    session.send('Input.dispatchTouchEvent',{'type':'touchStart','touchPoints':[{'x':x,'y':y}]})
                    for n in range(1,11):
                        session.send('Input.dispatchTouchEvent',{'type':'touchMove','touchPoints':[{'x':x-b['width']*.75*n/10,'y':y}]})
                    session.send('Input.dispatchTouchEvent',{'type':'touchEnd','touchPoints':[]})
                    settle(page,track,1,len(images));session.detach()
                assert page.evaluate('document.documentElement.scrollWidth<=innerWidth+2'),(slug,name,entry)
                assert not errors,errors
                if entry=='home-overlay':
                    page.go_back(wait_until='domcontentloaded');page.wait_for_function("()=>location.pathname==='/'",timeout=15000)
                    page.locator('#selected-work').wait_for(state='visible')
                context.close()
            print(f'{engine} {"candidate" if candidate else "baseline"} {name} {entry}: {sum(map(len,projects.values()))} slides',flush=True)
    return rows,timings


def preview_handoff(browser, projects, origin, candidate):
    results=[]
    for slug,images in projects.items():
        ctx=browser.new_context(viewport={'width':1280,'height':800},device_scale_factor=2,reduced_motion='reduce')
        ctx.route('**/*',lambda route: route.continue_() if route.request.url.startswith(origin) else route.abort())
        page=ctx.new_page();pending=[]
        page.route(origin+images[0]['src'],lambda route:pending.append(route))
        page.goto(origin+'/',wait_until='domcontentloaded')
        page.locator('[data-home-shell][data-instant]').wait_for(state='attached',timeout=15000)
        link=page.locator(f'a[href="/work/{slug}"]').first;link.scroll_into_view_if_needed();link.hover()
        page.locator(f'[data-work-pane="{slug}"]').wait_for(state='attached',timeout=15000);link.click()
        page.wait_for_function('s=>location.pathname===`/work/${s}`',arg=slug,timeout=15000);track=active_track(page,slug)
        # Read one actual visible frame atomically: prepared panes can be
        # retargeted during island hydration, so a separate locator may resolve
        # to a zero-size pre-painted node after a successful visibility poll.
        before_handle=page.wait_for_function('''()=>{
          const pane=document.querySelector('[data-work-pane][data-show]');
          const i=pane?.querySelector('.carousel-peek');
          if(!i?.complete||!i.naturalWidth||getComputedStyle(i).visibility!=='visible')return false;
          const a=i.getBoundingClientRect(),b=i.parentElement.getBoundingClientRect(),f=i.closest('.carousel-frame').getBoundingClientRect();
          if(Math.min(a.width,a.height,b.width,b.height,f.width,f.height)<=50)return false;
          return {image:[a.width,a.height],slide:[b.width,b.height],frame:[f.width,f.height],natural:[i.naturalWidth,i.naturalHeight]};
        }''')
        before=before_handle.json_value();before_handle.dispose()
        assert min(before['frame'])>50 and min(before['image'])>50,(slug,before)
        assert abs(before['natural'][1]-before['natural'][0]*images[0]['height']/images[0]['width'])<=1.1,(slug,before)
        page.wait_for_function('''()=>[...document.querySelectorAll('[data-work-pane][data-show] .carousel-slide:first-child .carousel-img:not(.carousel-peek)')].some(i=>i.getAttribute('src')&&!i.complete)''')
        assert pending,'Expected full source request held'
        # Release the exact held routes before removing the route handler.
        for route in pending:route.continue_()
        page.unroute(origin+images[0]['src'])
        settle(page,track,0,len(images));after=measure(page,0,len(images))
        assert abs(before['frame'][0]-after['frame']['w'])<1.1 and abs(before['frame'][1]-after['frame']['h'])<1.1,(slug,before,after)
        if candidate:
            assert abs(before['image'][0]-after['image']['w'])<1.1 and abs(before['image'][1]-after['image']['h'])<1.1,(slug,before,after)
        results.append({'slug':slug,'before':before,'after':after})
        ctx.close()
    return results


def transfer(base,final):
    def compressed(p):return len(gzip.compress(p.read_bytes(),mtime=0))
    # Compare HTML and scripts/styles with their actual generated sizes, rather
    # than pretending hashed files with stable content have the same name.
    result={}
    for root,label in [(base,'baseline'),(final,'candidate')]:
        files=list((root/'_astro').glob('*'))
        result[label]={'home_html_gzip':compressed(root/'index.html'),
            'all_css_gzip':sum(compressed(p) for p in files if p.suffix=='.css'),
            'all_js_gzip':sum(compressed(p) for p in files if p.suffix=='.js')}
    assert result['candidate']['home_html_gzip']-result['baseline']['home_html_gzip']<=256,result
    assert result['candidate']['all_css_gzip']-result['baseline']['all_css_gzip']<=512,result
    assert result['candidate']['all_js_gzip']-result['baseline']['all_js_gzip']<=1024,result
    return result


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('engine',choices=('chromium','firefox','webkit'))
    parser.add_argument('--baseline-dir',type=Path,required=True)
    parser.add_argument('--candidate-dir',type=Path,required=True)
    parser.add_argument('--source-root',type=Path,default=Path('.'))
    parser.add_argument('--report',type=Path,required=True)
    parser.add_argument('--screenshots',type=Path)
    parser.add_argument('--profiles',default=','.join(p[0] for p in PROFILES))
    args=parser.parse_args();profiles=[p for p in PROFILES if p[0] in args.profiles.split(',')]
    projects=manifest(args.source_root,args.baseline_dir,args.candidate_dir)
    servers=[serve(args.baseline_dir,18780),serve(args.candidate_dir,18781)]
    try:
        with sync_playwright() as pw:
            browser=getattr(pw,args.engine).launch(executable_path=os.getenv('BROWSER_EXECUTABLE') or None,args=['--no-sandbox'] if args.engine=='chromium' else [])
            b,bt=inspect(browser,args.engine,args.source_root,projects,'http://127.0.0.1:18780',False,args.screenshots,profiles)
            c,ct=inspect(browser,args.engine,args.source_root,projects,'http://127.0.0.1:18781',True,args.screenshots,profiles)
            peek_baseline=preview_handoff(browser,projects,'http://127.0.0.1:18780',False)
            peek_candidate=preview_handoff(browser,projects,'http://127.0.0.1:18781',True)
            browser.close()
        data={'projects':projects,'engine':args.engine,'baseline':b,'candidate':c,'baseline_navigation':bt,'candidate_navigation':ct,'transfer':transfer(args.baseline_dir,args.candidate_dir),'preview_handoff':{'baseline':peek_baseline,'candidate':peek_candidate}}
        args.report.parent.mkdir(parents=True,exist_ok=True);args.report.write_text(json.dumps(data,indent=2)+'\n')
        print('Baseline clipped slides',sum(max(x['clip_css_px'])>1.5 for x in b),'/',len(b),'candidate',sum(max(x['clip_css_px'])>1.5 for x in c),'/',len(c))
        print('Home-overlay click to URL median baseline/candidate',statistics.median(x['click_to_url_ms'] for x in bt),statistics.median(x['click_to_url_ms'] for x in ct))
        print('Transfer',data['transfer'])
    finally:
        for s in servers:s.shutdown()


if __name__=='__main__':main()
