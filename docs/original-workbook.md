# Secure the Retail Order Form Database

Phase 2 keeps access to the Google order handlers limited to the verified owner. Use the original spreadsheet and its bound project. The three staff screens still run locally with fictional orders.

## Project log and handoff

**December 24, 2026 · Anchorage** — Paused after restricting sheet access and saving the Phase 2 source. The old web app still answered its signed-out health check. The owner has not archived it. Resume at **step 2** below, then verify the old link is closed. No new deployment is needed.

Open the workbook in a desktop browser as owner. **Project log** is prepared to appear on the next editable open. If Google withholds the signed-in identity at startup, choose **Retail project → Update project log**, or run **updateProjectLog** from **Extensions → Apps Script → ProjectLog.gs**. Only the configured owner can create or append notes through the script. Anyone with access to the workbook can read them.

At the start of each session read **Next session** and confirm the outstanding item. At the end, add one row for the Alaska date, milestone, changes, verification and next action with its owner. Record what was deployed separately from local tests or saved source. Omit credentials, deployment addresses and personal order data. The banner reads the latest nonblank next action.

An owner can append manually. For a scripted handoff append new rows to the end of `projectLogData_().rows` and preserve earlier rows in their existing order. Use only one method for the same entry. New scripted entries go below manual notes. The installer records the tab ID and applied row count, leaves existing same-named tabs untouched and stops for review after an interrupted write. Confirm the entry is visible before claiming it has reached the sheet.

## Owner checklist in Chrome

1. In the sheet, choose **Share → General access → Restricted → Done**. Under **People with access**, confirm each person and group is intentional. Anyone with editor rights can change the bound code. If available, under the sharing gear turn off **Editors can change permissions and share**. Check the parent folder for inherited access.
2. Go to **Extensions → Apps Script → Deploy → Manage deployments**. Under **Active**, select each old **Web app** for this project and click **Archive** in the upper right. Confirm the action. Leave unrelated deployments alone. Archiving is reversible. No new deployment is needed for the editor check.
3. Under **File → Share → Publish to web**, check **Published content & settings**. If previously published, stop publishing the workbook or its tabs. If the only option is **Publish**, close the dialog. Leave publishing off.
4. In Apps Script refresh the editor, open **Code.gs**, select **checkRetailSecurity** in the function menu and click **Run**. Review any Google consent screen. The current project asks for spreadsheet access and the signed-in email. Stop if mail or unexpected rights are requested. The execution log should confirm the owner, workbook and Orders headers. It also reports counts of other listed editors, viewers and commenters. Look up any unexpected counts in Share. This check reads settings and headers only. It cannot enumerate web deployments, establish all group memberships or check anonymous sharing.
5. Confirm from a signed-out window that the sheet requires sign-in and the old web app no longer returns a successful health response. A status of 200 can still mean a Google sign-in or error page. Never submit a test order to an old endpoint. Review other saved deployment links, if any.

The original workbook was previously downloadable without signing in. This alone cannot establish whether anyone else accessed it. If it held real staff or customer information, review available **Drive log events** in the Workspace Admin console for the file and exposure period. Anonymous access may leave incomplete records. Review any temporary organization-wide or department-wide trust granted to clasp and narrow it to the users who need it.

## What the code protects

| Control | Behavior |
| --- | --- |
| Identity | The web manifest requests **Only myself** and **User accessing the web app**. Every handler verifies the active Google email against the configured owner. Missing identity or unfilled configuration blocks access. |
| Data boundary | The script opens the configured spreadsheet by ID, checks its identity, and restricts orders and exports to Lake Otis. Duplicate order IDs are excluded. Catalog responses use the workbook's active rows. |
| Writes | Require a supported JSON action, bounded fields, a valid shop, whole quantities and the exact 311-column Orders layout. Record server time. A script lock protects concurrent handler writes. If a save cannot be confirmed, inspect history before retrying. |
| Communications | New orders omit phone and email fields. No contact lookup or external email is enabled. The old email test is inert. IIF generation returns text to the owner without sending anything to QuickBooks. |
| Legacy bookmarks | The root pages are retired. The replacement pages have no active order transport and remove only named sensitive legacy caches when JavaScript and storage are available. Already hosted copies and browsers must separately receive the update. |

**Saving editor source leaves versioned deployments unchanged.** The manifest defines the intended configuration for future deployments. Keep any future release private until individual sign-in, store and role permissions, retry handling, corrections, delivery counts and warehouse discrepancies have been verified from end to end. Never give staff spreadsheet editor access as a substitute for a role.

## Source map

| Module | Responsibility |
| --- | --- |
| Code.gs | Owner and workbook configuration, private reads, editor check |
| Web.gs | Google identity, request format and JSON responses |
| Orders.gs | POST routing, validation, script lock and submission |
| Sheets.gs | Workbook identity, headers and line items |
| Delivery.gs | Order and line picking status checks |
| Notifications.gs | Disabled email test for the old shortcut |
| QuickBooks.gs | Private single-order IIF text export |
| OrderChangesPlan.gs | Manual planning supplement |
| ProjectLog.gs | Dated session records, owner-only synchronization and next action |
| appsscript.json | Private web app settings and explicit spreadsheet and identity scopes |

The original server file is in commit `2b7740b`. Phase 1 split it into modules. The repository template omits the actual `__RETAIL_OWNER_EMAIL__` and `__RETAIL_SPREADSHEET_ID__`. Use the verified owner and the ID of the bound spreadsheet in the private project. The script ID is a separate identifier. Never put OAuth credentials in the repository.

Before replacing the project through the Apps Script content API, save all files privately, confirm the parent, owner and unchanged source, and preserve the existing `email_test.gs` shortcut. Read back and compare every saved file. The root clasp example targets a different project in `apps-script/`. Avoid pushing that directory into the original workbook. Keep any rollback private and preserve the restrictions when recovering older logic.

## Changes and shortages

The **Changes and shortages** tab documents the planned behavior. **D20 and E20** show six crossed out and a bold seven at 9:04 AM. The pick remains three. **F26 through H26** show one late unit, three for warehouse stock review and four missing in total.

There is no need to run the installer again. If the tab is missing, the owner can open **OrderChangesPlan.gs**, choose **addOrderChangesPlan**, and run it from the bound editor. It verifies the four planning tabs, locks the document and leaves existing versions untouched.
