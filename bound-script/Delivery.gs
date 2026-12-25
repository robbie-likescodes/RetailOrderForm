// Look up the stored shop under the same lock as the edit. Duplicate IDs are
// ambiguous, even if the current shop appears to match one of the rows.
function findOrderForEdit_(sheet, payload) {
  const orderId = payload.order_id === undefined ? payload.orderId : payload.order_id;
  if (typeof orderId !== "string" || !/^[A-Za-z0-9][A-Za-z0-9_-]{0,79}$/.test(orderId)) return null;
  const count = sheet.getLastRow() - 1;
  if (count < 1) return null;
  const ids = sheet.getRange(2, 1, count, 1).getValues();
  let row = 0;
  for (let i = 0; i < ids.length; i++) {
    if (String(ids[i][0] || "").trim() !== orderId) continue;
    if (row) return null;
    row = i + 2;
  }
  if (!row || !boundShopMatches_(sheet.getRange(row, 3).getValue())) return null;
  return {row, orderId};
}

function updateOrderStatus_(sheet, payload, requestId) {
  const status = payload.status;
  if (!["Not Started", "In Progress", "Complete"].includes(status)) {
    return buildError_("Invalid order status.", "INVALID_STATUS", null, requestId);
  }
  const match = findOrderForEdit_(sheet, payload);
  if (!match) return buildError_("Order unavailable.", "ORDER_NOT_FOUND", null, requestId);

  sheet.getRange(match.row, 10).setValue(status);
  return buildSuccess_({order_id: match.orderId, status}, requestId);
}

function updateOrderItemStatus_(sheet, payload, requestId) {
  const status = payload.status;
  if (!validCellText_(status, 48)) {
    return buildError_("Invalid item status.", "INVALID_STATUS", null, requestId);
  }
  const partial = status.match(/^Partially Collected ([1-9]\d{0,3}) of ([1-9]\d{0,3})$/);
  if (!partial && !["Unavailable", "Pulled", "Not Pulled"].includes(status)) {
    return buildError_("Invalid item status.", "INVALID_STATUS", null, requestId);
  }

  const index = payload.product_index === undefined ? payload.productIndex : payload.product_index;
  const name = payload.product_name === undefined ? payload.productName : payload.product_name;
  const hasIndex = index !== undefined && index !== "";
  const hasName = name !== undefined && name !== "";
  if ((!hasIndex && !hasName) || (hasIndex && (!Number.isInteger(index) || index < 1 || index > 100)) ||
      (hasName && !validCellText_(name, 150))) {
    return buildError_("Select a valid order line.", "INVALID_ITEM", null, requestId);
  }
  const match = findOrderForEdit_(sheet, payload);
  if (!match) return buildError_("Order unavailable.", "ORDER_NOT_FOUND", null, requestId);

  // The verified schema has 100 consecutive name, quantity, status groups.
  const cells = sheet.getRange(match.row, 12, 1, 300).getValues()[0];
  const offsets = [];
  for (let i = 0; i < cells.length; i += 3) {
    if (hasIndex && i / 3 + 1 !== index) continue;
    if (typeof cells[i] !== "string" || !cells[i].trim()) continue;
    if (hasName && cells[i].trim().toLowerCase() !== name.trim().toLowerCase()) continue;
    offsets.push(i);
  }
  if (offsets.length !== 1) {
    return buildError_("Select one matching order line.", "INVALID_ITEM", null, requestId);
  }
  const offset = offsets[0];
  const qty = cells[offset + 1];
  if (!Number.isInteger(qty) || qty < 1 || qty > 9999 ||
      (partial && (Number(partial[2]) !== qty || Number(partial[1]) >= qty))) {
    return buildError_("Check quantities against the order.", "INVALID_QUANTITY", null, requestId);
  }
  sheet.getRange(match.row, 14 + offset).setValue(status);
  return buildSuccess_({order_id: match.orderId, status}, requestId);
}
