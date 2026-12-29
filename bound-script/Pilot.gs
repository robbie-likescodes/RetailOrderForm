// Rehearsal only. Active Google identity must match the owner of this original
// workbook on every call. No doGet/doPost routes, shared data or live writes.
function pilotRequire_(condition, message, status = 409) {
  if (!condition) {
    const error = new Error(message);
    error.status = status;
    throw error;
  }
}

function pilotBook_() {
  pilotRequire_(isOwner_(), 'Owner sign-in required.', 403);
  const book = SpreadsheetApp.getActiveSpreadsheet();
  pilotRequire_(book && book.getId() === CONFIG.spreadsheetId && CONFIG.store === 'Lake Otis',
    'Open the original workbook.', 403);
  const owner = book.getOwner();
  pilotRequire_(owner && owner.getEmail().toLowerCase() === CONFIG.ownerEmail.toLowerCase(),
    'Confirm the workbook owner.', 403);
  return book;
}

function pilotCatalog_(book) {
  function rows(name, headings) {
    const sheet = book.getSheetByName(name);
    pilotRequire_(sheet && sheet.getLastRow() > 1, 'Catalog unavailable.');
    const values = sheet.getRange(1, 1, sheet.getLastRow(), headings.length).getDisplayValues();
    const header = values.shift();
    pilotRequire_(headings.every((h, i) => header[i] === h), 'Review the catalog headers.');
    return values;
  }
  const categories = new Map();
  for (const [name, sort, active] of rows(CONFIG.sheets.categories, ['category','sort','active'])) {
    if (active !== 'TRUE' || !name) continue;
    pilotRequire_(!categories.has(name), 'Duplicate category. Review the catalog.');
    categories.set(name, Number(sort) || 9999);
  }
  const products = [], ids = new Set(), labels = new Set();
  const headers = ['item_no','sku','Item Name','category','unit','pack_size','active','sort'];
  for (const [id, sku, name, category, unit, pack, active, sort] of rows(CONFIG.sheets.products, headers)) {
    if (active !== 'TRUE' || !categories.has(category)) continue;
    const key = sku.trim().toLowerCase();
    pilotRequire_(/^[1-9]\d*$/.test(id) && key && name.trim() && !ids.has(id) && !labels.has(key),
      'Review missing or duplicate active products.');
    ids.add(id);
    labels.add(key);
    const parts = name.split(/:\s+| - /);
    const brand = parts.length > 1 ? parts.shift() : (category === 'Lotus' ? 'Lotus' : '');
    const size = name.match(/^(\d+)# /);
    const displayUnit = unit && unit !== '1' ? unit :
      (category === 'Coffee' && size ? size[1] + ' lb bag' : 'unit');
    products.push({id, name, category, unit: displayUnit, pack, brand, variant: parts.join(' '),
      sort: Number(sort) || 9999});
  }
  pilotRequire_(products.length, 'Review active products and categories.');
  products.sort((a,b) => categories.get(a.category) - categories.get(b.category) ||
    a.sort - b.sort || Number(a.id) - Number(b.id));
  // Shared active list only for the owner rehearsal. This is not a staff allowlist.
  return {products, staff: ['Test Barista', 'Shift Lead'], categories: categories.size};
}

// Compressed, owner-scoped rehearsal snapshots. Write to the inactive slot,
// verify it, then publish a single pointer containing its length. Keep the
// previous slot intact until the next save. Reject growth before hitting limits.
function pilotStorage_(props, prefix, shop = 'Lake Otis') {
  const head = prefix + 'head';
  function readSlot(slot, count) {
    pilotRequire_(['a','b'].includes(slot) && Number.isInteger(count) && count > 0 && count <= 24,
      'Unable to read saved data. Contact the office.', 503);
    const all = props.getProperties();
    let encoded = '';
    for (let i = 0; i < count; i++) {
      const part = all[prefix + slot + i];
      pilotRequire_(part, 'Saved data is incomplete. Contact the office.', 503);
      encoded += part;
    }
    return encoded;
  }
  return {
    shop,
    load() {
      const raw = props.getProperty(head);
      if (raw === null) return {orders: [], receipts: []};
      const pointer = JSON.parse(raw);
      const encoded = readSlot(pointer.slot, pointer.count);
      const zipped = Utilities.newBlob(Utilities.base64Decode(encoded), 'application/gzip');
      const state = JSON.parse(Utilities.ungzip(zipped).getDataAsString('UTF-8'));
      pilotRequire_(Array.isArray(state.orders) && Array.isArray(state.receipts) &&
        state.orders.every(o => o.shop === shop), 'Could not load the saved orders.', 503);
      return state;
    },
    save(state) {
      pilotRequire_(state.orders.every(o => o.shop === shop), 'Check the store before saving.', 503);
      const raw = props.getProperty(head);
      const slot = raw && JSON.parse(raw).slot === 'a' ? 'b' : 'a';
      const encoded = Utilities.base64Encode(Utilities.gzip(Utilities.newBlob(JSON.stringify(state))).getBytes());
      const count = Math.ceil(encoded.length / 8000);
      pilotRequire_(count <= 24, 'Storage is full. Existing orders are safe. Contact the office.', 507);
      const chunks = {};
      for (let i = 0; i < count; i++) chunks[prefix + slot + i] = encoded.slice(i*8000, (i+1)*8000);
      props.setProperties(chunks, false);
      pilotRequire_(readSlot(slot,count) === encoded, 'Could not verify the save.', 503);
      props.setProperty(head, JSON.stringify({slot,count}));
    }
  };
}

// Google can reorder object keys when passing a request between frames.
function pilotSignature_(value) {
  if (Array.isArray(value)) return '[' + value.map(pilotSignature_).join(',') + ']';
  if (value && typeof value === 'object') {
    return '{' + Object.keys(value).sort().map(k => JSON.stringify(k) + ':' + pilotSignature_(value[k])).join(',') + '}';
  }
  return JSON.stringify(value);
}

function pilotProcess_(storage, getCatalog, role, action, p, identity, clock = () => new Date()) {
  // Only the link server supplies a shop-specific store. The owner rehearsal
  // and legacy test builds stay fixed to Lake Otis, independent of payload.
  const shop = storage.shop || 'Lake Otis';
  // Called under the write lock. Neither the clock nor the zone comes from the browser.
  function shopTime(now) {
    const timeZone = 'America/Anchorage';
    let day, hour;
    if (typeof Intl !== 'undefined' && Intl.DateTimeFormat) {
      const parts = new Intl.DateTimeFormat('en-GB', {
        timeZone, year:'numeric', month:'2-digit', day:'2-digit', hour:'2-digit', hourCycle:'h23'
      }).formatToParts(now);
      const part = key => parts.find(p => p.type === key).value;
      day = part('year') + '-' + part('month') + '-' + part('day');
      hour = part('hour');
    } else {
      [day, hour] = Utilities.formatDate(now, timeZone, 'yyyy-MM-dd HH').split(' ');
    }
    return {orderDate:day, orderingClosed:Number(hour) >= 15};
  }
  const roles = {barista: ['create','saveDraft','correct'], driver: ['ack','pick','depart','deliver','finish'], manager: []};
  pilotRequire_(typeof role === 'string' && Object.prototype.hasOwnProperty.call(roles,role) &&
    (action === 'read' || roles[role].includes(action)), 'This action is unavailable for your role.', 403);
  pilotRequire_(p && typeof p === 'object' && !Array.isArray(p) &&
    (!('shop' in p) || p.shop === shop), 'Invalid shop or request.', 403);
  const state = storage.load();
  const orders = state.orders;
  const morningDraft = state.morningDraft || null;
  if (action === 'read') {
    const catalog = role === 'driver' ? {products: []} : getCatalog();
    return {shop, shops:identity ? [shop] : ['Boniface','Camelot','Huffman','Lake Otis','Muldoon'],
      staff: role === 'barista' ? catalog.staff : [], products: catalog.products, orders,
      ...(role === 'barista' ? {morningDraft, ...shopTime(clock())} : {})};
  }
  pilotRequire_(typeof p.requestId === 'string' && /^[a-zA-Z0-9_-]{8,100}$/.test(p.requestId) &&
    JSON.stringify(p).length <= 25000, 'Invalid request identifier or size.', 400);
  const signature = pilotSignature_(identity ? [identity.email,identity.name,role,action,p] : [role,action,p]);
  const conflict = 'The morning draft changed. Refresh and review it before saving.';
  if (state.draftReceipt && state.draftReceipt.request === p.requestId) {
    pilotRequire_(state.draftReceipt.signature === signature, conflict);
    return {draftSaved:true, morningDraft};
  }
  const receipt = state.receipts.find(r => r.request === p.requestId);
  if (receipt) {
    pilotRequire_(!receipt.draft, conflict);
    pilotRequire_(receipt.signature === signature, 'This request was already used. Refresh and review.');
    const saved = orders.find(o => o.id === receipt.id);
    pilotRequire_(saved, 'Review stored receipt.', 503);
    return saved;
  }
  const creating = action === 'create', drafting = action === 'saveDraft';
  const index = creating || drafting ? -1 : orders.findIndex(o => o.id === p.orderId);
  pilotRequire_(creating || drafting || index >= 0, 'Order unavailable.', 404);
  pilotRequire_(action !== 'correct' || index === 0, 'A newer order exists. Reopen corrections.');
  // Accepted orders can be recovered at any hour. Corrections have no cutoff.
  const now = clock();
  const catalog = role === 'barista' ? getCatalog() : null;
  if (creating || drafting) {
    const {orderDate,orderingClosed} = shopTime(now);
    const {draftVersion = null, ...payload} = p;
    pilotRequire_(draftVersion === (morningDraft && morningDraft.version), conflict);
    if (drafting) {
      pilotRequire_(Object.keys(payload).every(k => ['requestId','shop','items','notes'].includes(k)) &&
        Array.isArray(payload.items), 'Invalid draft.', 400);
    } else {
      pilotRequire_(!('date' in payload) || payload.date === orderDate,
        'Delivery is for today only. Review the order and try again.', 400);
    }
    p = {...payload, date:orderDate};
    if (drafting || orderingClosed) {
      const notes = 'notes' in p ? p.notes : '';
      const limit = drafting ? 400 : 2000;
      pilotRequire_(typeof notes === 'string' && notes.length <= limit, 'Use text up to ' + limit + ' characters.', 400);
      let items = [];
      if (creating || p.items.length) {
        // Reuse the pure order validator for quantities, availability and product
        // snapshots. A draft has no staff attribution, order ID or events.
        const checked = pilotApply_(null, 'create', drafting ? {...p, staff:catalog.staff[0]} : p,
          catalog, now.toISOString(), 'draft', undefined, shop);
        items = checked.lines.map(({id,name,category,unit,pack,brand,variant,qty}) =>
          ({id,name,category,unit,pack,brand,variant,qty}));
      }
      // Increment the Anchorage calendar label, even on a 23- or 25-hour day.
      const forDate = orderingClosed ?
        new Date(Date.parse(orderDate + 'T00:00:00Z') + 86400000).toISOString().slice(0,10) : orderDate;
      const draft = items.length || notes.trim() ? {version:p.requestId, forDate, items, notes:notes.trim()} : null;
      if (!draft && !morningDraft) return {draftSaved:true, morningDraft:null};
      // A first save has no parent version and could otherwise recreate a cleared
      // draft. Keep its ID and late submission IDs. Subsequent autosaves carry a
      // parent version, so only the latest needs a full receipt for safe retries.
      if (!morningDraft || creating) state.receipts.push({request:p.requestId, draft:true});
      state.draftReceipt = {request:p.requestId, signature};
      state.morningDraft = draft;
      storage.save(state);
      return {draftSaved:true, morningDraft:draft};
    }
  }
  const code = shop === 'Lake Otis' ? 'LO' : shop.toUpperCase().replace(/\s+/g,'');
  const id = creating ? code + '-' + Utilities.getUuid().slice(0,13).toUpperCase() : p.orderId;
  pilotRequire_(!creating || !orders.some(o => o.id === id), 'Order number already in use. Please try again.');
  const updated = pilotApply_(orders[index], action, p, catalog, now.toISOString(), id,
    identity ? identity.name : 'Owner rehearsal', shop);
  if (identity) updated.events[updated.events.length - 1].actor = identity.name;
  if (creating) {
    orders.unshift(updated);
    delete state.morningDraft;
    delete state.draftReceipt;
  }
  else orders[index] = updated;
  state.receipts.push({request: p.requestId, signature, id});
  storage.save(state);
  return updated;
}

function pilotWithOwnerLock_(run) {
  const book = pilotBook_();
  const lock = LockService.getUserLock();
  pilotRequire_(lock.tryLock(6000), 'Busy. Retry the same request.', 503);
  try {
    return run(book, PropertiesService.getUserProperties());
  } finally {
    lock.releaseLock();
  }
}

// A separate owner property maps approved IDs to their first available date
// or '' for established products. Forget inactive IDs so they can return in
// season. The first complete catalog becomes the baseline without any alerts.
function pilotNewItems_(props, products) {
  const key = 'lake.catalog.v1';
  const saved = props.getProperty(key);
  const raw = saved ? Utilities.ungzip(Utilities.newBlob(Utilities.base64Decode(saved),
    'application/gzip')).getDataAsString('UTF-8') : '';
  const previous = raw ? JSON.parse(raw) : {};
  const today = Utilities.formatDate(new Date(), 'America/Anchorage', 'yyyy-MM-dd');
  const current = {};
  for (const {id} of products) {
    const since = raw && !(id in previous) ? today : previous[id];
    // Compare local date labels at UTC midnight to avoid DST offsets.
    const age = (Date.parse(today) - Date.parse(since)) / 86400000;
    current[id] = age >= 0 && age < 7 ? since : '';
  }
  const next = JSON.stringify(current);
  if (next !== raw) {
    const encoded = Utilities.base64Encode(Utilities.gzip(Utilities.newBlob(next)).getBytes());
    pilotRequire_(encoded.length <= 8000, 'New item tracking is full.', 507);
    props.setProperty(key, encoded);
  }
  for (const product of products) {
    if (current[product.id]) product.newSince = current[product.id];
  }
}

// Run once from the bound editor before rollout. Repeating this refreshes
// the existing baseline without restarting or clearing active reminders.
function primeLakeOtisCatalog() {
  return pilotWithOwnerLock_((book, props) => {
    const {products} = pilotCatalog_(book);
    pilotNewItems_(props, products);
    const result = 'Lake Otis catalog: ' + products.length + ' active, ' +
      products.filter(p => p.newSince).length + ' new.';
    console.log(result);
    return result;
  });
}

// Only the owner can switch among the three simulated roles. Never authorize
// a member of staff from a client-supplied role or staff picker.
function retailPilot(role, action, payload) {
  try {
    return pilotWithOwnerLock_((book, props) => {
      const storage = pilotStorage_(props, 'lake.rehearsal.v1.');
      const data = pilotProcess_(storage, () => pilotCatalog_(book), role, action, payload);
      if (role === 'barista' && action === 'read') {
        try {
          pilotNewItems_(props, data.products);
        } catch (e) {
          // A missing reminder must never block the validated ordering catalog.
          console.warn('New item reminders unavailable. Check catalog tracking.');
        }
      }
      return {ok:true, data};
    });
  } catch (e) {
    if ([400,403,404,409,503,507].includes(e.status)) return {ok:false, error:e.message, status:e.status};
    return {ok:false, error:'Google could not confirm this test operation. Refresh or retry.', status:500};
  }
}
