# Shared Lake Otis rehearsal

This is the next step after the original owner's rehearsal. Use a **new
standalone Apps Script project** (not the original spreadsheet's bound script).
The basic test uses seven catalog items and fictional orders. There is no
spreadsheet ID, live order import, email, network access or accounting action.

## Google Admin pilot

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
