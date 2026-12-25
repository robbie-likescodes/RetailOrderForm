// Bound to the original workbook. Each work session adds a dated row to the
// end of projectLogData_(). No new record is generated just for opening Sheets.
function onOpen(e) {
  const book = e && e.source;
  if (!book || book.getId() !== CONFIG.spreadsheetId) return;
  try {
    if (isOwner_()) {
      const message = syncProjectLog_(book);
      if (message) book.toast(message, "Retail project", 8);
      return;
    }
  } catch (_) {
    // Simple triggers have limited authorization. Keep the owner action available.
  }
  SpreadsheetApp.getUi().createMenu("Retail project")
    .addItem("Update project log", "updateProjectLog")
    .addToUi();
}

// The menu or Apps Script editor can run this if Google withheld the identity
// during open. The menu action never accepts a workbook or account from a user.
function updateProjectLog() {
  if (!isOwner_()) throw new Error("Access denied.");
  const book = SpreadsheetApp.getActiveSpreadsheet();
  if (!book || book.getId() !== CONFIG.spreadsheetId) throw new Error("Wrong workbook.");
  const message = syncProjectLog_(book) || "Project log is up to date.";
  book.toast(message, "Retail project", 8);
  return message;
}

function syncProjectLog_(book) {
  if (!isOwner_() || book.getId() !== CONFIG.spreadsheetId) throw new Error("Access denied.");
  const key = "retail.projectLog.v1";
  const name = "Project log";
  const data = projectLogData_();
  const props = PropertiesService.getDocumentProperties();
  const load = () => JSON.parse(props.getProperty(key) || "null");
  const current = load();
  if (current && current.applied === data.rows.length && !current.pending) return "";

  const lock = LockService.getDocumentLock();
  if (!lock || !lock.tryLock(4000)) throw new Error("Workbook busy. Try again.");
  try {
    const state = load();
    if (state && state.pending) {
      throw new Error("Previous log update unconfirmed. Review the existing tab before retrying.");
    }
    if (state && state.applied === data.rows.length) return "";
    let sheet;
    let first;
    if (state) {
      // Follow a renamed tab by ID. Never recreate a deleted tab or adopt a copy.
      sheet = book.getSheets().find(tab => tab.getSheetId() === state.id);
      if (!sheet || state.applied < 1 || state.applied > data.rows.length ||
          sheet.getRange("A4:E4").getValues()[0].join("|") !== data.headers.join("|")) {
        throw new Error("Project log changed. Check its tab and column headers before appending.");
      }
      first = sheet.getLastRow() + 1;
    } else {
      if (book.getSheetByName(name)) return "Existing Project log left untouched.";
      sheet = book.insertSheet(name);
      first = 5;
    }
    const start = state ? state.applied : 0;
    const rows = data.rows.slice(start).map(([day, ...text]) =>
      [Date.parse(day + "T00:00:00Z") / 86400000 + 25569, ...text]);
    const save = (applied, pending) =>
      props.setProperty(key, JSON.stringify({id: sheet.getSheetId(), applied, pending}));
    // If a write is interrupted, a later open must not duplicate it.
    save(start, true);
    if (!state) formatNewProjectLog_(sheet, data);
    const last = first + rows.length - 1;
    const available = sheet.getMaxRows();
    if (last > available) sheet.insertRowsAfter(available, last - available);
    const range = sheet.getRange(first, 1, rows.length, 5);
    range.setValues(rows).setWrap(true).setVerticalAlignment("middle")
      .setFontFamily("Arial").setFontSize(10).setFontColor("#193c39");
    range.setBackgrounds(rows.map((_, i) =>
      Array(5).fill((first + i) % 2 ? "#ffffff" : "#edf7f2")));
    sheet.getRange(first, 1, rows.length, 1).setNumberFormat("mmm d, yyyy").setHorizontalAlignment("center");
    sheet.getRange(first, 2, rows.length, 1).setFontWeight("bold").setFontColor("#127365");
    sheet.setRowHeights(first, rows.length, 118);
    SpreadsheetApp.flush();
    save(data.rows.length, false);
    return state ? "Added new session notes to the project log." : "Project log added. See Next session at the top.";
  } finally {
    lock.releaseLock();
  }
}

function formatNewProjectLog_(sheet, data) {
  sheet.setTabColor("#127365");
  sheet.setFrozenRows(4);
  sheet.setHiddenGridlines(true);
  [118, 176, 325, 305, 360].forEach((width, i) => sheet.setColumnWidth(i + 1, width));
  [46, 40, 62, 38].forEach((height, i) => sheet.setRowHeight(i + 1, height));
  sheet.getRange("A1:E4").setFontFamily("Arial").setFontSize(10)
    .setWrap(true).setVerticalAlignment("middle");
  sheet.getRange("A1:E1").merge().setBackground("#123d3a")
    .setFontColor("#ffffff").setFontSize(17).setFontWeight("bold");
  sheet.getRange("A1").setValue(data.title);
  sheet.getRange("A2:E2").merge().setBackground("#e0f3ec").setFontColor("#123d3a");
  sheet.getRange("A2").setValue(data.goal);
  sheet.getRange("A3:B3").merge().setFontWeight("bold")
    .setBackground("#f4bf60").setFontColor("#51370c").setHorizontalAlignment("center");
  // Always show the latest nonblank next step, including manually added entries.
  sheet.getRange("A3").setValue("NEXT SESSION");
  sheet.getRange("C3:E3").merge().setBackground("#fff2d9").setFontColor("#51370c")
    .setFontWeight("bold");
  sheet.getRange("C3").setFormula('=IFERROR(LOOKUP(2,ARRAYFORMULA(1/(E5:E<>"")),E5:E),"")');
  sheet.getRange("A4:E4").setValues([data.headers]).setBackground("#127365")
    .setFontWeight("bold").setFontColor("#ffffff");
  sheet.getRange("A5:E").setWrap(true).setVerticalAlignment("middle");
  sheet.getRange("A5:A").setNumberFormat("mmm d, yyyy");
}

// Keep this list append-only. Dates are calendar dates in Anchorage.
function projectLogData_() {
  return {
    title: "Lake Otis   /   Retail order project log",
    goal: "First release   •   Lake Otis can submit one order and staff can fulfill it reliably. Add one row below the last entry after each work session.",
    headers: ["Alaska date", "Milestone", "What changed", "What we verified", "Next step and owner"],
    rows: [
      ["2026-12-24", "01   Pilot goal", "Reviewed Project Plan, Barista Flow, Driver Flow and Manager Flow. Chose one store, one repository and three staff views.", "Baristas order and correct. Drivers pick and record delivery. Managers review discrepancies and stock needs.", "Build a local rehearsal with fictional orders before connecting store accounts."],
      ["2026-12-24", "02   Local rehearsal", "Built the three views with timestamped changes, a red strike through the old count, a bold replacement, and separate pick and delivery totals.", "White Peach went from 6 to 7 after departure. With 3 picked and 3 delivered, 4 were short. Only 3 count toward stock review. The other 1 was late.", "Keep the change history and shortage split when connecting the screens to Google. The rehearsal uses local data."],
      ["2026-12-24", "03   Phase 1", "Backed up the original bound Apps Script and split it into smaller files. Added the Changes and shortages planning tab to the original workbook.", "Google source matched the saved modules. The planning examples cover late additions and stock shortages. Git reference b57b750.", "Use the original workbook. Keep the optional test project separate. Restrict access before any store trial."],
      ["2026-12-24", "04   Sheet access", "Robbie changed General access to Restricted. The workbook and the published web app have separate access settings.", "A signed-out workbook download returned 401. Listed collaborators, inherited permissions and Publish to web still need review.", "Robbie to check Share and File → Share → Publish to web. Keep publishing off. Check who can edit the bound script."],
      ["2026-12-24", "05   Phase 2 code", "Saved owner-only checks, Lake Otis limits, input validation and a write lock. Disabled mail in the new code. Retired the old pages on the Phase 2 branch.", "Read back all 10 Google project files. Passed 42 Node and 16 Python tests plus browser checks. Git branch phase-2/secure-pilot at 9b5bc36. Main unchanged.", "After closing old access, run checkRetailSecurity in Code.gs. Review listed users and Orders headers. Staff sign-in and a full Google order test are still pending."],
      ["2026-12-24", "06   Paused · 6:27 PM", "Phase 2 is open. Robbie paused before archiving the old web app. No new deployment was made. Stores are not using the pilot.", "The old health check still answered without sign-in after the source update. Saving code leaves older deployments running. Recheck access after archiving.", "Robbie → Extensions → Apps Script → Deploy → Manage deployments → Active. Archive the old Web app deployments. Then have Codex verify signed-out access is closed. Do not redeploy."],
    ],
  };
}
