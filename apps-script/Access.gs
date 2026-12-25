// Phase 1 runs against the isolated Lake Otis workbook only.
const CONFIG = {
  apiVersion: "2026-01-21",
  maxProducts: 100,
  store: "Lake Otis",
  sheets: {
    categories: "Categories", products: "Products", orders: "Orders",
    orderItems: "OrderItems", orderErrors: "OrderErrors",
  },
};

function isPilotShop_(store) {
  return String(store || "").trim().toLowerCase() === CONFIG.store.toLowerCase();
}

// Never infer identity from a client role, bookmark, form field or effective user.
function mayRun_(action) {
  const props = PropertiesService.getScriptProperties();
  const email = String(Session.getActiveUser().getEmail() || "").trim().toLowerCase();
  const owner = String(props.getProperty("TEST_OWNER_EMAIL") || "").trim().toLowerCase();
  if (!email || !owner || !props.getProperty("TEST_SPREADSHEET_ID")) return false;
  if (email === owner) return true;

  const actions = {
    TEST_BARISTA_EMAILS: ["categories", "products", "submitorder"],
    TEST_DRIVER_EMAILS: ["order_history", "listorders", "updateorderstatus", "updateorderitemstatus"],
    TEST_MANAGER_EMAILS: ["health", "order_history", "listorders", "categories", "products"],
  };
  return Object.keys(actions).some(key =>
    actions[key].includes(action) &&
    String(props.getProperty(key) || "").toLowerCase().split(",").some(entry => entry.trim() === email)
  );
}

function getSpreadsheet_() {
  const id = PropertiesService.getScriptProperties().getProperty("TEST_SPREADSHEET_ID");
  if (!id) throw new Error("Run setupLakeOtisTest in the new bound project.");
  const book = SpreadsheetApp.openById(id);
  if (book.getId() !== id) throw new Error("Unexpected test spreadsheet.");
  verifyTestWorkbook_(book);
  return book;
}
