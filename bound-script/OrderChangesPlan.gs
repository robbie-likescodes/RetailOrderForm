/**
 * Run manually from the original spreadsheet's Apps Script editor.
 * Adds one planning tab with fictional examples. No deployment required.
 */
function addOrderChangesPlan() {
  if (!isOwner_()) throw new Error("Access denied.");
  const book = SpreadsheetApp.getActiveSpreadsheet();
  const name = 'Changes and shortages';
  const required = ['Project Plan', 'Barista Flow', 'Driver Flow', 'Manager Flow'];
  const report = message => {
    console.log(message);
    // The editor can run without an open Sheets window.
    try { if (book) book.toast(message, name, 10); } catch (_) {}
    return message;
  };

  if (!book || book.getId() !== CONFIG.spreadsheetId) {
    throw new Error(report('Open the original Retail Order Form Database and run this from its bound editor.'));
  }
  const lock = LockService.getDocumentLock();
  if (!lock || !lock.tryLock(15000)) {
    throw new Error(report('Could not lock the workbook. Wait a moment and run again.'));
  }

  let created = null;
  let missing = [];
  try {
    missing = required.filter(tab => !book.getSheetByName(tab));
    if (missing.length) throw new Error('Missing planning tabs.');
    if (book.getSheetByName(name)) {
      return report('The Changes and shortages tab already exists. It was left unchanged.');
    }

    const heading = text => [text, '', '', '', '', '', '', ''];
    const rows = [
      // Rows 1–14
      heading("Lake Otis   /   Additions, delivery and back stock"),
      heading("Planning supplement   •   New IDs extend the four existing tabs. Every example below is fictional. Current statuses refer to the local test build only."),
      heading("01   /   New requirements and release checks"),
      ["ID", "Priority", "Feature", "Required behavior", "Acceptance check", "Status", "Related IDs", "Flow"],
      ["P48", "P0 · Build", "Timestamp every change", "Record server time, actor, product ID, old and new totals, order ID and revision. Show Anchorage time.", "Adding a new item or changing 6 to 7 creates one dated entry. A retry creates no extra entry.", "Local test", "P22, P23", "Project Plan"],
      ["P49", "P0 · Build", "Keep actual counts", "Track original, current, picked and delivered counts separately. Keep the driver’s count separate from store confirmation.", "Changing a request from 6 to 7 leaves the saved pick at 3. A delivery of 3 leaves 4 short.", "Local test", "P04, P37", "Project Plan"],
      ["B53", "P0 · Build", "Warn after departure", "Before saving an edit after departure, warn the shop that extra units may miss this run. Require confirmation.", "Departure 9:00 AM, edit 9:04 AM. Show a late warning and record the addition without promising delivery.", "Local test", "B35–B37", "Barista Flow"],
      ["B54", "P1 · Pilot", "Verify driver awareness", "Show change time, revision and whether the driver has acknowledged it. Keep acknowledgment distinct from fulfillment.", "A driver acknowledgment updates Seen. No picked or delivered number changes.", "Local test", "B36", "Barista Flow"],
      ["D38", "P0 · Build", "Make edits unmistakable", "Show the old quantity crossed out in red, the new total in bold and the edit time. Highlight additions and removals until acknowledged.", "The driver sees 6 crossed out in red, 7 in bold and 3 still picked. Both quantities remain in the timeline.", "Local test", "D19–D26", "Driver Flow"],
      ["D39", "P0 · Build", "Record departure", "Save departure time and lock the actual load. Label later requests. Acknowledge a revision before closing.", "After departure, an extra bottle does not change the load. A new item can be recorded as zero delivered.", "Local test", "D27, D31", "Driver Flow"],
      ["D40", "P0 · Build", "Record final delivery", "Record the actual drop per item, including zero. Capture reasons when the drop differs from the pick.", "Three picked, two delivered. One bottle is a delivery discrepancy. Never treat it as warehouse stock demand.", "Local test", "D29, D33", "Driver Flow"],
      ["M70", "P0 · Build", "Trace the discrepancy", "Show ordered, picked and delivered by product, with the revision history, timing and reasons.", "Seven requested and three delivered leave four missing in total. Do not add the total to its component parts.", "Local test", "M04, M10, M15", "Manager Flow"],
      ["M71", "P0 · Build", "Review warehouse par", "Group confirmed out-of-stock shortages by product and unit. Separate late demand and delivery differences.", "Review each current line once. 3 short at pick plus 1 late means 3 for stock review.", "Local test", "M16, M39", "Manager Flow"],
      ["M72", "P1 · Pilot", "Decide whether to raise par", "Review repeated stockouts, lead time, deliveries and demand before changing warehouse targets. Record the owner and outcome.", "A single late request never raises par automatically. Set review period and approval responsibility with the warehouse.", "Decision", "M21, M39", "Manager Flow"],
      // Rows 15–22
      heading("02   /   Driver example   •   Monin Glass White Peach, 1 liter   •   Product 406"),
      ["Time (Anchorage)", "Event", "Product", "Old request", "New request", "Picked", "Delivered", "Why"],
      ["8:30 AM", "Created", "White Peach", "—", 6, "Pending", "Pending", "Lake Otis"],
      ["8:50 AM", "Picked", "White Peach", "—", 6, 3, "Pending", "Out of stock"],
      ["9:00 AM", "Departed", "White Peach", "—", 6, 3, "Pending", "Load locked"],
      ["9:04 AM", "Late increase", "White Peach", 6, 7, 3, "Pending", "+1 after departure"],
      ["9:05 AM", "Seen", "White Peach", "—", 7, 3, "Pending", "Driver acknowledgment"],
      ["9:20 AM", "Delivered", "White Peach", "—", 7, 3, 3, "4 short overall"],
      // Rows 23–28
      heading("03   /   Back stock examples   •   Enter all blue counts, including zeros. These examples assume the pick reason is Out of stock."),
      ["Scenario", "At departure", "Final request", "Picked", "Delivered", "Late units", "Stock short for par", "Net short to shop"],
      ["Early edit", 7, 7, 3, 3, '=IF(COUNT(B25:C25)=2,MAX(0,C25-B25),"")', '=IF(COUNT(B25:D25)=3,MAX(0,MIN(B25,C25)-D25),"")', '=IF(COUNT(C25,E25)=2,MAX(0,C25-E25),"")'],
      ["Late edit", 6, 7, 3, 3, '=IF(COUNT(B26:C26)=2,MAX(0,C26-B26),"")', '=IF(COUNT(B26:D26)=3,MAX(0,MIN(B26,C26)-D26),"")', '=IF(COUNT(C26,E26)=2,MAX(0,C26-E26),"")'],
      ["Damage", 6, 7, 3, 2, '=IF(COUNT(B27:C27)=2,MAX(0,C27-B27),"")', '=IF(COUNT(B27:D27)=3,MAX(0,MIN(B27,C27)-D27),"")', '=IF(COUNT(C27,E27)=2,MAX(0,C27-E27),"")'],
      heading("Damage example   /   3 bottles out of stock + 1 late addition + 1 bottle missing at the drop = 5 short to the shop. Only 3 count toward par review."),
      // Rows 29–34
      heading("04   /   Operating rules"),
      heading("Use the latest saved total for demand. Keep the original request, every correction and all actual counts. A decrease below what was picked calls for a return or a delivery check."),
      heading("Record the difference as unknown until a reason is available. Could not locate, wrong product and delivery damage are separate from Out of stock. A missing count is not zero."),
      heading("In the Manager view choose Line totals CSV for one row per product per order, or Change log CSV for the event timeline. Import into separate new tabs. Never sum repeated event rows."),
      heading("The pilot uses test data and a local SQLite database. No automatic Google Sheets write, accounting entry, staff message or stock target change occurs."),
      heading("Next rehearsal   /   Correct an order from another browser tab, leave the warehouse, add an item, confirm the final drop and compare both exports."),
    ];

    // Only this returned object is eligible for cleanup on failure.
    created = book.insertSheet(name);
    const range = address => created.getRange(address);
    range('A1:H' + rows.length).setValues(rows).setWrap(true).setVerticalAlignment('middle')
      .setFontFamily('Arial').setFontSize(10).setFontColor('#203531');
    created.setFrozenRows(4);
    created.setHiddenGridlines(true);
    created.setTabColor('#146456');
    [105, 135, 180, 240, 278, 135, 158, 180].forEach((width, i) => created.setColumnWidth(i + 1, width));
    created.setRowHeights(1, rows.length, 52);
    created.setRowHeights(5, 10, 124);
    created.setRowHeight(1, 63);
    created.setRowHeight(24, 60);
    created.setRowHeight(28, 57);

    [1, 2, 3, 15, 23, 28, 29, 30, 31, 32, 33, 34].forEach(r =>
      range(`A${r}:H${r}`).merge().setBackground('#ddf1e9'));
    ['A1:H1', 'A3:H4', 'A15:H16', 'A23:H24', 'A29:H29'].forEach(address =>
      range(address).setBackground('#146456').setFontColor('#ffffff').setFontWeight('bold'));
    range('A1:H1').setFontSize(17).setBackground('#133c35');
    [5, 7, 9, 11, 13, 17, 19, 21, 25, 27].forEach(r => range(`A${r}:H${r}`).setBackground('#f3f6f2'));
    range('A20:H20').setBackground('#fff0cf');
    range('D20').setFontLine('line-through').setFontColor('#a7211b').setFontWeight('bold').setFontSize(16);
    range('E20').setBackground('#ddf1e9').setFontWeight('bold').setFontSize(16);
    range('B25:E27').setFontColor('#125796').setBackground('#e5f1ff');
    range('F25:H27').setFontWeight('bold').setBackground('#ddf1e9');
    range('A28:H28').setBackground('#fff0cf');
    SpreadsheetApp.flush();
    created = null;
    return report('Added Changes and shortages. See row 20 for the late edit and rows 25–27 for stock examples.');
  } catch (_) {
    let status = 'No new tab was created.';
    if (created) {
      try {
        book.deleteSheet(created);
        SpreadsheetApp.flush();
        status = 'The unfinished tab was removed.';
      } catch (_) {
        status = 'Check the new tab. Cleanup could not be confirmed.';
      }
    }
    const reason = missing.length ? 'Missing planning tabs — ' + missing.join(', ') : 'Could not add the plan.';
    throw new Error(report(reason + ' ' + status));
  } finally {
    lock.releaseLock();
  }
}
