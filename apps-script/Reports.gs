function listOrders_(requestId) {
  const getTime = (value) => {
    if (value instanceof Date) return value.getTime();
    const parsed = Date.parse(value);
    return Number.isNaN(parsed) ? 0 : parsed;
  };

  const orderRows = getSheetRows_(CONFIG.sheets.orders)
    .filter(row => row.order_id && isPilotShop_(row.store))
    .sort((a, b) => {
      const storeCompare = String(a.store || "").localeCompare(String(b.store || ""));
      if (storeCompare !== 0) return storeCompare;
      const bTime = getTime(getFirstValue_(b, ["created_at", "timestamp", "created", "submitted_at", "submitted", "order_date", "date"]));
      const aTime = getTime(getFirstValue_(a, ["created_at", "timestamp", "created", "submitted_at", "submitted", "order_date", "date"]));
      return bTime - aTime;
    });

  let itemRows = [];
  try {
    itemRows = getSheetRows_(CONFIG.sheets.orderItems);
  } catch (err) {
    itemRows = [];
  }

  const itemsByOrder = new Map();
  itemRows
    .filter(row => row.order_id && (row.sku || row.item_name))
    .forEach(row => {
      const orderId = String(row.order_id || "").trim();
      if (!orderId) return;
      const item = {
        order_id: orderId,
        item_no: String(row.item_no || "").trim(),
        sku: String(row.sku || "").trim(),
        name: String(getFirstValue_(row, ["item_name", "product_name", "description"]) || row.sku || "").trim(),
        category: String(row.category || "").trim(),
        unit: String(row.unit || "").trim(),
        pack_size: String(row.pack_size || "").trim(),
        qty: row.qty || "",
        qb_list: String(row.qb_list || "").trim(),
      };
      if (!itemsByOrder.has(orderId)) itemsByOrder.set(orderId, []);
      itemsByOrder.get(orderId).push(item);
    });

  const orderItemsByOrder = new Map();
  const items = [];
  orderRows.forEach((row) => {
    const orderId = String(row.order_id || "").trim();
    if (!orderId) return;
    const rowItems = extractOrderItems_(row);
    const existingItems = itemsByOrder.get(orderId) || [];
    const mergedItems = existingItems.length
      ? mergeOrderItemsWithRow_(existingItems, rowItems)
      : rowItems.map(item => ({ ...item, order_id: orderId }));
    mergedItems.forEach(item => {
      if (!item.order_id) item.order_id = orderId;
    });
    orderItemsByOrder.set(orderId, mergedItems);
    items.push(...mergedItems);
  });

  const orders = orderRows.map(row => {
    const orderId = String(row.order_id || "").trim();
    const createdAt = String(getFirstValue_(row, [
      "created_at",
      "timestamp",
      "created",
      "submitted_at",
      "submitted",
      "order_date",
      "date",
    ]) || "").trim();
    const requestedDate = String(getFirstValue_(row, [
      "requested_date",
      "request_date",
      "requested",
      "delivery_date",
      "needed_by",
    ]) || parseItemsJson_(row.items_json)[0]?.requested_date || "").trim();

    const orderItems = orderItemsByOrder.get(orderId) || [];
    const itemCount = row.item_count || orderItems.length || "";
    const totalQty = row.total_qty || orderItems.reduce((sum, item) => {
      const qty = Number(item.qty || 0);
      return sum + (Number.isFinite(qty) ? qty : 0);
    }, 0) || "";

    return {
      order_id: orderId,
      created_at: createdAt,
      store: String(row.store || "").trim(),
      placed_by: String(row.placed_by || "").trim(),
      email: String(row.email || "").trim(),
      requested_date: requestedDate,
      notes: String(row.notes || "").trim(),
      item_count: itemCount,
      total_qty: totalQty,
      status: String(row.status || "").trim(),
    };
  });

  items.sort((a, b) => {
    const orderCompare = String(a.order_id || "").localeCompare(String(b.order_id || ""));
    if (orderCompare !== 0) return orderCompare;
    return String(a.name || a.sku || "").localeCompare(String(b.name || b.sku || ""));
  });

  return jsonResponse(buildSuccess_({
    action: "listOrders",
    request_id: requestId,
    orders,
    items,
  }, requestId));
}

function extractOrderItems_(row) {
  const items = [];
  const snapshots = parseItemsJson_(row.items_json);
  const productKeys = Object.keys(row || {})
    .filter(key => key.startsWith("product_"))
    .map(key => {
      const match = key.match(/^product_(\d+)$/);
      return match ? Number(match[1]) : null;
    })
    .filter(num => Number.isFinite(num))
    .sort((a, b) => a - b);

  productKeys.forEach((num) => {
    const name = String(row[`product_${num}`] || "").trim();
    const qty = row[`qty_${num}`];
    const status = String(row[`product_${num}_status`] || "").trim();
    if (!name && (qty === "" || qty === null || typeof qty === "undefined")) {
      return;
    }
    const source = snapshots[num - 1];
    const metadata = {};
    if (source && source.name === name) {
      ["sku", "item_no", "category", "unit", "pack_size", "qb_list"].forEach(key => {
        if (source[key]) metadata[key] = String(source[key]);
      });
    }
    items.push({ ...metadata, name, qty, status, product_index: num });
  });

  return items;
}

function parseItemsJson_(raw) {
  if (!raw) return [];
  if (Array.isArray(raw)) return raw;
  if (typeof raw === "string") {
    try {
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed : [];
    } catch (err) {
      return [];
    }
  }
  return [];
}

function normalizeItemKey_(value) {
  return String(value || "").trim().toLowerCase();
}

function mergeOrderItemsWithRow_(items, rowItems) {
  const pool = new Map();
  (rowItems || []).forEach((item) => {
    const key = normalizeItemKey_(item.name || item.sku);
    if (!key) return;
    if (!pool.has(key)) pool.set(key, []);
    pool.get(key).push(item);
  });

  const merged = (items || []).map((item) => {
    const key = normalizeItemKey_(item.name || item.sku);
    const candidates = pool.get(key);
    const rowItem = candidates && candidates.length ? candidates.shift() : null;
    return {
      ...item,
      sku: rowItem?.sku || item.sku || "",
      item_no: rowItem?.item_no || item.item_no || "",
      category: rowItem?.category || item.category || "",
      unit: rowItem?.unit || item.unit || "",
      pack_size: rowItem?.pack_size || item.pack_size || "",
      qty: item.qty || rowItem?.qty || "",
      status: rowItem?.status || item.status || "",
      product_index: rowItem?.product_index || item.product_index || "",
    };
  });

  pool.forEach((list) => {
    list.forEach((item) => merged.push(item));
  });

  return merged;
}
