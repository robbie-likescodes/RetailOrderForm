# Retail Order Form Database

The spreadsheet owns a single Apps Script project. The barista, driver and manager pages share one order system. The new role pages still use the local pilot database. The Google source below preserves the original order API.

## Add the planning tab

Once the modules are saved in the original bound project, open the spreadsheet, select **Extensions → Apps Script**, and open **OrderChangesPlan.gs**. Select **addOrderChangesPlan** in the function list and click **Run** once. Review the permissions requested by Google. Apps Script can request permissions for other functions in this project, including the existing Gmail integration. The plan function itself uses the active spreadsheet and a document lock. It sends no messages.

The new **Changes and shortages** tab contains requirements and fictional examples. Check the following cells.

- **D20 and E20** show the old 6 crossed out in red and a bold 7 after a 9:04 AM correction. The pick remains 3.
- **F26 through H26** show 1 late unit, 3 units for warehouse stock review and 4 units short overall. The earlier edit in row 25 counts all 4 toward stock review.
- A second run leaves the tab and any edits untouched. The helper checks the workbook ID, the four planning tabs and the destination name before adding anything.

This tab documents the workflow. Actual revision logging, separate picked and delivered counts, and staff access checks still need integration before a store pilot. Do not run `myFunction` or `testSendOrderEmail` for this check. They can email real recipients.

## Source map

| Module | Responsibility |
| --- | --- |
| Code.gs | Configuration, categories, products, order history and other GET requests |
| Web.gs | JSON, headers, token checks, error responses and OPTIONS |
| Orders.gs | POST routing, order validation, item quantities and submission |
| Sheets.gs | Sheet access, column layout, item reconstruction and error logging |
| Delivery.gs | Order and line picking statuses |
| Notifications.gs | Contact lookup, real office email and the existing email test |
| QuickBooks.gs | Mapping and IIF text export |
| OrderChangesPlan.gs | Manual planning tab setup with no automatic trigger |

## Maintaining the original project

The original server file corresponds to `apps_script_full.gs` at commit `2b7740b`. The seven original modules preserve its behavior. The manifest and existing `email_test.gs` stay in Google. The repository templates omit two private values. Preserve the original `CONFIG.officeEmail` in place of `__OFFICE_EMAIL__` and substitute the verified container ID for `__RETAIL_SPREADSHEET_ID__` in the plan function. The script ID and container ID identify different resources.

The Apps Script content API replaces a whole project. Back up the entire source, check the parent spreadsheet, compare against the latest revision, retain unrelated files and verify the saved source. Avoid a direct clasp push from this folder or the test project. Saving editor source and publishing a web app are separate steps. To roll back a split, first check for intervening work, then restore the matching pre-split backup.

Before a pilot, review sharing on the Sheet and restrict access to the order endpoints. The original manifest allows anonymous web app access and the original configuration disables token checks. Also test retries and concurrency with outbound mail isolated. The original submission path can send real email.
