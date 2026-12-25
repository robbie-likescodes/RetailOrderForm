function normalizeMatchKey_(value) {
  return String(value || "")
    .replace(/\u00A0/g, " ")
    .trim()
    .replace(/\s+/g, " ")
    .replace(/\s*:\s*/g, ":")
    .toLowerCase();
}

function formatIifDate_(value) {
  const date = value instanceof Date ? value : new Date(value);
  if (!(date instanceof Date) || Number.isNaN(date.getTime())) {
    return Utilities.formatDate(new Date(), Session.getScriptTimeZone(), "MM/dd/yyyy");
  }
  return Utilities.formatDate(date, Session.getScriptTimeZone(), "MM/dd/yyyy");
}

function escapeIifField_(value) {
  return String(value == null ? "" : value)
    .replace(/[\t\r\n]+/g, " ")
    .trim();
}

function normalizeQbItemName_(qbListValue, fallbackName) {
  const raw = String(qbListValue || "").trim();
  if (!raw) return String(fallbackName || "").trim();
  const parts = raw.split(":");
  if (parts.length < 2) return raw;
  const prefix = parts.shift().trim();
  const rest = parts.join(":").trim();
  if (!prefix || !rest) return raw;
  const restLower = rest.toLowerCase();
  const prefixLower = prefix.toLowerCase();
  if (restLower.startsWith(`${prefixLower} `)) {
    return `${prefix}: ${rest.slice(prefix.length).trim()}`;
  }
  return raw;
}

function buildIifDocNum_(orderRow, fallbackId) {
  const candidates = [
    getFirstValue_(orderRow, [
      "order_number",
      "order_num",
      "ordernumber",
      "order_no",
      "orderno",
      "order_id",
      "orderid",
      "id",
    ]),
    fallbackId,
  ];
  for (var i = 0; i < candidates.length; i += 1) {
    var candidate = String(candidates[i] || "").trim();
    if (!candidate) continue;
    if (!isUuid_(candidate)) return candidate;
  }
  const createdAt = getFirstValue_(orderRow, [
    "created_at",
    "timestamp",
    "created",
    "submitted_at",
    "submitted",
    "order_date",
    "date",
  ]);
  const fallbackDate = createdAt instanceof Date ? createdAt : new Date(createdAt || Date.now());
  return `SO-${Utilities.formatDate(fallbackDate, Session.getScriptTimeZone(), "yyyyMMddHHmmss")}`;
}

/**
 * Builds a QuickBooks IIF Sales Order export for a single order.
 *
 * Example IIF block:
 * !TRNS\tTRNSTYPE\tDATE\tACCNT\tNAME\tDOCNUM\tMEMO
 * !SPL\tTRNSTYPE\tDATE\tACCNT\tNAME\tQNTY\tITEM\tMEMO
 * !ENDTRNS
 * TRNS\tSALESORD\t01/15/2024\tSales Orders\tExample Store\tSO-1001\tImported from Retail Order Portal
 * SPL\tSALESORD\t01/15/2024\tSales Orders\tExample Store\t2\tSHOTT: Banana\tBanana
 * ENDTRNS
 *
 * Order headers used:
 * - order_id (Orders sheet)
 * - created_at / timestamp / submitted_at / order_date / date (Orders sheet)
 * - store (Orders sheet)
 * - Product N / Qty N (Orders sheet columns)
 *
 * Product mapping headers used:
 * - Item Name (Products sheet -> item_name)
 * - QB List (Products sheet -> qb_list)
 */
function buildOrderIifExport_(orderId) {
  const orders = getSheetRows_(CONFIG.sheets.orders);
  const products = getSheetRows_(CONFIG.sheets.products);
  const orderRow = orders.find(row => isPilotShop_(row.store) && String(row.order_id || "").trim() === String(orderId || "").trim());
  if (!orderRow) {
    return { error: "Order not found.", details: { order_id: orderId } };
  }

  const items = extractOrderItems_(orderRow)
    .map(item => ({
      name: String(item.name || "").trim(),
      qty: Number(item.qty || 0),
    }))
    .filter(item => item.name && Number.isFinite(item.qty) && item.qty > 0);

  if (!items.length) {
    return { error: "No line items with quantity greater than zero were found for this order." };
  }

  const productMap = new Map();
  products.forEach((product) => {
    const primaryName = String(product.item_name || "").trim();
    const fallbackName = String(product.name || "").trim();
    const qbListValue = String(product.qb_list || "").trim();
    const candidates = [primaryName, fallbackName].filter(Boolean);
    candidates.forEach((name) => {
      const normalized = normalizeMatchKey_(name);
      if (!normalized) return;
      if (!productMap.has(normalized)) {
        productMap.set(normalized, product);
        return;
      }
      const existing = productMap.get(normalized);
      const existingQbList = String(existing?.qb_list || "").trim();
      if (!existingQbList && qbListValue) {
        productMap.set(normalized, product);
      }
    });
  });

  const missingItems = [];
  const mappedItems = items.map((item) => {
    const normalized = normalizeMatchKey_(item.name);
    const product = productMap.get(normalized);
    const qbList = String(product?.qb_list || "").trim();
    if (!qbList) missingItems.push(item.name);
    return {
      name: item.name,
      qty: item.qty,
      qb_list: qbList,
    };
  });

  const orderDate = formatIifDate_(getFirstValue_(orderRow, [
    "created_at",
    "timestamp",
    "created",
    "submitted_at",
    "submitted",
    "order_date",
    "date",
  ]));
  const customerName = String(orderRow.store || "Unknown Store").trim();
  const memo = "Imported from Retail Order Portal";
  const accountName = "Sales Orders";
  const docNum = buildIifDocNum_(orderRow, orderId);

  const lines = [
    "!TRNS\tTRNSTYPE\tDATE\tACCNT\tNAME\tDOCNUM\tMEMO",
    "!SPL\tTRNSTYPE\tDATE\tACCNT\tNAME\tQNTY\tITEM\tMEMO",
    "!ENDTRNS",
  ];
  lines.push([
    "TRNS",
    "SALESORD",
    orderDate,
    accountName,
    customerName,
    docNum,
    memo,
  ].map(escapeIifField_).join("\t"));

  mappedItems.forEach((item) => {
    const itemName = normalizeQbItemName_(item.qb_list, item.name);
    lines.push([
      "SPL",
      "SALESORD",
      orderDate,
      accountName,
      customerName,
      String(item.qty || ""),
      itemName,
      item.name,
    ].map(escapeIifField_).join("\t"));
  });

  lines.push("ENDTRNS");

  return {
    iif_text: `${lines.join("\n")}\n`,
    missing_items: missingItems,
    items: mappedItems,
  };
}

function exportOrderIif_(e, requestId) {
  const orderId = String((e && e.parameter && e.parameter.order_id) || "").trim();
  if (!orderId) {
    return jsonResponse(buildError_("Missing order_id.", "MISSING_ORDER_ID", null, requestId));
  }

  const exportPayload = buildOrderIifExport_(orderId);
  if (exportPayload.error) {
    return jsonResponse(buildError_(exportPayload.error, "EXPORT_FAILED", exportPayload.details, requestId));
  }
  return jsonResponse(buildSuccess_({
    action: "exportOrderIif",
    request_id: requestId,
    order_id: orderId,
    ...exportPayload,
  }, requestId));
}
