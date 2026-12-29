"""Six-item Lake Otis handoff across four isolated browser sessions.

Run with python3 tests/pilot/mixed_order.py. Optionally set LAKE_MOCK_LINKS to
a JSON mapping of role names to loopback role URLs for a fresh test server.
"""
import csv
import json
import os
import shutil
import sys
import tempfile
import threading
from contextlib import contextmanager
from pathlib import Path
from unittest.mock import patch
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / 'pilot'))
from server import make_server

from test_mixed_order import ITEMS, MORNING


@contextmanager
def test_links():
    if os.environ.get('LAKE_MOCK_LINKS'):
        links = json.loads(os.environ['LAKE_MOCK_LINKS'])
        for role in ('barista', 'driver', 'manager'):
            u = urlsplit(links[role])
            if u.scheme != 'http' or u.netloc != f'127.0.0.1:{u.port}' or u.path != '/' + role:
                raise ValueError('Use loopback test links only.')
        yield links
        return
    with (tempfile.TemporaryDirectory() as root, patch('orders.now', return_value=MORNING),
          make_server(0, Path(root) / 'mixed.sqlite') as server):
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        try:
            yield {r: f'http://127.0.0.1:{server.server_port}/{r}#{k}' for r, k in server.keys.items()}
        finally:
            server.shutdown()
            thread.join()


def set_test_clock(page):
    if not os.environ.get('LAKE_MOCK_LINKS'):
        page.clock.set_fixed_time(MORNING)


def set_count(page, item, count):
    page.fill('#productSearch', ITEMS[item][0])
    field = page.locator(f'[data-product="{item}"] input[type=number]')
    field.fill(str(count))
    field.blur()


def export(page, kind):
    with page.expect_download() as download:
        page.click('#export-' + kind)
    with open(download.value.path(), encoding='utf-8-sig', newline='') as f:
        return list(csv.DictReader(f))


def request_snapshot(manager, corrected=False):
    manager.reload()
    manager.click('[data-range="All dates"]')
    expect(manager.locator('tr[data-product]')).to_have_count(6)
    rows = export(manager, 'current')
    assert len(rows) == 6 and len({r['Order ID'] for r in rows}) == 1
    lines = {r['Item ID']: r for r in rows}
    assert lines.keys() == ITEMS.keys()
    for item, (_, category, qty) in ITEMS.items():
        row = lines[item]
        n = 4 if corrected and item == '7' else qty
        assert row['Shop'] == 'Lake Otis' and row['Category'] == category
        assert (row['Original'], row['Current']) == (str(qty), str(n))
        expect(manager.locator(f'button[data-shop="Lake Otis"][data-item="{item}"]')).to_have_text(str(n))
    return lines


def run(browser, links):
    errors = []

    def view(role, width=390):
        ctx = browser.new_context(service_workers='block', viewport={'width': width, 'height': 844},
                                  timezone_id='America/Anchorage')
        url = links[role]
        base = f'http://{urlsplit(url).netloc}/'
        ctx.route('**/*', lambda r: r.continue_() if r.request.url.startswith(base) else r.abort())
        page = ctx.new_page()
        set_test_clock(page)
        page.set_default_timeout(9000)
        page.on('pageerror', lambda e: errors.append(str(e)))
        page.goto(url)
        return page

    barista = view('barista')
    barista.click('#newOrder')
    barista.select_option('#staff', label='Test Barista')
    for item, (_, _, qty) in ITEMS.items():
        set_count(barista, item, qty)
    barista.click('#reviewBtn')
    expect(barista.locator('[data-product]')).to_have_count(6)
    barista.click('#editBtn')
    barista.click('#reviewBtn')
    for item, (_, _, qty) in ITEMS.items():
        expect(barista.locator(f'[data-product="{item}"] input[type=number]')).to_have_value(str(qty))

    # Lose the HTTP receipt only after the local server has accepted the order.
    def lose_receipt(route):
        assert route.request.method == 'POST'
        response = route.fetch(max_redirects=0)
        assert response.ok
        route.abort()

    origin = 'http://' + urlsplit(links['barista']).netloc
    barista.route(origin + '/api/barista', lose_receipt, times=1)
    barista.click('#submitBtn')
    barista.wait_for_selector('#retryBtn')
    barista.reload()
    barista.click('#retryBtn')
    barista.get_by_text('Order saved', exact=True).first.wait_for()

    driver = view('driver')
    driver.click('[data-action="order"]')
    expect(driver.locator('[data-line]')).to_have_count(6)

    def press(action, item=None):
        scope = driver.locator(f'[data-line="{item}"]') if item else driver
        scope.locator(f'[data-action="{action}"]').click()

    press('partial', '7')
    driver.fill('[data-field="qty"]', '4')
    driver.select_option('[data-field="reason"]', label='Out of stock')
    press('save', '7')
    expect(driver.locator('[data-line="7"] .d-issue')).to_contain_text('2 short at warehouse')

    manager = view('manager', 1140)
    before = request_snapshot(manager)
    ice = before['7']
    assert [ice[k] for k in ('Picked', 'Stock short for par', 'Delivered', 'Net short')] == ['4', '2', '', '']
    manager.click('button[data-shop="Lake Otis"][data-item="7"]')
    expect(manager.locator('#mg-dialog .mg-facts span')).to_have_text(
        ['Original 6', 'Ordered 6', 'Picked 4', 'Delivered Pending'])
    expect(manager.locator('#mg-dialog .mg-reason')).to_contain_text('2 short at pick')
    manager.click('#mg-close')
    print('PASS one six-line order after lost receipt and retry, 6 ice ordered, 4 picked, 2 short.')

    second = view('barista')
    second.click('#correctOrder')
    second.select_option('#staff', label='Shift Lead')
    set_count(second, '7', 4)
    second.click('#reviewBtn')
    second.click('#submitBtn')
    second.get_by_text('Correction saved', exact=True).first.wait_for()
    press('refresh')
    expect(driver.locator('#d-updates del')).to_have_text('6')
    expect(driver.locator('#d-updates strong')).to_have_text('4')
    press('ack')
    driver.wait_for_selector('#d-updates', state='detached')
    expect(driver.locator('[data-line="7"]')).to_contain_text('0 remaining')
    for item in ITEMS:
        if item != '7':
            press('full', item)
    press('review')
    press('depart')
    for item in ITEMS:
        press('drop', item)
    press('review')
    press('finish')
    driver.get_by_text('Delivery summary', exact=True).wait_for()

    after = request_snapshot(manager, corrected=True)
    for item, line in after.items():
        assert line['Order ID'] == before[item]['Order ID'] and line['Revision'] == '2'
        assert line['Picked'] == line['Delivered'] == line['Current']
        assert line['Net short'] == line['Stock short for par'] == '0'
        assert line['Closed UTC']
    history = export(manager, 'changes')
    assert {row['Order ID'] for row in history} == {ice['Order ID']}
    assert len([r for r in history if r['Event'] == 'create']) == 6
    assert [(r['Item ID'], r['From'], r['To']) for r in history if r['Event'] == 'correct'] == [('7', '6', '4')]
    assert [r['Event'] for r in history if r['Event'] in ('ack', 'depart', 'finish')] == ['ack', 'depart', 'finish']
    assert not errors, errors
    print('PASS one correction acknowledged, six lines delivered, no net shortage, both CSVs reconcile.')


if __name__ == '__main__':
    with test_links() as links, sync_playwright() as p:
        # Prefer Playwright's browser when installed, falling back to system Chromium.
        bundled = Path(p.chromium.executable_path)
        executable = str(bundled) if bundled.is_file() else shutil.which('chromium')
        chromium = p.chromium.launch(executable_path=executable, args=['--disable-background-networking'])
        try:
            run(chromium, links)
        finally:
            chromium.close()
