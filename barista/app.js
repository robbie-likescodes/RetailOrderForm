// Shop-scoped ordering and correction screens. The server is authoritative for access and totals.
(() => {
  'use strict';
  if (!window.Portal) return;
  const { el, esc, time } = Portal;
  const signing = Portal.requireSignature === true;
  const key = signing ? 'lake-otis.barista.signed.v1.' : 'lake-otis.barista.v1.';
  const pageSize = 18;
  let data, products, draft, receipt, pending, view = 'home';
  let category = '', search = '', filters = {}, page = 0, notice = '', busy = false;
  let updated = '', stale = new Set(), editScroll = 0, lastCount = null, notesOpen = false;
  let catalogState, basketState, previousFilters, signPad;
  const latest = () => data.orders.find(o => o.shop === data.shop);
  let shortages = new Map(), arrivals = new Map(), unavailable = new Map(), catalogLabels = new Set();
  const prior = () => draft?.order;
  const oldLine = id => prior()?.lines.find(l => l.id === id);
  const before = id => oldLine(id)?.qty || 0;
  const qty = id => draft.qty[id] || 0;
  const ids = () => Object.keys(draft.qty).filter(id => qty(id) || before(id));
  const changed = () => ids().filter(id => qty(id) !== before(id));
  const product = id => products.get(id) || oldLine(id) || draft.saved[id] || unavailable.get(id);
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
  function productTitle(p) {
    const split = p.name.indexOf(': ');
    const name = split > 0 ? p.name.slice(split + 2) : p.name;
    const brand = split > 0 ? p.name.slice(0,split) : p.brand;
    const metadata = [brand,p.variant,p.unit,p.pack].filter(v => v && v.toLowerCase() !== 'unit' &&
      !name.toLowerCase().includes(v.toLowerCase()));
    const detail = [...new Set(metadata)].join(' · ');
    return `<div class="ba-product-title"><b class="ba-name">${esc(name)}</b>${detail ? '<small>'+esc(detail)+'</small>' : ''}</div>`;
  }
  const dateText = date => new Date(date + 'T12:00:00Z').toLocaleDateString('en-US', {
    timeZone: 'UTC', weekday: 'short', month: 'short', day: 'numeric', year: 'numeric'
  });
  const signature = p => JSON.stringify([p.id, p.name, p.category, p.unit, p.pack, p.brand, p.variant]);
  const storageKey = name => key + data.shop + '.' + name;
  const draftKey = () => prior() ? 'revision.' + prior().id : 'draft';
  const get = name => {
    try { return JSON.parse(localStorage.getItem(storageKey(name))); } catch { return null; }
  };
  let draftTimer, syncing, lastClock, syncError = '';
  // Shared phones need quantities for recovery, never the previous signer or order history.
  function recoverableDraft() {
    if (!signing) return draft;
    const {staff,order,...copy} = draft;
    if (order) copy.order = {id:order.id, version:order.version, lines:order.lines.map(({id,qty})=>({id,qty}))};
    return copy;
  }
  function remember() {
    try { localStorage.setItem(storageKey(draftKey()), JSON.stringify(recoverableDraft())); }
    catch { Portal.toast('This draft could not be saved on the device. Keep this page open.'); }
  }
  function morningCopy() {
    const local = get('draft'), shared = data.morningDraft;
    // Pending changes belong to this device. Never replace them silently.
    if (local?.unsynced || local?.attempt) return local;
    if (!shared) return local?.draftVersion ? null : local;
    if (local?.draftVersion === shared.version && local.date === Portal.day()) return local;
    return {
      staff:'', notes:shared.notes, date:Portal.day(), draftVersion:shared.version,
      qty:Object.fromEntries(shared.items.map(p=>[p.id,p.qty])),
      saved:Object.fromEntries(shared.items.map(p=>[p.id,p]))
    };
  }
  const hasChanges = () => ids().length || draft.notes.trim() || draft.draftVersion;
  function syncText() {
    if (stale.size) return 'Check the marked items before saving this draft.';
    if (syncError) return syncError;
    if (draft.unsynced || draft.attempt) return 'Saving for morning…';
    if (draft.draftVersion) return Portal.temporary ? 'Practice draft saved until reload.' : 'Saved for the morning shift.';
    return 'Add items for the morning shift. Nothing sends automatically.';
  }
  function updateStatus() {
    const status = el.querySelector('#draftStatus');
    if (status) status.textContent = syncText();
    const retry = el.querySelector('#reloadDraft');
    if (retry) retry.hidden = !syncError;
  }
  function saveDraft() {
    if (!prior()) draft.localChanges = true;
    if (!prior() && closed()) {
      draft.unsynced = true;
      clearTimeout(draftTimer);
      if (!stale.size) draftTimer = setTimeout(backgroundSave, 450);
      updateStatus();
    }
    remember();
  }
  function backgroundSave() {
    flushDraft().catch(e => Portal.toast(e.message));
  }
  async function flushDraft() {
    clearTimeout(draftTimer);
    if (syncing) return syncing;
    if (!draft || prior() || (!draft.unsynced && !draft.attempt)) return;
    syncing = uploadChanges();
    try { await syncing; }
    finally { syncing = null; }
  }
  async function uploadChanges() {
    syncError = '';
    try {
      while (draft.unsynced || draft.attempt) {
        if (!draft.attempt) {
          if (stale.size) throw Error('Review changed products before saving.');
          draft.attempt = {requestId:Portal.id(),draftVersion:draft.draftVersion || null,
            items:ids().map(id=>({id,qty:qty(id)})),notes:draft.notes};
          draft.unsynced = false;
          remember();
        }
        const result = await Portal.send('saveDraft',draft.attempt);
        if (!result?.draftSaved) throw Error('Draft save was not confirmed.');
        data.morningDraft = result.morningDraft;
        draft.draftVersion = data.morningDraft?.version || null;
        if (!draft.unsynced) delete draft.localChanges;
        delete draft.attempt;
        if (!draft.unsynced && !data.morningDraft) localStorage.removeItem(storageKey('draft'));
        else remember();
      }
    } catch (error) {
      // A missing response may still have committed. Retry the identical request.
      if (error.status && error.status < 500) delete draft.attempt;
      draft.unsynced = true;
      remember();
      syncError = error.status === 409 ? 'Another phone changed this draft. Review the latest copy.' :
        'Save unconfirmed. Keep this page open and retry.';
      // A shop may pause an item while a closing shift is editing. Show
      // the affected line without discarding other unsaved selections.
      if (error.status === 409) {
        try {
          await load();
          if ((draft.draftVersion || null) === (data.morningDraft?.version || null)) {
            checkApproval();
            if (stale.size) {
              syncError = '';
              search = ''; filters = {}; page = 0;
              edit();
            }
          }
        } catch { /* Keep the unconfirmed draft and allow a retry. */ }
      }
      throw error;
    } finally { updateStatus(); }
  }
  async function load() {
    const result = await Portal.read();
    if (data && data.shop !== result.shop) throw new Error('Store changed. Reopen the Barista link.');
    data = result;
    lastClock = clockState();
    // The server supplies only inactive products this shop may see. Keep
    // them separate from orderable items, even if an ID appears in both.
    unavailable = new Map((data.unavailable || []).map(p => [p.id,p]));
    data.products = data.products.filter(p => !unavailable.has(p.id) && p.active !== false);
    products = new Map(data.products.map(p => [p.id, p]));
    if (topics.length) catalogLabels = new Set([...data.products,...unavailable.values()].map(topicKey));
    // Orders arrive newest first. Never skip an open or filled order to
    // resurrect an older shortage. An unrecorded delivery is not zero.
    const last = latest();
    shortages = new Map();
    if (last?.completedAt) {
      for (const line of last.lines) {
        if (unavailable.has(line.id)) continue;
        if (Number.isInteger(line.qty) && Number.isInteger(line.delivered) &&
            line.delivered >= 0 && line.qty > line.delivered) shortages.set(line.id,line);
      }
    }
    // Availability is decided by the shop catalog. Calendar dates (including
    // the first day) keep the preview and server in sync across DST changes.
    const today = Date.parse(Portal.day());
    arrivals = new Map([...products.values()].filter(p => {
      if (shortages.has(p.id) || !/^\d{4}-\d{2}-\d{2}$/.test(p.newSince)) return false;
      const age = (today - Date.parse(p.newSince)) / 86400000;
      return age >= 0 && age < 7;
    }).sort((a,b) => b.newSince.localeCompare(a.newSince)).map(p => [p.id,p]));
    updated = time(new Date().toISOString());
  }
  const button = (op, text, klass = '', id = '') =>
    `<button type="button" class="${klass}" data-op="${op}" ${id ? `id="${id}"` : ''}>${text}</button>`;
  const label = text => `<div class="ba-label">${esc(text)}</div>`;
  function paint(body, top = true) {
    signPad?.destroy();
    signPad = null;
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
  const itemCount = n => n + (n === 1 ? ' item' : ' items');
  const dateShort = d => d ? new Date(d + 'T12:00:00Z').toLocaleDateString('en-US', {
    timeZone:'UTC', weekday:'short', month:'short', day:'numeric'
  }) : '';
  const deliveryTitle = 'Same day delivery';
  const deadline = 'Orders must be in by 7 AM.';
  // Only a display hint. The server checks its own local time on each new order.
  const shopHour = new Intl.DateTimeFormat('en-GB',{timeZone:'America/Anchorage',hour:'2-digit',hourCycle:'h23'});
  const deviceClosed = () => Number(shopHour.format(Portal.now?.() || new Date())) >= 15;
  const clockState = () => Portal.day() + '/' + deviceClosed();
  const closed = () => lastClock === clockState() && typeof data?.orderingClosed === 'boolean' ?
    data.orderingClosed : deviceClosed();
  const nextDay = () => new Date(Date.parse(Portal.day()+'T00:00:00Z') + 86400000).toISOString().slice(0,10);
  function home(message = '') {
    view = 'home';
    draft = null;
    receipt = null;
    const o = latest(), stored = morningCopy();
    const previous = o && get('revision.' + o.id);
    const existing = o && !o.completedAt && o.date === Portal.day();
    const action = (op, title, desc, path, primary, id) =>
      `<button type="button" class="ba-action ${primary ? 'ba-primary' : ''}" data-op="${op}" id="${id}">
        <span class="ba-symbol">${icon(path)}</span><span><b>${esc(title)}</b><small>${esc(desc)}</small></span>
        <span class="ba-arrow" aria-hidden="true"></span></button>`;
    const draftCount = stored && Object.values(stored.qty).filter(n=>n>0).length;
    const title = stored ? (stored.draftVersion ? 'Resume morning draft' : 'Resume draft') :
      closed() ? 'Prepare morning draft' : 'New order';
    const create = action('new', title, stored ?
      itemCount(draftCount) + (stored.unsynced || stored.attempt ? ' · Save unconfirmed' : ' · Unsent') :
      closed() ? 'For ' + dateShort(nextDay()) : deliveryTitle+' · Due by 7 AM',
      'M12 5v14 M5 12h14', closed() || !existing || !!stored, 'newOrder');
    const correct = o?.completedAt ? '' : action('correct', previous ? 'Resume corrections' : 'Edit last order',
      previous ? 'Review unsent changes' : o ? 'Change quantities or add items' : 'Available after your first order',
      'M14 5H6a2 2 0 0 0-2 2v11a2 2 0 0 0 2 2h11a2 2 0 0 0 2-2v-6 M10 14l1-4 7-7 3 3-7 7z', existing && !stored && !closed(),'correctOrder');
    const summary = o ? `<div class="ba-card ba-pad ba-home-summary">
      <div class="ba-order-heading"><h2>${existing ? 'Today’s order' : 'Last order'}</h2>${status(o)}</div>
      <div class="ba-summary-meta">${esc(dateShort(o.date))} · ${itemCount(o.lines.filter(l=>l.qty>0).length)} · ${esc(o.staff)}</div>
      ${button('status','View order status' + icon('M9 5l7 7-7 7'),'ba-link')}</div>` : '';
    paint(`<section class="ba-home">
      <div class="ba-home-intro">
        <div>${header(data.shop, false)}<p class="ba-sub">${esc(dateText(Portal.day()))}</p></div>
        ${typeof Portal.changeStore === 'function' ? button('change-store','Change store','ba-link ba-change-store') : ''}
      </div>
      ${warn(message)}
      ${closed() ? '<p class="ba-sub">New orders are closed for today. The morning shift can review and submit your draft.</p>' :
        stored?.draftVersion ? '<p class="ba-sub">Your shift has a draft ready. Check quantities and submit when ready.</p>' : ''}
      ${existing && !stored && !closed() ? correct + create : create + correct}
      ${stored ? button('discard','Start fresh instead','ba-link') : ''}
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
      <div><b>${esc(dateText(o.date))}</b><small>Delivery</small></div>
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
      .sort((a,b) => b.revision - a.revision).map(e => `<details data-revision="${e.revision}" class="ba-card ba-pad" ${openLatest && e.revision === o.revision ? 'open' : ''}>
        <summary><span><b>${e.type === 'create' ? 'Original order' : 'Revision ' + e.revision}${e.late ? ' · After departure' : ''}</b>
        <small>${esc(e.actor)} · ${esc(time(e.at))}</small></span></summary>
        <ul class="ba-changes">${e.changes.map(c => `<li>${e.type === 'create' ? esc(c.name) + ' × ' + c.to : delta(c.name,c.from,c.to)}</li>`).join('')}</ul>
        </details>`).join('')}</div>`;
  }
  function fulfillment(o) {
    const lines = o.lines.filter(l => l.qty || l.picked || l.delivered);
    if (!lines.length) return '<p class="ba-notice">All items were removed.</p>';
    const totals = lines.map(l => {
      const short = l.delivered == null ? 0 : Math.max(0,l.qty-l.delivered);
      const problem = short ? short + ' short' : l.delivered == null && l.picked != null && l.picked < l.qty ? 'Partial pick' : '';
      return `<div class="ba-actual-line">
        <div class="ba-actual-name"><b>${esc(l.name)}</b>${problem ? `<span>${esc(problem)}</span>` : ''}</div>
        <div class="ba-actuals"><span>Ordered <b>${l.qty}</b></span><span>Picked <b>${l.picked ?? '—'}</b></span><span>Delivered <b>${l.delivered ?? '—'}</b></span></div>
        ${l.reason || l.deliveryReason ? `<small>${esc([l.reason,l.deliveryReason].filter(Boolean).join(' · '))}</small>` : ''}
      </div>`;
    }).join('');
    return `<section class="ba-card ba-actual"><h2>${itemCount(lines.length)}</h2>${totals}</section>`;
  }
  function saved(o, justSaved = false, preserve = false) {
    const scroll = window.scrollY || 0;
    const anchor = preserve && el.querySelector('#refreshBtn')?.getBoundingClientRect().top;
    const opened = preserve ? Array.from(el.querySelectorAll('.ba-history details[open]'),d=>d.dataset.revision) : [];
    view = 'saved';
    draft = null;
    receipt = o;
    const title = o.completedAt ? 'Delivery closed' : justSaved ? (o.revision > 1 ? 'Correction saved' : 'Order saved') : 'Order status';
    const latestOrder = latest()?.id === o.id;
    paint(`<div class="ba-receipt">${justSaved ? '<span class="ba-check" aria-hidden="true">'+icon('M5 12l4.5 4.5L19 7')+'</span>' : ''}
      ${header(title)}</div>
      ${orderInfo(o)}
      ${o.completedAt ? '<p class="ba-sub">Contact the office for changes to a completed delivery.</p>' : !latestOrder ? warn('A newer order is available. Open Home to see the latest order.') : ''}
      <div class="ba-inline-actions">${o.completedAt || !latestOrder ? '' : button('correct','Edit this order','ba-primary','correctOrder')}
      ${button('refresh','Refresh status','','refreshBtn')}</div>
      ${fulfillment(o)}
      <h2>Order history</h2>${history(o)}`, !preserve);
    if (preserve) {
      for (const d of el.querySelectorAll('.ba-history details')) d.open=opened.includes(d.dataset.revision);
      const offset = el.querySelector('#refreshBtn').getBoundingClientRect().top - anchor;
      window.scrollTo(0,scroll ? Math.max(0,(window.scrollY || 0)+offset) : 0);
      Portal.toast('Status updated.');
    }
  }
  function start(order, fresh = false) {
    if (order?.completedAt) return saved(order);
    const resume = !fresh && (order ? get('revision.' + order.id) : morningCopy());
    syncError = '';
    draft = resume || { staff: '', date: order?.date || Portal.day(), notes: '', order, qty: {}, saved: {} };
    // Legacy drafts could contain a selected future date. Keep their products.
    if (resume) {
      if (!order && draft.date !== Portal.day()) draft.staff = '';
      draft.date = order?.date || Portal.day();
    }
    if (!resume && order) for (const l of order.lines) {
      draft.qty[l.id] = l.qty;
      draft.saved[l.id] = products.get(l.id) || l;
    }
    category = order ? '_basket' : '';
    catalogState = emptyBrowser();
    basketState = {...emptyBrowser(),category:'_basket'};
    previousFilters = null;
    notesOpen = !!draft.notes;
    editScroll = 0;
    lastCount = null;
    search = '';
    filters = {};
    page = 0;
    notice = '';
    if (resume && order && order.version !== prior().version) reconcile(order);
    else if (resume && order && signing) draft.order = order;
    if (resume && !order && ids().length) category = '_basket';
    checkApproval();
    edit();
    if (!order && (draft.attempt || (draft.unsynced && !stale.size))) backgroundSave();
    else if (!order && closed() && (!draft.draftVersion || draft.localChanges) && hasChanges()) saveDraft();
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
    if (!signing && !data.staff.includes(draft.staff)) draft.staff = data.staff.length === 1 ? data.staff[0] : '';
  }
  function reorderState(line) {
    const {id} = line, p = products.get(id);
    const missing = line.qty - line.delivered, current = qty(id);
    const allowed = p && signature(p) === signature(line) && !stale.has(id);
    const previous = draft.reorders?.[id];
    const undo = previous?.source === latest().id && current === missing &&
      Number.isInteger(previous.from) && previous.from >= 0 && previous.from < current;
    return {allowed, missing, current, undo, remaining: missing - current};
  }
  function reorderRow(line) {
    const {id, name, category, delivered} = line;
    const {allowed, current, undo, remaining} = reorderState(line);
    const syrup = category === 'Syrups' && !/\b(pump|syrup)\b/i.test(name);
    const title = productTitle(syrup ? {...line,name:name+' syrup'} : line);
    const reason = line.reason === 'Out of stock' && line.picked < line.qty ?
      ' · <span class="ba-stock-reason">Out of stock</span>' : '';
    const check = icon('M5 12l4 4L19 6');
    let action;
    if (!allowed) action = '<small class="ba-unavailable">Check with the office</small>';
    else if (undo) action = `<button type="button" class="ba-again-undo" data-op="undo-reorder" data-id="${esc(id)}" aria-label="Undo request for ${esc(name)}">
        <span>${check}${current} in order</span>Undo</button>`;
    else if (remaining > 0) action = `<button type="button" data-op="reorder" data-id="${esc(id)}" aria-label="Add ${remaining} ${esc(name)} to this order">
        Add ${remaining}${current ? '<small>'+current+' in order</small>' : ''}</button>`;
    else action = `<span class="ba-included">${check}${current} in order</span>`;
    return `<div class="ba-again-info">${title}
      <small>${delivered} of ${line.qty} delivered${reason}</small></div>${action}`;
  }
  function reorderPanel() {
    if (prior() || !shortages.size) return '';
    const rows = [...shortages.values()].map(line =>
      `<div class="ba-again-row" data-short="${esc(line.id)}">${reorderRow(line)}</div>`);
    const extra = rows.length - 2;
    return `<section class="ba-reorder" aria-labelledby="againHeading">
      <div class="ba-again-heading"><h2 id="againHeading">${icon('M3 11a9 9 0 1 1 3 7M3 4v7h7')}Request again</h2>
        <small>${esc(dateShort(latest().date))}</small></div>
      ${rows.slice(0,2).join('')}
      ${extra > 0 ? `<details><summary><span>${extra} more ${extra===1?'item':'items'} from last time</span></summary>${rows.slice(2).join('')}</details>` : ''}
    </section>`;
  }
  function syncReorder(id, focus = false) {
    if (view !== 'edit' || prior() || !shortages.has(id)) return;
    const row = Array.from(el.querySelectorAll('[data-short]')).find(r=>r.dataset.short===id);
    if (!row) return;
    row.innerHTML = reorderRow(shortages.get(id));
    if (focus) row.querySelector('button')?.focus({preventScroll:true});
  }
  function requestAgain(id, reverse) {
    if (view !== 'edit' || prior() || !shortages.has(id)) return;
    if (invalidQty()) return invalidQty().focus();
    const line = shortages.get(id);
    const {allowed, missing, current, undo, remaining} = reorderState(line);
    if (!allowed || (reverse ? !undo : remaining <= 0)) return;
    if (!reverse && !current && ids().length >= 100) return Portal.toast('There are already 100 products in this order.');
    const target = reverse ? draft.reorders[id].from : missing;
    if (!reverse) {
      draft.reorders ??= {};
      draft.reorders[id] = {source:latest().id,from:current};
    }
    setQuantity(id, target, !reverse);
    browse();
    count();
    syncReorder(id,true);
    el.querySelector('#formError').textContent = '';
    Portal.toast(reverse ? 'Request undone.' : `Added ${remaining} × ${line.name}.`);
  }
  function newItemRow(p) {
    const id = esc(p.id), name = esc(p.name), n = qty(p.id);
    const label = '<div class="ba-again-info">' + productTitle(p) + '</div>';
    if (stale.has(p.id)) return label + '<small class="ba-unavailable">Check in order</small>';
    const plus = `<button type="button" data-op="new-plus" data-id="${id}" aria-label="Add ${name} from new items" ${n >= 9999 ? 'disabled' : ''}>${n ? '+' : 'Add'}</button>`;
    if (!n) return label + plus;
    return label + `<div class="ba-new-qty" role="group" aria-label="${name} in order">
      <button type="button" data-op="new-minus" data-id="${id}" aria-label="Decrease ${name} from new items">−</button>
      <span aria-live="polite" aria-atomic="true">${n}</span>${plus}</div>`;
  }
  function newItemsPanel() {
    if (prior() || !arrivals.size) return '';
    const rows = [...arrivals.values()].map(p =>
      `<div class="ba-again-row" data-new="${esc(p.id)}">${newItemRow(p)}</div>`);
    const extra = rows.length - 2;
    return `<section class="ba-new-items" aria-labelledby="newItemsHeading">
      <div class="ba-again-heading"><h2 id="newItemsHeading">${icon('M10 3l2.4 6.6L19 12l-6.6 2.4L10 21l-2.4-6.6L1 12l6.6-2.4L10 3M19 2v6m-3-3h6')}New items</h2></div>
      ${rows.slice(0,2).join('')}
      ${extra > 0 ? `<details><summary><span>${extra} more new ${extra===1?'item':'items'}</span></summary>${rows.slice(2).join('')}</details>` : ''}
    </section>`;
  }
  function syncNewItem(id, op) {
    if (view !== 'edit' || prior() || !arrivals.has(id)) return;
    const row = Array.from(el.querySelectorAll('[data-new]')).find(r=>r.dataset.new===id);
    if (!row) return;
    row.innerHTML = newItemRow(arrivals.get(id));
    if (op) (row.querySelector('[data-op="'+op+'"]:enabled') ||
      row.querySelector('button:enabled'))?.focus({preventScroll:true});
  }
  function adjustNewItem(id, op) {
    if (view !== 'edit' || prior() || !arrivals.has(id) || stale.has(id)) return;
    if (invalidQty()) return invalidQty().focus();
    const n = qty(id) + (op === 'new-plus' ? 1 : -1);
    if (n < 0 || n > 9999) return;
    if (!qty(id) && ids().length >= 100) return Portal.toast('There are already 100 products in this order.');
    setQuantity(id,n);
    syncNewItem(id,op);
    browse();
    count();
    el.querySelector('#formError').textContent = '';
  }
  function form() {
    const staff = signing ? '' : data.staff.map(s => `<option ${draft.staff === s ? 'selected' : ''} value="${esc(s)}">${esc(s)}</option>`).join('');
    const identity = !signing && data.staff.length === 1;
    const person = icon('M16 8a4 4 0 1 1-8 0 4 4 0 0 1 8 0M4 21v-1a6 6 0 0 1 6-6h4a6 6 0 0 1 6 6v1');
    return `<section class="ba-form" aria-label="Order details">
      <div class="ba-fields">
        ${!prior() && closed() ? '<div class="ba-field ba-fixed"><span><small>Draft for</small>'+esc(dateShort(nextDay()))+'</span></div>' : signing ? '' :
        `<div class="ba-field ${identity ? 'ba-fixed' : ''}">${person}<span><small>${prior() ? 'Corrected by' : 'Placed by'}</small><span id="staffName">${esc(draft.staff || 'Select staff')}</span></span>
          ${identity ? '' : `<select id="staff" required aria-label="${prior() ? 'Corrected by' : 'Placed by'}"><option value="">Select staff</option>${staff}</select>`}
        </div>`}
        <div class="ba-field ba-fixed ba-delivery"><span>${prior() ?
          '<small>Original delivery</small>'+esc(dateShort(prior().date)) :
          deliveryTitle+'<small>'+deadline+'</small>'}</span></div>
      </div>
      ${prior() ? `<details class="ba-previous"><summary><span>${status(prior())} · Revision ${prior().revision}</span></summary>${orderInfo(prior())}</details>` :
        `<details class="ba-notes-field" ${notesOpen ? 'open' : ''}><summary><span id="noteLabel">${draft.notes ? 'Order notes' : 'Add notes (optional)'}</span></summary>
          <textarea id="orderNotes" maxlength="400" rows="2" placeholder="For the office or driver" aria-label="Order notes">${esc(draft.notes)}</textarea></details>`}
    </section>`;
  }
  const late = () => prior()?.departedAt ?
    warn('The driver left at ' + time(prior().departedAt) + '. Additions may miss this delivery.') : '';
  const draftStatus = () => prior() || (!closed() && !syncError && !draft.unsynced) ? '' :
    `<div class="ba-notice"><span role="status" id="draftStatus">${esc(syncText())}</span>
      <button class="ba-link" type="button" id="reloadDraft" data-op="reload-morning" ${syncError ? '' : 'hidden'}>Load latest draft</button></div>`;
  function edit(top = true) {
    view = 'edit';
    const cats = [...new Set(data.products.map(p => p.category))];
    paint(`${header(prior() ? 'Order corrections' : closed() ? 'Morning draft' : 'New order')}
      ${late()}${warn(notice)}${draftStatus()}
      ${stale.size ? '<div data-stale-note>'+warn('Some products changed. Check the marked items in your order.')+'</div>' : ''}
      ${reorderPanel()}
      ${newItemsPanel()}
      ${form()}
      <div class="ba-toolbar">
        <div class="ba-segments" role="group" aria-label="Product view">
          <button type="button" data-op="all-products" aria-pressed="${category !== '_basket'}">All products</button>
          <button type="button" data-op="in-order" aria-pressed="${category === '_basket'}">In order <span class="ba-basket-badge" id="basketBadge">0</span></button>
        </div>
        <div class="ba-search-row">
          <div class="ba-search">${icon('M10.5 4a6.5 6.5 0 1 0 0 13a6.5 6.5 0 0 0 0-13 M15.5 15.5L21 21').replace('<svg ','<svg class="ba-search-mark" ')}
            <input id="productSearch" type="search" enterkeyhint="search" autocapitalize="none" spellcheck="false" autocomplete="off" value="${esc(search)}" placeholder="Find a product" aria-label="Find a product">
            <button type="button" class="ba-clear" data-op="clear-search" aria-label="Clear search" ${search ? '' : 'hidden'}>${icon('M7 7l10 10M7 17L17 7')}</button>
          </div>
          <button id="filterBtn" class="ba-filter-btn" type="button" data-op="filters" aria-label="Filter products" aria-haspopup="dialog">${icon('M3 7h4m4 0h10M3 17h10m4 0h4M11 7a2 2 0 1 1-4 0 2 2 0 0 1 4 0M17 17a2 2 0 1 1-4 0 2 2 0 0 1 4 0')}</button>
        </div>
      </div>
      <dialog id="categoryWrap" class="ba-sheet" aria-labelledby="filterTitle">
        <div class="ba-sheet-head"><h2 id="filterTitle">Filter products</h2>${button('cancel-filters','Cancel','ba-link')}</div>
        <div class="ba-sheet-body"><label for="category">Category</label>
          <select id="category" aria-label="Category"><option value="">All categories</option>
          ${cats.map(c => `<option value="${esc(c)}" ${category === c ? 'selected' : ''}>${esc(c)}</option>`).join('')}</select>
          <div id="choices"></div>
        </div>
        <div class="ba-sheet-footer">${button('clear-filters','Reset','ba-link')}${button('apply-filters','Show results','ba-primary','useFilters')}</div>
      </dialog>
      <div class="ba-results"><div id="activeFilters"></div><div id="resultCount" role="status" aria-atomic="true"></div></div>
      <div id="list" class="ba-list"></div>
      ${Portal.temporary ? '' : `<div class="ba-foot"><span>Updated ${esc(updated)}</span>${button('refresh','Refresh','ba-link','refreshBtn')}</div>`}
      ${prior() ? `<details class="ba-card ba-pad"><summary><span>Change history</span></summary>${history(prior())}</details><div class="ba-quiet-actions">${button('discard','Discard my edits','ba-link')}</div>` : ''}
      ${dock()}`, top);
    browse();
    count();
    const sheet = el.querySelector('#categoryWrap');
    sheet.addEventListener('cancel',e=>{ e.preventDefault(); finishFilters(false); });
    sheet.addEventListener('click',e=>{
      if(e.target===sheet && sheet.getBoundingClientRect) {
        const r=sheet.getBoundingClientRect();
        if(e.clientX<r.left || e.clientX>r.right || e.clientY<r.top || e.clientY>r.bottom)finishFilters(false);
      }
    });
  }
  const facetLabels = {brand:'Brand',sweetness:'Sweetness',size:'Size',style:'Style',variant:'Flavor or variety'};
  const emptyBrowser = () => ({category:'',search:'',filters:{},page:0,scroll:0});
  function position() {
    return {category,search,filters:{...filters},page,scroll:window.scrollY || 0};
  }
  function restore(position) {
    ({category,search,filters,page}=position);
    el.querySelector('#productSearch').value=search;
    browse();
    window.scrollTo(0,position.scroll);
  }
  function setBrowseMode(basket) {
    if ((category === '_basket') === basket) return;
    if (basket) { catalogState=position(); restore(basketState); }
    else { basketState=position(); restore(catalogState); }
    const list=el.querySelector('#list');
    list.classList.remove('ba-reveal');
    void list.offsetWidth;
    list.classList.add('ba-reveal');
    count();
  }
  function showFilters() {
    previousFilters=position();
    const dialog=el.querySelector('#categoryWrap');
    dialog.showModal();
    el.querySelector('.ba-sheet-body').scrollTop=0;
  }
  function finishFilters(apply) {
    const dialog=el.querySelector('#categoryWrap');
    dialog.close();
    if (!apply && previousFilters) restore(previousFilters);
    else {
      browse();
      if (previousFilters && previousFilters.scroll > 0) revealResults();
    }
    previousFilters=null;
    el.querySelector('#filterBtn').focus({preventScroll:true});
  }
  function revealResults() {
    const toolbar=el.querySelector('.ba-toolbar');
    const results=el.querySelector('.ba-results');
    if(!toolbar?.getBoundingClientRect || !results?.getBoundingClientRect) return;
    const rect=results.getBoundingClientRect(),edge=toolbar.getBoundingClientRect().bottom;
    if(rect.top<edge-3)window.scrollTo(0,Math.max(0,(window.scrollY||0)+rect.top-edge-6));
  }
  // Extra words are for lookup only. Always render and submit the shop's own row.
  const aliases = {
    2:'skim nonfat non fat', 3:'half n half', 4:'heavy whipping whip', 5:'whipped cream cans',
    6:'concentrate 16oz', 9:'cold brew grounds grinds preground', 11:'decaf beans',
    13:'nitro cans', 33:'cream base', 49:'12oz 16oz 20oz hot cup lids',
    64:'dark mocha powder cocoa', 65:'white chocolate powder white mocha', 66:'milk chocolate mocha powder cocoa',
    67:'7.75 inch', 68:'9 inch colossal multicolor', 69:'10.25 inch giant wrapped', 70:'12 inch',
    71:'boba straws', 74:'oatmilk', 109:'banana nut', 120:'breakfast sandwich',
    121:'breakfast sandwich', 122:'breakfast sandwich', 123:'ham and cheese sandwich',
    124:'turkey sandwich', 129:'spiced chai', 136:'sugar in the raw',
    146:'mexican mocha powder', 147:'frontline', 155:'seltzer sparkling water',
    157:'sunny d', 167:'dog bones biscuits', 170:'shot glasses', 175:'cold foam frother',
    182:'cold brew felt filters', 191:'post it postit notes', 192:'notepad',
    193:'ink pens ballpoint zebra', 195:'permanent markers', 196:'permanent markers',
    197:'receipt printer paper thermal rolls register', 198:'terminal receipt printer paper thermal rolls',
    205:'down degreaser', 217:'cruizin caps splash sticks', 218:'cup sleeves',
    219:'drink trays cup carriers', 220:'clear', 221:'clear', 222:'8 12 cup',
    224:'plastic', 225:'plastic', 226:'plastic', 230:'zip top ziplock gallon',
    231:'zip top ziplock', 232:'aluminum foil', 233:'cling wrap saran wrap',
    260:'toasted marshmallow', 262:'natural hawaiian salted caramel', 275:'dragonfruit',
    359:'passionfruit', 379:'0.25oz', 380:'eggnog', 386:'whipped cream chargers',
    420:'ice salt', 421:'clean towels', 423:'egro cleaner', 425:'green apple boba',
    427:'cold brew gallon jug', 429:'stirrers', 430:'whip dispenser', 435:'boba strainer',
    436:'squeeze bottle', 437:'squeeze bottle', 438:'vitamix plunger', 439:'pairs of scissors shears',
    440:'packing tape', 441:'bandaids', 447:'specials menu list', 448:'specials menu list',
    468:'copy paper plain printing copier paper ream', 471:'kcups coffee pods keurig'
  };
  function alternate(p) {
    if (p.category==='Cups' && /Cold/.test(p.name)) return 'ice iced clear';
    if (p.category==='Lids' && /Cold/.test(p.name)) {
      return 'ice iced clear '+(Number(p.id)>=50 && Number(p.id)<=52 ? '12oz 16oz 24oz 12 24' : '');
    }
    if (p.category==='Food Coloring') return 'food dye';
    return aliases[p.id] || '';
  }
  const normalize = text => String(text??'').replace(/₂/g,'2').normalize('NFKD').replace(/[\u0300-\u036f]/g,'')
    .toLowerCase().replace(/\b(?:sf|sugar[ -]*free|zero[ -]*sugar)\b/g,' sugarfree ')
    .replace(/\bsharpies\b/g,'sharpie').replace(/\b(?:and|of)\b|&/g,' ')
    .replace(/\begg[ -]*nog\b/g,'egg nog')
    .replace(/(\d)[ -]?(?:ounces?|oz)\b/g,'$1oz').replace(/(\d)\s+(ml|lb|liter)\b/g,'$1$2')
    .replace(/[^a-z0-9]+/g,' ').trim();
  function includesTerm(hay, term) {
    // Short words inside longer labels are often unrelated (pens / dispenser,
    // ice / office). Preserve partial product numbers and unit lookups.
    if (/^(?:[a-z]{1,3}|pens)$/.test(term) && !/^(?:oz|ml|lb)$/.test(term)) {
      return hay.split(' ').some(w=>w.startsWith(term));
    }
    if (hay.includes(term)) return true;
    if (term.length<4 || !term.endsWith('s')) return false;
    const singular = term.endsWith('ies') ? term.slice(0,-3)+'y' :
      /(?:ches|sses|xes|shes)$/.test(term) ? term.slice(0,-2) : term.slice(0,-1);
    const words=hay.split(' ');
    return words.includes(singular) || words.includes(term.slice(0,-1));
  }
  const searchIndex = new WeakMap();
  function indexed(p) {
    if (!searchIndex.has(p)) {
      const name=normalize(p.name), variant=normalize(p.variant);
      const hay=[name,variant,normalize(p.brand),normalize(p.category),normalize(unit(p)),
        normalize(facet(p,'sweetness')),p.id,normalize(alternate(p))].join(' ');
      searchIndex.set(p,{name,variant,hay});
    }
    return searchIndex.get(p);
  }
  function searchProducts(list) {
    const query=normalize(search);
    if (!query) return list;
    const terms=query.split(' ');
    return list.map(p=>{
      const {name,variant,hay}=indexed(p);
      if(!terms.every(t=>includesTerm(hay,t)))return null;
      const score=name===query || p.id===query ? 0 : variant===query ? 1 : name.startsWith(query) ? 2 :
        terms.every(t=>hay.split(' ').includes(t)) ? 3 : 4;
      return {p,score};
    }).filter(Boolean).sort((a,b)=>a.score-b.score).map(match=>match.p);
  }
  // Suggestions are optional, shop-supplied text. They have no product ID and
  // cannot generate a line, change a count, or make an empty order valid.
  const topics = Portal.officeRequests || [];
  const topicKey = t => t.category + '|' + normalize(t.name);
  const notePrefix = topic => 'Office review requested • '+topic.name+' × ';
  function requestLine(topic) {
    const prefix=notePrefix(topic);
    return draft.notes.split('\n').find(s=>s.startsWith(prefix) && /^\d{1,4}$/.test(s.slice(prefix.length)));
  }
  function officePanel() {
    const query=normalize(search);
    if (!topics.length || prior() || category==='_basket' || query.length<3 || Object.values(filters).some(Boolean)) return '';
    const terms=query.split(' ');
    const hits=topics.filter(t=>{
      const hay=normalize(t.name+' '+(t.terms || ''));
      return (!category || category===t.category) && terms.every(word=>includesTerm(hay,word)) &&
        (requestLine(t) || !catalogLabels.has(topicKey(t)));
    });
    if (!hits.length) return '';
    const controls=hits.map(t=>{
      const i=topics.indexOf(t), name=esc(t.name), line=requestLine(t);
      return `<div class="ba-request">
        <b>${name}</b>
        <div class="ba-request-actions">
          ${line ? '<small>In notes × '+esc(line.slice(notePrefix(t).length))+'</small>' :
            `<label>Qty <input id="topic${i}" aria-label="Requested quantity of ${name}" inputmode="numeric" type="text" maxlength="4" value="1"></label>`}
          <button type="button" data-op="office-note" data-topic="${i}" aria-label="${line?'Remove note for':'Add note for'} ${name}">${line?'Remove':'Add note'}</button>
        </div></div>`;
    }).join('');
    return `<section class="ba-card ba-pad ba-office"><h3>Ask the office</h3>
      <small>These requests go in your notes for approval. Include at least one catalog item to submit an order.</small>${controls}</section>`;
  }
  function officeNote(index) {
    const topic=topics[index];
    if (!topic || prior() || view!=='edit' || category==='_basket') return;
    const line=requestLine(topic);
    if (!line && catalogLabels.has(topicKey(topic))) return;
    let value;
    if (line) value=draft.notes.split('\n').filter(s=>s!==line).join('\n');
    else {
      const field=el.querySelector('#topic'+index);
      if (!field || !/^[1-9]\d{0,3}$/.test(field.value.trim())) {
        field?.focus();
        return Portal.toast('Enter a quantity from 1 to 9,999.');
      }
      value=[draft.notes,notePrefix(topic)+field.value.trim()].filter(Boolean).join('\n');
      if (value.length>400) return Portal.toast('Shorten your order notes to fit this request.');
    }
    const notes=el.querySelector('#orderNotes');
    notes.value=value;
    setNotes(value);
    browse();
    el.querySelector('[data-topic="'+index+'"]')?.focus({preventScroll:true});
    Portal.toast(line?'Request removed from notes.':'Added to order notes for office review.');
  }
  function setNotes(value) {
    draft.notes=value;
    el.querySelector('#noteLabel').textContent=value ? 'Order notes' : 'Add notes (optional)';
    saveDraft();
  }
  function browse() {
    const basket=category==='_basket';
    const searchBox=el.querySelector('#productSearch');
    searchBox.placeholder=basket?'Search this order':'Find a product';
    searchBox.setAttribute('aria-label',searchBox.placeholder);
    el.querySelector('#filterBtn').hidden=basket;
    el.querySelector('#category').value=basket?'':category;
    el.querySelector('[data-op=all-products]').setAttribute('aria-pressed',String(!basket));
    el.querySelector('[data-op=in-order]').setAttribute('aria-pressed',String(basket));
    el.querySelector('[data-op=clear-search]').hidden=!search;
    const catalog = !basket && normalize(search) && unavailable.size ?
      [...data.products,...unavailable.values()] : data.products;
    let list=basket ? ids().map(product).filter(Boolean) : catalog.filter(p=>!category || p.category===category);
    const choices=[];
    const fields=category && !basket ? Object.keys(facetLabels) : [];
    for (const field of fields) {
      const options=[...new Set(list.map(p=>facet(p,field)).filter(Boolean))].sort((a,b)=>a.localeCompare(b,undefined,{numeric:true}));
      if (options.length>1 || filters[field]) {
        const attr=`type="button" data-op="filter" data-field="${field}"`;
        const control=options.length<=6 && options.every(v=>v.length<=24) ?
          `<div class="ba-filters" role="group" aria-label="${facetLabels[field]}">${options.map(v=>`<button ${attr} data-value="${esc(v)}" aria-pressed="${filters[field]===v}">${esc(v)}</button>`).join('')}</div>` :
          `<select data-filter="${field}" aria-label="${facetLabels[field]}"><option value="">Any ${facetLabels[field].toLowerCase()}</option>${options.map(v=>`<option value="${esc(v)}" ${filters[field]===v?'selected':''}>${esc(v)}</option>`).join('')}</select>`;
        choices.push(`<div class="ba-facet-group"><span>${facetLabels[field]}</span>${control}</div>`);
      }
      if (filters[field]) list=list.filter(p=>facet(p,field)===filters[field]);
    }
    list=searchProducts(list);
    el.querySelector('#choices').innerHTML=choices.length ? `<div class="ba-facet-body">${choices.join('')}</div>` : '';
    el.querySelector('#useFilters').textContent='Show '+list.length+(list.length===1?' product':' products');
    const active = [basket?'':category,...Object.values(filters)].filter(Boolean);
    el.querySelector('#filterBtn').classList.toggle('filtered',active.length>0);
    el.querySelector('#activeFilters').innerHTML=active.length ?
      `<button type="button" data-op="reset-facets" class="ba-chip" aria-label="Clear category and filters">${esc(active.join(' · '))} <span aria-hidden="true">×</span></button>` : '';
    el.querySelector('#resultCount').textContent=list.length ? (basket ? itemCount(list.length) : list.length+(list.length===1?' product':' products')) : '';
    const pages=Math.ceil(list.length/pageSize);
    page=Math.min(page,Math.max(0,pages-1));
    const end=(page+1)*pageSize;
    const more=Math.min(pageSize,list.length-end);
    const out=el.querySelector('#list');
    const basketMiss=basket && search.trim();
    const office=officePanel();
    out.innerHTML=list.length ? rows(list.slice(0,end))+
      (more>0 ? `<button data-op="next" type="button" class="ba-more">Show ${more} more</button>` : '')+office : office ||
      `<div class="ba-card ba-empty"><b>${basketMiss?'No match in this order':basket?'Nothing selected yet':'No matching products'}</b>
       ${basketMiss ? button('find-all','Search all products','ba-link') : basket ? button('all-products','Browse products','ba-link') : button('reset-browse','Clear search and filters','ba-link')}</div>`;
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
        `<article class="ba-item ${unavailable.has(p.id) ? 'is-paused' : qty(p.id) ? 'is-selected' : ''} ${before(p.id) && !qty(p.id) ? 'ba-removed' : ''}" data-product="${esc(p.id)}">${lineHTML(p)}</article>`).join('')}</section>`).join('');
  }
  function lineHTML(p) {
    const id = p.id, q = qty(id), previous = before(id), l = oldLine(id);
    const meta = l ? `<div class="ba-line-status">
      <span>Ordered <b>${l.qty}</b></span><span>Picked <b>${l.picked ?? '—'}</b></span><span>Delivered <b>${l.delivered ?? '—'}</b></span>
      ${previous ? button('remove','Remove','ba-remove') : ''}</div>` : '';
    const title = productTitle(p);
    if (unavailable.has(id)) {
      const reason = unavailable.get(id).reason || 'Unavailable';
      const detail = stale.has(id) ? q + ' in draft' : previous ? previous + ' originally ordered' : '';
      return title + '<div class="ba-pause-reason">' + esc(reason) + '</div>' +
        (detail ? '<div class="ba-paused-detail"><small>'+detail+'</small>' +
          (stale.has(id) ? button('undo',previous ? 'Restore original' : 'Remove from draft') : '')+'</div>' : '');
    }
    if (stale.has(id)) return title + button('undo',previous ? 'Restore original' : 'Clear selection') +
      warn('Product changed or retired. Clear this edit and choose again.');
    if (!products.has(id)) return title + '<small>Retired product · original line retained</small>';
    if (previous && !q) return title + button('undo','Undo removal') +
      `<div class="ba-delta is-removal"><del>${previous}</del> · Removed</div>`;
    const quantity = `<div class="ba-stepper" role="group" aria-label="Quantity for ${esc(p.name)}">
      <button type="button" data-op="minus" aria-label="Decrease ${esc(p.name)}" ${q <= (previous ? 1 : 0) ? 'disabled' : ''}>−</button>
      <input type="number" inputmode="numeric" aria-label="Set total for ${esc(p.name)}" min="${previous ? 1 : 0}" max="9999" step="1" value="${q || ''}" placeholder="0">
      <button type="button" data-op="plus" aria-label="Add one ${esc(p.name)}" ${q >= 9999 ? 'disabled' : ''}>+</button>
      </div>`;
    return title + quantity + meta +
      `<div class="ba-error" role="alert"></div>
       <div class="ba-delta">${prior() && previous !== q ? delta('', previous, q) : ''}</div>`;
  }
  function count() {
    const chosen = ids().filter(id => qty(id));
    const n = chosen.length;
    const changes = prior() ? changed().length : 0;
    const c = el.querySelector('#count');
    c.innerHTML = prior() ? `<strong>${changes} ${changes === 1 ? 'change' : 'changes'}</strong><small>${itemCount(n)} total</small>` :
      `<strong>${itemCount(n)}</strong>`;
    if (lastCount !== null && lastCount !== n) {
      c.classList.remove('ba-count-pop');
      void c.offsetWidth;
      c.classList.add('ba-count-pop');
    }
    lastCount = n;
    const badge = el.querySelector('#basketBadge');
    if (badge) badge.textContent = String(n);
  }
  function setQuantity(id,n,fromReminder = false) {
    if (n !== qty(id)) signPad?.clear(true);
    if (!fromReminder && draft.reorders) delete draft.reorders[id];
    stale.delete(id);
    draft.qty[id] = n;
    if (n) draft.saved[id] = products.get(id) || oldLine(id);
    else delete draft.saved[id];
    saveDraft();
  }
  function change(article, raw, explicit = false) {
    const id = article.dataset.product;
    const n = Number(raw), input = article.querySelector('input');
    if ((!products.has(id) || stale.has(id)) && n !== before(id)) return;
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
    setQuantity(id,n);
    syncReorder(id);
    syncNewItem(id);
    article.classList.toggle('is-selected', !!n);
    article.classList.toggle('ba-removed', !!before(id) && !n);
    if (!stale.size) el.querySelector('[data-stale-note]')?.remove?.();
    // A rapid sequence of taps may pass through the original amount.
    // Only changed() determines which lines are sent.
    if (input && (n || !before(id)) && (n || (view !== 'review' && category !== '_basket') || !explicit)) {
      if (explicit) {
        input.value = n || '';
        if (input.classList) {
          input.classList.remove('ba-count-pop');
          void input.offsetWidth;
          input.classList.add('ba-count-pop');
        }
      }
      input.setCustomValidity('');
      article.querySelector('.ba-error').textContent = '';
      article.querySelector('[data-op=minus]').disabled = n <= (before(id) ? 1 : 0);
      article.querySelector('[data-op=plus]').disabled = n >= 9999;
      article.querySelector('.ba-delta').innerHTML = prior() && before(id) !== n ? delta('', before(id), n) :
        (prior() && view === 'review' ? 'Unchanged' : '');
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
  function dock(keepDraft = false) {
    const review = view === 'review';
    const text = review ? (prior() ? 'Save correction' : 'Submit order') :
      (prior() ? 'Preview changes' : closed() ? 'Review draft' : 'Review order');
    return `<div class="ba-dock${review && prior()?.departedAt ? ' ba-after-warning' : ''}"><div class="ba-error" role="alert" id="formError"></div>
      <div class="ba-row"><div id="count" class="ba-count" aria-live="polite"></div>
        ${keepDraft ? button('save-morning','Save for morning','ba-primary') :
          button(review ? 'submit' : 'review', text,'ba-primary', review ? 'submitBtn' : 'reviewBtn')}
      </div></div>`;
  }
  function signerFields() {
    return '<section class="ba-card ba-pad ba-signer" aria-labelledby="signTitle">'+
      '<h2 id="signTitle">'+(prior() ? 'Sign changes for ' : 'Sign order for ')+esc(data.shop)+'</h2>'+
      '<div class="ba-sign-names">'+
        '<label>First name<input id="firstName" type="text" maxlength="50" required autocomplete="off" autocapitalize="words" spellcheck="false" enterkeyhint="next"></label>'+
        '<label>Last name<input id="lastName" type="text" maxlength="50" required autocomplete="off" autocapitalize="words" spellcheck="false" enterkeyhint="done"></label>'+
      '</div>'+
      '<div class="ba-row"><b id="signatureLabel">Signature</b>'+
        '<button type="button" class="ba-link" id="clearSignature" aria-label="Clear signature" disabled>Clear</button></div>'+
      '<div class="ba-sign-panel"><span id="signHint" aria-hidden="true">Sign here</span>'+
        '<canvas id="signature" width="600" height="180" tabindex="0" aria-labelledby="signatureLabel" aria-describedby="signHelp">Draw a signature here.</canvas></div>'+
      '<small id="signHelp">Use your finger, a stylus or a mouse.</small></section>';
  }
  function mountSignature() {
    const pad = el.querySelector('#signature');
    const ink = pad.getContext('2d');
    const clearButton = el.querySelector('#clearSignature');
    const hint = el.querySelector('#signHint');
    const error = el.querySelector('#formError');
    // A fixed coordinate space survives rotation. Bound the number of samples
    // sent to Google even if a high-frequency stylus generates thousands.
    let strokes = [], pointer = null;
    const resize = typeof ResizeObserver === 'function' ? new ResizeObserver(draw) : null;
    function draw() {
      const {width,height} = pad.getBoundingClientRect();
      if (!width || !height) return;
      const ratio = Math.min(window.devicePixelRatio || 1,3);
      const w = Math.round(width*ratio), h = Math.round(height*ratio);
      if (pad.width!==w || pad.height!==h) { pad.width=w; pad.height=h; }
      ink.setTransform(w/600,0,0,h/180,0,0);
      ink.clearRect(0,0,600,180);
      ink.lineWidth = 2.4 * 600/width;
      ink.lineCap = ink.lineJoin = 'round';
      ink.strokeStyle = '#133c32';
      for (const points of strokes) {
        ink.beginPath();
        ink.moveTo(...points[0]);
        if (points.length===1) ink.lineTo(...points[0]);
        for (let i=1; i<points.length; i++) ink.lineTo(...points[i]);
        ink.stroke();
      }
      clearButton.disabled = !strokes.length;
      hint.hidden = !!strokes.length;
    }
    function record(e) {
      if (e.pointerId !== pointer) return;
      const rect = pad.getBoundingClientRect();
      const scale = (n,length,extent)=>Math.round(Math.min(1,Math.max(0,n/length))*extent);
      const x = scale(e.clientX-rect.left,rect.width,600);
      const y = scale(e.clientY-rect.top,rect.height,180);
      const line = strokes[strokes.length-1], last = line[line.length-1];
      if (last && last[0]===x && last[1]===y) return;
      line.push([x,y]);
      if (strokes.reduce((s,p)=>s+p.length,0)>400) {
        strokes = strokes.map(p=>p.length<=4 ? p : p.filter((_,i)=>i%2===0 || i===p.length-1));
      }
      draw();
    }
    pad.onpointerdown = e=>{
      if (busy || pointer!==null || e.button!==0) return;
      e.preventDefault();
      if (strokes.length>=24) return Portal.toast('Signature full. Tap Clear to start again.');
      error.textContent = '';
      pad.removeAttribute('aria-invalid');
      pointer = e.pointerId;
      pad.setPointerCapture(pointer);
      strokes.push([]);
      record(e);
    };
    pad.onpointermove = record;
    pad.onpointerup = e=>{ if (e.pointerId===pointer) { record(e); pointer=null; } };
    pad.onpointercancel = pad.onlostpointercapture = e=>{
      if (e.pointerId===pointer) { pointer=null; strokes.pop(); draw(); }
    };
    function clear(changed = false) {
      if (!strokes.length) return;
      strokes = [];
      pointer = null;
      draw();
      if (changed) Portal.toast('Quantities changed. Please sign again.');
    }
    clearButton.onclick = ()=>{ clear(); pad.focus({preventScroll:true}); };
    resize?.observe(pad);
    draw();
    return {
      clear,
      destroy(){ resize?.disconnect(); strokes=[]; },
      read(){ return strokes.map(line=>line.map(p=>p.slice())); },
      valid(){
        return pointer===null && strokes.some(line=>{
          const x = line.map(p=>p[0]), y = line.map(p=>p[1]);
          return line.length>=3 && Math.max(...x)-Math.min(...x)+Math.max(...y)-Math.min(...y)>=12;
        });
      }
    };
  }
  const signerName = id => el.querySelector('#'+id).value.trim().normalize('NFC').replace(/\s+/g,' ');
  function signerError() {
    function fail(field,text) {
      field.setAttribute('aria-invalid','true');
      field.focus({preventScroll:true});
      field.scrollIntoView({block:'center'});
      return text;
    }
    if (!signPad) return 'Open review and sign before submitting.';
    for (const [id,label] of [['firstName','first name'],['lastName','last name']]) {
      const value = signerName(id);
      if (!/\p{L}/u.test(value) || !/^[\p{L}\p{M} .’‘'ʼ‐‑-]+$/u.test(value) || Array.from(value).length>50)
        return fail(el.querySelector('#'+id),'Enter your '+label+'.');
    }
    if (!signPad.valid()) return fail(el.querySelector('#signature'),'Draw your signature before submitting.');
    return '';
  }
  function review() {
    view = 'review';
    if (!prior()) draft.date=Portal.day();
    const keepDraft=!prior() && closed();
    const list = (prior() ? changed() : ids()).map(product);
    paint(`${header(prior() ? 'Preview changes' : keepDraft ? 'Review draft' : 'Review order')}
      ${prior()?.departedAt ? '<div class="ba-notice ba-warn">Driver left at '+esc(time(prior().departedAt))+'.</div>' : ''}
      <div class="ba-card ba-pad ba-review-meta">
        <div class="ba-row"><div><b>${esc(keepDraft ? 'Morning shift' : signing ? data.shop : draft.staff)}</b><small>${esc(dateText(keepDraft ? nextDay() : draft.date))}</small></div>
        ${button('back','Edit items','ba-link','editBtn')}</div>
        ${prior() ? '' : '<div class="ba-sub ba-delivery-summary"><b>'+deliveryTitle+'</b> <span>'+deadline+'</span></div>'}
        ${draftStatus()}
        ${draft.notes ? `<p class="ba-notice">${esc(draft.notes)}</p>` : ''}
      </div>
      <div class="ba-review-overview"><h2>${prior() ? 'Changed products' : 'Items in your order'}</h2>
      ${prior() ? '<p class="ba-sub">Only changes will be sent to the driver.</p>' : ''}</div>
      <div class="ba-list" id="reviewLines">${rows(list)}</div>
      ${prior()?.departedAt ? '<label class="ba-confirm-late ba-notice ba-warn"><input type="checkbox" id="lateConfirmed"><span>I understand the driver has left and my additions may miss this delivery.</span></label>' : ''}
      ${signing && !keepDraft ? signerFields() : ''}
      ${dock(keepDraft)}`);
    if (signing && !keepDraft) signPad = mountSignature();
    count();
  }
  const invalidQty = () => el.querySelector('input[type=number]:invalid');
  function validation(checkSigner = true) {
    if (invalidQty()) {
      invalidQty().focus();
      return 'Check the marked quantity.';
    }
    if (!signing && (prior() || !closed()) && !data.staff.includes(draft.staff)) { el.querySelector('#staff')?.focus(); return 'Select a staff member.'; }
    if (stale.size) return 'Resolve changed products under In order.';
    const size = ids().filter(id => qty(id)).length;
    if (!size && !prior() && !(closed() && draft.notes.trim())) return 'Select at least one product.';
    if (size > 100) return 'This order has more than 100 lines. Reduce the selection before saving.';
    if (prior() && !changed().length) return 'Make a change before saving a correction.';
    if (view === 'review' && prior()?.departedAt && !el.querySelector('#lateConfirmed').checked) {
      return 'Confirm the late change before saving.';
    }
    if (signing && checkSigner && view==='review' && (prior() || !closed())) return signerError();
    return '';
  }
  async function refresh() {
    await flushDraft();
    await load();
    if (view === 'saved') {
      const current = data.orders.find(o => o.id === receipt.id);
      return current ? saved(current, false, true) : home('This order is no longer available. Check the latest order.');
    }
    if (!draft) return home();
    notice = '';
    if (!prior() && draft.date !== Portal.day()) {
      draft.date = Portal.day();
      draft.staff = '';
    }
    if (!prior() && (draft.draftVersion || null) !== (data.morningDraft?.version || null)) {
      syncError = 'The morning draft changed on another device. Load the latest copy to continue.';
      edit();
      return;
    }
    if (prior()) {
      const current = data.orders.find(o => o.id === prior().id);
      if (!current || current.id !== latest()?.id) return home('A newer order exists. Reopen corrections for the latest order.');
      if (current.completedAt) return saved(current);
      if (current.version !== prior().version) reconcile(current);
      else if (signing) draft.order = current;
    }
    checkApproval();
    if (stale.size) { search = ''; filters = {}; page = 0; }
    remember();
    edit(false);
    if (notice || stale.size) window.scrollTo(0,0);
    else Portal.toast('Products refreshed. Your quantities are saved.');
  }
  function retryScreen() {
    view = 'pending';
    paint(`${header('Confirmation pending', false)}
      ${warn(signing ? 'We couldn’t confirm the save. Check for a receipt before signing again.' :
        'Your order may already be saved. Retry the same request to check its receipt. It will not create a second order.')}
      <div class="ba-card ba-pad ba-order-card"><b>${esc(signing ? data.shop : pending.payload.staff)}</b><small>${esc(dateText(draft.date))} · ${itemCount(signing ? pending.itemCount : pending.payload.items.length)}</small></div>
      ${button('retry','Check confirmation','ba-primary','retryBtn')}`);
  }
  function confirmAction(title, message, accept, destructive = false) {
    if (typeof document.createElement !== 'function') return Promise.resolve(window.confirm(message));
    const dialog = document.createElement('dialog');
    if (typeof dialog.showModal !== 'function') return Promise.resolve(window.confirm(message));
    dialog.className = 'ba-dialog';
    dialog.setAttribute('aria-label', title);
    dialog.innerHTML = `<h2>${esc(title)}</h2><p>${esc(message)}</p><div class="ba-dialog-actions">
      <button type="button" data-choice="cancel" autofocus>${destructive ? 'Keep draft' : 'Keep editing'}</button><button type="button" data-choice="accept" class="${destructive ? 'ba-danger' : 'ba-primary'}">${esc(accept)}</button></div>`;
    return new Promise(resolve => {
      const finish = result => { dialog.close(); dialog.remove(); resolve(result); };
      dialog.querySelector('[data-choice=cancel]').addEventListener('click',()=>finish(false));
      dialog.querySelector('[data-choice=accept]').addEventListener('click',()=>finish(true));
      dialog.addEventListener('cancel',event=>{event.preventDefault();finish(false);});
      el.appendChild(dialog);dialog.showModal();
    });
  }
  async function finishDraft() {
    if (prior()) return;
    if ((!draft.draftVersion || draft.localChanges) && !draft.attempt && !draft.unsynced) draft.unsynced = true;
    await flushDraft();
    home();
    Portal.toast('Draft saved for morning. Review and submit it then.');
  }
  async function submit() {
    let signedRequest;
    if (!pending) {
      const existing = get('pending');
      if (existing) {
        pending = existing;
        draft = existing.draft;
        return retryScreen();
      }
      if (!prior() && closed()) return finishDraft();
      if ((prior() ? changed() : ids()).some(id => qty(id) >= 100)
        && !await confirmAction('Check large quantities','At least one quantity is 100 or more. Make sure that is the total you intend to order.','Send order')) return;
      await flushDraft();
      if (!prior() && closed()) return finishDraft();
      if (!prior() && draft.date!==Portal.day()) {
        review();
        Portal.toast('The day changed. Review today’s order before submitting.');
        return;
      }
      if (signing) {
        const error = signerError();
        if (error) { el.querySelector('#formError').textContent = error; return; }
      }
      const payload = {
        requestId: Portal.id(), ...(signing ? {} : {staff:draft.staff}),
        items: (prior() ? changed() : ids()).map(id => ({id, qty: qty(id)})),
        ...(prior() ? { orderId: prior().id, version: prior().version, lateConfirmed: !!prior().departedAt } :
          {date: draft.date, notes: draft.notes, ...(draft.draftVersion ? {draftVersion:draft.draftVersion} : {})})
      };
      const action = prior() ? 'correct' : 'create';
      // Keep the signed request only for this send. After a lost response,
      // ask for the receipt by ID instead of storing or replaying a signature.
      if (signing) signedRequest = {...payload,firstName:signerName('firstName'),
        lastName:signerName('lastName'),signature:signPad.read()};
      const attempt = signing ?
        {action,payload:{requestId:payload.requestId},itemCount:payload.items.length,draft:recoverableDraft()} :
        {action,payload,draft};
      try { localStorage.setItem(storageKey('pending'), JSON.stringify(attempt)); }
      catch { return Portal.toast('Check device storage before sending. Nothing was sent.'); }
      pending = attempt;
    }
    let order;
    try {
      order = signing && !signedRequest ?
        await Portal.send('checkSubmission',pending.payload) :
        await Portal.send(pending.action,signedRequest || pending.payload);
      if (pending.action === 'create' && order?.draftSaved) {
        data.morningDraft = order.morningDraft;
        data.orderingClosed = true;
        pending = null;
        localStorage.removeItem(storageKey('pending'));
        localStorage.removeItem(storageKey('draft'));
        return home('Ordering closed. Your draft is saved for the morning shift.');
      }
      if (!order?.id || order.shop !== data.shop) throw new Error('Missing receipt');
    } catch (e) {
      if (!e.status || e.status >= 500) return retryScreen();
      if (signing && !signedRequest && e.status !== 404 && e.status !== 409) {
        retryScreen();
        return Portal.toast(e.message);
      }
      pending = null;
      localStorage.removeItem(storageKey('pending'));
      if (signing && !signedRequest) {
        // Reload the server order before showing a correction's history.
        await refresh();
        if (e.status===404 && draft && !stale.size && (prior() || !closed()) && !notice && !syncError) {
          review();
          return Portal.toast('No receipt found. Check the quantities and sign again.');
        }
        return Portal.toast(e.message);
      }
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
    if (pending.action === 'create') data.morningDraft = null;
    pending = null;
    data.orders = [order,...data.orders.filter(o => o.id !== order.id)];
    saved(order, true);
  }

  async function open(orderMode = Portal.startNewOrder ? 'new' : undefined) {
    if (draft && !pending && !prior() && closed() && (!draft.draftVersion || draft.localChanges) && hasChanges() && !draft.attempt)
      draft.unsynced = true;
    if (!pending) await flushDraft();
    const expected = orderMode === 'correct' ? (view === 'saved' ? receipt?.id : latest()?.id) : null;
    await load();
    pending = get('pending');
    if (pending) { draft = pending.draft; return retryScreen(); }
    if (orderMode === 'new') return start(null);
    if (orderMode === 'status' && latest()) return saved(latest());
    if (orderMode === 'correct') {
      if (expected && expected !== latest()?.id) return home('A newer order is available. Check the latest order before editing.');
      if (latest()) return start(latest());
      view = 'empty';
      paint(`${header('No order to correct')}<div class="ba-card ba-empty"><p>Create a new order first, then make any corrections here.</p>${button('new','Create New Order','ba-primary','newOrder')}</div>`);
    } else home();
  }
  async function run(task, trigger = null, loading = 'Checking…') {
    if (busy) return;
    busy = true;
    if (trigger) {
      trigger.classList.add('is-busy');
      trigger.setAttribute('aria-description',loading);
    }
    el.inert = true;
    el.setAttribute?.('aria-busy','true');
    try { await task(); }
    catch (error) {
      if (!data) paint(`${warn(error.message)}${button('home','Try again','ba-primary')}`);
      else Portal.toast(error.message);
    } finally {
      busy = false; el.inert = false; el.removeAttribute?.('aria-busy');
      if (trigger?.isConnected) {
        trigger.removeAttribute('aria-description');
        trigger.classList.remove('is-busy');
        trigger.focus({preventScroll:true});
      } else if (trigger && task === refresh) el.querySelector?.('#refreshBtn')?.focus({preventScroll:true});
      else if (trigger) el.querySelector?.('h1')?.focus({preventScroll:true});
    }
  }
  function filter(field, value) {
    const order = Object.keys(facetLabels);
    for (const later of order.slice(order.indexOf(field)+1)) delete filters[later];
    filters[field] = filters[field] === value ? '' : value;
    page = 0;
    browse();
  }
  // A shared device can mount another store in the same page. Detach this
  // store's handlers and clock before giving the screen back to the picker.
  const listeners = [];
  function listen(target, event, handler, capture = false) {
    target.addEventListener(event, handler, capture);
    listeners.push(() => target.removeEventListener(event, handler, capture));
  }
  function changeStore() {
    if (view !== 'home' || draft || pending || syncing || typeof Portal.changeStore !== 'function') return;
    for (const remove of listeners) remove();
    clearTimeout(draftTimer);
    if (clockTimer != null) clearInterval(clockTimer);
    delete Portal.flushBeforeLeave;
    Portal.changeStore();
  }
  listen(el,'input', e => {
    const t = e.target;
    if (t.id === 'firstName' || t.id === 'lastName') {
      t.removeAttribute('aria-invalid');
      el.querySelector('#formError').textContent = '';
      return;
    }
    if (t.matches('input[type=number]')) return change(t.closest('[data-product]'),t.value);
    if (t.id === 'productSearch') {
      if (invalidQty()) { t.value = search; return invalidQty().focus(); }
      search = t.value;
      page = 0;
      browse();
      revealResults();
    }
    if (t.id === 'orderNotes') {
      setNotes(t.value);
      if (topics.length && search && !invalidQty()) browse();
    }
  });
  listen(el,'focusin',e => {
    if (e.target.matches('input[type=number]')) e.target.select();
  });
  listen(el,'keydown',e => {
    const t=e.target;
    if (e.key==='Enter' && (t.id==='firstName' || t.id==='lastName')) {
      e.preventDefault();
      el.querySelector(t.id==='firstName' ? '#lastName' : '#signature').focus();
      return;
    }
    if (e.key === 'Enter' && e.target.matches('#productSearch,input[type=number]')) {
      e.preventDefault();
      if (e.target.validity.valid) e.target.blur();
    }
  });
  listen(el,'change', e => {
    const t = e.target;
    if (t.id === 'lateConfirmed') {
      el.querySelector('#formError').textContent = t.checked ? validation(false) : '';
      return;
    }
    if (t.id === 'staff') {
      draft.staff = t.value;
      el.querySelector('#staffName').textContent = draft.staff || 'Select staff';
      remember();
      el.querySelector('#formError').textContent = '';
      return;
    }
    if (t.id === 'category') {
      if (invalidQty()) { t.value = category; return invalidQty().focus(); }
      category = t.value;
      filters = {};
      page = 0;
      return browse();
    }
    if (t.dataset.filter) { if (invalidQty()) return invalidQty().focus(); const field=t.dataset.filter; filter(field,t.value); el.querySelector('[data-filter="'+field+'"]')?.focus({preventScroll:true}); return; }
  });
  listen(el,'toggle', e => {
    if(e.target.matches?.('.ba-notes-field')) notesOpen = e.target.open;
  }, true);
  listen(el,'click', e => {
    const b = e.target.closest('[data-op]');
    if (!b || busy) return;
    const op = b.dataset.op;
    if (op === 'change-store') return changeStore();
    if (op === 'reorder' || op === 'undo-reorder') return requestAgain(b.dataset.id,op === 'undo-reorder');
    if (op === 'new-plus' || op === 'new-minus') return adjustNewItem(b.dataset.id,op);
    if (op==='office-note') return invalidQty() ? invalidQty().focus() : officeNote(b.dataset.topic);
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
    if (['next','filter','filters','refresh','back','in-order','all-products','clear-search','reset-browse','reset-facets','clear-filters'].includes(op)
        && invalidQty()) return invalidQty().focus();
    if (op === 'all-products' || op === 'in-order') return setBrowseMode(op === 'in-order');
    if (op === 'filters') return showFilters();
    if (op === 'cancel-filters' || op === 'apply-filters') return finishFilters(op === 'apply-filters');
    if (op === 'clear-filters' || op === 'reset-facets') {
      filters = {}; category = ''; page = 0; browse();
      if (op === 'reset-facets') revealResults();
      return;
    }
    if (op === 'find-all') {
      basketState=position();
      return restore({...emptyBrowser(),search});
    }
    if (op === 'clear-search' || op === 'reset-browse') {
      search = ''; page = 0;
      if (op === 'reset-browse') { category = ''; filters = {}; }
      const field=el.querySelector('#productSearch');
      field.value = ''; browse(); revealResults();
      field.focus({preventScroll:true});
      return;
    }
    if (op === 'filter') {
      const {field,value} = b.dataset;
      filter(field,value);
      Array.from(el.querySelectorAll('[data-op=filter]')).find(x=>x.dataset.field===field && x.dataset.value===value)?.focus({preventScroll:true});
      return;
    }
    if (op === 'next') {
      const firstNew = ++page * pageSize;
      browse();
      const row = el.querySelectorAll('[data-product]')[firstNew];
      if (row && e.detail === 0) { row.tabIndex = -1; row.focus({preventScroll:true}); }
      return;
    }
    if (['home','new','correct','status'].includes(op)) return run(() => open(op),b);
    if (op === 'back') { edit(false); window.scrollTo(0,editScroll); return; }
    if (op === 'reload-morning') return run(async()=>{
      if (!await confirmAction('Load latest draft?', 'Replace your unsent changes on this device with the store’s latest draft.', 'Load latest',true)) return;
      clearTimeout(draftTimer);
      if (syncing) await syncing.catch(()=>{});
      await load();
      localStorage.removeItem(storageKey('draft'));
      start(null);
    },b);
    if (op === 'discard') return run(async()=>{
      const shared = !prior() && data.morningDraft;
      if (!await confirmAction('Discard this draft?', shared ? 'This clears the morning draft for everyone at this store.' : 'This clears your unsent changes. Submitted orders stay as they are.','Discard draft',true)) return;
      if (shared) {
        await Portal.send('saveDraft',{requestId:Portal.id(),draftVersion:shared.version,items:[],notes:''});
        data.morningDraft = null;
      }
      localStorage.removeItem(storageKey(draftKey()));
      return prior() ? home() : start(null, true);
    });
    if (op === 'refresh') return run(refresh,b,'Refreshing…');
    if (op === 'retry') return run(submit,b,'Checking…');
    if (op === 'review' || op === 'submit' || op === 'save-morning') {
      const msg = validation(op==='submit');
      el.querySelector('#formError').textContent = msg;
      if (msg) return;
      if (op === 'save-morning') return run(finishDraft,b,'Saving…');
      if (op === 'review') { editScroll = window.scrollY || 0; return review(); }
      return run(submit,b,'Sending…');
    }
  });
  function checkClock() {
    if (!data || pending || busy || prior() || view === 'saved' || lastClock === clockState()) return;
    if (draft && closed() && hasChanges() && (!draft.draftVersion || draft.localChanges)) saveDraft();
    if (draft && invalidQty()) return;
    run(draft ? refresh : () => open('home'));
  }
  listen(document,'visibilitychange',()=>{
    if (document.hidden && !pending) backgroundSave();
    else checkClock();
  });
  Portal.flushBeforeLeave = () => pending ? Promise.resolve() : flushDraft();
  const clockTimer = typeof setInterval === 'function' ? setInterval(checkClock, 15000) : null;
  run(open);
})();
