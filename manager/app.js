(() => {
  'use strict';
  if (!window.Portal) return;
  const {el, esc, time, day} = Portal;
  const $ = id => document.getElementById(id);
  const metrics = {qty:'Ordered', picked:'Picked', delivered:'Delivered'};
  const sections = ['Compare', 'Discrepancies', 'Par review'];
  const fmt = n => n == null ? 'Pending' : n.toLocaleString('en-US');
  const plural = (n, noun) => fmt(n) + ' ' + noun + (n === 1 ? '' : 's');
  const stamp = value => value ? esc(time(value)) : 'Time unrecorded';
  const unit = p => [p.unit, p.pack].filter(Boolean).join(' · ') || 'Unit unknown';
  const product = p => [p.name, p.brand, p.variant].filter((v,i) => v && (i === 0 || !p.name.toLowerCase().includes(v.toLowerCase()))).join(' · ');
  const subtitle = p => [unit(p), p.category, '#' + p.id].filter(Boolean).join(' · ');
  const quantity = (value, p) => fmt(value) + ' × ' + esc(unit(p));
  const eventName = {create:'Order placed', correct:'Order corrected', ack:'Driver acknowledged',
    pick:'Pick recorded', depart:'Left warehouse', deliver:'Drop recorded', finish:'Run closed'};
  let data, model, receivedAt, loading = false;
  let expanded = false, mode = 0, metric = 'qty', range = 'Today', visibleShops = new Set();
  const button = (attr,label,selected) =>
    '<button type="button" ' + attr + ' aria-pressed="' + selected + '">' + label + '</button>';

  el.innerHTML = `<section class="mg-shell">
    <header class="mg-hd">
      <div><div class="eyebrow">Retail operations</div><h1>Shop comparison</h1></div>
      <div class="row"><span class="muted small" id="mg-fresh" role="status"></span>
        <button id="mg-refresh" data-testid="manager-refresh">Refresh</button></div>
    </header>
    <div class="card mg-controls" hidden id="mg-controls">
      <div class="mg-dates">
        <div class="mg-segment" role="group" aria-label="Requested day">
          ${['Today','Last 7 days','All dates','Custom'].map(r => button('data-range="'+r+'"',r,r===range)).join('')}
        </div>
        <span class="muted small" id="mg-period"></span>
      </div>
      <div class="mg-custom" hidden id="mg-custom">
        <label>From<input type="date" id="mg-from"></label>
        <label>Through<input type="date" id="mg-to"></label>
      </div>
      <div class="mg-filters">
        <input type="search" id="mg-search" aria-label="Search products" placeholder="Search by item, brand or ID">
        <select id="mg-category" aria-label="Category"></select>
        <details class="mg-shops" id="mg-shops"><summary id="mg-shop-title">All shops</summary><div id="mg-shop-list"></div></details>
        <button id="mg-reset">Reset</button>
      </div>
    </div>
    <nav class="mg-tabs" aria-label="Manager reports" id="mg-tabs" hidden>
      ${sections.map((s,i) => button('data-mode="'+i+'" data-testid="manager-'+['compare','discrepancies','par'][i]+'"',s+'<span></span>',i===mode)).join('')}
    </nav>
    <div id="mg-body" aria-busy="true"><p>Loading orders…</p></div>
    <dialog class="mg-dialog" id="mg-dialog" aria-labelledby="mg-title">
      <div class="mg-dialog-hd"><h2 id="mg-title">Order detail</h2><button id="mg-close" autofocus>Close</button></div>
      <div id="mg-detail"></div>
    </dialog>
  </section>`;

  function dates() {
    const through = day();
    if (range === 'Custom') return [$('mg-from').value, $('mg-to').value];
    if (range === 'All dates') return ['', ''];
    const first = new Date(through + 'T12:00:00Z');
    if (range === 'Last 7 days') first.setUTCDate(first.getUTCDate() - 6);
    return [first.toISOString().slice(0,10), through];
  }

  function summarize() {
    const [from,to] = dates();
    $('mg-period').textContent = 'Requested day · ' + (from === to ? from || 'All dates' : from + ' – ' + to) + ' · Anchorage';
    if (range === 'Custom' && (!from || !to || from > to)) return null;
    const shops = data.shops.filter(s => visibleShops.has(s));
    $('mg-shop-title').textContent = shops.length === data.shops.length ? 'All shops' : shops.length === 1 ? shops[0] : plural(shops.length,'shop');
    const orders = data.orders.filter(o => shops.includes(o.shop) && (!from || o.date >= from) && (!to || o.date <= to));
    const byShop = new Map(shops.map(s => [s,orders.filter(o => o.shop === s)]));
    const products = new Map();
    // One saved line per order and product. Events supply evidence, never extra demand.
    for (const order of orders) {
      for (const line of order.lines) {
        if (!products.has(line.id)) products.set(line.id, {item:line, rows:[]});
        const rows = products.get(line.id).rows;
        const recent = type => order.events.filter(e => e.type === type && e.productId === line.id).at(-1);
        const pick = recent('pick'), drop = recent('deliver');
        const correction = order.events.filter(e => e.type === 'correct' && e.changes.some(c => c.id === line.id)).at(-1);
        const late = Math.min(line.qty, Math.max(0, line.lateQty || 0));
        const before = line.qty - late;
        const pickGap = line.picked == null ? 0 : before - line.picked;
        const dropGap = line.delivered == null || line.picked == null ? 0 : line.picked - line.delivered;
        // The server supplies the confirmed stock portion. Never convert a late request
        // or a missing delivery into warehouse stock demand.
        const stock = Math.max(0,line.stockShort || 0);
        const differences = [];
        if (pickGap > 0) {
          if (!line.reason) differences.push([fmt(pickGap)+' still to check','Request changed after picking',correction?.at || line.changedAt]);
          else differences.push([fmt(pickGap)+' short at pick',line.reason,pick?.at || line.pickedAt]);
        }
        if (pickGap < 0) differences.push([fmt(-pickGap)+' picked above current request',line.qty === 0 ? 'Canceled after picking' : 'Check the correction',correction?.at || pick?.at]);
        if (late) differences.push([fmt(late)+' added after departure','Late addition',correction?.at || line.changedAt]);
        if (dropGap) differences.push([fmt(Math.abs(dropGap))+(dropGap > 0 ? ' missing at drop' : ' extra at drop'),line.deliveryReason || 'Unknown',drop?.at]);
        if (line.delivered != null && line.qty !== line.delivered && !late && !pickGap && !dropGap)
          differences.push(['Delivery differs from request',line.deliveryReason || 'Check the correction',line.deliveredAt]);
        if (line.changedRevision > order.ackRevision && line.changedRevision > 1)
          differences.push(['Correction unacknowledged','Waiting for driver',correction?.at || line.changedAt]);
        rows.push({order,line,pick,drop,correction,stock,late,differences});
      }
    }
    const query = $('mg-search').value.trim().toLowerCase();
    const category = $('mg-category').value;
    const filter = item => (!category || item.category === category) &&
      (product(item) + ' ' + subtitle(item)).toLowerCase().includes(query);
    // Include matching catalog records even when a search has no orders for the item.
    if (query || category || !products.size) {
      for (const item of data.products) if (!products.has(item.id)) products.set(item.id,{item,rows:[]});
    }
    const groups = [...products.values()].filter(g => filter(g.item))
      .sort((a,b) => product(a.item).localeCompare(product(b.item), 'en', {numeric:true}));
    const gaps = groups.flatMap(g => g.rows).filter(r => r.differences.length);
    const par = groups.filter(g => g.rows.some(r => r.stock > 0));
    const outside = new Set(shops.filter(s => data.shop && s !== data.shop && !data.orders.some(o => o.shop === s)));
    return {shops,orders,byShop,groups,gaps,par,outside};
  }

  function sum(rows, key) {
    let total = 0;
    for (const {line} of rows) {
      if (key !== 'qty' && !line.qty && !line.picked) continue;
      if (key === 'picked' && line.picked == null && line.lateQty === line.qty) continue;
      if (line[key] == null) return null;
      total += line[key];
    }
    return total;
  }

  function cell(group, shop) {
    const label = shop || 'Total';
    const rows = shop ? group.rows.filter(r => r.order.shop === shop) : group.rows;
    const count = shop ? model.byShop.get(shop).length : model.orders.length;
    const val = sum(rows,metric);
    const detail = esc(product(group.item)+' · '+label+' · '+metrics[metric]+' '+fmt(val));
    const attrs = shop ? 'data-shop="'+esc(shop)+'"' : 'data-total';
    let content;
    if (model.outside.has(shop) || (!shop && model.outside.size === model.shops.length))
      content = '<span class="mg-none" title="Outside pilot" aria-label="Outside pilot">·</span>';
    else if (!count) content = '<span class="mg-none" title="No order submitted" aria-label="No order submitted">—</span>';
    else if (!rows.length) content = '<span class="mg-none">0</span>';
    else content = `<button data-item="${esc(group.item.id)}" ${attrs} aria-label="${detail}"
      class="mg-value${val == null ? ' mg-pending' : ''}${rows.some(r => r.differences.length) ? ' mg-flag' : ''}">${fmt(val)}</button>`;
    return '<td class="'+ (shop ? (model.outside.has(shop) ? 'mg-outside' : '') : 'mg-total') +'">'+content+'</td>';
  }

  function compare() {
    const {orders,shops,byShop,groups,outside} = model;
    const compact = shops.length - outside.size === 1;
    const toggle = compact && outside.size ?
      `<button type="button" id="mg-columns" aria-expanded="${expanded}">${expanded ? 'Show pilot shop only' : 'Show shops outside the pilot'}</button>` : '';
    const header = shops.map(s => {
      const n = byShop.get(s).length;
      return '<th scope="col" class="'+(outside.has(s)?'mg-outside':'')+'">'+esc(s)+'<small>'+(model.outside.has(s) ? 'Outside pilot' : n ? plural(n,'order') : 'No order')+'</small></th>';
    }).join('');
    const grid = groups.map(g => `<tr data-product="${esc(g.item.id)}">
      <th scope="row">${esc(product(g.item))}<small>${esc(subtitle(g.item))}</small></th>
      ${shops.map(s => cell(g,s)).join('')}${cell(g)}
    </tr>`).join('');
    return `<section class="card mg-grid">
      <div class="mg-panel-heading">
        <div><h2>Shop quantities</h2><span class="small muted">${plural(orders.length,'order')} in period · ${plural(groups.length,'product')} shown</span></div>
        <div class="mg-segment" role="group" aria-label="Quantity">
          ${Object.keys(metrics).map(key => button('data-metric="'+key+'"',metrics[key],key===metric)).join('')}
        </div>
      </div>
      ${!orders.length ? (model.outside.size === shops.length ? '<p class="mg-message">These shops are outside the pilot. Select '+esc(data.shop)+' to review orders.</p>' : '<p class="mg-message">No orders submitted in this period. Try a different requested day.</p>') : ''}
      <div class="mg-scroll" tabindex="0" role="region" aria-label="Quantities by shop">
        <table class="${compact && !expanded ? 'mg-compact' : ''}" aria-label="${metrics[metric]} by shop" data-testid="manager-grid">
          <thead><tr><th scope="col">Product<small>Unit and pack</small></th>${header}<th scope="col" class="mg-total">Total<small>${metrics[metric]}</small></th></tr></thead>
          <tbody>${grid || '<tr><td colspan="'+(shops.length+2)+'" class="mg-empty">No products match these filters.</td></tr>'}</tbody>
        </table>
      </div>
      ${toggle}<p class="mg-caption">Select a quantity to trace the order. Totals cover the participating shops shown. A dash means no order submitted. Zero means none requested or recorded on a submitted order. Pending means a count remains open. <span class="mg-dot"></span> Needs review.</p>
      ${metric === 'delivered' ? '<p class="mg-caption">Driver drop counts only. Receipt by the shop remains unverified.</p>' : ''}
    </section>`;
  }

  function traceButton(row) {
    return `<button data-item="${esc(row.line.id)}" data-order="${esc(row.order.id)}">View order</button>`;
  }

  function flags(r) {
    return r.differences.map(([label,reason,at]) =>
      `<div class="mg-reason"><b>${esc(label)}</b><span>${esc(reason)}</span><small>${stamp(at)}</small></div>`).join('');
  }

  function discrepancies() {
    const list = model.gaps.map(r => `<article class="mg-gap">
      <div><h3>${esc(product(r.line))}</h3><div>${esc(r.order.shop)} · ${esc(r.order.date)} · Rev ${r.order.revision}</div>
        <small>${esc(subtitle(r.line))}</small></div>
      <div class="mg-facts">${facts(r.line)}</div>
      <div>${flags(r)}</div>${traceButton(r)}
    </article>`).join('');
    return `<section class="card mg-list"><h2>Discrepancies</h2>
      <p class="muted">Check the pick, late request and drop separately. Each row represents one order line.</p>
      ${list || '<p class="mg-empty">No discrepancies in this selection.</p>'}</section>`;
  }

  function facts(line) {
    const counts = Object.entries(metrics).map(([key,name]) =>
      '<span>'+name+' <b>'+fmt(line[key])+'</b></span>').join('');
    const delta = line.delivered == null ? 0 : line.qty - line.delivered;
    return counts + (delta ? '<span class="mg-net">'+(delta > 0 ? 'Net short' : 'Net extra')+' <b>'+fmt(Math.abs(delta))+'</b></span>' : '');
  }

  function parReview() {
    const rows = model.par.map(g => {
      const affected = g.rows.filter(r => r.stock);
      const total = affected.reduce((s,r) => s + r.stock, 0);
      const details = affected.map(r => `<div class="mg-source">
        <span><b>${esc(r.order.shop)}</b> · ${quantity(r.stock,r.line)} short
          <small>${stamp(r.pick?.at || r.line.pickedAt)} · ${esc(r.pick?.actor || 'Picker unrecorded')} · Out of stock</small></span>
        ${traceButton(r)}</div>`).join('');
      return `<article class="mg-par">
        <header><div><h3>${esc(product(g.item))}</h3><small>${esc(subtitle(g.item))}</small></div>
        <div class="mg-par-total"><strong>${quantity(total,g.item)} short</strong>
        <small>${plural(affected.length,'order')} · ${plural(new Set(affected.map(r => r.order.shop)).size,'shop')}</small></div></header>
        ${details}</article>`;
    }).join('');
    const late = model.groups.flatMap(g => g.rows).filter(r => r.late > 0);
    return `<section class="card mg-list">
      <h2>Par review</h2><p class="muted">Only confirmed out-of-stock quantities count. Each order line contributes its latest shortage once. Counts show unmet demand for review. Stock targets stay unchanged.</p>
      ${rows || '<p class="mg-empty">No confirmed stock shortages in this selection.</p>'}
      <h3 class="mg-late">Late additions · excluded from par</h3>
      ${late.map(r => `<div class="mg-source"><span><b>${esc(product(r.line))}</b> · ${quantity(r.late,r.line)} added
      <small>${esc(r.order.shop)} · ${stamp(r.correction?.at || r.line.changedAt)}</small></span>${traceButton(r)}</div>`).join('') ||
      '<p class="muted">No extra quantities requested after departure.</p>'}
    </section>`;
  }

  function timeline(order,line) {
    return order.events.map(e => {
      const item = order.lines.find(l => l.id === e.productId);
      const edited = e.changes || [];
      const changes = edited.length ? edited.map(c =>
        `<div class="${c.id === line.id ? 'mg-highlight' : ''}">${esc(c.name)} · ${fmt(c.from || 0)} → ${fmt(c.to)}${c.to === 0 ? ' · Canceled' : ''}</div>`).join('')
        : item ? `<div class="${item.id === line.id ? 'mg-highlight' : ''}">${esc(product(item))} · ${e.from == null ? 'Pending' : fmt(e.from)} → ${fmt(e.to)}</div>` : '';
      return `<li><b>${esc(eventName[e.type] || e.type)}</b> · Rev ${e.revision}${e.late ? ' · After departure' : ''}
        <small>${stamp(e.at)} · ${esc(e.actor || 'Unrecorded')}</small>
        ${changes}${e.reason ? '<div class="mg-note">'+esc(e.reason)+'</div>' : ''}</li>`;
    }).join('');
  }

  function trace({item,shop,order:orderId}) {
    const group = model.groups.find(g => g.item.id === item);
    if (!group) return;
    const rows = group.rows.filter(r => (!shop || r.order.shop === shop) && (!orderId || r.order.id === orderId));
    $('mg-title').textContent = product(group.item);
    $('mg-detail').innerHTML = `<div class="mg-trace-intro">
      <b>${esc(shop || (orderId ? rows[0].order.shop : 'Selected shops'))} · ${plural(rows.length,'order')}</b>
      <small>${esc(subtitle(group.item))} · Anchorage time</small></div>` + rows.map(({order,line,...rest}) =>
      `<article class="mg-record">
        <h3>${esc(order.shop)} · ${esc(order.date)} · Rev ${order.revision}</h3>
        <small>${esc(order.id)}</small>
        <p>Placed by ${esc(order.staff)} · ${stamp(order.createdAt)}</p>
        ${order.notes ? '<p class="mg-note">'+esc(order.notes)+'</p>' : ''}
        <div class="mg-facts"><span>Original <b>${fmt(line.original)}</b></span>${facts(line)}</div>
        <small>${esc(product(line))} · ${esc(subtitle(line))}${line.qty === 0 ? ' · Canceled' : ''}</small>
        ${flags(rest)}
        <h3 class="mg-late">Order timeline</h3><ol class="mg-timeline">${timeline(order,line)}</ol>
      </article>`).join('');
    $('mg-dialog').showModal();
    $('mg-dialog').scrollTop = 0;
  }

  function render() {
    if (!data) return;
    model = summarize();
    $('mg-tabs').querySelectorAll('button').forEach((b,i) => {
      b.setAttribute('aria-pressed',String(mode === i));
      b.querySelector('span').textContent = i && model ? String(i === 1 ? model.gaps.length : model.par.length) : '';
    });
    $('mg-body').innerHTML = !model ? '<p class="warning">Select a valid start and end date.</p>' :
      [compare,discrepancies,parReview][mode]();
  }

  async function refresh() {
    if (loading) return;
    loading = true;
    $('mg-refresh').disabled = true;
    $('mg-body').setAttribute('aria-busy','true');
    $('mg-fresh').textContent = 'Refreshing…';
    try {
      const result = await Portal.read();
      if (![result.orders,result.shops,result.products].every(Array.isArray)) throw new Error('Incomplete response.');
      const category = $('mg-category').value;
      data = result;
      const categories = new Set(data.products.map(p => p.category));
      data.orders.forEach(o => o.lines.forEach(l => categories.add(l.category)));
      $('mg-category').innerHTML = '<option value="">All categories</option>' +
        [...categories].filter(Boolean).sort().map(c => '<option value="'+esc(c)+'">'+esc(c)+'</option>').join('');
      if (categories.has(category)) $('mg-category').value = category;
      if (!visibleShops.size) visibleShops = new Set(data.shops);
      $('mg-shop-list').innerHTML = data.shops.map(s => '<label><input type="checkbox" value="'+esc(s)+'" '+(visibleShops.has(s)?'checked':'')+'>'+esc(s)+'</label>').join('');
      $('mg-controls').hidden = $('mg-tabs').hidden = false;
      render();
      receivedAt = new Date().toISOString();
      $('mg-fresh').textContent = 'Updated ' + time(receivedAt) + ' · Anchorage';
    } catch (err) {
      data = null;
      $('mg-controls').hidden = $('mg-tabs').hidden = true;
      $('mg-fresh').textContent = receivedAt ? 'Last successful update ' + time(receivedAt) : 'Refresh failed';
      $('mg-body').innerHTML = '<div class="alert" role="alert">Data unavailable. '+esc(err.message)+' Select Refresh to try again.</div>';
    } finally {
      loading = false;
      $('mg-refresh').disabled = false;
      $('mg-body').setAttribute('aria-busy','false');
    }
  }

  // A quantity snapshot has one row per current line. The history file is a separate
  // audit trail so totaling the snapshot cannot count a correction twice.
  function downloadLog(kind) {
    if(!model || !data || loading) return Portal.toast('Refresh the report first.');
    const history=kind==='changes';
    const first=['Order ID','Shop','Requested day','Item ID','Product','Category','Unit'];
    const rows=[first.concat(history
      ? ['Revision','Sequence','Event','Anchorage time','UTC','Staff','From','To','Late correction','Reason']
      : ['Revision','Original','Current','Picked','Delivered','Net short','Over delivered','Stock short for par','Late units','Pick reason','Drop gap','Drop reason','Created UTC','Last request edit UTC','Departed UTC','Delivered UTC','Closed UTC'])];
    const local=new Intl.DateTimeFormat('en-US',{timeZone:'America/Anchorage',dateStyle:'medium',timeStyle:'long'});
    const relevant=new Map();
    for(const g of model.groups)for(const {order:o,line:l} of g.rows){
      const base=[o.id,o.shop,o.date,l.id,l.name,l.category,l.unit];
      if(!history)rows.push(base.concat([o.revision,l.original,l.qty,l.picked,l.delivered,l.finalShort,l.overDelivered,l.stockShort,l.lateQty,l.reason,l.deliveryGap,l.deliveryReason,l.addedAt,l.changedAt,o.departedAt,l.deliveredAt,o.completedAt]));
      if(!relevant.has(o.id))relevant.set(o.id,{o,items:new Map()});
      relevant.get(o.id).items.set(l.id,base);
    }
    if(history)for(const {o,items} of relevant.values())for(const e of o.events){
      const each=e.changes.length?e.changes:[{id:e.productId,from:e.from,to:e.to}];
      for(const c of each){
        if(c.id&&!items.has(c.id))continue;
        const base=c.id?items.get(c.id):[o.id,o.shop,o.date,'','','',''];
        rows.push(base.concat([e.revision,e.version,e.type,local.format(new Date(e.at)),e.at,e.actor,c.from,c.to,e.late?'Yes':'No',e.reason]));
      }
    }
    if(rows.length===1)return Portal.toast('No matching orders in this selection.');
    const cell=x=>{
      let s=String(x??'');
      if(typeof x==='string' && /^\s*[=+@-]/.test(s))s="'"+s;
      return '"'+s.replaceAll('"','""')+'"';
    };
    const file=new Blob(['\uFEFF',rows.map(r=>r.map(cell).join(',')).join('\r\n')],{type:'text/csv;charset=utf-8'});
    const a=document.createElement('a');
    a.href=URL.createObjectURL(file);
    a.download='retail-'+kind+'-'+Portal.day()+'.csv';
    a.click();
    setTimeout(()=>URL.revokeObjectURL(a.href),2000);
  }
  const exportsPanel=document.createElement('div');
  exportsPanel.className='card stack';
  exportsPanel.innerHTML='<div class="between"><b>Spreadsheet downloads</b><div class="row"><button id="export-current">Line totals CSV</button><button id="export-changes">Change log CSV</button></div></div><span class="muted small">Uses the current filters. Review line totals for stock planning. The change log is a timeline, so its rows should never be added together.</span>';
  $('mg-body').after(exportsPanel);
  $('export-current').onclick=()=>downloadLog('lines');
  $('export-changes').onclick=()=>downloadLog('changes');

  function selectPeriod(next) {
    range = next;
    $('mg-custom').hidden = range !== 'Custom';
    el.querySelectorAll('[data-range]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.range===range)));
  }

  $('mg-from').value = $('mg-to').value = day();
  $('mg-refresh').addEventListener('click', refresh);
  $('mg-close').addEventListener('click', () => $('mg-dialog').close());
  $('mg-search').addEventListener('input', render);
  ['mg-from','mg-to','mg-category'].forEach(id => $(id).addEventListener('change', render));
  $('mg-shop-list').addEventListener('change', event => {
    if (!event.target.checked && visibleShops.size === 1) {
      event.target.checked = true;
      Portal.toast('Keep at least one shop selected.');
      return;
    }
    if (event.target.checked) visibleShops.add(event.target.value);
    else visibleShops.delete(event.target.value);
    render();
  });
  document.addEventListener('click',e => {
    if (!e.target.closest('.mg-shops')) $('mg-shops').open = false;
  });
  el.addEventListener('click', event => {
    const b = event.target.closest('button');
    if (!b || !data) return;
    if (b.dataset.item) return trace(b.dataset);
    if (b.id === 'mg-columns') expanded = !expanded;
    else if (b.dataset.range) selectPeriod(b.dataset.range);
    else if (b.dataset.mode != null) mode = Number(b.dataset.mode);
    else if (b.dataset.metric) metric = b.dataset.metric;
    else if (b.id === 'mg-reset') {
      $('mg-category').value = $('mg-search').value = '';
      visibleShops = new Set(data.shops);
      $('mg-shop-list').querySelectorAll('input').forEach(i => { i.checked = true; });
      selectPeriod('Today');
      metric = 'qty';
      expanded = false;
    } else return;
    render();
    if (b.dataset.metric) el.querySelector('[data-metric="'+metric+'"]').focus({preventScroll:true});
  });
  refresh();
})();
