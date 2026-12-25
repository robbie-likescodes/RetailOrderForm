// One entry point per HTTP method across all project files.
function doGet(e) {
  const requestId = Utilities.getUuid();
  try {
    const action = getAction_(e).toLowerCase();
    if (!mayRun_(action)) return forbidden_(requestId);
    switch (action) {
      case "categories": return listCategories_(action, requestId);
      case "products": return listProducts_(action, requestId);
      case "order_history":
      case "listorders": return listOrders_(requestId);
      case "exportorderiif": return exportOrderIif_(e, requestId);
      case "health":
        return jsonResponse(buildSuccess_({
          action, sheet_id: getSpreadsheet_().getId(),
          counts: {
            categories: getSheetRows_(CONFIG.sheets.categories).length,
            products: getSheetRows_(CONFIG.sheets.products).length,
          },
        }, requestId));
      case "": return jsonResponse(buildError_("Missing action.", "MISSING_ACTION", null, requestId));
      default: return jsonResponse(buildError_("Unknown action.", "UNKNOWN_ACTION", null, requestId));
    }
  } catch (err) {
    return requestFailure_(err, requestId);
  }
}

function doPost(e) {
  const requestId = Utilities.getUuid();
  try {
    const action = getAction_(e).toLowerCase() || "submitorder";
    if (!mayRun_(action)) return forbidden_(requestId);
    const payload = parseJson_(e);
    if (!payload || Array.isArray(payload) || typeof payload !== "object") {
      return jsonResponse(buildError_("Expected a JSON object.", "INVALID_JSON_BODY", null, requestId));
    }
    const lock = LockService.getScriptLock();
    lock.waitLock(10000);
    try {
      switch (action) {
        case "submitorder": return submitOrder_(payload, requestId);
        case "updateorderstatus": return jsonResponse(updateOrderStatus_(payload, requestId));
        case "updateorderitemstatus": return jsonResponse(updateOrderItemStatus_(payload, requestId));
        default: return jsonResponse(buildError_("Unknown action.", "UNKNOWN_ACTION", null, requestId));
      }
    } finally {
      try { SpreadsheetApp.flush(); } finally { lock.releaseLock(); }
    }
  } catch (err) {
    return requestFailure_(err, requestId);
  }
}

function forbidden_(requestId) {
  return jsonResponse(buildError_("No access to this test action.", "FORBIDDEN", null, requestId));
}

function requestFailure_(err, requestId) {
  const message = String(err && err.message || err);
  let code = "UNHANDLED_ERROR";
  if (message === "Missing JSON body.") code = "MISSING_JSON_BODY";
  if (message === "Invalid JSON body.") code = "INVALID_JSON_BODY";
  if (message.startsWith("Unsupported content type:")) code = "UNSUPPORTED_CONTENT_TYPE";
  Logger.log("Request %s failed: %s", requestId, message);
  const safeMessage = code === "UNHANDLED_ERROR" ? "Check the test setup and execution log." : message;
  return jsonResponse(buildError_(safeMessage, code, null, requestId));
}

function jsonResponse(payload) {
  const base = Object.assign({}, payload, {
    version: CONFIG.apiVersion,
    timestamp: new Date().toISOString(),
  });
  const output = ContentService
    .createTextOutput(JSON.stringify(base))
    .setMimeType(ContentService.MimeType.JSON);

  return output;
}

function buildError_(message, code, details, requestId) {
  const payload = {
    ok: false,
    error: message,
    error_code: code || "UNKNOWN_ERROR",
    updated_at: new Date().toISOString(),
  };

  if (requestId) payload.request_id = requestId;
  if (details) payload.details = details;

  return payload;
}

function buildSuccess_(data, requestId) {
  const payload = Object.assign({}, data, {
    ok: true,
    updated_at: new Date().toISOString(),
  });
  if (requestId) payload.request_id = requestId;
  return payload;
}

function getAction_(e) {
  if (e && e.parameter && e.parameter.action) return String(e.parameter.action).trim();
  return "";
}

function parseJson_(e) {
  if (!e || !e.postData || !e.postData.contents) {
    throw new Error("Missing JSON body.");
  }

  const contentType = String(e.postData.type || "").toLowerCase();
  if (contentType && !(contentType.includes("application/json") || contentType.includes("text/plain"))) {
    throw new Error(`Unsupported content type: ${e.postData.type}`);
  }

  try {
    return JSON.parse(e.postData.contents);
  } catch (err) {
    throw new Error("Invalid JSON body.");
  }
}
