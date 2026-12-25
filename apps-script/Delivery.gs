function updateOrderStatus_(payload, requestId) {
  const orderId = String(payload.order_id || payload.orderId || "").trim();
  const status = String(payload.status || "").trim();
  if (!orderId) {
    return buildError_("Missing order_id.", "MISSING_ORDER_ID", null, requestId);
  }
  if (!status) {
    return buildError_("Missing status.", "MISSING_STATUS", null, requestId);
  }

  const allowed = ["Not Started", "In Progress", "Complete"];
  if (!allowed.includes(status)) {
    return buildError_("Invalid status.", "INVALID_STATUS", { allowed }, requestId);
  }

  const sheet = getSpreadsheet_().getSheetByName(CONFIG.sheets.orders);
  if (!sheet) {
    return buildError_(`Missing sheet: ${CONFIG.sheets.orders}`, "MISSING_SHEET", null, requestId);
  }

  const lastRow = sheet.getLastRow();
  if (lastRow < 2) {
    return buildError_("Orders sheet is empty.", "NO_ORDERS", null, requestId);
  }

  const lastColumn = sheet.getLastColumn();
  const headers = sheet.getRange(1, 1, 1, lastColumn).getValues()[0].map(normalizeHeader_);
  if (!headers.includes("store")) return buildError_("Missing store column.", "MISSING_COLUMNS", null, requestId);
  const orderIdColumn = headers.indexOf("order_id") + 1;
  const statusColumn = headers.indexOf("status") + 1;

  if (!orderIdColumn || !statusColumn) {
    return buildError_("Orders sheet missing required columns.", "MISSING_COLUMNS", {
      required: ["order_id", "status"],
    }, requestId);
  }

  const orderIds = sheet.getRange(2, orderIdColumn, lastRow - 1, 1).getValues();
  let targetRow = -1;
  for (var i = 0; i < orderIds.length; i += 1) {
    if (String(orderIds[i][0] || "").trim() === orderId) {
      targetRow = i + 2;
      break;
    }
  }

  if (targetRow < 0 || !isPilotShop_(sheet.getRange(targetRow, headers.indexOf("store") + 1).getValue())) {
    return buildError_("Order not found.", "ORDER_NOT_FOUND", { order_id: orderId }, requestId);
  }

  sheet.getRange(targetRow, statusColumn).setValue(status);
  return buildSuccess_({ order_id: orderId, status }, requestId);
}

function updateOrderItemStatus_(payload, requestId) {
  const orderId = String(payload.order_id || payload.orderId || "").trim();
  const productIndex = Number(payload.product_index || payload.productIndex || 0);
  const productName = String(payload.product_name || payload.productName || "").trim();
  const status = String(payload.status || "").trim();
  if (!orderId) {
    return buildError_("Missing order_id.", "MISSING_ORDER_ID", null, requestId);
  }
  if (!status) {
    return buildError_("Missing status.", "MISSING_STATUS", null, requestId);
  }

  const allowed = ["Unavailable", "Pulled", "Not Pulled"];
  const partialMatch = status.match(/^Partially Collected\s+(\d+)\s+of\s+(\d+)$/i);
  if (!allowed.includes(status) && !partialMatch) {
    return buildError_("Invalid status.", "INVALID_STATUS", { allowed: ["Unavailable", "Pulled", "Not Pulled", "Partially Collected X of Y"] }, requestId);
  }

  const sheet = getSpreadsheet_().getSheetByName(CONFIG.sheets.orders);
  if (!sheet) {
    return buildError_(`Missing sheet: ${CONFIG.sheets.orders}`, "MISSING_SHEET", null, requestId);
  }

  const lastRow = sheet.getLastRow();
  if (lastRow < 2) {
    return buildError_("Orders sheet is empty.", "NO_ORDERS", null, requestId);
  }

  const lastColumn = sheet.getLastColumn();
  const headers = sheet.getRange(1, 1, 1, lastColumn).getValues()[0].map(normalizeHeader_);
  if (!headers.includes("store")) return buildError_("Missing store column.", "MISSING_COLUMNS", null, requestId);
  const orderIdColumn = headers.indexOf("order_id") + 1;
  if (!orderIdColumn) {
    return buildError_("Orders sheet missing required columns.", "MISSING_COLUMNS", {
      required: ["order_id"],
    }, requestId);
  }

  const orderIds = sheet.getRange(2, orderIdColumn, lastRow - 1, 1).getValues();
  let targetRow = -1;
  for (var i = 0; i < orderIds.length; i += 1) {
    if (String(orderIds[i][0] || "").trim() === orderId) {
      targetRow = i + 2;
      break;
    }
  }

  if (targetRow < 0 || !isPilotShop_(sheet.getRange(targetRow, headers.indexOf("store") + 1).getValue())) {
    return buildError_("Order not found.", "ORDER_NOT_FOUND", { order_id: orderId }, requestId);
  }

  const values = sheet.getRange(targetRow, 1, 1, lastColumn).getValues()[0];
  const row = {};
  headers.forEach((key, i) => { row[key] = values[i]; });
  const items = extractOrderItems_(row);
  const matches = items.filter(item => (
    (!productIndex || item.product_index === productIndex) &&
    (!productName || item.name.toLowerCase() === productName.toLowerCase())
  ));
  if ((!productIndex && !productName) || matches.length !== 1) {
    return buildError_("Select exactly one item from this order.", "INVALID_ITEM", null, requestId);
  }
  const item = matches[0];
  const qty = Number(item.qty);
  if (partialMatch && !(Number(partialMatch[1]) > 0 && Number(partialMatch[1]) < qty && Number(partialMatch[2]) === qty)) {
    return buildError_("Partial count must be between zero and the ordered quantity, with the correct order total.", "INVALID_PARTIAL", null, requestId);
  }

  const statusColumn = headers.indexOf(`product_${item.product_index}_status`) + 1;
  const orderStatusColumn = headers.indexOf("status") + 1;
  if (!statusColumn || !orderStatusColumn) {
    return buildError_("Orders sheet missing status column.", "MISSING_COLUMNS", null, requestId);
  }

  item.status = status;
  // Complete here means every line has a picking decision.
  const resolved = items.filter(line => /^(Pulled|Unavailable|Partially Collected\s+\d+\s+of\s+\d+)$/i.test(line.status)).length;
  const orderStatus = resolved === items.length ? "Complete" : (resolved ? "In Progress" : "Not Started");
  sheet.getRange(targetRow, statusColumn).setValue(status);
  sheet.getRange(targetRow, orderStatusColumn).setValue(orderStatus);
  return buildSuccess_({ order_id: orderId, status, order_status: orderStatus }, requestId);
}
