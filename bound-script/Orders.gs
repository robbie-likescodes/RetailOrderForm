function doPost(e) {
  const requestId = Utilities.getUuid();
  try {
    if (!isOwner_()) return denied_(requestId);
    if (!validWriteRequest_(e)) return denied_(requestId);

    const action = getAction_(e).toLowerCase();
    if (!["submitorder", "updateorderstatus", "updateorderitemstatus"].includes(action)) {
      return jsonResponse(buildError_("Unsupported action.", "UNKNOWN_ACTION", null, requestId));
    }
    if (typeof e.postData?.contents !== "string" || e.postData.contents.length > 65536) {
      return jsonResponse(buildError_("Invalid request size.", "INVALID_BODY", null, requestId));
    }
    let payload;
    try {
      payload = parseJson_(e);
    } catch (_) {
      return jsonResponse(buildError_("Invalid order data.", "INVALID_JSON_BODY", null, requestId));
    }
    if (!isRecord_(payload)) {
      return jsonResponse(buildError_("Expected an object.", "INVALID_JSON_BODY", null, requestId));
    }
    if (action === "submitorder" || payload.store !== undefined) {
      if (!boundShopMatches_(payload.store)) {
        return jsonResponse(buildError_("Invalid shop.", "INVALID_STORE", null, requestId));
      }
    }
    const lock = LockService.getScriptLock();
    if (!lock.tryLock(10000)) {
      return jsonResponse(buildError_("Another write is in progress.", "BUSY", null, requestId));
    }
    try {
      const sheet = writableOrdersSheet_();
      if (!sheet) {
        return jsonResponse(buildError_("Check the Orders sheet and its headers.", "HEADER_MISMATCH", null, requestId));
      }
      if (action === "submitorder") return jsonResponse(submitOrder_(sheet, payload, requestId));
      if (action === "updateorderstatus") return jsonResponse(updateOrderStatus_(sheet, payload, requestId));
      return jsonResponse(updateOrderItemStatus_(sheet, payload, requestId));
    } finally {
      try { SpreadsheetApp.flush(); } finally { lock.releaseLock(); }
    }
  } catch (_) {
    // The write may have succeeded even if the flush failed. Do not automatically retry.
    return jsonResponse(buildError_("Save unconfirmed. Check order history before retrying.", "WRITE_UNCONFIRMED", null, requestId));
  }
}

function isRecord_(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

// Reject formula prefixes after trimming and prohibit hidden control characters.
// Notes may include ordinary line breaks. Other fields must fit on one line.
function validCellText_(value, limit, notes) {
  if (typeof value !== "string" || value.length > limit) return false;
  if (/[\x00-\x09\x0b\x0c\x0e-\x1f\x7f-\x9f\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff]/.test(value)) return false;
  if (!notes && /[\r\n]/.test(value)) return false;
  const trimmed = value.trim();
  return (notes || trimmed.length > 0) && !/^[=+@-]/.test(trimmed);
}

function validOrderTimestamp_(value) {
  if (typeof value !== "string" || value.length > 32) return false;
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/.test(value)) return false;
  const day = value.slice(0, 10);
  return Number.isFinite(Date.parse(value)) && new Date(day).toISOString().slice(0, 10) === day;
}

function submitOrder_(sheet, payload, requestId) {
  const notes = payload.notes === undefined ? "" : payload.notes;
  if (!validCellText_(payload.placed_by, 100) || !validCellText_(notes, 2000, true) ||
      !validOrderTimestamp_(payload.timestamp)) {
    return buildError_("Check staff name, notes and timestamp.", "INVALID_ORDER", null, requestId);
  }
  if (!Array.isArray(payload.items) || payload.items.length < 1 || payload.items.length > 100) {
    return buildError_("Select between 1 and 100 items.", "INVALID_ITEM_COUNT", null, requestId);
  }
  const items = [];
  for (const item of payload.items) {
    if (!isRecord_(item) || !validCellText_(item.name, 150) ||
        !Number.isInteger(item.qty) || item.qty < 1 || item.qty > 9999) {
      return buildError_("Check product names and whole quantities.", "INVALID_ITEMS", null, requestId);
    }
    items.push({name: item.name.trim(), qty: item.qty});
  }

  const orderId = Utilities.getUuid();
  // Preserve all 311 columns. Phone, email and notification state stay blank.
  const row = [
    orderId, new Date().toISOString(), CONFIG.store, payload.placed_by.trim(), "", "", notes.trim(),
    JSON.stringify(items), items.map(item => item.name + " x" + item.qty).join(", "), "Not Started", "",
  ];
  for (let i = 0; i < 100; i++) {
    if (i < items.length) row.push(items[i].name, items[i].qty, "");
    else row.push("", "", "");
  }
  sheet.appendRow(row);
  return buildSuccess_({order_id: orderId, email_status: "disabled"}, requestId);
}
