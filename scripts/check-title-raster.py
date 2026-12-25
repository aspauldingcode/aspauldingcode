#!/usr/bin/env python3
"""Check real text resolution, flyout geometry and route handoffs in each engine."""
import argparse
import base64
import json
import math
import os
import re
from pathlib import Path
from urllib.parse import urlsplit

from playwright.sync_api import sync_playwright

TITLE = '.site-header-title'
STATE = """() => {
 const nav=document.querySelector('[data-site-header]');
 const title=nav.querySelector('.site-header-title');
 const button=nav.querySelector('.hire-me');
 const row=nav.querySelector('.site-header-row');
 const slot=document.querySelector('[data-nav-hero]');
 const box=el=>{const r=el.getBoundingClientRect();return {x:r.x,y:r.y,width:r.width,height:r.height}};
 const style=getComputedStyle(title), transform=style.transform;
 const ratio=transform==='none'?1:new DOMMatrixReadOnly(transform).m11;
 const root=parseFloat(getComputedStyle(document.documentElement).fontSize);
 return {title:box(title), button:box(button), font:parseFloat(style.fontSize),
  ratio, transform, animation:style.animationName, text:title.innerText,
  actualHero:slot?parseFloat(getComputedStyle(slot).fontSize):null,
  distance:slot?slot.getBoundingClientRect().top+scrollY+(slot.offsetHeight-row.offsetHeight)/2:null,
  compact:root*parseFloat(getComputedStyle(nav).getPropertyValue('--nav-title-size')),
  gap:root*parseFloat(getComputedStyle(nav).getPropertyValue('--site-header-gap')),
  expanded:nav.hasAttribute('data-title-expanded'), home:nav.hasAttribute('data-home-nav'),
  routeOpen:document.body.classList.contains('work-open'), scroll:scrollY,
  headingCount:document.querySelectorAll('h1.site-header-title').length,
  accessibleName:title.querySelector('a').getAttribute('aria-label'),
  native:CSS.supports('animation-timeline: scroll(root block)')&&CSS.supports('animation-range: 0px 50px')&&CSS.supports('transform: scale(calc(10px / 5px))')};
}"""


def settle(page):
    page.evaluate('() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)))')
    page.wait_for_timeout(60)


def gap(state):
    return state['button']['x'] - state['title']['x'] - state['title']['width']


def verify(state, *, hero=False, compact=False, baseline=False):
    assert state['text'] == 'Alex Spaulding' and state['accessibleName'] == 'Back to Alex Spaulding', state
    assert abs(gap(state) - state['gap']) < 2, state
    assert abs((state['title']['y']+state['title']['height']/2) - (state['button']['y']+state['button']['height']/2)) < 2, state
    assert state['title']['width'] > 0 and state['button']['width'] > 0, state
    if not baseline:
        assert 0 < state['ratio'] <= 1.001, state
        if state['home']:
            assert abs(state['font'] - state['actualHero']) < .2, state
        if hero:
            assert state['transform'] == 'none' and state['animation'] == 'none' and state['expanded'] and state['headingCount'] == 1, state
        if compact:
            assert abs(state['ratio']*state['font'] - state['compact']) < .3, state


def capture(page, folder, phase, states, baseline=False, **checks):
    s=page.evaluate(STATE)
    verify(s,baseline=baseline,**checks)
    a,b=s['title'],s['button']; viewport=page.viewport_size
    left=max(0,math.floor(min(a['x'],b['x'])-5)); top=max(0,math.floor(min(a['y'],b['y'])-5))
    right=min(viewport['width'],math.ceil(max(a['x']+a['width'],b['x']+b['width'])+5))
    bottom=min(viewport['height'],math.ceil(max(a['y']+a['height'],b['y']+b['height'])+5))
    if right>left and bottom>top:
        page.screenshot(path=str(folder/f'{phase}.png'),clip={'x':left,'y':top,'width':right-left,'height':bottom-top},caret='hide')
    states[phase]=s
    return s



def pixel_error(page, first, second):
    """Mean absolute RGB error, allowing a one-pixel screenshot origin shift."""
    data=['data:image/png;base64,'+base64.b64encode(p.read_bytes()).decode('ascii') for p in (first,second)]
    return page.evaluate("""async urls => {
      async function decode(url) {
        const im=new Image(); im.src=url; await im.decode();
        const canvas=document.createElement('canvas'); canvas.width=im.width; canvas.height=im.height;
        const ctx=canvas.getContext('2d');ctx.drawImage(im,0,0);
        return {width:im.width,height:im.height,pixels:ctx.getImageData(0,0,im.width,im.height).data};
      }
      const [a,b]=await Promise.all(urls.map(decode));
      if(Math.abs(a.width-b.width)>2 || Math.abs(a.height-b.height)>2)return 255;
      let best=255;
      for(let dx=-1;dx<=1;dx++)for(let dy=-1;dy<=1;dy++){
        let sum=0,count=0;
        for(let y=Math.max(0,-dy);y<Math.min(a.height,b.height-dy);y++){
          for(let x=Math.max(0,-dx);x<Math.min(a.width,b.width-dx);x++){
            const i=(y*a.width+x)*4,j=((y+dy)*b.width+x+dx)*4;
            for(let c=0;c<3;c++){sum+=Math.abs(a.pixels[i+c]-b.pixels[j+c]);count++}
          }
        }
        best=Math.min(best,sum/Math.max(count,1));
      }
      return best;
    }""",data)

def route_request(route, origin):
    url=urlsplit(route.request.url)
    if f'{url.scheme}://{url.netloc}'!=origin:
        return route.abort()
    # Compare pixels at a stable font face. Optional late font selection may
    # differ between initial and restored pages independently of the title.
    # The existing cold-font harness tests the untouched production CSS.
    if url.path.endswith('.css'):
        response=route.fetch()
        return route.fulfill(response=response,body=re.sub(r'font-display:\s*optional','font-display:block',response.text()))
    return route.continue_()



def narrow_checks(browser, origin, output, baseline=False):
    """Check transformed live link targets, scroll and keyboard focus at breakpoints."""
    data={}
    for width in (320,359,390,560,712):
        ctx=browser.new_context(viewport={'width':width,'height':844},device_scale_factor=2,color_scheme='dark',service_workers='block')
        ctx.route('**/*',lambda r:route_request(r,origin));page=ctx.new_page();page.goto(origin+'/');page.evaluate('document.fonts.ready');settle(page)
        first=page.evaluate(STATE);distance=first['distance'];phases={}
        for phase,t in (('expanded',0),('mid',.5),('compact',1.2)):
            page.evaluate('(y)=>scrollTo({left:0,top:y,behavior:"instant"})',round(distance*t));settle(page)
            s=page.evaluate(STATE);verify(s,baseline=baseline)
            a,b=s['title'],s['button'];assert a['x']>=0 and b['x']+b['width']<=width+.5,s
            points={'title':[a['x']+a['width']/2,a['y']+a['height']/2],'button':[b['x']+b['width']/2,b['y']+b['height']/2],'gap':[(a['x']+a['width']+b['x'])/2,a['y']+a['height']/2]}
            hit=page.evaluate("""pts=>Object.fromEntries(Object.entries(pts).map(([k,[x,y]])=>{const a=document.elementFromPoint(x,y)?.closest('a');return [k,a?.matches('.site-header-title a')?'title':a?.matches('.site-header .hire-me')?'button':'other']}))""",points)
            assert hit=={'title':'title','button':'button','gap':'other'},(width,phase,hit)
            sw=page.evaluate('document.documentElement.scrollWidth');page.evaluate('(y)=>scrollTo({left:100,top:y,behavior:"instant"})',round(distance*t));settle(page);sx=page.evaluate('scrollX')
            if not baseline:assert sw<=width and sx==0,(width,phase,sw,sx)
            page.evaluate('(y)=>scrollTo({left:0,top:y,behavior:"instant"})',round(distance*t));settle(page)
            phases[phase]={'scrollWidth':sw,'scrollXAfterAttempt':sx,'hit':hit}
        page.evaluate('scrollTo({top:0,behavior:"instant"})');settle(page)
        page.locator(TITLE+' a').focus();page.keyboard.press('Tab')
        focus=page.evaluate("""() => {const e=document.activeElement,n=e.closest('.site-header'),r=e.getBoundingClientRect(),nr=n.getBoundingClientRect(),c=getComputedStyle(e);return {hire:e.matches('.hire-me'),left:r.left,right:r.right,navLeft:nr.left,navRight:nr.right,outlineWidth:parseFloat(c.outlineWidth),outlineOffset:parseFloat(c.outlineOffset),outlineStyle:c.outlineStyle,focusVisible:e.matches(':focus-visible')}}""")
        assert focus['hire'] and focus['focusVisible'],focus
        extent=max(0,focus['outlineWidth']+focus['outlineOffset']) if focus['outlineStyle']!='none' else 0
        if not baseline: assert focus['left']-extent>=focus['navLeft']-.5 and focus['right']+extent<=focus['navRight']+.5,(width,focus)
        page.screenshot(path=str(output/f'narrow-{width}-focus.png'),caret='hide')
        data[str(width)]={'phases':phases,'focus':focus};ctx.close()
    (output/'narrow-geometry.json').write_text(json.dumps(data,indent=2)+'\n')
    print('320/359/390/560/712px: hit targets, gap, actual scroll and focus rings passed',flush=True)

def main():
    cli=argparse.ArgumentParser(description=__doc__)
    cli.add_argument('engine',choices=['chromium','firefox','webkit']);cli.add_argument('--origin',default='http://127.0.0.1:3000')
    cli.add_argument('--out',default='title-raster-proof');cli.add_argument('--baseline',action='store_true')
    args=cli.parse_args();origin=args.origin.rstrip('/');out=Path(args.out)/args.engine;out.mkdir(parents=True,exist_ok=True)
    with sync_playwright() as pw:
        browser=getattr(pw,args.engine).launch(executable_path=os.getenv('BROWSER_EXECUTABLE') or None)
        print(f'{args.engine} {browser.version}',flush=True)
        for width in (390,1440):
            for dpr in (1,2,3):
                folder=out/f'{width}-dpr{dpr}';folder.mkdir(exist_ok=True);states={}
                ctx=browser.new_context(viewport={'width':width,'height':844 if width==390 else 900},device_scale_factor=dpr,color_scheme='dark',has_touch=width==390,service_workers='block')
                ctx.route('**/*',lambda r:route_request(r,origin))
                page=ctx.new_page();errors=[];page.on('pageerror',lambda error:errors.append(str(error)))
                page.goto(origin+'/',wait_until='load');page.evaluate('document.fonts.ready');settle(page)
                initial=capture(page,folder,'expanded',states,args.baseline,hero=True)
                distance=initial['distance'];assert distance>0,initial
                for name,t in [('scroll-25',.25),('scroll-50',.5),('scroll-75',.75),('compact',1.1)]:
                    page.evaluate('(y)=>scrollTo({top:y,behavior:"instant"})',round(distance*t));settle(page)
                    s=capture(page,folder,name,states,args.baseline,compact=t>1)
                    if not args.baseline and t<1:
                        progress=min(1,max(0,s['scroll']/distance))
                        expected=initial['actualHero']+(s['compact']-initial['actualHero'])*progress
                        assert abs(s['font']*s['ratio']-expected)<2,s
                page.evaluate('scrollTo({top:0,behavior:"instant"})');settle(page)
                capture(page,folder,'expanded-after-scroll',states,args.baseline,hero=True)
                # Exercise the real prepared route handler, even from the hero
                # where the work link is offscreen; ordinary clicks are covered
                # by the existing cross-engine navigation suite.
                page.locator('a[href="/work/wawona"]').first.evaluate('(el)=>el.click()')
                page.wait_for_url('**/work/wawona')
                capture(page,folder,'route-dock',states,args.baseline)
                page.wait_for_timeout(300);capture(page,folder,'route-compact',states,args.baseline,compact=True)
                page.go_back(wait_until='domcontentloaded');page.wait_for_url(origin+'/')
                capture(page,folder,'route-return',states,args.baseline)
                page.wait_for_timeout(300);settle(page)
                page.evaluate('scrollTo({top:0,behavior:"instant"})');settle(page)
                returned=capture(page,folder,'route-expanded',states,args.baseline,hero=True)
                assert abs(returned['title']['width']-initial['title']['width'])<1.5,(initial,returned)
                # Interrupted return and another forward/back must not retain a
                # compact texture or replace the one home heading/link.
                page.go_forward(wait_until='domcontentloaded');page.wait_for_url('**/work/wawona')
                page.go_back(wait_until='domcontentloaded');page.wait_for_url(origin+'/')
                page.evaluate('scrollTo({top:0,behavior:"instant"})');page.wait_for_timeout(300);settle(page)
                capture(page,folder,'interrupted-expanded',states,args.baseline,hero=True)
                page.set_viewport_size({'width':width+40,'height':page.viewport_size['height']});settle(page)
                capture(page,folder,'resized-expanded',states,args.baseline,hero=True)
                page.locator(TITLE+' a').focus();assert page.locator(TITLE+' a').evaluate('(e)=>e===document.activeElement')
                page.locator('.site-header .hire-me').focus();assert page.locator('.site-header .hire-me').evaluate('(e)=>e===document.activeElement')
                page.goto(origin+'/work/wawona',wait_until='load');settle(page)
                direct=capture(page,folder,'direct-compact',states,args.baseline,compact=True)
                if not args.baseline:assert direct['transform']=='none' and abs(direct['font']-direct['compact'])<.2,direct
                # Existing WebKit ResizeObserver delivery warning occurs on
                # the unmodified baseline during viewport resize. Record it;
                # any other script failure still rejects the run.
                known='ResizeObserver loop completed with undelivered notifications.'
                assert not [e for e in errors if e!=known],errors
                states['warnings']=errors
                states['expandedPixelError']={phase:pixel_error(page,folder/'expanded.png',folder/f'{phase}.png')
                    for phase in ('expanded-after-scroll','route-expanded','interrupted-expanded')}
                if not args.baseline:
                    assert max(states['expandedPixelError'].values())<3,states['expandedPixelError']
                (folder/'geometry.json').write_text(json.dumps(states,indent=2)+'\n');ctx.close()
                print(f'{width}px DPR{dpr}: title, scroll, dock, Back/Forward, resize, direct and focus passed',flush=True)
        narrow_checks(browser,origin,out,args.baseline)
        ctx=browser.new_context(viewport={'width':390,'height':844},reduced_motion='reduce',service_workers='block');ctx.route('**/*',lambda r:route_request(r,origin))
        page=ctx.new_page();page.goto(origin+'/');settle(page);s=page.evaluate(STATE);verify(s,hero=True,baseline=args.baseline)
        page.evaluate('(y)=>scrollTo({top:y,behavior:"instant"})',round(s['distance']*1.1));settle(page);verify(page.evaluate(STATE),compact=True,baseline=args.baseline)
        page.evaluate('scrollTo({top:0,behavior:"instant"})');settle(page);verify(page.evaluate(STATE),hero=True,baseline=args.baseline)
        ctx.close();browser.close();print('reduced motion endpoints passed',flush=True)

if __name__=='__main__':main()
