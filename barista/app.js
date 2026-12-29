// Shop-scoped ordering and correction screens. The server is authoritative for access and totals.
(() => {
  'use strict';
  if (!window.Portal) return;
  const { el, esc, time } = Portal;
  const key = 'lake-otis.barista.v1.';
  const pageSize = 18;
  let data, products, draft, receipt, pending, view = 'home';
  let category = '', search = '', filters = {}, page = 0, notice = '', busy = false;
  let updated = '', stale = new Set(), browseCategory = '', facetsOpen = false, editScroll = 0;
  let lastCount = null, receiptJustSaved = false;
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
  const detail = p => [...new Set([unit(p), p.brand, p.variant].filter((v,i) => v && (i === 0 || !p.name.includes(v))))].join(' · ');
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
    el.innerHTML = `<div class="ba"><div class="ba-stack ${top ? 'ba-screen' : ''} ${view === 'edit' ? 'edit-screen' : ''}">${body}</div></div>`;
    if (top) {
      window.scrollTo(0, 0);
      if (!busy) el.querySelector?.('h1')?.focus({preventScroll:true});
    }
  }
  function header(title, home = true) {
    return `<div class="ba-header"><div class="ba-grow">${home ? label(data.shop) : ''}
      <h1 tabindex="-1">${esc(title)}</h1></div>${home ? button('home',icon('M3 11l9-8 9 8 M6 10v10h12V10') + ' Home','ba-link','homeBtn') : ''}</div>`;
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
    const summary = o ? `<div class="ba-card ba-pad ba-home-summary">
      <div class="ba-order-heading"><h2>Last order</h2>${status(o)}</div>
      <b>${esc(dateText(o.date))}</b>
      <small>${esc(o.staff)} · ${o.lines.filter(l=>l.qty>0).length} items · Revision ${o.revision}</small>
      ${button('status','View order status →','ba-link')}</div>` : '';
    paint(`<section class="ba-home">
      <div class="ba-home-intro">${header(data.shop, false)}
        <p class="ba-sub">${esc(dateText(Portal.day()))}</p></div>
      ${warn(message)}
      ${o?.date === Portal.day() && !o.completedAt ? `<p class="ba-notice">An order is already placed for today. Use corrections to change it.</p>` : ''}
      ${button('new',icon('M12 5v14 M5 12h14') +
        `<span><b>Create New Order</b><small>${stored ? 'Continue your saved draft' : 'Choose items and quantities'}</small></span><span class="ba-arrow" aria-hidden="true"></span>`,'ba-action ba-primary','newOrder')}
      ${button('correct',icon('M4 20h4L20 8l-4-4L4 16z M13 7l4 4') +
        `<span><b>Create Order Corrections</b><small>${o?.completedAt ? 'Review the completed delivery' : 'Review or change the latest order'}</small></span><span class="ba-arrow" aria-hidden="true"></span>`,'ba-action','correctOrder')}
      ${summary}
    </section>`);
  }
  function stage(o) {
    if (o.completedAt) return 'Delivery closed';
    if (o.departedAt) return 'Driver departed';
    if (o.lines.some(l => l.picked != null)) return 'Picking started';
    return 'Awaiting pick';
  }
  function status(o) {
    return `<span class="ba-status ${o.completedAt ? 'is-closed' : o.departedAt ? 'is-late' : ''}">${esc(stage(o))}</span>`;
  }
  function orderInfo(o) {
    const ack = o.events.find(e => e.type === 'ack' && e.revision === o.revision);
    const seen = o.revision <= 1 ? '' : (o.ackRevision >= o.revision ?
      'Seen by driver' + (ack ? ' · ' + time(ack.at) : '') : 'Waiting for driver acknowledgment');
    return `<div class="ba-card ba-pad ba-order-card">
      <div class="ba-order-heading">${status(o)}<small>Revision ${o.revision}</small></div>
      <div><b>${esc(dateText(o.date))}</b><small>Requested delivery day</small></div>
      <div><small>${esc(o.staff)} · Sent ${esc(time(o.createdAt))}</small><div class="ba-order-id">${esc(o.id)}</div></div>
      ${o.notes ? `<p class="ba-notes">${esc(o.notes)}</p>` : ''}
      ${seen ? `<p class="ba-delta">${esc(seen)}</p>` : ''}
    </div>`;
  }
  function delta(name, a, b) {
    const title = name ? esc(name) + ' · ' : '';
    if (!b) return `<del>${title}${a}</del> · Removed`;
    if (!a) return `<strong>${title}${b} · Added</strong>`;
    return `${title}${a} → <strong>${b}</strong> (${b > a ? '+' : ''}${b-a})`;
  }
  function history(o, openLatest = false) {
    return `<div class="ba-history">${o.events.filter(e => e.type === 'correct' || e.type === 'create').slice()
      .sort((a,b) => b.revision - a.revision).map(e => `<details class="ba-card ba-pad" ${openLatest && e.revision === o.revision ? 'open' : ''}>
        <summary><span><b>${e.type === 'create' ? 'Original order' : 'Revision ' + e.revision}${e.late ? ' · After departure' : ''}</b>
        <small>${esc(e.actor)} · ${esc(time(e.at))}</small></span></summary>
        <ul class="ba-changes">${e.changes.map(c => `<li>${e.type === 'create' ? esc(c.name) + ' × ' + c.to : delta(c.name,c.from,c.to)}</li>`).join('')}</ul>
        </details>`).join('')}</div>`;
  }
  function saved(o, justSaved = false) {
    view = 'saved';
    receipt = o; receiptJustSaved = justSaved;
    const title = o.completedAt ? 'Delivery closed' : justSaved ? (o.revision > 1 ? 'Correction saved' : 'Order saved') : 'Order status';
    paint(`<div class="ba-receipt">${justSaved ? '<span class="ba-check" aria-hidden="true">✓</span>' : ''}
      ${header(title)}${justSaved ? '<p class="ba-sub">Available to the driver.</p>' : ''}</div>
      ${orderInfo(o)}
      ${o.completedAt ? warn('Delivery is complete. Contact the office about any further changes.') : ''}
      <div class="ba-inline-actions">${o.completedAt ? '' : button('correct','Create Order Corrections','ba-primary','correctOrder')}
      ${button('refresh','Refresh status','','refreshBtn')}</div>
      <h2>Order history</h2>${history(o, true)}`);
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
    browseCategory = ''; facetsOpen = false; editScroll = 0; lastCount = null;
    search = '';
    filters = {};
    page = 0;
    notice = resume ? 'Restored your draft on this device. Review the quantities before saving.' : '';
    if (resume && order && order.version !== prior().version) reconcile(order);
    checkApproval();
    if (resume && !order) {
      view = 'resume';
      paint(`${header('Resume order?')}
        <div class="ba-card ba-pad ba-order-card"><h2>Saved on this device</h2>
          <b>${esc(dateText(draft.date))}</b><small>${ids().filter(id=>qty(id)).length} items · Not submitted</small></div>
        ${button('resume','Resume draft','ba-primary')}
        ${button('discard','Start fresh instead')}`);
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
    if (!data.staff.includes(draft.staff)) draft.staff = data.staff.length === 1 ? data.staff[0] : '';
  }
  function form() {
    const staff = data.staff.map(s => `<option ${draft.staff === s ? 'selected' : ''} value="${esc(s)}">${esc(s)}</option>`).join('');
    const name = data.staff[0] || '';
    return `<div class="ba-card ba-pad ba-form">
      ${data.staff.length === 1 ? `<div class="ba-field"><span class="ba-label">${prior() ? 'Corrected by' : 'Placed by'}</span><span class="ba-identity">${esc(name)}</span></div>` :
        `<label class="ba-field"><span>${prior() ? 'Corrected by' : 'Placed by'}</span><select id="staff" required><option value="">Select staff</option>${staff}</select></label>`}
      <label class="ba-field"><span>Requested day</span><input type="date" id="orderDate" value="${esc(draft.date)}" ${prior() ? 'disabled' : 'required'}></label>
      ${prior() ? '' : `<details class="ba-notes-field" ${draft.notes ? 'open' : ''}><summary><span>${draft.notes ? 'Order notes' : 'Add notes (optional)'}</span></summary>
        <label class="ba-field"><textarea id="orderNotes" maxlength="400" rows="2" placeholder="For the office or driver" aria-label="Order notes">${esc(draft.notes)}</textarea></label></details>`}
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
      <div class="ba-row ba-catalog-title"><div><h2>${prior() ? 'Edit or add products' : 'Shop products'}</h2><small>Updated ${esc(updated)}</small></div>
      ${button('refresh','Refresh','ba-link','refreshBtn')}</div>
      <div class="ba-toolbar">
        <div class="ba-search">${icon('M10.5 4a6.5 6.5 0 1 0 0 13a6.5 6.5 0 0 0 0-13 M15.5 15.5L21 21').replace('<svg ','<svg class="ba-search-mark" ')}
          <input id="productSearch" type="search" autocomplete="off" value="${esc(search)}" placeholder="Find a product" aria-label="Find a product">
          <button type="button" class="ba-clear" data-op="clear-search" aria-label="Clear search" ${search ? '' : 'hidden'}>×</button>
        </div>
        <div class="ba-segments" role="group" aria-label="Product view">
          <button type="button" data-op="all-products" aria-pressed="${category !== '_basket'}">All products</button>
          <button type="button" data-op="in-order" aria-pressed="${category === '_basket'}">In order <span class="ba-basket-badge" id="basketBadge">0</span></button>
        </div>
      </div>
      <div class="ba-category" id="categoryWrap" ${category === '_basket' ? 'hidden' : ''}>
        <label class="ba-label" for="category">Category</label>
        <select id="category" aria-label="Category">
          <option value="">All categories</option>${cats.map(c => `<option value="${esc(c)}" ${category === c ? 'selected' : ''}>${esc(c)}</option>`).join('')}
        </select>
      </div>
      <div id="choices"></div>
      <div id="list" class="ba-list"></div>${dock()}
      ${prior() ? `<details class="ba-card ba-pad"><summary><span>Change history</span></summary>${history(prior())}</details><div class="ba-quiet-actions">${button('discard','Discard my edits','ba-link')}</div>` : ''}
      `, top);
    browse();
    count();
  }
  const facetLabels = {brand:'Brand',sweetness:'Sweetness',size:'Size',style:'Style',variant:'Flavor or variety'};
  function syncBrowseControls() {
    const basket = category === '_basket';
    el.querySelector('#categoryWrap').hidden = basket;
    el.querySelector('#category').value = basket ? browseCategory : category;
    el.querySelector('[data-op=all-products]').setAttribute('aria-pressed', String(!basket));
    el.querySelector('[data-op=in-order]').setAttribute('aria-pressed', String(basket));
    el.querySelector('[data-op=clear-search]').hidden = !search;
  }
  function setBrowseMode(basket) {
    if ((category === '_basket') === basket) return;
    if (category !== '_basket') browseCategory = category;
    category = basket ? '_basket' : browseCategory;
    search = ''; filters = {}; page = 0; facetsOpen = false;
    el.querySelector('#productSearch').value = '';
    browse(); count();
  }
  function browse() {
    syncBrowseControls();
    const terms = search.toLocaleLowerCase().trim().split(/\s+/);
    let list = category === '_basket' ? ids().map(product) : data.products;
    list = list.filter(p => p && (!category || category === '_basket' || category === p.category)
      && terms.every(t => [p.name,p.category,p.id,detail(p),facet(p,'sweetness')].join(' ').toLocaleLowerCase().includes(t)));
    const choices = [];
    const fields = category && category !== '_basket' ? ['brand','sweetness','size','style','variant'] : [];
    for (const field of fields) {
      const options = [...new Set(list.map(p => facet(p,field)).filter(Boolean))].sort((a,b)=>a.localeCompare(b,undefined,{numeric:true}));
      if (options.length > 1 || filters[field]) {
        const attr = `type="button" data-op="filter" data-field="${field}"`;
        const control = options.length <= 6 && options.every(v=>v.length<=24) ?
          `<div class="ba-filters" role="group" aria-label="${facetLabels[field]}">${options.map(v => `<button ${attr} data-value="${esc(v)}" aria-pressed="${filters[field] === v}">${esc(v)}</button>`).join('')}</div>` :
          `<select data-filter="${field}" aria-label="${facetLabels[field]}"><option value="">Any ${facetLabels[field].toLowerCase()}</option>${options.map(v => `<option value="${esc(v)}" ${filters[field] === v ? 'selected' : ''}>${esc(v)}</option>`).join('')}</select>`;
        choices.push(`<div class="ba-facet-group"><span>${facetLabels[field]}</span>${control}</div>`);
      }
      if (filters[field]) list = list.filter(p => facet(p,field) === filters[field]);
    }
    const active = Object.values(filters).filter(Boolean).length;
    el.querySelector('#choices').innerHTML = `<div class="ba-stack" style="gap:9px;padding:0">
      ${choices.length ? `<details id="facets" class="ba-facets" ${facetsOpen || active ? 'open' : ''}><summary><span>More filters${active ? ' · '+active+' active' : ''}</span></summary><div class="ba-facet-body">${choices.join('')}${active ? button('clear-filters','Clear filters','ba-link') : ''}</div></details>` : ''}
      <p class="ba-result-count" aria-live="polite">${list.length} ${category === '_basket' ? 'in order' : (list.length === 1 ? 'product' : 'products')}</p></div>`;
    const pages = Math.ceil(list.length / pageSize);
    page = Math.min(page, Math.max(0, pages-1));
    el.querySelector('#list').innerHTML = list.length ? rows(list.slice(page * pageSize, (page+1) * pageSize)) +
      (pages > 1 ? `<div class="ba-pagination"><button type="button" data-op="prev" ${page ? '' : 'disabled'}>Previous</button><small>Page ${page+1} of ${pages}</small><button type="button" data-op="next" ${page+1 < pages ? '' : 'disabled'}>Next</button></div>` : '') :
      `<div class="ba-card ba-empty"><b>${category === '_basket' ? 'Nothing selected yet' : 'No matching products'}</b><p>${category === '_basket' ? 'Add products to build your order.' : 'Try a different search or clear the filters.'}</p>${button(category === '_basket' ? 'all-products' : 'reset-browse',category === '_basket' ? 'Browse products' : 'Clear search and filters','ba-link')}</div>`;
  }
  function rows(list) {
    const groups = new Map();
    for (const p of list) {
      if (!p) continue;
      if (!groups.has(p.category)) groups.set(p.category, []);
      groups.get(p.category).push(p);
    }
    return [...groups.entries()].map(([name, items]) =>
      `<section class="ba-product-group"><h3 class="ba-group">${esc(name)}</h3>${items.map(p =>
        `<article class="ba-item ${qty(p.id) ? 'is-selected' : ''} ${before(p.id) && !qty(p.id) ? 'ba-removed' : ''}" data-product="${esc(p.id)}">${lineHTML(p)}</article>`).join('')}</section>`).join('');
  }
  function lineHTML(p) {
    const id = p.id, q = qty(id), previous = before(id), l = oldLine(id);
    const meta = l ? `<div class="ba-line-status"><span>Ordered <b>${l.qty}</b></span><span>Picked <b>${l.picked ?? '—'}</b></span><span>Delivered <b>${l.delivered ?? '—'}</b></span></div>` : '';
    const title = `<div class="ba-product-title"><b class="ba-name">${esc(p.name)}</b><small>${esc(detail(p))}</small>${meta}</div>`;
    if (stale.has(id)) return title + warn('Selection changed or retired. Clear this edit and choose again.') +
      button('undo', previous ? 'Restore original' : 'Clear selection');
    if (!products.has(id)) return title + '<small>Retired product · original line retained</small>';
    if (previous && !q) return title + `<div class="ba-row ba-delta is-removal"><del>${previous} · Removed</del>${button('undo','Undo removal')}</div>`;
    const quantity = `<div class="ba-stepper" role="group" aria-label="Quantity for ${esc(p.name)}">
      <button type="button" data-op="minus" aria-label="Decrease ${esc(p.name)}" ${q <= (previous ? 1 : 0) ? 'disabled' : ''}>−</button>
      <input type="number" inputmode="numeric" aria-label="Set total for ${esc(p.name)}" min="${previous ? 1 : 0}" max="9999" step="1" value="${q || ''}" placeholder="0">
      <button type="button" data-op="plus" aria-label="Add one ${esc(p.name)}" ${q >= 9999 ? 'disabled' : ''}>+</button>
      </div>`;
    return title + `<div class="ba-controls">${quantity}
      ${previous ? button('remove','Remove','ba-remove') : ''}
      </div>
      <div class="ba-error" role="alert"></div>
      <div class="ba-delta">${prior() && previous !== q ? delta('', previous, q) : ''}</div>`;
  }
  function count() {
    const chosen = ids().filter(id => qty(id));
    const n = chosen.length;
    const changes = prior() ? changed().length : 0;
    const c = el.querySelector('#count');
    c.innerHTML = `<strong>${n} ${n === 1 ? 'item' : 'items'}</strong>` +
      (prior() ? `<small>${changes} ${changes === 1 ? 'change' : 'changes'}</small>` :
        `<small>${n ? 'In your order' : 'Select products'}</small>`);
    if (lastCount !== null && lastCount !== n) {
      c.classList.remove('ba-count-pop');
      void c.offsetWidth;
      c.classList.add('ba-count-pop');
    }
    lastCount = n;
    const badge = el.querySelector('#basketBadge');
    if (badge) badge.textContent = String(n);
  }
  function change(article, raw, explicit = false) {
    const id = article.dataset.product;
    const n = Number(raw), input = article.querySelector('input');
    const zero = !n && before(id) && !explicit;
    const error = zero ? 'Tap Remove to cancel an existing line.' :
      (!/^\d*$/.test(String(raw)) || n > 9999 || input?.validity.badInput && !explicit ? 'Enter a whole count up to 9999.' : '');
    if (error) {
      input?.setCustomValidity(error);
      const errorEl = article.querySelector('.ba-error');
      if (errorEl) errorEl.textContent = error;
      return;
    }
    const focused = document.activeElement;
    const focusedOp = article.contains(focused) ? focused?.dataset?.op : null;
    stale.delete(id);
    draft.qty[id] = n;
    if (n) draft.saved[id] = products.get(id);
    else delete draft.saved[id];
    saveDraft();
    article.classList.toggle('is-selected', !!n);
    article.classList.toggle('ba-removed', !!before(id) && !n);
    // A correction that returns to the original amount no longer belongs in
    // the changed-lines preview. The full order remains available in Edit.
    if (view === 'review' && prior() && n === before(id)) {
      const group = article.closest('.ba-product-group');
      article.remove();
      if (group && !group.querySelector('[data-product]')) group.remove();
      if (!el.querySelector('[data-product]')) el.querySelector('#reviewLines').innerHTML = '<div class="ba-notice">No changes remain. Go back to edit products.</div>';
    // The stepper remains mounted for rapid repeated taps and keyboard focus.
    } else if (input && (n || !before(id)) && (n || (view !== 'review' && category !== '_basket') || !explicit)) {
      if (explicit) input.value = n || '';
      input.setCustomValidity('');
      article.querySelector('.ba-error').textContent = '';
      article.querySelector('[data-op=minus]').disabled = n <= (before(id) ? 1 : 0);
      article.querySelector('[data-op=plus]').disabled = n >= 9999;
      article.querySelector('.ba-delta').innerHTML = prior() && before(id) !== n ? delta('', before(id), n) : '';
    } else if (!n && !before(id) && (view === 'review' || category === '_basket')) {
      const group = article.closest('.ba-product-group');
      article.remove();
      if (group && !group.querySelector('[data-product]')) group.remove();
      if (view === 'edit') browse();
      else if (!el.querySelector('[data-product]')) el.querySelector('#reviewLines').innerHTML = '<div class="ba-notice">No items remain. Go back to add products.</div>';
    } else {
      article.innerHTML = lineHTML(product(id));
      if (focusedOp) {
        const next = article.querySelector('[data-op="' + focusedOp + '"]:not(:disabled)') ||
          article.querySelector('button:not(:disabled)');
        next?.focus({preventScroll:true});
      }
    }
    el.querySelector('#formError').textContent = '';
    count();
  }
  function dock() {
    const review = view === 'review';
    const text = review ? (prior() ? 'Save correction' : 'Submit order') : (prior() ? 'Preview changes' : 'Review order');
    return `<div class="ba-dock${review && prior()?.departedAt ? ' ba-after-warning' : ''}"><div class="ba-error" role="alert" id="formError"></div>
      <div class="ba-row"><div id="count" class="ba-count" aria-live="polite"></div>
        ${button(review ? 'submit' : 'review', text,'ba-primary', review ? 'submitBtn' : 'reviewBtn')}
      </div></div>`;
  }
  function review() {
    view = 'review';
    const list = (prior() ? changed() : ids()).map(product);
    paint(`${header(prior() ? 'Preview changes' : 'Review order')}
      ${prior() ? orderInfo(prior()) + late() : ''}
      <div class="ba-card ba-pad ba-review-meta">
        <div class="ba-row"><div><b>${esc(draft.staff)}</b><small>${esc(dateText(draft.date))}</small></div>
        ${button('back','Edit items','ba-link','editBtn')}</div>
        ${draft.notes ? `<p class="ba-notice">${esc(draft.notes)}</p>` : ''}
      </div>
      <div class="ba-review-overview"><h2>${prior() ? 'Changed products' : 'Items in your order'}</h2>
      <p class="ba-sub">${prior() ? 'Only changed quantities will be sent to the driver.' : 'Check the quantities before submitting.'}</p></div>
      <div class="ba-list" id="reviewLines">${rows(list)}</div>
      ${prior()?.departedAt ? '<label class="ba-confirm-late ba-notice ba-warn"><input type="checkbox" id="lateConfirmed"><span>I understand the driver has left and my additions may miss this delivery.</span></label>' : ''}
      ${dock()}`);
    count();
  }
  const invalidQty = () => el.querySelector('input[type=number]:invalid');
  function validation() {
    if (invalidQty()) {
      invalidQty().focus();
      return 'Check the marked quantity.';
    }
    if (!data.staff.includes(draft.staff)) { el.querySelector('#staff')?.focus(); return 'Select a staff member.'; }
    if (!draft.date) { el.querySelector('#orderDate')?.focus(); return 'Choose the requested day.'; }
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
    if (view === 'saved') return saved(data.orders.find(o => o.id === receipt.id) || receipt, receiptJustSaved);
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
      ${warn('Your order may already be saved. Retry the same request to check its receipt. It will not create a second order.')}
      <div class="ba-card ba-pad ba-order-card"><b>${esc(pending.payload.staff)}</b><small>${esc(dateText(draft.date))} · ${pending.payload.items.length} items</small></div>
      ${button('retry','Check confirmation','ba-primary','retryBtn')}`);
  }
  function confirmAction(title, message, accept, destructive = false) {
    if (typeof document.createElement !== 'function') return Promise.resolve(window.confirm(message));
    const dialog = document.createElement('dialog');
    if (typeof dialog.showModal !== 'function') return Promise.resolve(window.confirm(message));
    dialog.className = 'ba-dialog';
    dialog.setAttribute('aria-label', title);
    dialog.innerHTML = `<h2>${esc(title)}</h2><p>${esc(message)}</p><div class="ba-dialog-actions">
      <button type="button" data-choice="cancel" autofocus>Keep editing</button><button type="button" data-choice="accept" class="${destructive ? 'ba-danger' : 'ba-primary'}">${esc(accept)}</button></div>`;
    return new Promise(resolve => {
      const finish = result => { dialog.close(); dialog.remove(); resolve(result); };
      dialog.querySelector('[data-choice=cancel]').addEventListener('click',()=>finish(false));
      dialog.querySelector('[data-choice=accept]').addEventListener('click',()=>finish(true));
      dialog.addEventListener('cancel',event=>{event.preventDefault();finish(false);});
      document.body.appendChild(dialog);dialog.showModal();
    });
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
        && !await confirmAction('Check large quantities','At least one quantity is 100 or more. Make sure that is the total you intend to order.','Send order')) return;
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
    saved(order, true);
  }

  async function open(orderMode) {
    await load();
    pending = get('pending');
    if (pending) { draft = pending.draft; return retryScreen(); }
    if (orderMode === 'new') return start(null);
    if (orderMode === 'status' && latest()) return saved(latest());
    if (orderMode === 'correct') {
      if (latest()) return start(latest());
      view = 'empty';
      paint(`${header('No order to correct')}<div class="ba-card ba-empty"><p>Create a new order first, then make any corrections here.</p>${button('new','Create New Order','ba-primary','newOrder')}</div>`);
    } else home();
  }
  async function run(task, trigger = null, loading = 'Checking…') {
    if (busy) return;
    busy = true;
    const original = trigger?.innerHTML;
    if (trigger) { trigger.classList.add('is-busy'); trigger.innerHTML = `<span class="ba-wait">${esc(loading)}</span>`; }
    el.inert = true;
    el.setAttribute?.('aria-busy','true');
    try { await task(); }
    catch (error) {
      if (!data) paint(`${warn(error.message)}${button('home','Try again','ba-primary')}`);
      else Portal.toast(error.message);
    } finally {
      busy = false; el.inert = false; el.removeAttribute?.('aria-busy');
      if (trigger?.isConnected) { trigger.innerHTML = original; trigger.classList.remove('is-busy'); }
      else if (trigger) el.querySelector?.('h1')?.focus({preventScroll:true});
    }
  }
  function filter(field, value) {
    const order = ['brand','sweetness','size','style','variant'];
    for (const later of order.slice(order.indexOf(field)+1)) delete filters[later];
    filters[field] = filters[field] === value ? '' : value;
    facetsOpen = true; page = 0;
    browse();
  }
  el.addEventListener('input', e => {
    const t = e.target;
    if (t.matches('input[type=number]')) return change(t.closest('[data-product]'),t.value);
    if (t.id === 'productSearch') {
      if (invalidQty()) { t.value = search; return invalidQty().focus(); }
      search = t.value;
      if (category === '_basket' && search) {
        category = ''; browseCategory = '';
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
    if (t.id === 'category') {
      if (invalidQty()) { t.value = category; return invalidQty().focus(); }
      category = t.value; browseCategory = category;
      el.querySelector('#productSearch').value = search = '';
      filters = {}; facetsOpen = false;
      page = 0;
      return browse();
    }
    if (t.dataset.filter) { if (invalidQty()) return invalidQty().focus(); const field=t.dataset.filter; filter(field,t.value); el.querySelector('[data-filter="'+field+'"]')?.focus({preventScroll:true}); return; }
  });
  el.addEventListener('toggle', e => { if(e.target.id === 'facets') facetsOpen = e.target.open; }, true);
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
    if (['next','prev','filter','refresh','back','in-order','all-products','clear-search','reset-browse','clear-filters'].includes(op) && invalidQty()) return invalidQty().focus();
    if (op === 'all-products' || op === 'in-order') return setBrowseMode(op === 'in-order');
    if (op === 'clear-search' || op === 'reset-browse') {
      search = ''; filters = {}; facetsOpen = false; page = 0;
      if (op === 'reset-browse') category = browseCategory = '';
      el.querySelector('#productSearch').value = ''; browse(); el.querySelector('#productSearch').focus({preventScroll:true}); return;
    }
    if (op === 'clear-filters') { filters = {}; page = 0; return browse(); }
    if (op === 'filter') {
      const {field,value} = b.dataset;
      filter(field,value);
      Array.from(el.querySelectorAll('[data-op=filter]')).find(x=>x.dataset.field===field && x.dataset.value===value)?.focus({preventScroll:true});
      return;
    }
    if (op === 'next' || op === 'prev') {
      page += op === 'next' ? 1 : -1;
      browse();
      return el.querySelector('#list').scrollIntoView({block:'start',behavior:'auto'});
    }
    if (['home','new','correct','status'].includes(op)) return run(() => open(op),b);
    if (op === 'resume') return edit();
    if (op === 'back') { edit(false); window.scrollTo(0,editScroll); return; }
    if (op === 'discard') return run(async()=>{
      if (!await confirmAction('Discard this draft?','Your unsaved quantities will be removed from this device. Submitted orders are not affected.','Discard draft',true)) return;
      localStorage.removeItem(storageKey(draftKey()));
      return prior() ? home() : start(null, true);
    });
    if (op === 'refresh') return run(refresh,b,'Refreshing…');
    if (op === 'retry') return run(submit,b,'Checking…');
    if (op === 'review' || op === 'submit') {
      const msg = validation();
      el.querySelector('#formError').textContent = msg;
      if (msg) return;
      if (op === 'review') { editScroll = window.scrollY || 0; return review(); }
      return run(submit,b,'Sending…');
    }
  });
  run(open);
})();
