"""Exercise both the Sheets dialog and shared web app with offline google.script.run."""
import shutil
import sys
from datetime import datetime, timezone
from pathlib import Path

from playwright.sync_api import expect, sync_playwright

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "tools"))
from build_pilot_dialog import build
from build_shared_pilot import build as build_shared

MOCK = """
window.calls = [];
window.google = {script: {run: {
  withSuccessHandler(success) {
    return {withFailureHandler(failure) {
      function request(role,action,payload) {
        calls.push({role,action,payload});
        if (action !== 'read') return failure(Error('Lost response'));
        success({ok:true, data:{shop:'Lake Otis',shops:['Lake Otis'],staff:['Test Barista'],
          products:[{id:'7',name:'Ice',category:'Dairy',unit:'bag',pack:'',brand:'',variant:''}],orders:[]}});
      }
      return {retailPilot:request,sharedPilot:request,sharedSession() {
        success({ok:true,data:{name:'Test Barista',roles:['barista','driver','manager'],key:'a'.repeat(43)}});
      }};
    }};
  }
}}};
"""


def rehearsal(browser, denied=False, shared=False):
    html = build_shared()["Pilot.html"] if shared else build()
    with browser.new_context(viewport={"width": 390, "height": 800}, service_workers="block",
                             timezone_id="America/Anchorage") as context:
        page = context.new_page()
        page.clock.set_fixed_time(datetime(2026, 12, 28, 15, 30, tzinfo=timezone.utc))
        page.set_default_timeout(4800)
        errors = []
        page.on("pageerror", lambda e: errors.append(str(e)))
        address = "http://127.0.0.1/rehearsal"
        block = "Object.defineProperty(window, 'localStorage', {get(){throw Error('Denied')}});" if denied else ""
        page.add_init_script(MOCK + block)
        page.route("**/*", lambda r: r.fulfill(body=html, content_type="text/html")
                   if r.request.url == address else r.abort())
        page.goto(address)
        expect(page.locator("main button[data-role]:visible")).to_have_count(3)
        assert page.locator("#storage").is_visible() == denied
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
        page.click('main [data-role="barista"]')
        if shared and denied:
            # The shared app must not accept orders without persistent retry storage.
            expect(page.locator("#retry")).to_be_visible()
            expect(page.locator("iframe")).to_have_count(0)
            assert not page.evaluate("calls") and not errors, errors
            print("PASS shared ordering blocked safely when browser storage is unavailable")
            return

        def switch_role(role):
            if shared:
                page.locator("#pilotRole").click()
                menu = page.locator("#roleMenu")
                expect(menu).to_be_visible()
                expect(menu.locator('[aria-current="page"]')).to_be_disabled()
                menu.locator(f'[data-role="{role}"]').click()
                expect(menu).to_be_hidden()
                expect(page.locator("#pilotRole")).to_have_text(role.title())
            else:
                page.click(f'nav [data-role="{role}"]')

        app = page.frame_locator("iframe")
        app.locator("#newOrder").click()
        expect(app.locator('input[type="date"]')).to_have_count(0)
        expect(app.get_by_text("Orders must be in by 7 AM.", exact=True)).to_be_visible()
        expect(app.locator("#staffName")).to_have_text("Test Barista")
        expect(app.locator("#staff")).to_have_count(0)
        app.locator("#productSearch").fill("Ice")
        qty = app.locator('[data-product="7"] input[type="number"]').first
        qty.fill("6")
        qty.blur()
        app.locator("#reviewBtn").click()
        app.locator("#submitBtn").click()
        app.locator("#retryBtn").wait_for()
        switch_role("driver")
        app.get_by_text("Driver orders", exact=True).wait_for()
        switch_role("manager")
        app.locator("#mg-tabs").wait_for()
        switch_role("barista")
        app.locator("#retryBtn").click()
        app.locator("#retryBtn").wait_for()
        assert page.locator("iframe").count() == 1
        calls = page.evaluate("calls")
        assert [c["role"] for c in calls if c["action"] == "read"] == ["barista", "barista", "driver", "manager", "barista"]
        writes = [c for c in calls if c["action"] == "create"]
        assert len(writes) == 2 and writes[0] == writes[1] and writes[0]["payload"]["requestId"]
        assert writes[0]["payload"]["staff"] == "Test Barista"
        assert writes[0]["payload"]["items"] == [{"id": "7", "qty": 6}]
        assert not errors, errors
        print("PASS role switching and identical retry after failed save. Shared:", shared, "Storage blocked:", denied)


if __name__ == "__main__":
    with sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path=shutil.which("chromium"))
        try:
            for shared in (False, True):
                rehearsal(browser, shared=shared)
                rehearsal(browser, shared=shared, denied=True)
        finally:
            browser.close()
