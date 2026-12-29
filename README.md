# Retail Order Form

Phase 2 limits the original **Retail Order Form Database** app to the verified owner. Follow the [owner checklist](docs/original-workbook.md) to review Drive sharing, archive the old web apps and run the read-only Google check. Rehearse the new ordering workflow with fictional data in the [local pilot](pilot/README.md).

Start with the [December 28 owner rehearsal and offline demo](docs/lake-otis-rehearsal.md). The six-item handoff passed in Google using isolated test storage. The original staff interface remains offline. For the next step, use the [isolated shared Lake Otis rehearsal](docs/shared-lake-otis.md) with explicit Google-account grants and fictional orders only.

See the [project log and handoff](docs/original-workbook.md#project-log-and-handoff) when resuming work on the original workbook.

## What runs today

| Location | Purpose |
| --- | --- |
| `barista/` | New orders, review, corrections, acknowledgment and late warnings |
| `driver/` | Picking, red change highlights, departure, actual delivery and discrepancies |
| `manager/` | Compare quantities, trace changes, review stock shortages and export CSVs |
| `shared/` | Role-page client, Anchorage time and common styling |
| `pilot/` | Loopback Python server, SQLite and the test catalog |
| `bound-script/` | Source modules for the original spreadsheet, with local identifiers removed, plus the manual planning tab installer |
| `shared-pilot/` | Standalone seven-product Lake Otis web app; Google identity and explicitly granted roles |
| `apps-script/` | One Google test project with an explicit list of permitted actions for each role |
| `integrations/office-email/` | Archived email functions, excluded from the Google test project |
| `tests/` | Local order, browser and simulated Google service tests |

The old bookmarks in this branch show a retirement notice and have no connection to Google. Existing web deployments and hosted copies must be retired separately. Use the printed local pilot links in separate tabs on one computer. Those temporary links grant a role without verifying individual identities. Opening the new role HTML files on static hosting leaves them offline.

The three new pages run together on one computer with `python3 pilot/server.py`. Their event history, corrections, delivery totals and reports use local SQLite. The optional Google test backend implements the original catalog, submit, status, history and IIF request formats with test-only access controls. It has no live spreadsheet ID or mail integration. It cannot serve the new role pages yet.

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

The test Orders layout remains 311 columns. The test project stores the requested day on the first item in `items_json` when supplied. Status columns track picking only. The original bound project now tests corrections, picking, departure and final delivery with an owner-only Google session. The new standalone shared pilot provides an isolated test store and explicit Google-account grants. Its hosted sign-in and multi-device acceptance test must pass before a store trial.

## Verification

Run from this folder. Node 20+ and Python 3.10+ cover the two unit suites. Browser tests additionally use Python Playwright and Chromium.

```sh
node --test tests/apps-script/*.test.cjs tests/bound-script/*.test.cjs tests/legacy/*.test.cjs tests/shared-pilot/*.test.cjs
python3 -m unittest discover -s tests/pilot -v
python3 tests/pilot/browser.py
python3 tests/pilot/mixed_order.py
python3 tests/pilot/dialog.py
```

Automated Node tests of Google services use an in-memory simulation. They cannot verify Google consent, protected browser sessions, quotas or the hosted project. Use the [owner checklist](docs/original-workbook.md) for the original workbook. The [Google test setup](docs/google-test.md) applies only to the optional separate test workbook.
