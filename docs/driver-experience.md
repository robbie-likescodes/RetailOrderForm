# Lake Otis driver rehearsal

Open the offline rehearsal with `#driver` at the end of its address to start a six-item practice order. The regular barista entrance still starts blank. When testing a new barista order, switch roles in the same tab so the driver sees that order. Reloading clears the offline rehearsal.

## Walk through a shift

1. Open **Driver**. A single open order goes straight to the pick list. **Orders** shows the open and completed lists. Check the destination, date and shop note. **Order details** contains the order number, revision, print control and history shortcut.
2. Find **Ice**. Choose **Partial**, record four bags out of six, choose **Out of stock** and save. **None** starts at zero and still requires a reason. A checked shortage leaves **To do** and stays under **Issues**. Search appears on orders with eight or more lines.
3. Switch to **Barista** and change ice to four. Return to **Driver**. Check that the old six is struck through and that the new four matches the saved pick. Acknowledge the revision. If a shop changes the order from four to six after four are picked, **Add 2** records six in total. If the request falls below what was picked, return the extra units and confirm what remains.
4. Complete the other picks. **Review load** brings differences to the top. Use **Edit** to change a count directly or go back to the list. **Confirm departure** locks the picked counts. If all items were removed, verify the empty load and close the order with nothing delivered.
5. Record what reached the shop. The one-tap delivery uses the load. A late addition has no effect on what was loaded. Confirm zero for items that never left the warehouse. Use **Different amount** for a smaller delivery, then choose a reason or type one. For excess stock, enter the actual delivery.
6. **Review delivery** compares the latest request, pick and delivery. Check warehouse shortages, late changes and losses in transit separately. **Confirm delivery** locks the driver record. A shop receipt is a separate step.

## Interruptions

An unfinished driver count stays in memory when switching orders or roles in the offline or shared rehearsal. **Go to entry** returns to the editor. Save before closing or reloading. If another device changes the same item, compare its latest values before applying the draft. A change during review sends the driver back to the order. A failed refresh pauses writes until the app verifies the current version.

## Regression checks

Run `node --test tests/shared-pilot/driver-ui.test.cjs tests/bound-script/offline-dialog.test.cjs`. Also try a long order on a phone, tap several different picks in quick succession, check a late removal and a zero delivery, and confirm the receipt agrees with the saved counts. Use fictional orders only.
