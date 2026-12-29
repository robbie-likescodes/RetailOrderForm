"""End-to-end mobile browser rehearsal with fictional orders only."""
import sys, tempfile, threading, shutil,os
from pathlib import Path
from unittest.mock import patch
from playwright.sync_api import sync_playwright
ROOT=Path(__file__).resolve().parents[2]/'pilot'
sys.path.insert(0,str(ROOT))
from server import make_server
from test_mixed_order import MORNING

def test_static_pages(browser):
    with browser.new_context(service_workers='block') as ctx:
        external = []
        errors = []
        # Serve unmodified repository files in memory, with no pilot server.
        base = 'http://127.0.0.1:4318/'
        files = {base + role + '/' + file: ROOT.parent / role / file
                 for role in ('barista', 'driver', 'manager')
                 for file in ('index.html', 'app.js', 'styles.css')}
        for file in ('api.js', 'branding.css'):
            files[base + 'shared/' + file] = ROOT.parent / 'shared' / file

        def serve(route):
            if route.request.url in files:
                route.fulfill(path=files[route.request.url])
            else:
                external.append(route.request.url)
                route.abort()

        ctx.route('**/*', serve)
        page = ctx.new_page()
        page.on('pageerror', lambda e: errors.append(str(e)))
        for role in ('barista', 'driver', 'manager'):
            page.goto(base + role + '/index.html#' + 'x' * 43)
            assert 'Local pilot only' in page.inner_text('#app')
            assert page.evaluate('typeof window.Portal === "undefined"')
        assert not external, external
        assert not errors, errors
    print('PASS static pages stay offline')


def test_role_links(browser, srv):
    base = f'http://127.0.0.1:{srv.server_port}/'
    with browser.new_context(service_workers='block') as ctx:
        ctx.route('**/*', lambda r: r.continue_() if r.request.url.startswith(base) else r.abort())
        page = ctx.new_page()
        page.set_default_timeout(5000)

        def saved_roles():
            return page.evaluate("Object.keys(sessionStorage).filter(k => k.startsWith('lake-access-'))")

        page.goto(base + 'barista#' + srv.keys['barista'])
        page.wait_for_selector('#newOrder')
        assert page.url == base + 'barista'
        assert saved_roles() == ['lake-access-barista']
        page.reload()
        page.wait_for_selector('#newOrder')

        # Same-document navigation must drop the old role, even for a malformed link.
        page.evaluate("location.hash = 'incomplete'")
        page.wait_for_selector('#app h1', state='visible')
        page.wait_for_function("!location.hash && typeof window.Portal === 'undefined'")
        assert saved_roles() == []

        page.goto(base + 'barista#' + srv.keys['barista'])
        page.wait_for_selector('#newOrder')
        with page.expect_response(base + 'api/driver') as response:
            page.goto(base + 'driver#' + srv.keys['barista'])
        assert response.value.status == 403
        assert saved_roles() == []
        page.reload()
        assert 'Local pilot only' in page.inner_text('#app')
    print('PASS role links survive reload and discard invalid or wrong-role access')


def run(browser,late,db):
    with patch('orders.now',return_value=MORNING), make_server(0,db) as srv:
        threading.Thread(target=srv.serve_forever,daemon=True).start()
        if not late:
            test_role_links(browser, srv)
        errors=[]
        def view(role,width=390):
            ctx=browser.new_context(service_workers='block',viewport=dict(width=width,height=844),timezone_id='America/Anchorage')
            base=f'http://127.0.0.1:{srv.server_port}/'
            ctx.route('**/*', lambda r: r.continue_() if r.request.url.startswith(base) else r.abort())
            page=ctx.new_page()
            page.clock.set_fixed_time(MORNING)
            page.set_default_timeout(9000)
            page.on('pageerror',lambda e:errors.append(str(e)))
            page.goto(f'http://127.0.0.1:{srv.server_port}/{role}#'+srv.keys[role])
            return page
        def shot(p,name):
            assert p.evaluate('document.documentElement.scrollWidth<=innerWidth+2'),('overflow',name)
            if os.getenv('LAKE_PROOF'):
                p.wait_for_selector('#notice',state='hidden')
                p.screenshot(path=os.environ['LAKE_PROOF']+'/'+name+'.png',full_page=True)
                if name.startswith('driver-'):
                    p.evaluate('window.scrollTo(0,0)')
                    p.screenshot(path=os.environ['LAKE_PROOF']+'/'+name+'-phone.png')
        def press(p,control):
            p.click('[data-action="'+control+'"]')
        b=view('barista')
        b.wait_for_selector('#newOrder')
        shot(b,'home')
        b.click('#newOrder')
        b.select_option('#staff',label='Test Barista')
        b.fill('#productSearch','White Peach')
        loc='[data-product="406"] input[type="number"]'
        b.locator(loc).first.fill('6')
        b.locator(loc).first.blur()
        b.click('#reviewBtn')
        b.click('#submitBtn')
        b.get_by_text('Order saved',exact=True).first.wait_for()
        d=view('driver')
        press(d,'order')
        press(d,'partial')
        d.fill('[data-field="qty"]','3')
        d.select_option('[data-field="reason"]',label='Out of stock')
        press(d,'save')
        d.wait_for_selector('[data-action="review"]:enabled')
        if late:
            press(d,'review')
            press(d,'depart')
            d.wait_for_selector('[data-action="drop"]')
        b2=view('barista')
        b2.click('#correctOrder')
        b2.select_option('#staff',label='Shift Lead')
        b2.fill('#productSearch','White Peach')
        b2.locator(loc).first.fill('7')
        b2.locator(loc).first.blur()
        b2.click('#reviewBtn')
        if late:
            b2.click('#submitBtn')
            assert 'Confirm the late change' in b2.inner_text('#formError')
            b2.check('#lateConfirmed')
            assert not b2.inner_text('#formError')
            assert b2.locator('label:has(#lateConfirmed)').evaluate(
                "(n)=>n.getBoundingClientRect().bottom < document.querySelector('.ba-dock').getBoundingClientRect().top")
            shot(b2,'late-review')
        b2.click('#submitBtn')
        b2.get_by_text('Correction saved',exact=True).first.wait_for()
        press(d,'refresh')
        d.wait_for_selector('#d-updates')
        assert d.inner_text('#d-updates del')=='6'
        assert d.inner_text('#d-updates strong')=='7'
        assert d.locator('#d-updates del').evaluate('(n)=>[getComputedStyle(n).color,getComputedStyle(n).textDecorationLine]')==['rgb(176, 30, 25)','line-through']
        assert d.locator('#d-updates strong').evaluate('(n)=>Number(getComputedStyle(n).fontWeight) >= 700')
        shot(d,'driver-late' if late else 'driver-changes')
        press(d,'ack')
        d.wait_for_selector('#d-updates',state='detached')
        if not late:
            press(d,'review')
            press(d,'depart')
        press(d,'drop')
        press(d,'review')
        press(d,'finish')
        d.get_by_text('Delivery summary',exact=True).first.wait_for()
        m=view('manager',1140)
        m.click('tr[data-product="406"] button[data-shop="Lake Otis"]')
        m.wait_for_selector('#mg-dialog[open]')
        shot(m,'trace-late' if late else 'trace')
        m.click('#mg-close')
        m.click('[data-testid="manager-discrepancies"]')
        print('Discrepancies',m.inner_text('#mg-body'))
        assert 'Net short' in m.inner_text('#mg-body')
        shot(m,'discrepancies-late' if late else 'discrepancies')
        m.click('[data-testid="manager-par"]')
        print('Par',m.inner_text('#mg-body'))
        assert ('3 ×' if late else '4 ×') in m.inner_text('#mg-body')
        shot(m,'par-late' if late else 'par')
        import csv
        for kind in ('current','changes'):
            with m.expect_download() as saved: m.click('#export-'+kind)
            with open(saved.value.path(),encoding='utf-8-sig') as file:
                rows=list(csv.DictReader(file))
                if kind=='current':
                    assert len(rows)==1 and rows[0]['Stock short for par']==('3' if late else '4')
                    assert rows[0]['Delivered']=='3' and rows[0]['Net short']=='4'
                else:
                    assert len(rows)==7
                    edit=next(r for r in rows if r['Event']=='correct')
                    assert edit['From']=='6' and edit['To']=='7' and edit['Anchorage time']
                    assert edit['Late correction']==('Yes' if late else 'No')
        o=srv.store.read('manager')['orders'][0]
        line=o['lines'][0]
        assert (line['original'],line['qty'],line['picked'],line['delivered'],line['finalShort'])==(6,7,3,3,4)
        assert line['stockShort']==(3 if late else 4)
        assert not errors,errors
        print('PASS', 'after' if late else 'before','departure')
        srv.shutdown()
if __name__=='__main__':
    with tempfile.TemporaryDirectory() as root,sync_playwright() as pw:
        b=pw.chromium.launch(executable_path=shutil.which('chromium'), args=['--disable-background-networking'])
        test_static_pages(b)
        for late in (False,True):run(b,late,Path(root)/f'case-{late}.sqlite')
        b.close()
