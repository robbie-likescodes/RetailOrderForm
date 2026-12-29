// Pure order transition for the Lake Otis rehearsal. The caller verifies identity,
// shop access, latest-order selection and retries under its write lock. No I/O here.
function pilotApply_(order, action, p, catalog, stamp, newId, actor) {
  const shop = 'Lake Otis';
  const reasons = ['Out of stock', 'Could not locate', 'Other', 'Unknown'];
  const initial = action === 'create';
  const editing = action === 'correct';
  const recording = action === 'pick' || action === 'deliver';
  function check(ok, message, status = 400) {
    if (!ok) {
      const error = new Error(message);
      error.status = status;
      throw error;
    }
  }
  function fields(value, allowed, message) {
    check(value && typeof value === 'object' && !Array.isArray(value) &&
      Object.keys(value).every(key => allowed.includes(key)), message);
  }
  function text(value, limit = 500) {
    check(typeof value === 'string' && value.length <= limit, 'Use text up to ' + limit + ' characters.');
    return value.trim();
  }
  function number(value, minimum = 0) {
    check(Number.isInteger(value) && value >= minimum && value <= 9999,
      'Use a whole number between ' + minimum + ' and 9999.');
    return value;
  }

  check(initial || editing || recording || ['ack','depart','finish'].includes(action),
    'This role cannot do that.', 403);
  const allowed = ['shop','requestId'];
  if (!initial) allowed.push('orderId','version');
  if (initial) allowed.push('date','notes');
  if (editing) allowed.push('lateConfirmed');
  if (initial || editing) allowed.push('staff','items');
  if (recording) allowed.push('productId','qty','reason');
  fields(p, allowed, 'Invalid request.');
  check(!('shop' in p) || p.shop === shop, 'Wrong shop.', 403);
  if ('requestId' in p) check(text(p.requestId, 100).length >= 8, 'Missing request identifier.');
  check(typeof stamp === 'string' && Number.isFinite(Date.parse(stamp)), 'Missing event timestamp.', 500);
  let author = 'Test Driver';
  if (initial || editing) {
    author = text(p.staff);
    check(author && catalog.staff.includes(author), 'Choose an approved staff member.', 403);
  }

  let next;
  if (initial) {
    check(!order && typeof newId === 'string' && newId.trim(), 'Order ID unavailable.', 409);
    const day = text(p.date);
    const parsed = new Date(day + 'T00:00:00Z');
    check(/^\d{4}-\d{2}-\d{2}$/.test(day) && !day.startsWith('0000') &&
      Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === day,
      'Choose a valid requested day.');
    next = {
      id: newId, shop, staff: author, date: day, notes: text('notes' in p ? p.notes : '', 2000),
      createdAt: stamp, revision: 1, version: 0, ackRevision: 1,
      departedAt: null, completedAt: null, lines: [], events: []
    };
  } else {
    check(order && order.shop === shop && text(p.orderId) === order.id, 'Order unavailable.', 404);
    check(!order.completedAt, 'Delivery closed. Contact the office for follow-up.', 409);
    check(Number.isSafeInteger(p.version) && p.version === order.version,
      'This order has changed. Refresh and review the latest update before saving.', 409);
    // The input is a JSON snapshot. Even a rejected multi-line edit must leave it intact.
    next = JSON.parse(JSON.stringify(order));
  }

  const late = editing && !!next.departedAt;
  const event = {type: action, actor: author, at: stamp, late, changes: []};
  if (actor !== undefined && actor !== null) event.verifiedActor = text(actor);
  function recalculate(line) {
    // Freeze the warehouse baseline at departure. A later increase is shop demand only.
    const before = line.qtyAtDeparture === undefined ? line.qty : line.qtyAtDeparture;
    line.lateQty = Math.max(0, line.qty - before);
    line.pickShort = line.picked === null ? null : Math.max(0, Math.min(before, line.qty) - line.picked);
    line.stockShort = line.reason === 'Out of stock' ? (line.pickShort || 0) : 0;
    line.deliveryGap = line.delivered === null ? null : (line.picked || 0) - line.delivered;
    line.finalShort = line.delivered === null ? null : Math.max(0, line.qty - line.delivered);
    line.overDelivered = line.delivered === null ? null : Math.max(0, line.delivered - line.qty);
  }

  if (initial || editing) {
    if (editing) {
      check(!late || p.lateConfirmed === true, 'Driver already left. Confirm that additions may not arrive.', 409);
      check(!('lateConfirmed' in p) || typeof p.lateConfirmed === 'boolean', 'Invalid confirmation.');
      next.revision++;
    }
    check(Array.isArray(p.items) && p.items.length > 0 && p.items.length <= 100,
      'Select at least one item. Maximum 100 per submission.');
    const products = new Map();
    for (const product of catalog.products) {
      check(!products.has(product.id), 'Duplicate catalog ID. Review the catalog before ordering.', 409);
      products.set(product.id, product);
    }
    const seen = new Set();
    const lines = new Map(next.lines.map(line => [line.id, line]));
    for (const item of p.items) {
      fields(item, ['id','qty'], 'Invalid item.');
      const id = text(item.id);
      check(!seen.has(id), 'Each item may appear only once.');
      seen.add(id);
      const qty = number(item.qty, initial ? 1 : 0);
      const product = products.get(id);
      if (qty) check(product, 'This item is no longer available for this shop. Review the catalog.', 409);
      let line = lines.get(id);
      if (!line) {
        check(qty, 'Choose an existing item to remove.');
        const {name, category, unit, pack, brand, variant} = product;
        line = {id, name, category, unit, pack, brand, variant, original: initial ? qty : 0,
          qty: 0, picked: late ? 0 : null, delivered: null, reason: '', deliveryReason: '', addedAt: stamp};
        if (late) line.qtyAtDeparture = 0;
        next.lines.push(line);
      }
      if (qty === line.qty) continue;
      event.changes.push({id, name: line.name, unit: line.unit, category: line.category, from: line.qty, to: qty});
      Object.assign(line, {previous: line.qty, qty, changedRevision: next.revision, changedAt: stamp});
      if (!late && line.picked !== null && qty <= line.picked) line.reason = '';
      recalculate(line);
    }
    check(event.changes.length, 'Change at least one quantity first.');
    check(next.lines.filter(line => line.qty > 0).length <= 100, 'Keep up to 100 current product lines.');
  } else if (action === 'ack') {
    next.ackRevision = next.revision;
    next.ackAt = stamp;
  } else if (recording) {
    const line = next.lines.find(l => l.id === p.productId);
    check(line, 'Choose a valid line.');
    const qty = number(p.qty);
    let reason = text('reason' in p ? p.reason : '');
    let from;
    if (action === 'pick') {
      check(!next.departedAt, 'The driver has left. Picking is locked.', 409);
      check(qty <= line.qty, 'Pick no more than the current request.');
      check(qty === line.qty || reasons.includes(reason), 'Choose why the pick is short.');
      if (qty === line.qty) reason = '';
      from = line.picked;
      Object.assign(line, {picked: qty, reason, pickedAt: stamp});
    } else {
      check(next.departedAt, 'Record departure first.', 409);
      check(qty <= (line.picked || 0), 'Delivery cannot exceed the recorded pick.');
      check(qty === (line.picked || 0) || reason, 'Explain the difference from what was picked.');
      from = line.delivered;
      Object.assign(line, {delivered: qty, deliveryReason: reason, deliveredAt: stamp});
    }
    recalculate(line);
    Object.assign(event, {productId: line.id, name: line.name, from, to: qty, reason});
  } else {
    check(next.ackRevision === next.revision, 'Acknowledge the newest revision before continuing.', 409);
    if (action === 'depart') {
      check(!next.departedAt, 'Departure already recorded.', 409);
      for (const line of next.lines) {
        check(line.picked !== null || !line.qty, 'Check every requested line before departure.');
        const picked = line.picked || 0;
        check(picked <= line.qty, 'Return extra units before departure.');
        check(picked === line.qty || reasons.includes(line.reason), 'Record the reason for every shortage.');
        line.qtyAtDeparture = line.qty;
      }
      next.departedAt = stamp;
    } else {
      check(next.departedAt, 'Record departure first.');
      check(next.lines.every(line => (!line.qty && !line.picked) || line.delivered !== null),
        'Record actual delivered quantities, including zero for items that did not arrive.');
      next.completedAt = stamp;
    }
  }
  next.version++;
  next.updatedAt = stamp;
  next.events.push({...event, revision: next.revision, version: next.version});
  return next;
}
