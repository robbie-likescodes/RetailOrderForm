"""Responsive browser acceptance check for the barista panels (fictional data).

Run: python3 tests/pilot/barista_ux.py
Requires a working Playwright Chromium browser. Use only the local test server.
"""
import re
import shutil
from pathlib import Path
from urllib.parse import urlsplit
from playwright.sync_api import sync_playwright, expect
from mixed_order import set_test_clock, test_links

def exercise(browser, link, width):
    with browser.new_context(viewport={'width':width,'height':844},is_mobile=True,
                             has_touch=True,device_scale_factor=1,reduced_motion='reduce',
                             service_workers='block',timezone_id='America/Anchorage') as ctx:
        # A fresh browser session has no saved draft. Reset the test server
        # for each width in the caller.
        origin='http://'+urlsplit(link).netloc+'/'
        ctx.route('**/*',lambda r:r.continue_() if r.request.url.startswith(origin) else r.abort())
        page=ctx.new_page()
        set_test_clock(page)
        page.set_default_timeout(8000)
        errors=[]
        page.on('pageerror',lambda error:errors.append(str(error)))
        page.goto(link)
        def layout(name):
            # Check horizontal document overflow and the visible, interactive controls.
            assert page.evaluate('document.documentElement.scrollWidth <= innerWidth + 1'), (width,name,'overflow')
            clipped=page.locator('#app :is(button,select,input,summary,textarea,dialog):visible').evaluate_all(
                """nodes=>nodes.filter(n=>{const r=n.getBoundingClientRect();return r.width>0&&(r.left< -1 || r.right>innerWidth+1)})
                          .map(n=>[n.textContent,n.getAttribute('aria-label')])""")
            assert not clipped,(width,name,clipped)
        page.wait_for_selector('#newOrder');layout('home')
        page.click('#correctOrder')
        expect(page.locator('h1')).to_have_text('No order to correct')
        layout('empty corrections')
        page.click('#newOrder')
        page.select_option('#staff',label='Test Barista')
        expect(page.locator('#staffName')).to_have_text('Test Barista')
        page.click('.ba-notes-field summary')
        page.fill('#orderNotes','Fictional test note')
        page.click('#filterBtn')
        sheet=page.locator('#categoryWrap')
        expect(sheet).to_be_visible()
        sheet.locator('#category').select_option(label='Syrups')
        brand=sheet.locator('[data-field="brand"][data-value="Monin Glass"]')
        brand.click()
        expect(brand).to_have_attribute('aria-pressed','true')
        expect(sheet.locator('#useFilters')).to_have_text(re.compile(r'^Show [1-9]\d* products?$'))
        layout('filters')
        sheet.locator('#useFilters').click()
        expect(sheet).to_be_hidden()
        expect(page.locator('#activeFilters')).to_contain_text('Monin Glass')
        page.click('#filterBtn')
        sheet.locator('[data-op=clear-filters]').click()
        sheet.locator('[data-op=cancel-filters]').click()
        expect(sheet).to_be_hidden()
        expect(page.locator('#activeFilters')).to_contain_text('Monin Glass')
        page.fill('#productSearch','White Peach')
        line=page.locator('[data-product="406"]')
        expect(line).to_have_count(1)
        plus=line.locator('[data-op=plus]')
        for _ in range(3):plus.click()
        expect(line.locator('input')).to_have_value('3');layout('stepper')
        page.click('[data-op=in-order]')
        expect(page.locator('[data-product]')).to_have_count(1);layout('basket')
        expect(page.locator('#productSearch')).to_have_value('')
        page.fill('#productSearch','Apple')
        expect(page.locator('#list [data-product]')).to_have_count(0)
        expect(page.locator('[data-op=find-all]')).to_be_visible()
        page.click('[data-op=all-products]')
        expect(page.locator('#productSearch')).to_have_value('White Peach')
        expect(page.locator('#activeFilters')).to_contain_text('Monin Glass')
        expect(line.locator('input')).to_have_value('3')
        page.click('#homeBtn')
        expect(page.locator('#newOrder')).to_contain_text('Resume draft')
        expect(page.locator('#newOrder')).to_contain_text('1 item · Unsent')
        layout('resume')
        page.click('[data-op=discard]')
        expect(page.locator('dialog[open]')).to_be_visible();layout('discard confirmation')
        page.locator('dialog[open] [data-choice=cancel]').click()
        page.click('#newOrder')
        expect(page.locator('[data-op=in-order]')).to_have_attribute('aria-pressed','true')
        expect(page.locator('#orderNotes')).to_have_value('Fictional test note')
        page.click('#reviewBtn')
        expect(page.locator('[data-product="406"] input')).to_have_value('3');layout('review')
        page.click('#editBtn')
        page.click('#reviewBtn')
        page.click('#submitBtn')
        expect(page.locator('h1')).to_have_text('Order saved')
        expect(page.locator('.ba-actual-line .ba-actuals span')).to_have_text(['Ordered 3','Picked —','Delivered —'])
        layout('receipt')
        page.click('.ba-history summary')
        page.click('#refreshBtn')
        expect(page.locator('h1')).to_have_text('Order status')
        expect(page.locator('.ba-history details[open]')).to_have_count(1)
        layout('order status')
        page.click('#correctOrder');page.select_option('#staff',label='Shift Lead')
        line=page.locator('[data-product="406"]')
        expect(line.locator('input')).to_have_value('3')
        line.locator('[data-op=remove]').click()
        expect(line.get_by_text('Undo removal')).to_be_visible();layout('removed product')
        line.locator('[data-op=undo]').click()
        line.locator('[data-op=plus]').click()
        page.click('#reviewBtn')
        expect(page.locator('h1')).to_have_text('Preview changes');layout('correction review')
        # A stepper may pass through the original quantity during quick edits.
        line.locator('[data-op=minus]').click()
        expect(line.locator('input')).to_have_value('3')
        line.locator('[data-op=plus]').click()
        expect(line.locator('input')).to_have_value('4')
        page.click('#submitBtn');expect(page.locator('h1')).to_have_text('Correction saved');layout('correction receipt')
        expect(page.locator('.ba-actual-line .ba-actuals span')).to_have_text(['Ordered 4','Picked —','Delivered —'])
        assert not errors, errors
        print('PASS',width,'px barista screens, controls, scrolling width, order and correction')

if __name__=='__main__':
    with sync_playwright() as p:
        bundled=Path(p.chromium.executable_path)
        b=p.chromium.launch(executable_path=str(bundled) if bundled.is_file() else shutil.which('chromium'),
                            args=['--disable-background-networking'])
        try:
            for width in (320,360,390,430,768):
                with test_links() as links:
                    exercise(b,links['barista'],width)
        finally:
            b.close()
