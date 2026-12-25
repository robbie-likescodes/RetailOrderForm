function activeCategories_() {
  return getSheetRows_(CONFIG.sheets.categories)
    .filter(row => getFirstValue_(row, ["category", "category_name", "department", "dept"]) && isRowActive_(row))
    .map(row => ({
      category: String(getFirstValue_(row, ["category", "category_name", "department", "dept"]) || "").trim(),
      display_name: String(getFirstValue_(row, ["display_name", "display", "name", "category", "category_name"]) || "").trim(),
      sort: Number(getFirstValue_(row, ["sort", "order", "display_order"]) || 9999),
    }))
    .sort((a, b) => a.sort - b.sort);
}

function listCategories_(action, requestId) {
  return jsonResponse(buildSuccess_({
    action,
    categories: activeCategories_(),
  }, requestId));
}

function activeProducts_() {
  const categories = new Set(activeCategories_().map(row => row.category));
  return getSheetRows_(CONFIG.sheets.products)
    .filter(row => {
      const sku = getFirstValue_(row, ["sku", "product_sku", "item_sku", "id", "product_id"]);
      const name = getFirstValue_(row, ["item_name", "product_name", "description"]);
      const category = getFirstValue_(row, ["category", "category_name", "department", "dept"]);
      return sku && name && categories.has(String(category || "").trim()) && isRowActive_(row);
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
}

function listProducts_(action, requestId) {
  return jsonResponse(buildSuccess_({
    action,
    products: activeProducts_(),
  }, requestId));
}

// Legacy form entries can lack an item number. Accept only a unique catalog match.
function unavailableItems_(items) {
  const products = activeProducts_();
  const seen = new Set();
  const rejected = [];
  items.forEach((line, index) => {
    const matches = products.filter(p =>
      p.name === line.name && (!line.item_no || p.item_no === line.item_no) &&
      (!line.sku || p.sku === line.sku) && (!line.category || p.category === line.category) &&
      (!line.unit || p.unit === line.unit) && (!line.pack_size || p.pack_size === line.pack_size)
    );
    const id = matches.length === 1 && (matches[0].item_no || matches[0].sku);
    if (!id || seen.has(id)) rejected.push(index);
    seen.add(id);
  });
  return rejected;
}
