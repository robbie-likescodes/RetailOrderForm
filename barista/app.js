// Shop-scoped ordering and correction screens. The server is authoritative for access and totals.
(() => {
  'use strict';
  if (!window.Portal) return;
  const { el, esc, time } = Portal;
  const key = 'lake-otis.barista.v1.';
  const pageSize = 18;
  let data, products, draft, receipt, pending, view = 'home';
  let category = '', search = '', filters = {}, page = 0, notice = '', busy = false;
  let updated = '', stale = new Set();
  const latest = () => data.orders[0];
  const prior = () => draft?.order;
  const oldLine = id => prior()?.lines.find(l => l.id === id);
  const before = id => oldLine(id)?.qty || 0;
  const qty = id => draft.qty[id] || 0;
  const ids = () => Object.keys(draft.qty).filter(id => qty(id) || before(id));
  const changed = () => ids().filter(id => qty(id) !== before(id));
  const product = id => products.get(id) || oldLine(id) || draft.saved[id];
  const unit = p => [...new Set([p.unit, p.pack].filter(Boolean))].join(' · ');
  // Expose only facets that can be read from the catalog label.
  function facet(p, field) {
    if (field === 'sweetness' && p.category === 'Syrups') {
      return /\b(SF|Sugar[ -]?Free|Zero Sugar)\b/i.test(p.name) ? 'Sugar-free' : 'Regular';
    }
    if (field === 'size' && ['Coffee','Lids','Cups'].includes(p.category)) {
      return p.name.match(/(?:\d+-)?\d+\s*oz/i)?.[0] || (p.unit !== 'unit' ? p.unit : '');
    }
    if (field === 'style' && p.category === 'Lids') return p.name.match(/Hot|Flat|Dome|Sip/i)?.[0];
    return p[field];
  }
  const detail = p => [p.brand, p.variant, unit(p)].filter(v => v && !p.name.includes(v)).join(' · ') || unit(p);
  const dateText = date => new Date(date + 'T12:00:00Z').toLocaleDateString('en-US', {
    timeZone: 'UTC', weekday: 'short', month: 'short', day: 'numeric', year: 'numeric'
  });
  const signature = p => JSON.stringify([p.id, p.name, p.category, p.unit, p.pack, p.brand, p.variant]);
  const storageKey = name => key + data.shop + '.' + name;
  const draftKey = () => prior() ? 'revision.' + prior().id : 'draft';
  const get = name => {
    try { return JSON.parse(localStorage.getItem(storageKey(name))); } catch { return null; }
  };
  function saveDraft() {
    try { localStorage.setItem(storageKey(draftKey()), JSON.stringify(draft)); }
    catch { Portal.toast('This draft could not be saved on the device. Keep this page open.'); }
  }
  async function load() {
    const result = await Portal.read();
    if (data && data.shop !== result.shop) throw new Error('Shop changed. Reopen your own shop link.');
    data = result;
    products = new Map(data.products.map(p => [p.id, p]));
    updated = time(new Date().toISOString());
  }
  const button = (op, text, klass = '', id = '') =>
    `<button type="button" class="${klass}" data-op="${op}" ${id ? `id="${id}"` : ''}>${text}</button>`;
  const label = text => `<div class="ba-label">${esc(text)}</div>`;
  function paint(body, top = true) {
    el.innerHTML = `<div class="ba"><div class="ba-stack">${body}</div></div>`;
    if (top) window.scrollTo(0, 0);
  }
  function header(title, home = true) {
    return `<div class="ba-row"><div class="ba-grow">${label(home ? data.shop : 'Barista · shop order')}
      <h1>${esc(title)}</h1></div>${home ? button('home','Home','ba-link','homeBtn') : ''}</div>`;
  }
  const warn = text => text ? `<div role="alert" class="ba-notice ba-warn">${esc(text)}</div>` : '';
  function icon(path) {
    return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${path}"/></svg>`;
  }
  function home(message = '') {
    view = 'home';
    draft = null;
    receipt = null;
    const o = latest();
    const stored = get('draft');
    const summary = o ? `<div class="ba-card ba-pad">
      ${label('Last order · Revision ' + o.revision)}
      <b>${esc(o.staff)} · ${esc(time(o.createdAt))}</b>
      <small>${esc(o.id)} · ${esc(stage(o))}</small></div>` : '';
    paint(`<section class="ba-home">
      ${header(data.shop, false)}
      <p class="ba-sub">${esc(dateText(Portal.day()))} · Anchorage</p>
      ${warn(message)}
      ${o?.date === Portal.day() ? `<p class="ba-notice">This shop has an order for today. Use corrections to change it.</p>` : ''}
      ${button('new',icon('M12 5v14 M5 12h14') +
        `<span><b>Create New Order</b><small>${stored ? 'Resume your draft or start fresh' : 'Choose products and quantities'}</small></span>`,'ba-action ba-primary','newOrder')}
      ${button('correct',icon('M4 20h4L20 8l-4-4L4 16z M13 7l4 4') +
        `<span><b>Create Order Corrections</b><small>Review or change the latest order</small></span>`,'ba-action','correctOrder')}
      ${summary}
    </section>`);
  }
  function stage(o) {
    if (o.completedAt) return 'Delivery closed';
    if (o.departedAt) return 'Driver departed';
    if (o.lines.some(l => l.picked != null)) return 'Picking started';
    return 'Awaiting pick';
  }
  function orderInfo(o) {
    const ack = o.events.find(e => e.type === 'ack' && e.revision === o.revision);
    const seen = o.revision <= 1 ? '' : (o.ackRevision >= o.revision ?
      'Seen by driver' + (ack ? ' · ' + time(ack.at) : '') : 'Waiting for driver acknowledgment');
    return `<div class="ba-card ba-pad">
      ${label(stage(o) + ' · Revision ' + o.revision)}
      <b>${esc(o.id)}</b>
      <small>Requested for ${esc(dateText(o.date))}</small>
      <small>${esc(o.staff)} · Sent ${esc(time(o.createdAt))}</small>
      ${o.notes ? `<p>${esc(o.notes)}</p>` : ''}
      ${seen ? `<p class="ba-delta">${esc(seen)}</p>` : ''}
    </div>`;
  }
  function delta(name, a, b) {
    const title = name ? esc(name) + ' · ' : '';
    if (!b) return `<del>${title}${a}</del> · Removed`;
    if (!a) return `<strong>${title}${b} · Added</strong>`;
    return `${title}${a} → <strong>${b}</strong> (${b > a ? '+' : ''}${b-a})`;
  }
  function history(o) {
    return o.events.filter(e => e.type === 'correct' || e.type === 'create').slice()
      .sort((a,b) => b.revision - a.revision).map(e => `<details class="ba-card ba-pad" ${e.revision === o.revision ? 'open' : ''}>
        <summary><b>${e.type === 'create' ? 'Original order' : 'Revision ' + e.revision}${e.late ? ' · After departure' : ''}</b>
        <small>${esc(e.actor)} · ${esc(time(e.at))}</small></summary>
        <ul class="ba-changes">${e.changes.map(c => `<li>${e.type === 'create' ? esc(c.name) + ' × ' + c.to : delta(c.name,c.from,c.to)}</li>`).join('')}</ul>
        </details>`).join('');
  }
  function saved(o) {
    view = 'saved';
    receipt = o;
    paint(`${header(o.completedAt ? 'Delivery closed' : o.revision > 1 ? 'Correction saved' : 'Order saved')}
      ${orderInfo(o)}
      ${o.completedAt ? warn('The driver has closed this delivery. Contact the office about any late changes.') : ''}
      <div class="ba-row">${o.completedAt ? '' : button('correct','Create Order Corrections','ba-primary','correctOrder')}
      ${button('refresh','Refresh status','ba-link','refreshBtn')}</div>
      ${history(o)}`);
  }
  function start(order, fresh = false) {
    if (order?.completedAt) return saved(order);
    const resume = !fresh && get(order ? 'revision.' + order.id : 'draft');
    draft = resume || { staff: '', date: order?.date || Portal.day(), notes: '', order, qty: {}, saved: {} };
    if (!resume && order) for (const l of order.lines) {
      draft.qty[l.id] = l.qty;
      draft.saved[l.id] = products.get(l.id) || l;
    }
    category = order ? '_basket' : '';
    search = '';
    filters = {};
    page = 0;
    notice = resume ? 'Restored your draft on this device. Review the quantities before saving.' : '';
    if (resume && order && order.version !== prior().version) reconcile(order);
    checkApproval();
    if (resume && !order) {
      paint(`${header('Resume order?')}
        <p>You have an unsent draft for ${esc(data.shop)} on ${esc(dateText(draft.date))}.</p>
        ${button('resume','Resume draft','ba-primary')}
        ${button('discard','Discard draft and start fresh')}`);
    } else edit();
  }
  function reconcile(o) {
    // Retain changed totals, update untouched lines and surface competing edits.
    const edits = new Set(changed());
    const overlaps = [];
    for (const line of o.lines) {
      if (!edits.has(line.id)) {
        draft.qty[line.id] = line.qty;
        draft.saved[line.id] = products.get(line.id) || line;
      } else if (before(line.id) !== line.qty) {
        overlaps.push(`${line.name} now ${line.qty}, your draft ${qty(line.id)}`);
      }
    }
    draft.order = o;
    notice = 'This order changed on another device. Check the updated order and preview your changes again. ' + overlaps.join('. ');
  }
  function checkApproval() {
    stale = new Set();
    for (const id of ids()) {
      if (!qty(id) || (prior() && before(id) === qty(id))) continue;
      const p = products.get(id);
      if (!p || signature(p) !== signature(draft.saved[id])) stale.add(id);
    }
    if (stale.size) category = '_basket';
    if (!data.staff.includes(draft.staff)) draft.staff = '';
  }
  function form() {
    const staff = data.staff.map(s => `<option ${draft.staff === s ? 'selected' : ''} value="${esc(s)}">${esc(s)}</option>`).join('');
    return `<div class="ba-form">
      <label>${prior() ? 'Corrected by' : 'Placed by'}
        <select id="staff" required><option value="">Select staff</option>${staff}</select>
      </label>
      <label>Requested day<input type="date" id="orderDate" value="${esc(draft.date)}" ${prior() ? 'disabled' : 'required'}></label>
      ${prior() ? '' : `<label>Notes (optional)<input id="orderNotes" maxlength="400" value="${esc(draft.notes)}" placeholder="For the office or driver"></label>`}
      </div>`;
  }
  const late = () => prior()?.departedAt ?
    warn('Driver departed at ' + time(prior().departedAt) + '. Extra items may miss this delivery. The driver will see this as a late change.') : '';
  function edit(top = true) {
    view = 'edit';
    const cats = [...new Set(data.products.map(p => p.category))];
    paint(`${header(prior() ? 'Order corrections' : 'New order')}
      ${prior() ? orderInfo(prior()) + late() : ''}
      ${warn(notice)}
      ${stale.size ? warn('Some selections changed or are no longer approved. Resolve the marked lines before saving.') : ''}
      ${form()}
      <div class="ba-row"><div><h2>${prior() ? 'Edit or add products' : 'Shop products'}</h2><small>Updated ${esc(updated)}</small></div>
      ${button('refresh','Refresh products','ba-link','refreshBtn')}</div>
      <div class="ba-search">
        <input id="productSearch" type="search" value="${esc(search)}" placeholder="Find a product" aria-label="Find a product">
        <select id="category" aria-label="Category">
          <option value="">All categories</option><option value="_basket" ${category === '_basket' ? 'selected' : ''}>In order</option>
          ${cats.map(c => `<option value="${esc(c)}" ${category === c ? 'selected' : ''}>${esc(c)}</option>`).join('')}
        </select>
      </div>
      <div id="choices"></div>
      ${prior() ? '<small>Use + to add one or enter the new total. Choose Remove to cancel a line.</small>' : ''}
      <div id="list"></div>${dock()}
      ${prior() ? `<h2>Change history</h2>${history(prior())}${button('discard','Discard my edits')}` : ''}
      `, top);
    browse();
    count();
  }
  function browse() {
    const terms = search.toLocaleLowerCase().trim().split(/\s+/);
    let list = category === '_basket' ? ids().map(product) : data.products;
    list = list.filter(p => (!category || category === '_basket' || category === p.category)
      && terms.every(t => [p.name,p.category,p.id,detail(p),facet(p,'sweetness')].join(' ').toLocaleLowerCase().includes(t)));
    const choices = [];
    const fields = category && category !== '_basket' ? ['brand','sweetness','size','style','variant'] : [];
    for (const field of fields) {
      const options = [...new Set(list.map(p => facet(p,field)).filter(Boolean))];
      if (options.length > 1 || filters[field]) {
        const attr = `data-op="filter" data-field="${field}"`;
        const control = options.length <= 8 ?
          `<div class="ba-filters">${options.map(v => `<button ${attr} data-value="${esc(v)}" aria-pressed="${filters[field] === v}">${esc(v)}</button>`).join('')}</div>` :
          `<select data-filter="${field}" aria-label="${field}"><option value="">All ${field}s</option>${options.map(v => `<option value="${esc(v)}" ${filters[field] === v ? 'selected' : ''}>${esc(v)}</option>`).join('')}</select>`;
        choices.push(control);
      }
      if (filters[field]) list = list.filter(p => facet(p,field) === filters[field]);
    }
    el.querySelector('#choices').innerHTML = `<div class="ba-stack">${choices.join('')}<small>${list.length} ${list.length === 1 ? 'product' : 'products'} · Tap + to select</small></div>`;
    const pages = Math.ceil(list.length / pageSize);
    page = Math.min(page, Math.max(0, pages-1));
    el.querySelector('#list').innerHTML = list.length ? rows(list.slice(page * pageSize, (page+1) * pageSize)) +
      (pages > 1 ? `<div class="ba-pagination">${page ? button('prev','Previous','ba-link') : ''}<small>Page ${page+1} of ${pages}</small>${page+1 < pages ? button('next','Next','ba-link') : ''}</div>` : '') :
      '<p class="ba-notice">No matching products. Try another search or choose All categories.</p>';
  }

  function rows(list) {
    const groups = new Map();
    for (const p of list) {
      if (!groups.has(p.category)) groups.set(p.category, []);
      groups.get(p.category).push(p);
    }
    return `<div class="ba-card">${[...groups.entries()].map(([name, items]) =>
      `<h3 class="ba-group">${esc(name)}</h3>${items.map(p =>
        `<article class="ba-item ${qty(p.id) ? 'is-selected' : ''}" data-product="${esc(p.id)}">${lineHTML(p)}</article>`).join('')}`).join('')}</div>`;
  }
  function lineHTML(p) {
    const id = p.id, q = qty(id), previous = before(id), l = oldLine(id);
    const meta = l ? `<small>Ordered ${l.qty} · Picked ${l.picked ?? '—'} · Delivered ${l.delivered ?? '—'}</small>` : '';
    const title = `<div><b class="ba-name">${esc(p.name)}</b><small>${esc(detail(p))} · #${esc(id)}</small>${meta}</div>`;
    if (stale.has(id)) return title + warn('Selection changed or retired. Clear this edit and choose again.') +
      button('undo', previous ? 'Restore original' : 'Clear selection');
    if (!products.has(id)) return title + '<small>Retired product · original line retained</small>';
    if (previous && !q) return title + `<div class="ba-row"><del>Remove ${previous}</del>${button('undo','Undo removal')}</div>`;
    const quantity = `<div class="ba-stepper">
      <button data-op="minus" aria-label="Decrease ${esc(p.name)}" ${q <= (previous ? 1 : 0) ? 'disabled' : ''}>−</button>
      <input type="number" inputmode="numeric" aria-label="Set total for ${esc(p.name)}" min="${previous ? 1 : 0}" max="9999" step="1" value="${q || ''}" placeholder="0">
      <button data-op="plus" aria-label="Add one ${esc(p.name)}" ${q >= 9999 ? 'disabled' : ''}>+</button>
      </div>`;
    return title + `<div class="ba-controls">${quantity}
      <select data-quick aria-label="Quick quantity for ${esc(p.name)}">
        <option value="">Set total</option>
        ${[1,2,3,4,5,6,7,8,9,10,12,15,18,20,24,30,36,48,50].map(n => `<option>${n}</option>`).join('')}
      </select>
      ${previous ? button('remove','Remove','ba-remove') : ''}
      </div>
      <div class="ba-error" role="alert"></div>
      <div class="ba-delta">${prior() && previous !== q ? delta('', previous, q) : ''}</div>`;
  }
  function count() {
    const chosen = ids().filter(id => qty(id));
    const total = chosen.reduce((n,id) => n + qty(id), 0);
    el.querySelector('#count').innerHTML = `<strong>${chosen.length} ${chosen.length === 1 ? 'line' : 'lines'}</strong> · ${total} ${total === 1 ? 'unit' : 'units'}` +
      (prior() ? `<small>${changed().length} ${changed().length === 1 ? 'change' : 'changes'}</small>` : '');
    if (view === 'review' && prior()) {
      el.querySelector('#changes').innerHTML = changed().map(id =>
        `<li>${delta(product(id).name, before(id), qty(id))}</li>`).join('') || '<li>No changes yet.</li>';
    }
  }
  function change(article, raw, explicit = false) {
    const id = article.dataset.product;
    const n = Number(raw), input = article.querySelector('input');
    const zero = !n && before(id) && !explicit;
    const error = zero ? 'Tap Remove to cancel an existing line.' :
      (!/^\d*$/.test(String(raw)) || n > 9999 || input?.validity.badInput ? 'Enter a whole count up to 9999.' : '');
    if (error) {
      input.setCustomValidity(error);
      article.querySelector('.ba-error').textContent = error;
      return;
    }
    stale.delete(id);
    draft.qty[id] = n;
    if (n) draft.saved[id] = products.get(id);
    else delete draft.saved[id];
    saveDraft();
    article.classList.toggle('is-selected', !!n);
    if (!explicit && input) {
      input.setCustomValidity('');
      article.querySelector('.ba-error').textContent = '';
      article.querySelector('[data-op=minus]').disabled = n <= (before(id) ? 1 : 0);
      article.querySelector('[data-op=plus]').disabled = n >= 9999;
      article.querySelector('.ba-delta').innerHTML = prior() && before(id) !== n ? delta('', before(id), n) : '';
    } else if (!n && !before(id) && (view === 'review' || category === '_basket')) {
      article.remove();
    } else {
      article.innerHTML = lineHTML(product(id));
    }
    el.querySelector('#formError').textContent = '';
    count();
  }
  function dock() {
    const review = view === 'review';
    const text = review ? (prior() ? 'Save correction' : 'Submit order') : (prior() ? 'Preview changes' : 'Review order');
    return `<div class="ba-dock${review && prior()?.departedAt ? ' ba-after-warning' : ''}"><div class="ba-error" role="alert" id="formError"></div>
      <div class="ba-row"><div id="count" aria-live="polite"></div>
        ${button(review ? 'submit' : 'review', text,'ba-primary', review ? 'submitBtn' : 'reviewBtn')}
      </div></div>`;
  }
  function review() {
    view = 'review';
    const list = ids().map(product);
    paint(`${header(prior() ? 'Preview changes' : 'Review order')}
      ${prior() ? orderInfo(prior()) + late() : ''}
      <div class="ba-row"><div><b>${esc(draft.staff)}</b><small>${esc(dateText(draft.date))}</small></div>
      ${button('back','Back to editing','ba-link','editBtn')}</div>
      ${draft.notes ? `<p class="ba-notice">${esc(draft.notes)}</p>` : ''}
      ${prior() ? '<div class="ba-card ba-pad"><h2>Changes to this order</h2><ul class="ba-changes" id="changes"></ul></div>' : ''}
      ${rows(list)}
      ${prior()?.departedAt ? '<label class="ba-row ba-notice ba-warn"><input type="checkbox" id="lateConfirmed">I understand the driver has left and my additions may miss this delivery.</label>' : ''}
      ${dock()}`);
    count();
  }
  const invalidQty = () => el.querySelector('input[type=number]:invalid');
  function validation() {
    if (invalidQty()) {
      invalidQty().focus();
      return 'Check the marked quantity.';
    }
    if (!data.staff.includes(draft.staff)) return 'Select a staff member.';
    if (!draft.date) return 'Choose the requested day.';
    if (stale.size) return 'Resolve changed products under In order.';
    const size = ids().filter(id => qty(id)).length;
    if (!size && !prior()) return 'Select at least one product.';
    if (size > 100) return 'This order has more than 100 lines. Reduce the selection before saving.';
    if (prior() && !changed().length) return 'Make a change before saving a correction.';
    if (view === 'review' && prior()?.departedAt && !el.querySelector('#lateConfirmed').checked) {
      return 'Confirm the late change before saving.';
    }
    return '';
  }
  async function refresh() {
    await load();
    if (view === 'saved') return saved(data.orders.find(o => o.id === receipt.id) || receipt);
    if (!draft) return home();
    notice = '';
    if (prior()) {
      const current = data.orders.find(o => o.id === prior().id);
      if (!current || current.id !== latest()?.id) return home('A newer order exists. Reopen corrections for the latest order.');
      if (current.completedAt) return saved(current);
      if (current.version !== prior().version) reconcile(current);
    }
    checkApproval();
    if (stale.size) { search = ''; filters = {}; page = 0; }
    saveDraft();
    edit(false);
    if (notice || stale.size) window.scrollTo(0,0);
    else Portal.toast('Products refreshed. Your quantities are saved.');
  }
  function retryScreen() {
    view = 'pending';
    paint(`${header('Confirmation pending', false)}
      ${warn('The server may have saved this order. Retry the same request to check its receipt.')}
      <div class="ba-card ba-pad">${esc(pending.payload.staff)} · ${esc(dateText(draft.date))}
      <small>${esc(pending.payload.requestId)}</small></div>
      ${button('retry','Retry same request','ba-primary','retryBtn')}`);
  }
  async function submit() {
    if (!pending) {
      const existing = get('pending');
      if (existing) {
        pending = existing;
        draft = existing.draft;
        return retryScreen();
      }
      if ((prior() ? changed() : ids()).some(id => qty(id) >= 100)
        && !confirm('At least one quantity is 100 or more. Save these quantities?')) return;
      const payload = {
        requestId: Portal.id(), staff: draft.staff,
        items: (prior() ? changed() : ids()).map(id => ({id, qty: qty(id)})),
        ...(prior() ? { orderId: prior().id, version: prior().version, lateConfirmed: !!prior().departedAt } :
          {date: draft.date, notes: draft.notes})
      };
      const attempt = { action: prior() ? 'correct' : 'create', payload, draft };
      try { localStorage.setItem(storageKey('pending'), JSON.stringify(attempt)); }
      catch { return Portal.toast('Check device storage before sending. Nothing was sent.'); }
      pending = attempt;
    }
    let order;
    try {
      order = await Portal.send(pending.action, pending.payload);
      if (!order?.id || order.shop !== data.shop) throw new Error('Missing receipt');
    } catch (e) {
      if (!e.status || e.status >= 500) return retryScreen();
      pending = null;
      localStorage.removeItem(storageKey('pending'));
      if (e.status === 409 || e.status === 422) {
        edit();
        await refresh();
        Portal.toast(e.message);
      } else {
        notice = e.message;
        edit();
      }
      return;
    }
    localStorage.removeItem(storageKey('pending'));
    localStorage.removeItem(storageKey(draftKey()));
    pending = null;
    data.orders = [order,...data.orders.filter(o => o.id !== order.id)];
    saved(order);
  }

  async function open(orderMode) {
    await load();
    pending = get('pending');
    if (pending) { draft = pending.draft; return retryScreen(); }
    if (orderMode === 'new') return start(null);
    if (orderMode === 'correct') {
      if (latest()) return start(latest());
      paint(`${header('No order to correct')}
        <p>This shop has no submitted orders yet.</p>${button('new','Create New Order','ba-primary','newOrder')}`);
    } else home();
  }
  async function run(task) {
    if (busy) return;
    busy = true;
    el.inert = true;
    try { await task(); }
    catch (error) {
      if (!data) paint(`${warn(error.message)}${button('home','Try again')}`);
      else Portal.toast(error.message);
    } finally { busy = false; el.inert = false; }
  }
  function filter(field, value) {
    const order = ['brand','sweetness','size','style','variant'];
    for (const later of order.slice(order.indexOf(field)+1)) delete filters[later];
    filters[field] = filters[field] === value ? '' : value;
    page = 0;
    browse();
  }
  el.addEventListener('input', e => {
    const t = e.target;
    if (t.matches('input[type=number]')) return change(t.closest('[data-product]'),t.value);
    if (t.id === 'productSearch') {
      if (invalidQty()) return invalidQty().focus();
      search = t.value;
      if (category === '_basket' && search) {
        category = '';
        el.querySelector('#category').value = '';
      }
      filters = {};
      page = 0;
      return browse();
    }
    if (t.id === 'orderNotes') { draft.notes = t.value; saveDraft(); }
  });
  el.addEventListener('change', e => {
    const t = e.target;
    if (t.id === 'lateConfirmed') {
      el.querySelector('#formError').textContent = t.checked ? validation() : '';
      return;
    }
    if (t.id === 'staff' || t.id === 'orderDate') {
      if (t.id === 'staff') draft.staff = t.value;
      else draft.date = t.value;
      saveDraft();
      el.querySelector('#formError').textContent = '';
      return;
    }
    if (t.hasAttribute('data-quick') && t.value) return change(t.closest('[data-product]'), t.value, true);
    if (t.id === 'category') {
      if (invalidQty()) { t.value = category; return invalidQty().focus(); }
      category = t.value;
      el.querySelector('#productSearch').value = search = '';
      filters = {};
      page = 0;
      return browse();
    }
    if (t.dataset.filter) return filter(t.dataset.filter, t.value);
  });
  el.addEventListener('click', e => {
    const b = e.target.closest('[data-op]');
    if (!b || busy) return;
    const op = b.dataset.op;
    const article = b.closest('[data-product]');
    if (article) {
      const id = article.dataset.product;
      if (op === 'remove') return change(article, 0, true);
      if (op === 'undo') return change(article, before(id), true);
      if (op === 'plus' || op === 'minus') {
        const target = Math.max(0, qty(id) + (op === 'plus' ? 1 : -1));
        return change(article, target, true);
      }
    }
    if (['next','prev','filter','refresh','back'].includes(op) && invalidQty()) return invalidQty().focus();
    if (op === 'filter') return filter(b.dataset.field,b.dataset.value);
    if (op === 'next' || op === 'prev') {
      page += op === 'next' ? 1 : -1;
      browse();
      return el.querySelector('#list').scrollIntoView();
    }
    if (op === 'home' || op === 'new' || op === 'correct') return run(() => open(op));
    if (op === 'resume' || op === 'back') return edit();
    if (op === 'discard' && confirm('Discard this unsaved draft?')) {
      localStorage.removeItem(storageKey(draftKey()));
      return prior() ? home() : start(null, true);
    }
    if (op === 'refresh') return run(refresh);
    if (op === 'retry') return run(submit);
    if (op === 'review' || op === 'submit') {
      const msg = validation();
      el.querySelector('#formError').textContent = msg;
      if (msg) return;
      if (op === 'review') return review();
      return run(submit);
    }
  });
  run(open);
})();
