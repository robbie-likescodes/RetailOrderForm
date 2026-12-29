"""Exercise the actual bundled Sheets dialog with an offline google.script.run."""
import shutil
import sys
from pathlib import Path

from playwright.sync_api import sync_playwright

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "tools"))
from build_pilot_dialog import build

MOCK = """
window.calls = [];
window.google = {script: {run: {
  withSuccessHandler(success) {
    return {withFailureHandler(failure) {
      return {retailPilot(role,action,payload) {
        calls.push({role,action,payload});
        if (action !== 'read') return failure(Error('Lost response'));
        success({ok:true, data:{shop:'Lake Otis',shops:['Lake Otis'],staff:['Test Barista'],
          products:[{id:'7',name:'Ice',category:'Dairy',unit:'bag',pack:'',brand:'',variant:''}],orders:[]}});
      }};
    }};
  }
}}};
"""


def rehearsal(browser, denied=False):
    with browser.new_context(viewport={"width": 390, "height": 800}) as context:
        page = context.new_page()
        page.set_default_timeout(4800)
        errors = []
        page.on("pageerror", lambda e: errors.append(str(e)))
        address = "http://127.0.0.1/rehearsal"
        block = "Object.defineProperty(window, 'localStorage', {get(){throw Error('Denied')}});" if denied else ""
        page.add_init_script(MOCK + block)
        page.route("**/*", lambda r: r.fulfill(body=build(), content_type="text/html")
                   if r.request.url == address else r.abort())
        page.goto(address)
        assert page.locator("#storage").is_visible() == denied
        assert page.locator("main button").count() == 3
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
        page.click('main [data-role="barista"]')
        app = page.frame_locator("iframe")
        app.locator("#newOrder").click()
        app.locator("#staff").select_option(label="Test Barista")
        app.locator("#productSearch").fill("Ice")
        qty = app.locator('[data-product="7"] input[type="number"]').first
        qty.fill("6")
        qty.blur()
        app.locator("#reviewBtn").click()
        app.locator("#submitBtn").click()
        app.locator("#retryBtn").wait_for()
        page.click('nav [data-role="driver"]')
        app.get_by_text("Driver orders", exact=True).wait_for()
        page.click('nav [data-role="manager"]')
        app.locator("#mg-tabs").wait_for()
        page.click('nav [data-role="barista"]')
        app.locator("#retryBtn").click()
        app.locator("#retryBtn").wait_for()
        assert page.locator("iframe").count() == 1
        calls = page.evaluate("calls")
        assert [c["role"] for c in calls if c["action"] == "read"] == ["barista", "barista", "driver", "manager", "barista"]
        writes = [c for c in calls if c["action"] == "create"]
        assert len(writes) == 2 and writes[0] == writes[1] and writes[0]["payload"]["requestId"]
        assert writes[0]["payload"]["items"] == [{"id": "7", "qty": 6}]
        assert not errors, errors
        print("PASS role switching and identical retry after failed save. Storage blocked:", denied)


if __name__ == "__main__":
    with sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path=shutil.which("chromium"))
        rehearsal(browser)
        rehearsal(browser, denied=True)
        browser.close()
