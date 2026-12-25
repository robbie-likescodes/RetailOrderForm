# Retail Order Form

Phase 1 uses the original **Retail Order Form Database** for the Google integration. See the [bound script guide](docs/original-workbook.md) for the module split and the changes and shortages plan. Rehearse the new ordering workflow in the [local pilot](pilot/README.md).

## What runs today

| Location | Purpose |
| --- | --- |
| `barista/` | New orders, review, corrections, acknowledgment and late warnings |
| `driver/` | Picking, red change highlights, departure, actual delivery and discrepancies |
| `manager/` | Compare quantities, trace changes, review stock shortages and export CSVs |
| `shared/` | Role-page client, Anchorage time and common styling |
| `pilot/` | Loopback Python server, SQLite and the test catalog |
| `bound-script/` | Source modules for the original spreadsheet, with local identifiers removed, plus the manual planning tab installer |
| `apps-script/` | One Google test project with an explicit list of permitted actions for each role |
| `integrations/office-email/` | Archived email functions, excluded from the Google test project |
| `tests/` | Local order, browser and simulated Google service tests |

The original HTML, CSS and JavaScript remain at their original root paths for existing bookmarks. **Those pages still reference the pre-existing Apps Script endpoint.** Use the printed pilot links for experiments. Opening the new role HTML files on static hosting leaves them offline.

The three new pages run together on one computer with `python3 pilot/server.py`. Their event history, corrections, delivery totals and reports use local SQLite. The separate Google backend implements the original catalog, submit, status, history and IIF request formats with test-only access controls. It has no live spreadsheet ID or mail integration. It cannot serve the new role pages yet.

## Separate Google test project

The optional [test setup](docs/google-test.md) uses `apps-script/` with a workbook named **Retail Order Form - TEST**. Keep it separate from the original project in `bound-script/`. The root clasp example and the test tools target the separate test project. Mixing the two sets of files duplicates global functions.

| File | Responsibility |
| --- | --- |
| `Setup.gs` | Verify and bind the private test sheet, then check the catalog |
| `Access.gs` | Workbook guard, shop scope and signed-in role checks |
| `Web.gs` | The single GET and POST handlers, response format and write lock |
| `Catalog.gs` | Active categories and products, product eligibility |
| `Orders.gs` | Validate submissions and recognize retries carrying a stable client order ID |
| `Delivery.gs` | Order and line picking status |
| `Reports.gs` | History and item details |
| `Sheets.gs` | Sheet reads, column validation and error logging |
| `QuickBooks.gs` | Owner-only IIF text generation with no connection to accounting |

The test Orders layout remains 311 columns. The test project stores the requested day on the first item in `items_json` when supplied. Status columns track picking only. The next integration step is an authenticated link between the role pages and the original workbook, with a revision log and final delivery counts.

## Verification

Run from this folder. Node 20+ and Python 3.10+ cover the two unit suites. Browser tests additionally use Python Playwright and Chromium.

```sh
node --test tests/apps-script/*.test.cjs tests/bound-script/*.test.cjs
python3 -m unittest discover -s tests/pilot -v
python3 tests/pilot/browser.py
```

Google tests use an in-memory simulation. They cannot verify Google consent, protected browser sessions, quotas or the hosted project. The [Google setup guide](docs/google-test.md) includes the real catalog check.
