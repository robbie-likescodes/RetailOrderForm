# Shared retail order rehearsal

## Current pilot with separate links

Use one isolated standalone Apps Script project for fictional retail
orders. Its two pinned versions share the same Script Properties, script
lock and pilot catalog. There is no live order import, email or accounting
action. Keep the original spreadsheet's bound script separate.

Set `PILOT_DOMAIN` and `PILOT_OWNER` (the owner's full company email) in a
private environment. Supply `BARISTA_LINK_KEY` and `DRIVER_LINK_KEY` there as
two independent 32-byte random values encoded as unpadded base64url. Keep
keys, whole links, generated files, real identities and orders out of Git.

```sh
python3 -B tools/build_role_links.py /path/to/private-folder
node --test tests/shared-pilot/*.test.cjs
```

An optional `--wordmark PATH` embeds the approved private image.

1. Install only the staff folder's Code.gs, Pilot.html and appsscript.json.
   Pin this version to the staff web app. It runs as the deployer with
   anonymous access and no Google OAuth scopes. Only staff link digests go
   into the build. Each request must match the correct role key.
2. In that same project install the office folder's replacements and
   Admin.html. Pin this version to the office web app. Use the accessing
   user, domain-only access and the Google email identity scope. Keep the
   editor on the office version. Never deploy office code to the staff URL.
3. Repeat these two steps when updating both builds. Keep the existing
   deployment IDs and Script Properties. Retire obsolete role pickers.
   To revoke a leaked staff link, replace its key, rebuild, update the staff
   deployment and distribute the replacement only to the affected role.

| Link pattern | Access |
| --- | --- |
| `STAFF_URL?view=barista#BARISTA_LINK_KEY` | Anyone with this complete link can select a store, create orders and correct that store’s most recent order. |
| `STAFF_URL?view=driver#DRIVER_LINK_KEY` | Anyone with this complete link can pick and deliver orders for all pilot stores. |
| `OFFICE_URL?view=manager` | The signed-in owner or a company account with the manager role can review orders and signatures. |
| `OFFICE_URL?view=admin` | Company accounts can manage products. The owner and authorized managers can also prepare Sales Order files. |

Use the actual values of the placeholders and preserve the fragment after
`#` when copying the private staff links. A name and drawing record who
claimed the order. They do not authenticate an individual's identity.

### Store selection

Barista opens on **Select your store** every time. Boniface, Camelot,
Huffman, Lake Otis and Muldoon come from the pilot catalog. No order data
loads until a selection is made. Use **Change store** on the shop home
screen to switch. The editor and signature screen stay with that store.
The shared Barista link lets its holder select any of these five shops.

Lake Otis retains its original storage keys. Each other store has a separate
order history, draft, shortage list, signature history and retry receipts.
Driver opens on all outstanding orders, including when there is only one.
The store name heads the card, picking, delivery and summary views. Manager
starts with all stores and supports comparing any subset. Drafts never enter
those views. In Admin, the Products store filter shows what
the selected store can order or find through search. Existing catalog edits
apply to all stores carrying the product. Optional product `shops` assignments
limit both visibility and order validation. Unassigned products are shared.

The four final-draft screens use normal retail wording. They still use the
same isolated order storage and role checks. New references omit the old
testing marker. For earlier records only the presentation changes. Use the
original stored ID for lookups and writes. The updated screens do not turn
on live accounting, inventory or outbound messages.

### Desktop Admin

On a desktop the owner and approved managers open on **QuickBooks**. On a
phone they open on **Products**. Both views share the existing Admin link.
The office build checks the reviewer role on every request. It excludes
staff names, signatures, free-form notes, event history and drafts.

1. From the same company in QuickBooks Desktop export the **Customer List**
   and **Item List** as IIF. Drop the combined file or the two files onto the
   order desk. CSV lists can use Customer and Item columns with full names.
   Alternatively, paste one or both columns with their headers from a spreadsheet.
   Active names, manual selections and file request warnings last for this tab
   only. Clear both lists when changing companies.
2. Choose a delivery. Check the customer, store, hierarchical item names and
   units. Full names can match automatically. Optional office-only item hints
   must also match a name in the imported list. Check packaging against the
   default QuickBooks unit because there is no unit conversion. Resolve any
   overdelivery with the office. Download **Review CSV** for all lines and
   shortage reasons. Pending counts remain distinct from confirmed zeros.
3. **Prepare Sales Order** checks the current delivery again. Each file has
   one stable reference and uses actual deliveries. Fully missing products go
   in the memo with a zero. Long lists are summarized in the memo with all
   details retained in the review CSV. An entirely unfilled order produces
   only a review. No order or accounting state is modified by a download.
4. Use a company copy and fictional data for first import. Choose **one**
   format. The CSV is for a mapped Desktop Sales Order importer such as
   Transaction Pro. Map RefNumber, Customer, TxnDate, Item, Quantity and Memo,
   skip duplicates and disable new item/customer creation. The alternative
   qbXML SalesOrderAdd request needs a compatible Desktop SDK utility. Neither
   file goes through File → Import IIF. Importing can immediately create a
   Sales Order. Check the reference in the company first, even on another
   computer. Verify the intended customer and location, item units, rates,
   taxes and totals. The app never creates an invoice or confirms posting.

A private build can pass item_hints to build_roles as a dictionary keyed by
product ID with [name, unit, pack, brand, confirmed QuickBooks path] values.
Keep it outside source control. The order snapshot must still match the first
four fields. Rebuild the private office version to update this snapshot.

### Check the current pilot

Open each staff link on a different device. Check for direct entry without
a Google prompt. Check each store and switch back to confirm that drafts
stay with the correct shop. Reload to verify that no store is preselected.
Confirm that switching the view with the same key gives
no access. Use fictional data. Check that submitting requires a first name,
last name and drawn signature. Verify one receipt on a retry, a fresh
signature for a correction, the revised pick on Driver and both signed
revisions on Manager. Only Manager receives the drawings. Check that new
orders started after the 3 PM Anchorage cutoff stay unsigned drafts until
the opener reviews and submits. Confirm that a paused product in Admin
appears unavailable in Barista search.

## Earlier single-deployment builds

The following sections document the previous Google-only rehearsal and
its tests. Use the two-version instructions above for the current pilot.

### Earlier Google Admin pilot

Build the private version with `tools/build_shared_pilot.py OUTPUT --admin-domain example.test`,
substituting the approved Workspace domain outside the public repository.
Install all four generated files in the standalone test project. This version
uses the full active Lake Otis catalog, Google sign-in, the accessing user's
identity and domain-only deployment access. A missing domain disables Admin.

The Admin link ends in `/exec?view=admin`. Admin checks the active Google
account on entry and on each read and save, including after acquiring the
script lock. Everyone in that exact domain can manage the pilot catalog.
The staff roster still controls order permissions independently. Use
`/exec?view=barista` with an approved barista account to check changes.

Pick a category and tap Add product. Syrups default to bottles and powders
to bags. Tap a name to edit its label or pack. Tap its switch to deactivate
with a reason or to bring it back. New and returning items are featured for
seven Anchorage dates. Paused products appear only in deliberate searches
and in affected drafts. Remove the paused line before submitting.

Changes are stored as overrides in the same Google test project's private
Script Properties. Preserve the product IDs and catalog storage on upgrades.
The separate offline and hosted practice copies and the live spreadsheet
do not share this storage. No QuickBooks transactions are generated here.

## Basic seven-item build without Admin

```sh
python3 tools/build_shared_pilot.py /path/to/isolated-output
node --test tests/shared-pilot/*.test.cjs
```

Create a new Apps Script project under the owner's account. Paste the generated
`Code.gs` and create an HTML file named `Pilot` for `Pilot.html`. Enable
the manifest in Project Settings and paste `appsscript.json`.

The supplied manifest is designed for a pilot approved for both corporate and
personal Google accounts: execute as **User accessing the web app**, access
**Anyone with a Google account** (not anonymous). Do not enable or deploy this
setting without the owner's explicit approval. Before approval, leave the
project undeployed or use the owner-only `MYSELF` setting with the owner's
test account. If a domain policy or external-account consent blocks access,
stop and review that policy; do not switch to anonymous or owner execution.

In Project Settings > Script Properties, add a private property named
`lake.staff.v1` with a JSON array like this:

```json
[
  {"email":"tester@example.test","name":"Self Tester","roles":["barista","driver","manager"]}
]
```

Replace the example with the exact approved Google account(s), in lowercase.
For separate staff, grant each person only their approved role. Use a unique
display label and account per entry. Never commit the roster, deployed URL, or
real orders to the repository. Keep project editor access restricted to the
owner. The manifest requests only the Google email identity scope.
The server checks the active signed-in account and role on every request, and
rechecks after taking a global script lock. The web app is not an anonymous
API. Unapproved accounts receive no order data, even when they know the URL.
The static shell is not private, so do not put sensitive content in it.

## Acceptance checklist

1. Open the deployed link as an account not on the allowlist. The test must
   refuse order access; no catalog or order details should appear. Check the
   signed-in account carefully if Google has multiple sessions.
2. Open the same link on two devices signed into the approved Google account.
   With the barista role, create a new order for six distinct products, ice 6
   and the other items 2 each. Submit once. Record the test ID; reread from
   the driver and manager screens. Verify that the same test ID appears.
3. Driver records ice 4, Out of stock; manager sees requested 6, picked 4,
   stock short 2. Barista corrects ice to 4; driver acknowledges the new
   revision. Manager sees stock shortage cleared, original demand preserved.
4. Driver checks all lines and records departure. Barista adds 1 white peach
   syrup, confirms the late change. Driver acknowledges, records actual
   deliveries (including zero for the late addition), and finishes.
5. Manager sees the same order and separate original/current demand,
   warehouse shortage, late additions, delivery discrepancy, and timestamps.
   A late item not on the truck is not reported as a warehouse stockout.
6. Test a retry and a stale edit; no duplicate order or lost change is
   acceptable. Check on a shop-size mobile screen and an office computer.
7. Repeat with one distinct account for each role after the self-test
   passes. Remove a grant and verify that subsequent requests are refused.

## Boundaries and operations

- This is not a production rollout. Test orders are shared through private
  Script Properties of the standalone project. The script lock coordinates
  concurrent changes; a verified two-slot snapshot protects previous data
  if a write is interrupted. Test storage has a conservative size limit:
  a full store refuses new changes rather than overwriting saved orders.
- The browser keeps only account-namespaced draft and retry information;
  reload the app and retry the same request when confirmation is lost.
  Browser storage must be available when placing an order.
- The allowlist is outside source code. Changing it takes effect on the
  next server request; an already-rendered test view may need refreshing.
  Archive the standalone deployment after testing. Retain fictional test
  history pending review; delete only explicitly approved test properties
  (prefix `lake.shared.v1.`), never unrelated properties.
- All seven samples are deliberately allowed for Lake Otis. Full store
  catalog, production storage, permissions, warehouse workflow, QuickBooks
  export, accessibility and real mobile testing are later milestones.
- Automated tests emulate Google services. They verify identity checks,
  cross-account shared data, scope, concurrent lock, safe retry, shop
  validation, stale requests, audit actors and a late-addition test. They
  do not prove live Google authorization or cross-device browser behavior.

## Verification as of December 28

62 Node tests and 17 Python tests pass locally, including four standalone
server tests. The separate project has been prepared. Confirm the live
deployment and account sign-in independently before declaring the pilot ready.
