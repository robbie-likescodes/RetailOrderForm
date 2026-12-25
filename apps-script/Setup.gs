// This file also works alone in a fresh, spreadsheet-bound Apps Script project.
// Run from the editor. No order rows, sharing settings or deployments are changed.
function verifyTestWorkbook_(book) {
  if (!book || book.getName() !== "Retail Order Form - TEST") {
    throw new Error("Open the spreadsheet named Retail Order Form - TEST.");
  }
  const marker = book.getSheetByName("Test Setup");
  if (!marker || marker.getRange("A1").getValue() !== "RETAIL_ORDER_TEST_V1") {
    throw new Error("Missing test marker. Use the supplied test workbook.");
  }
}

function setupLakeOtisTest() {
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    const book = SpreadsheetApp.getActiveSpreadsheet();
    verifyTestWorkbook_(book);
    const email = String(Session.getActiveUser().getEmail() || "").trim().toLowerCase();
    if (!email) throw new Error("Run this from the signed-in Apps Script editor.");
    const props = PropertiesService.getScriptProperties();
    const bound = props.getProperty("TEST_SPREADSHEET_ID");
    const owner = props.getProperty("TEST_OWNER_EMAIL");
    if ((bound && bound !== book.getId()) || (owner && owner !== email)) {
      throw new Error("The test owner or workbook is different. Use a fresh project.");
    }
    const required = ["Products", "Categories", "Orders", "OrderItems", "OrderErrors",
                      "OrderChanges", "Deliveries", "Contacts"];
    for (const name of required) {
      const tab = book.getSheetByName(name);
      if (!tab) throw new Error("Missing test tab " + name);
      if (!bound && !["Products", "Categories"].includes(name) && tab.getLastRow() > 1) {
        throw new Error("First setup requires empty test records on " + name);
      }
    }
    const orders = book.getSheetByName("Orders");
    const headers = orders.getRange(1, 1, 1, orders.getLastColumn()).getValues()[0];
    if (headers.length !== 311 || headers[0] !== "order_id" || headers[310] !== "Product 100 Status") {
      throw new Error("Use the 311-column test Orders tab.");
    }
    if (typeof validateOrdersHeader_ === "function" && validateOrdersHeader_(orders, buildOrderHeaders_(100))) {
      throw new Error("Unexpected Orders headers. Review the test template.");
    }
    const categories = book.getSheetByName("Categories").getLastRow() - 1;
    const products = book.getSheetByName("Products").getLastRow() - 1;
    if (categories < 1 || products < 1) throw new Error("Missing test catalog.");
    book.setSpreadsheetTimeZone("America/Anchorage");
    props.setProperties({TEST_OWNER_EMAIL: email, TEST_SPREADSHEET_ID: book.getId()}, false);
    const message = "TEST ready | " + products + " products | " + categories + " categories | 311 order columns";
    Logger.log(message);
    return message;
  } finally {
    lock.releaseLock();
  }
}

// Read through the same access and catalog checks as a real request, without a deployment.
function checkLakeOtisCatalog() {
  if (typeof doGet !== "function") throw new Error("Install the other test modules first.");
  const read = action => {
    const response = JSON.parse(doGet({parameter: {action}}).getContent());
    if (!response.ok) throw new Error(response.error);
    return response;
  };
  const products = read("products").products;
  const categories = read("categories").categories;
  const peach = products.find(item => item.item_no === "406");
  if (!peach || peach.name !== "Monin Glass: White Peach") {
    throw new Error("Review product 406 in the test workbook.");
  }
  const message = "TEST catalog OK | " + products.length + " active products | " +
    categories.length + " active categories | 406 White Peach";
  Logger.log(message);
  return message;
}
