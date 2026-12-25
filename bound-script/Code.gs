// The original container only. Unfilled repository templates deny access.
const CONFIG = {
  spreadsheetId: "__RETAIL_SPREADSHEET_ID__",
  ownerEmail: "__RETAIL_OWNER_EMAIL__",
  store: "Lake Otis",
  apiVersion: "2.0-private",
  sheets: {
    categories: "Categories",
    products: "Products",
    orders: "Orders",
    orderItems: "OrderItems",
  },
};

// OrderItems can be linked by ID alone, so count duplicates across all stores.
function pilotOrders_() {
  const all = getSheetRows_(CONFIG.sheets.orders);
  const id = row => String(row.order_id || "").trim();
  const counts = new Map();
  for (const row of all) counts.set(id(row), (counts.get(id(row)) || 0) + 1);
  return all.filter(row => id(row) && counts.get(id(row)) === 1 && boundShopMatches_(row.store));
}

function doGet(e) {
  const requestId = Utilities.getUuid();
  try {
    if (!isOwner_()) return denied_(requestId);
    const action = getAction_(e).toLowerCase();

    if (action === "categories") {
      const rows = getSheetRows_(CONFIG.sheets.categories)
        .filter(row => getFirstValue_(row, ["category", "category_name", "department", "dept"]) && isRowActive_(row))
        .map(row => ({
          category: String(getFirstValue_(row, ["category", "category_name", "department", "dept"]) || "").trim(),
          display_name: String(getFirstValue_(row, ["display_name", "display", "name", "category", "category_name"]) || "").trim(),
          sort: Number(getFirstValue_(row, ["sort", "order", "display_order"]) || 9999),
        }))
        .sort((a, b) => a.sort - b.sort);

      return jsonResponse(buildSuccess_({ action, request_id: requestId, categories: rows }, requestId));
    }

    if (action === "products") {
      const rows = getSheetRows_(CONFIG.sheets.products)
        .filter(row => {
          const sku = getFirstValue_(row, ["sku", "product_sku", "item_sku", "id", "product_id"]);
          const name = getFirstValue_(row, ["item_name", "product_name", "description"]);
          const category = getFirstValue_(row, ["category", "category_name", "department", "dept"]);
          return sku && name && category && isRowActive_(row);
        })
        .map(row => ({
          item_no: String(getFirstValue_(row, ["item_no", "item_number", "item"]) || "").trim(),
          sku: String(getFirstValue_(row, ["sku", "product_sku", "item_sku", "id", "product_id"]) || "").trim(),
          name: String(getFirstValue_(row, ["item_name", "product_name", "description"]) || "").trim(),
          category: String(getFirstValue_(row, ["category", "category_name", "department", "dept"]) || "").trim(),
          unit: String(getFirstValue_(row, ["unit", "uom"]) || "").trim(),
          pack_size: String(getFirstValue_(row, ["pack_size", "pack", "case_size", "case_pack"]) || "").trim(),
          qb_list: String(getFirstValue_(row, ["qb_list", "quickbooks_list", "quickbooks_item", "qb_item"]) || "").trim(),
          sort: Number(getFirstValue_(row, ["sort", "order", "display_order"]) || 9999),
        }))
        .sort((a, b) => a.sort - b.sort);

      return jsonResponse(buildSuccess_({ action, request_id: requestId, products: rows }, requestId));
    }

    if (action === "order_history" || action === "listorders") {
      const getTime = (value) => {
        if (value instanceof Date) return value.getTime();
        const parsed = Date.parse(value);
        return Number.isNaN(parsed) ? 0 : parsed;
      };

      const orderRows = pilotOrders_()
        .sort((a, b) => {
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

      const visibleIds = new Set(orderRows.map(row => String(row.order_id).trim()));
      const itemsByOrder = new Map();
      itemRows
        .filter(row => row.order_id && (row.sku || row.item_name))
        .forEach(row => {
          const orderId = String(row.order_id || "").trim();
          if (!visibleIds.has(orderId) || (row.store && !boundShopMatches_(row.store))) return;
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
        ]) || "").trim();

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

      return jsonResponse(buildSuccess_({ action: "listOrders", request_id: requestId, orders, items }, requestId));
    }

    if (action === "exportorderiif") {
      const orderId = String((e && e.parameter && e.parameter.order_id) || "").trim();
      if (!/^[A-Za-z0-9][A-Za-z0-9_-]{0,79}$/.test(orderId)) {
        return jsonResponse(buildError_("Invalid order ID.", "INVALID_ORDER_ID", null, requestId));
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

    if (action === "health") {
      const categories = getSheetRows_(CONFIG.sheets.categories);
      const products = getSheetRows_(CONFIG.sheets.products);
      return jsonResponse(buildSuccess_({
        action,
        request_id: requestId,
        counts: { categories: categories.length, products: products.length },
      }, requestId));
    }

    return jsonResponse(buildError_("Unsupported action.", "UNKNOWN_ACTION", null, requestId));
  } catch (_) {
    return jsonResponse(buildError_("Could not read the workbook.", "READ_FAILED", null, requestId));
  }
}

// Editor-only readiness check. Does not run through the web router, change
// sharing, or write test data. Sharing and deployments also need UI review.
function checkRetailSecurity() {
  if (!isOwner_()) throw new Error("Access denied.");
  const book = SpreadsheetApp.getActiveSpreadsheet();
  if (!book || book.getId() !== CONFIG.spreadsheetId) throw new Error("Wrong workbook.");
  const owner = book.getOwner();
  if (!owner || owner.getEmail().trim().toLowerCase() !== CONFIG.ownerEmail.toLowerCase()) {
    throw new Error("Review the spreadsheet owner.");
  }
  const others = book.getEditors().filter(user =>
    user.getEmail().trim().toLowerCase() !== CONFIG.ownerEmail.toLowerCase());
  const checks = [
    "Owner and workbook confirmed.",
    "Other listed editors: " + others.length + ".",
    "Listed viewers and commenters: " + book.getViewers().length + ".",
    writableOrdersSheet_() ? "Orders headers match." : "Orders headers need review. Writes blocked.",
    "Check link sharing, publishing and deployments separately."
  ];
  console.log(checks.join(" "));
  return checks;
}
