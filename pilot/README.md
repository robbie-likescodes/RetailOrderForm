# Lake Otis local pilot

Use fictional orders on a single computer. The three role pages use a private local database. They do not call Google Sheets, Apps Script, email or QuickBooks.

## Run

1. From the repository root, run `python3 pilot/server.py` with Python 3.10 or newer and SQLite support. The delivery cutoff uses the America/Anchorage time zone. If the computer lacks a system time zone database, install the Python package `tzdata`.
2. Open all three links printed in the terminal in separate tabs on that computer. Each link grants access to one role for this run. Keep the full links private. Directly opening the HTML files leaves the pilot offline.
3. Stop with Ctrl+C. A restart generates fresh links. Orders persist in `pilot/pilot.sqlite`. Drafts and pending requests may remain in the browser. For a clean rehearsal use a fresh browser profile and run `python3 pilot/server.py --port 4319 --db pilot/second.sqlite`.

## Try a late change

1. As **Barista**, create an order as Test Barista for six Monin Glass White Peach bottles. Review and submit.
2. As **Driver**, refresh, record a partial pick of three and select Out of stock. Confirm departure.
3. As **Barista**, open Create Order Corrections as Shift Lead. Set the new total to seven, preview and confirm the late warning.
4. As **Driver**, refresh, acknowledge the change and record delivery of three. Finish the delivery.
5. As **Manager**, refresh and open the Lake Otis quantity. Confirm the same order ID, a stock shortage of three, one late addition and a net shortage of four. A change made before departure would count all four missing bottles as a stock shortage when the pick reason remains Out of stock.

## Scope and tests

The local server binds only to 127.0.0.1. Temporary role links do not verify individual employees. Lake Otis is the only ordering shop. The other shops appear for comparison. The snapshot contains 431 products, fictional staff and some generic units. Verify variant labels, packs and shop permissions before any real use. Drivers record delivery. Store confirmation and accounting remain separate.

Run `python3 -m unittest discover -s tests/pilot -v` from the repository root. For browser checks with Python Playwright and Chromium installed, run `python3 tests/pilot/browser.py`. These checks use temporary databases and cover changes before and after departure, manager exports and static pages staying offline.
