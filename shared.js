(() => {
  "use strict";

  // Shared origins can also contain unrelated apps and the separate pilot.
  // Never enumerate, read, or clear the origin. Remove only known legacy data.
  const legacyKeys = [
    "orderportal_meta_v2",
    "orderportal_quantities_v2",
    "orderportal_orders_v1",
    "orderportal_orders_v2",
    "orderportal_delivery_state_v1",
    "orderportal_catalog_v3",
    "orderportal_categories_v2",
    "orderportal_products_v2",
  ];
  for (const key of legacyKeys) {
    try {
      window.localStorage.removeItem(key);
    } catch {
      const warning = document.getElementById("storageWarning");
      if (warning) warning.hidden = false;
    }
  }

  // The legacy static origin has no signed-in server session. An old client,
  // URL parameter or host override must never revive its anonymous transport.
  async function apiFetch() {
    throw new Error("Private pilot unavailable here. Open the private link for your role.");
  }

  function showBanner(message, type = "error") {
    const banner = document.getElementById("globalBanner");
    if (!banner) return;
    banner.className = `banner banner--${type}`;
    banner.textContent = message;
    banner.hidden = !message;
  }

  function hideBanner() {
    const banner = document.getElementById("globalBanner");
    if (banner) banner.hidden = true;
  }

  function showToast(message, type = "info") {
    const container = document.getElementById("toastContainer");
    if (!container) return;
    const toast = document.createElement("div");
    toast.className = `toast toast--${type}`;
    toast.textContent = message;
    container.appendChild(toast);
    requestAnimationFrame(() => toast.classList.add("toast--visible"));
    setTimeout(() => {
      toast.classList.remove("toast--visible");
      setTimeout(() => toast.remove(), 300);
    }, 3200);
  }

  function setRefreshState(button, isLoading, label) {
    if (!button) return;
    if (isLoading) {
      if (!button.dataset.label) {
        button.dataset.label = button.textContent;
      }
      button.textContent = label || "Refreshing…";
      button.disabled = true;
      button.setAttribute("aria-busy", "true");
      button.classList.add("btn--loading");
    } else {
      button.textContent = button.dataset.label || button.textContent;
      button.disabled = false;
      button.removeAttribute("aria-busy");
      button.classList.remove("btn--loading");
    }
  }

  function normalizeCategory(category) {
    const safe = category || {};
    return {
      category: String(safe.category || "").trim(),
      display_name: String(safe.display_name || safe.category || "").trim(),
      sort: Number(safe.sort || 9999),
    };
  }

  function normalizeProduct(product) {
    const safe = product || {};
    return {
      item_no: String(safe.item_no || "").trim(),
      sku: String(safe.sku || "").trim(),
      name: String(safe.name || "").trim(),
      category: String(safe.category || "").trim(),
      unit: String(safe.unit || "").trim(),
      pack_size: String(safe.pack_size || "").trim(),
      qb_list: String(safe.qb_list || "").trim(),
      sort: Number(safe.sort || 9999),
    };
  }

  function validateCategoriesResponse(data) {
    if (!data || typeof data !== "object") throw new Error("Missing categories response.");
    if (!Array.isArray(data.categories)) throw new Error("Categories payload missing array.");
    const categories = data.categories.map(normalizeCategory).filter((cat) => cat.category);
    return { categories, updatedAt: data.updated_at || "" };
  }

  function validateProductsResponse(data) {
    if (!data || typeof data !== "object") throw new Error("Missing products response.");
    if (!Array.isArray(data.products)) throw new Error("Products payload missing array.");
    const products = data.products.map(normalizeProduct).filter((prod) => prod.sku && prod.name && prod.category);
    return { products, updatedAt: data.updated_at || "" };
  }

  function validateOrdersResponse(data) {
    if (!data || typeof data !== "object") throw new Error("Missing orders response.");
    if (!Array.isArray(data.orders)) throw new Error("Orders payload missing array.");
    if (!Array.isArray(data.items)) throw new Error("Order items payload missing array.");
    return {
      orders: data.orders,
      items: data.items,
      updatedAt: data.updated_at || "",
    };
  }

  function normalizeMatchKey(value) {
    return String(value || "")
      .trim()
      .replace(/\s+/g, " ")
      .toLowerCase();
  }

  function addProductKey(map, key, product) {
    const normalized = normalizeMatchKey(key);
    if (!normalized) return;
    if (!map.has(normalized)) map.set(normalized, product);
  }

  function buildCatalogProductMap(catalog) {
    const map = new Map();
    if (!catalog || !Array.isArray(catalog.products)) return map;
    const nameSet = new Set();
    catalog.products.forEach((product) => {
      const nameKey = normalizeMatchKey(product?.name);
      if (nameKey) nameSet.add(nameKey);
    });
    catalog.products.forEach((product) => {
      if (!product) return;
      addProductKey(map, product.sku, product);
      addProductKey(map, product.item_no, product);
      addProductKey(map, product.name, product);
      const normalizedName = normalizeMatchKey(product.name);
      if (!normalizedName) return;
      if (normalizedName.startsWith("shott:")) {
        const stripped = normalizedName.replace(/^shott:\s*/i, "");
        if (stripped && !nameSet.has(stripped)) addProductKey(map, stripped, product);
      } else {
        const prefixed = `shott: ${normalizedName}`;
        if (!nameSet.has(prefixed)) addProductKey(map, prefixed, product);
      }
    });
    return map;
  }

  function findCatalogProduct(item, productMap) {
    if (!item || !productMap) return null;
    const skuKey = normalizeMatchKey(item.sku);
    if (skuKey && productMap.has(skuKey)) return productMap.get(skuKey);
    const itemNoKey = normalizeMatchKey(item.item_no);
    if (itemNoKey && productMap.has(itemNoKey)) return productMap.get(itemNoKey);
    const nameKey = normalizeMatchKey(item.name);
    if (nameKey && productMap.has(nameKey)) return productMap.get(nameKey);
    return null;
  }

  // In-memory compatibility for the legacy rendering helpers.
  let catalogCache = null;
  let orderCache = null;
  function saveCatalog(catalog) { catalogCache = catalog; }
  function loadCatalog() { return catalogCache; }
  function saveOrders(orders) { orderCache = orders; }
  function loadOrders() { return orderCache; }

  async function refreshCategoriesAndProducts(options = {}) {
    const { force = false } = options;
    const cached = loadCatalog();
    if (cached && !force) {
      return { ...cached, source: "cache" };
    }

    const [categoriesResponse, productsResponse] = await Promise.all([
      apiFetch("categories", { cacheBust: true }),
      apiFetch("products", { cacheBust: true }),
    ]);

    const categoriesData = validateCategoriesResponse(categoriesResponse);
    const productsData = validateProductsResponse(productsResponse);

    const updatedAt = productsData.updatedAt || categoriesData.updatedAt || new Date().toISOString();
    const payload = {
      categories: categoriesData.categories,
      products: productsData.products,
      updatedAt,
    };
    saveCatalog(payload);
    return { ...payload, cachedAt: new Date().toISOString(), source: "network" };
  }

  async function refreshOrders(options = {}) {
    const { force = false } = options;
    const cached = loadOrders();
    if (cached && !force) {
      return { ...cached, source: "cache" };
    }

    const response = await apiFetch("listOrders", { cacheBust: true });
    const ordersData = validateOrdersResponse(response);
    saveOrders(ordersData);
    return { ...ordersData, cachedAt: new Date().toISOString(), source: "network" };
  }

  async function updateOrderStatus(orderId, status) {
    const safeOrderId = String(orderId || "").trim();
    const safeStatus = String(status || "").trim();
    if (!safeOrderId) throw new Error("Missing order id for status update.");
    if (!safeStatus) throw new Error("Missing status for status update.");
    return apiFetch("updateOrderStatus", {
      method: "POST",
      cacheBust: false,
      body: {
        order_id: safeOrderId,
        status: safeStatus,
      },
    });
  }

  async function updateOrderItemStatus({ orderId, productIndex, productName, status }) {
    const safeOrderId = String(orderId || "").trim();
    const safeStatus = String(status || "").trim();
    const safeProductName = String(productName || "").trim();
    const safeProductIndex = Number(productIndex || 0);
    if (!safeOrderId) throw new Error("Missing order id for item status update.");
    if (!safeStatus) throw new Error("Missing status for item status update.");
    return apiFetch("updateOrderItemStatus", {
      method: "POST",
      cacheBust: false,
      body: {
        order_id: safeOrderId,
        product_index: Number.isFinite(safeProductIndex) && safeProductIndex > 0 ? safeProductIndex : "",
        product_name: safeProductName,
        status: safeStatus,
      },
    });
  }

  function enrichItemsWithCatalog(items, catalog) {
    if (!Array.isArray(items) || !catalog || !Array.isArray(catalog.products)) return items || [];
    const productMap = buildCatalogProductMap(catalog);
    return items.map((item) => {
      const match = findCatalogProduct(item, productMap);
      return {
        ...item,
        sku: item.sku || match?.sku || "",
        item_no: item.item_no || match?.item_no || "",
        name: item.name || match?.name || "",
        category: match?.category || "",
        unit: item.unit || match?.unit || "",
        pack_size: item.pack_size || match?.pack_size || "",
        qb_list: item.qb_list || match?.qb_list || "",
      };
    });
  }

  function bindRefreshButtons(handlers) {
    document.addEventListener("click", (event) => {
      const button = event.target.closest("[data-refresh]");
      if (!button) return;
      const type = button.getAttribute("data-refresh");
      const handler = handlers?.[type];
      if (typeof handler === "function") handler(button);
    });
  }

  function watchNetworkStatus(onChange) {
    const handler = () => onChange?.(navigator.onLine);
    window.addEventListener("online", handler);
    window.addEventListener("offline", handler);
    handler();
  }

  function testValidateCategoriesResponse() {
    const good = validateCategoriesResponse({ categories: [{ category: "Test", display_name: "Test", sort: 1 }] });
    let bad = false;
    try {
      validateCategoriesResponse({ categories: "oops" });
    } catch (err) {
      bad = true;
    }
    return { good: !!good.categories.length, bad };
  }

  function testValidateProductsResponse() {
    const good = validateProductsResponse({ products: [{ sku: "SKU1", name: "Test", category: "Cat" }] });
    let bad = false;
    try {
      validateProductsResponse({ products: {} });
    } catch (err) {
      bad = true;
    }
    return { good: !!good.products.length, bad };
  }

  function testValidateOrdersResponse() {
    const good = validateOrdersResponse({ orders: [], items: [] });
    let bad = false;
    try {
      validateOrdersResponse({ orders: [] });
    } catch (err) {
      bad = true;
    }
    return { good: Array.isArray(good.orders), bad };
  }

  window.AppClient = Object.freeze({
    available: false,
    apiFetch,
    refreshCategoriesAndProducts,
    refreshOrders,
    updateOrderStatus,
    updateOrderItemStatus,
    loadCatalog,
    saveCatalog,
    loadOrders,
    saveOrders,
    enrichItemsWithCatalog,
    buildCatalogProductMap,
    findCatalogProduct,
    validateCategoriesResponse,
    validateProductsResponse,
    validateOrdersResponse,
    setRefreshState,
    showBanner,
    hideBanner,
    showToast,
    bindRefreshButtons,
    watchNetworkStatus,
    testValidateCategoriesResponse,
    testValidateProductsResponse,
    testValidateOrdersResponse,
  });
})();
