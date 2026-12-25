function submitOrder_(payload, requestId) {
  const validationError = validateOrder_(payload);
  if (validationError) {
    Logger.log("doPost validateOrder failed requestId=%s", requestId);
    logOrderError_(requestId, "validateOrder", validationError.message, payload);
    return jsonResponse(buildError_(
      validationError.message,
      validationError.code,
      validationError.details,
      requestId
    ));
  }

  const clientId = String(payload.client_order_id || "").trim().toLowerCase();
  const orderId = clientId || Utilities.getUuid();
  const maxProducts = CONFIG.maxProducts;
  const orderHeaders = buildOrderHeaders_(maxProducts);

  const normalized = normalizeItems_(payload.items);
  if (normalized.rejected.length) {
    Logger.log("doPost normalizeItems rejected requestId=%s", requestId);
    logOrderError_(requestId, "normalizeItems", "Invalid items.", payload, normalized.rejected);
    return jsonResponse(buildError_(
      "Order has invalid items.",
      "INVALID_ITEMS",
      { rejected_items: normalized.rejected },
      requestId
    ));
  }

  // Keep the existing items_json array compatible with the fixed 311-column layout.
  // The first line carries the order-level requested day when one was supplied.
  if (payload.requested_date) normalized.items[0].requested_date = String(payload.requested_date);
  const ordersSheet = getSpreadsheet_().getSheetByName(CONFIG.sheets.orders);
  if (!ordersSheet) return jsonResponse(buildError_("Missing test Orders tab.", "MISSING_SHEET", null, requestId));
  const headerError = validateOrdersHeader_(ordersSheet, orderHeaders);
  if (headerError) {
    Logger.log("doPost validateHeaders failed requestId=%s", requestId);
    logOrderError_(requestId, "validateHeaders", headerError.message, payload, headerError.details);
    return jsonResponse(buildError_(
      headerError.message,
      headerError.code,
      headerError.details,
      requestId
    ));
  }

  // Check the same stable ID inside the write lock. A retry may have a new network timestamp.
  if (clientId && ordersSheet.getLastRow() > 1) {
    const ids = ordersSheet.getRange(2, 1, ordersSheet.getLastRow() - 1, 1).getValues();
    const match = ids.findIndex(row => String(row[0]).trim().toLowerCase() === clientId);
    if (match >= 0) {
      const saved = ordersSheet.getRange(match + 2, 1, 1, 11).getValues()[0];
      const sameMeta = ["store", "placed_by", "phone", "email", "notes"].every(
        (key, i) => String(saved[i + 2] || "") === String(payload[key] || "")
      );
      if (!sameMeta || saved[7] !== JSON.stringify(normalized.items)) {
        return jsonResponse(buildError_("Order ID already belongs to a different order.", "ORDER_ID_CONFLICT", null, requestId));
      }
      return jsonResponse(buildSuccess_({
        order_id: orderId,
        duplicate: true,
        email_status: saved[10] ? "sent" : "disabled",
      }, requestId));
    }
  }

  // A replay above can still recover a receipt after an item is retired.
  const rejected = unavailableItems_(normalized.items);
  if (rejected.length) {
    return jsonResponse(buildError_("Check the current test catalog.", "INVALID_ITEMS", {indices: rejected}, requestId));
  }
  const itemCells = buildProductCells_(normalized.items, maxProducts);
  const itemsSummary = buildItemsSummary_(normalized.items);

  const row = [
    orderId,
    payload.timestamp,
    payload.store,
    payload.placed_by,
    payload.phone || "",
    payload.email || "",
    payload.notes || "",
    JSON.stringify(normalized.items),
    itemsSummary,
    "Not Started",
    "",
    ...itemCells,
  ];

  if (row.length !== orderHeaders.length) {
    const errorMessage = `Order row length mismatch. Expected ${orderHeaders.length}, got ${row.length}.`;
    Logger.log("doPost row length mismatch requestId=%s", requestId);
    logOrderError_(requestId, "appendRow", errorMessage, payload, { expected: orderHeaders.length, actual: row.length });
    return jsonResponse(buildError_(errorMessage, "ROW_LENGTH_MISMATCH", null, requestId));
  }

  Logger.log("doPost appendRow requestId=%s", requestId);
  ordersSheet.appendRow(row.map(sheetLiteral_));
  return jsonResponse(buildSuccess_({ order_id: orderId, email_status: "disabled" }, requestId));
}

function validateOrder_(payload) {
  if (!payload) {
    return { message: "Missing order payload.", code: "MISSING_PAYLOAD" };
  }
  if (payload.client_order_id != null && !isUuid_(payload.client_order_id)) {
    return { message: "Client order ID must be a UUID.", code: "INVALID_CLIENT_ORDER_ID" };
  }
  if (!Array.isArray(payload.items) || payload.items.length < 1 || payload.items.length > CONFIG.maxProducts) {
    return { message: `Include 1 to ${CONFIG.maxProducts} items.`, code: "INVALID_ITEM_COUNT" };
  }
  if (!payload.store) {
    return { message: "Store is required.", code: "MISSING_STORE" };
  }
  if (!isPilotShop_(payload.store)) {
    return { message: "Use the Lake Otis test shop.", code: "INVALID_STORE" };
  }
  if (payload.requested_date && !/^\d{4}-\d{2}-\d{2}$/.test(payload.requested_date)) {
    return { message: "Use YYYY-MM-DD for the requested day.", code: "INVALID_DATE" };
  }
  if (!payload.timestamp) {
    return { message: "Timestamp is required.", code: "MISSING_TIMESTAMP" };
  }
  if (!payload.placed_by) {
    return { message: "Placed by is required.", code: "MISSING_PLACED_BY" };
  }
  return null;
}

function normalizeItems_(items) {
  const normalizedItems = [];
  const rejectedItems = [];

  (items || []).forEach((entry, index) => {
    const item = entry || {};
    const normalized = {
      name: String(item.name || "").trim(),
      qty: ["number", "string"].includes(typeof item.qty) ? Number(item.qty) : 0,
    };
    ["sku", "item_no", "category", "unit", "pack_size", "qb_list"].forEach(key => {
      const value = String(item[key] || "").trim();
      if (value) normalized[key] = value;
    });
    const reasons = [];
    if (!normalized.name) reasons.push("Missing name.");
    if (!Number.isInteger(normalized.qty) || normalized.qty < 1 || normalized.qty > 9999) {
      reasons.push("Quantity must be a whole number from 1 to 9999.");
    }

    if (reasons.length) {
      rejectedItems.push({
        index,
        reasons,
        item: normalized,
      });
    } else {
      normalizedItems.push(normalized);
    }
  });

  return { items: normalizedItems, rejected: rejectedItems };
}

function buildProductCells_(items, maxProducts) {
  const cells = new Array(maxProducts * 3).fill("");
  items.slice(0, maxProducts).forEach((item, index) => {
    const offset = index * 3;
    cells[offset] = item.name;
    cells[offset + 1] = item.qty;
    cells[offset + 2] = "";
  });
  return cells;
}

function buildItemsSummary_(items) {
  return items
    .map(item => `${item.name} x${item.qty}`)
    .join(", ");
}

function isUuid_(value) {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
    String(value || "").trim()
  );
}
