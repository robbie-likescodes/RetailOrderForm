"""Responsive browser acceptance check for the barista panels (fictional data).

Run: python3 tests/pilot/barista_ux.py
Requires a working Playwright Chromium browser. Use only the local test server.
"""
import shutil
import sys
from pathlib import Path
from playwright.sync_api import sync_playwright, expect
from mixed_order import test_links

def exercise(browser, link, width):
    with browser.new_context(viewport={'width':width,'height':844},is_mobile=True,
                             has_touch=True,device_scale_factor=1,reduced_motion='reduce') as ctx:
        # A fresh browser session has no saved draft. Reset the test server
        # for each width in the caller.
        page=ctx.new_page()
        page.set_default_timeout(8000)
        errors=[]
        page.on('pageerror',lambda error:errors.append(str(error)))
        page.goto(link)
        def layout(name):
            # Check horizontal document overflow and the visible, interactive controls.
            assert page.evaluate('document.documentElement.scrollWidth <= innerWidth + 1'), (width,name,'overflow')
            clipped=page.locator('.ba button:visible,.ba select:visible,.ba input:visible').evaluate_all(
                """nodes=>nodes.filter(n=>{const r=n.getBoundingClientRect();return r.width>0&&(r.left< -1 || r.right>innerWidth+1)})
                          .map(n=>[n.textContent,n.getAttribute('aria-label')])""")
            assert not clipped,(width,name,clipped)
        page.wait_for_selector('#newOrder');layout('home')
        page.click('#correctOrder')
        expect(page.locator('h1')).to_have_text('No order to correct')
        layout('empty corrections')
        page.click('#newOrder')
        page.select_option('#staff',label='Test Barista')
        page.click('.ba-notes-field summary')
        page.fill('#orderNotes','Fictional test note')
        page.select_option('#category',label='Syrups')
        if page.locator('#facets').count():
            page.click('#facets summary')
            layout('filters')
        page.fill('#productSearch','White Peach')
        line=page.locator('[data-product="406"]')
        expect(line).to_have_count(1)
        plus=line.locator('[data-op=plus]')
        for _ in range(3):plus.click()
        expect(line.locator('input')).to_have_value('3');layout('stepper')
        page.click('[data-op=in-order]')
        expect(page.locator('[data-product]')).to_have_count(1);layout('basket')
        page.click('#homeBtn');page.click('#newOrder')
        expect(page.locator('h1')).to_have_text('Resume order?');layout('resume')
        page.click('[data-op=discard]')
        expect(page.locator('dialog[open]')).to_be_visible();layout('discard confirmation')
        page.locator('dialog [data-choice=cancel]').click()
        page.click('[data-op=resume]')
        page.click('#reviewBtn')
        expect(page.locator('[data-product="406"] input')).to_have_value('3');layout('review')
        page.click('#editBtn')
        page.click('#reviewBtn')
        page.click('#submitBtn')
        expect(page.locator('h1')).to_have_text('Order saved')
        layout('receipt')
        page.click('#correctOrder');page.select_option('#staff',label='Shift Lead')
        line=page.locator('[data-product="406"]')
        expect(line.locator('input')).to_have_value('3')
        line.locator('[data-op=remove]').click()
        expect(line.get_by_text('Undo removal')).to_be_visible();layout('removed product')
        line.locator('[data-op=undo]').click()
        line.locator('[data-op=plus]').click()
        page.click('#reviewBtn')
        expect(page.locator('h1')).to_have_text('Preview changes');layout('correction review')
        page.click('#submitBtn');expect(page.locator('h1')).to_have_text('Correction saved');layout('correction receipt')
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
