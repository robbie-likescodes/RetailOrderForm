// Private helpers only. The caller checks the signed-in account and holds the
// script lock across the entire read, validation and commit.
function adminCatalog_(props, baseProducts, action, payload = {}, now = new Date()) {
  const reasons = ['Seasonal', 'No longer available', 'Temporarily out of stock'];
  const fields = ['name', 'category', 'unit', 'pack', 'brand'];
  const allowed = new Map([
    ['read', []],
    ['add', ['requestId', ...fields]],
    ['edit', ['requestId', 'id', 'version', ...fields]],
    ['availability', ['requestId', 'id', 'version', 'active', 'reason']]
  ]);
  pilotRequire_(allowed.has(action) && payload && typeof payload === 'object' &&
    !Array.isArray(payload) && Object.keys(payload).every(key => allowed.get(action).includes(key) &&
      (typeof payload[key] === 'boolean' || (typeof payload[key] === 'string' && payload[key].length <= 100))),
    'Check the product details.', 400);

  // Reuse the verified, two-slot order store with separate keys. At most
  // 2 × 40 KB for catalog changes leaves the order store its 2 × 192 KB.
  const storage = pilotStorage_({
    getProperty:key => props.getProperty(key),
    getProperties:() => props.getProperties(),
    setProperties(chunks) {
      pilotRequire_(Object.keys(chunks).length <= 5, 'Catalog storage is full. Existing products are safe.', 507);
      props.setProperties(chunks, false);
    },
    setProperty(key, value) {
      props.setProperty(key, value);
      pilotRequire_(props.getProperty(key) === value, 'Save unconfirmed. Please retry.', 503);
    }
  }, 'lake.shared.catalog.v1.');
  const state = storage.load();
  const categories = [...new Set(baseProducts.map(p => p.category))];
  const products = new Map();
  const assignments = new Map();
  for (const {id, name, category, unit, pack, brand, variant, shops} of baseProducts) {
    products.set(id, {id, name, category, unit, pack, brand, variant, active:true, reason:'', version:'base'});
    if (Array.isArray(shops)) assignments.set(id, shops);
  }
  for (const p of state.overlay || []) products.set(p.id, p);
  const zone = 'America/Anchorage';
  const today = typeof Intl !== 'undefined' && Intl.DateTimeFormat ?
    new Intl.DateTimeFormat('sv-SE', {timeZone:zone, year:'numeric',month:'2-digit',day:'2-digit'}).format(now) :
    Utilities.formatDate(now, zone, 'yyyy-MM-dd');
  function snapshot(changedId) {
    const list = Array.from(products.values(), product => {
      const {newSince, ...row} = product;
      // Store assignments come from the source catalog, even after a name
      // change or seasonal pause has been saved in the separate overlay.
      if (assignments.has(row.id)) row.shops = assignments.get(row.id);
      // Compare calendar dates, including daylight-saving weekends.
      const age = (Date.parse(today) - Date.parse(newSince)) / 86400000;
      if (row.active && age >= 0 && age < 7) row.newSince = newSince;
      return row;
    });
    return {products:list, categories, ...(changedId ? {changedId} : {})};
  }
  if (action === 'read') return snapshot();

  const request = payload.requestId;
  pilotRequire_(typeof request === 'string' && /^[a-zA-Z0-9_-]{8,100}$/.test(request),
    'Missing save identifier.', 400);
  const signature = pilotSignature_([action, payload]);
  const previous = state.receipts.find(r => r.request === request);
  if (previous) {
    pilotRequire_(previous.signature === signature, 'This save identifier was already used. Refresh and try again.');
    return snapshot(previous.id);
  }
  const adding = action === 'add';
  const id = adding ? 'item-' + Utilities.getUuid() : payload.id;
  const current = products.get(id);
  pilotRequire_(adding ? !current : current && current.version === payload.version,
    'This product changed. Refresh and review the latest details.');
  const product = {...current, id, version:'v' + (state.receipts.length + 1)};
  if (action === 'availability') {
    const {active, reason} = payload;
    pilotRequire_(typeof active === 'boolean' && (active ? (!('reason' in payload) || reason === '') :
      reasons.includes(reason)), 'Choose a valid availability and reason.', 400);
    pilotRequire_(current.active !== active || (!active && current.reason !== reason), 'Availability is already up to date.');
    product.active = active;
    product.reason = active ? '' : reason;
    if (active) product.newSince = today;
    else delete product.newSince;
  } else {
    const text = (key, limit, optional = false) => {
      const value = optional && !(key in payload) ? '' : payload[key];
      pilotRequire_(typeof value === 'string' && !/[\p{Cc}\p{Cf}<>]/u.test(value), 'Check the ' + key + '.', 400);
      const clean = value.trim().replace(/\s+/g,' ');
      pilotRequire_((optional && !clean) || (clean.length <= limit && !/^[=+@-]/.test(clean) &&
        /[\p{L}\p{N}]/u.test(clean)), 'Use a valid ' + key + ' up to ' + limit + ' characters.', 400);
      return clean;
    };
    pilotRequire_(categories.includes(payload.category), 'Choose an existing category.', 400);
    const name = text('name', 100);
    const variant = name === current?.name ? current.variant : name.replace(/^.*?(?::\s+| - )/, '');
    Object.assign(product, {name, variant, category:payload.category, unit:text('unit',40),
      pack:text('pack',60,true), brand:text('brand',60,true)});
    if (adding) Object.assign(product, {active:true, reason:'', newSince:today});
    // The seed catalog uses both "Brand: Flavor" and separate brand fields.
    const normalize = s => s.normalize('NFKD').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
    function key(p) {
      const label = normalize(p.name), brand = normalize(p.brand);
      return [p.category, label.startsWith(brand) ? label : brand + label, normalize(p.pack)].join('|');
    }
    const candidate = key(product);
    for (const other of products.values()) {
      if (other.id !== id && key(other) === candidate) {
        const error = new Error('This product already exists. Open the matching item.');
        error.status = 409;
        error.matchId = other.id;
        throw error;
      }
    }
  }
  products.set(id, product);
  state.overlay = [...products.values()].filter(p => p.version !== 'base');
  state.receipts.push({request, signature, id});
  storage.save(state);
  return snapshot(id);
}
