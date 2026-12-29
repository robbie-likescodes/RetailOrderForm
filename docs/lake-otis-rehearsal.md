# Lake Otis rehearsal

On December 28, 2026 the authorized workbook owner ran the Google test against the original catalog. All 16 older deployments were archived, with none active. The sharing dialog showed only the owner and publishing was off. The script counted one viewer entry, which matched the owner. The old link returned a missing page in a signed-in session. A separate anonymous check remains unverified.

## Try the workflow offline

Run `python3 tools/build_offline_preview.py` from the repository root and open the resulting **Lake_Otis_Pilot.html** in a browser. The preview uses the bundled test catalog. It keeps all orders in the open page and discards them on reload. It never sends an order or changes a spreadsheet. Use fictional names and quantities.

1. Choose **Try the six-item order**. The sample has Red Lotus, red food coloring, Monin Glass Apple, ice, 5 lb Denali and green apple popping pearls.
2. Select **Partial** on ice, enter four for the six requested and choose **Out of stock**. Save and go to **Manager**. Check the discrepancy and trace the ice quantity.
3. Go to **Barista**, open corrections and set ice to four. Review and save. In **Driver**, acknowledge the changed total. Pick the remaining products, record departure and confirm the actual delivered quantities.
4. In **Manager**, check that the original six and latest four are both traceable. Four delivered now fills the corrected request. Inspect the line totals and the event history separately.

## Repeat the Google check

In the original bound editor, select **LakeOtisPilot.gs** and run **runLakeOtisRehearsal**. In Google the file combines `PilotCheck.gs`, `PilotEvents.gs` and `Pilot.gs` from the bound-script directory, in that order. They depend on the existing owner checks and private workbook configuration. Install only one copy of each function. Leave the existing handlers and manifest unchanged.

Every call checks the active Google identity and the workbook owner. The automated run reads the two catalog tabs. It uses temporary, owner-scoped properties under a random prefix, verifies all six distinct products and one receipt after a retry, then tests a partial pick and a corrected order. It rejects an outdated pick, requires acknowledgment, checks the delivered quantities and removes its own temporary properties. Review the execution log for **PASS Lake Otis** and **scratch data cleared**. The December 28 run passed with 427 products, 30 categories, 17 events and zero ice bags outstanding after delivery. It never writes a live order, sends mail or touches accounting.

## Integration status

The rehearsal handler `retailPilot` keeps its own owner-only state in user properties. It validates a role's permitted actions, locks concurrent calls, checks order versions and recognizes identical retries. The owner can simulate all roles. There are no staff grants, public routes or links to these handlers. This storage is for a small rehearsal only. The two saved slots are capped, and excess data fails without replacing the last confirmed state.

`python3 tools/build_pilot_dialog.py /tmp/PilotDialog.html` prepares a separate Google dialog client using the same role pages. Its transport is covered with mock Google calls. The dialog is not installed or deployed. The current manifest remains unchanged. The downloadable demo runs independently from Google.

## Next test

Confirm who should sign in as barista, driver and office reviewer, plus the Lake Otis product exceptions. Use an isolated test store shared only by those approved identities, with a shop and role check on every request. Give staff no access to the source workbook. Prove each view in a fresh session, including a wrong-role denial, a correction during picking, a late addition after departure, and a manual office reconciliation. Keep real orders and outgoing notifications off until those checks pass.
