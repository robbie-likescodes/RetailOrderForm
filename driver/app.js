(() => {
  "use strict";
  if (!window.Portal) return;
  const { el, esc, time } = Portal;
  const app = el;
  const reasons = ["Out of stock", "Could not locate", "Other", "Unknown"];
  const drafts = new Map();
  const requests = new Map();
  let orders = [], selected, syncedAt, reading = false, saving = false;
  let error = "", notice = "", stale = true, filter = "open", lastRead = 0, confirming = false;
  const current = () => orders.find(order => order.id === selected);
  const pending = o => o.revision > o.ackRevision;
  const actual = line => line.picked ?? 0;
  const needDrop = line => line.qty > 0 || actual(line) > 0;
  const needPick = line => actual(line) > line.qty ||
    (line.qty > 0 && (line.picked == null || (line.picked < line.qty && !line.reason)));
  const outstanding = o => o.lines.filter(line => o.departedAt
    ? needDrop(line) && line.delivered == null : needPick(line));
  const relevant = o => o.lines.filter(needDrop);
  const key = (o, line) => JSON.stringify([o.id, line.id, !!o.departedAt]);
  const fingerprint = line => JSON.stringify([line.qty,line.picked,line.reason,line.delivered,line.deliveryReason,line.changedRevision]);
  const dirty = o => o.lines.some(line => drafts.has(key(o,line)));
  const number = value => value == null ? "—" : Number(value);
  const at = iso => iso ? esc(time(iso)) : "";
  const tag = (label, cls = "") => `<span class="d-tag ${cls}">${esc(label)}</span>`;
  const title = o => o.completedAt ? "Delivered" : o.departedAt ? "On route"
    : !outstanding(o).length ? "Picking complete" : o.lines.some(l => l.picked != null) ? "In progress" : "Not started";
  const delta = (from, to) => `<span class="d-change-count"><del>${number(from)}</del> → <strong>${number(to)}</strong></span>`;
  const formatDay = date => new Intl.DateTimeFormat("en-US", {weekday:"short", month:"short", day:"numeric", timeZone:"UTC"})
    .format(new Date(date + "T12:00Z"));
  const lineAnchor = line => "d-product-" + encodeURIComponent(line.id);
  const button = (action, text, css = "", disabled = false) =>
    `<button type="button" class="${css}" data-action="${action}" data-testid="driver-${action}" ${disabled ? "disabled" : ""}>${esc(text)}</button>`;
  const locked = () => saving || stale;
  const dateLabel = day => day === Portal.day() ? "Today" : day < Portal.day() ? "Earlier" : "Upcoming";
  function label(o) {
    return `${esc(o.shop)} · ${esc(formatDay(o.date))}`;
  }
  function tally(o) {
    const all = relevant(o);
    const left = outstanding(o);
    const short = all.filter(line => line.qty > (line.delivered ?? line.picked ?? line.qty)).length;
    return `${all.length-left.length} / ${all.length} ${o.departedAt ? "drops recorded" : "lines checked"}${short ? " · " + short + " short line" + (short === 1 ? "" : "s") : ""}`;
  }

  function dispatch() {
    const active = orders.filter(o => !o.completedAt);
    const tabs = [["open", "Open runs", active], ["done", "Delivered", orders.filter(o => o.completedAt)]];
    const rows = tabs.find(([id]) => id === filter)[2].slice().sort((a,b) => a.date.localeCompare(b.date) || a.shop.localeCompare(b.shop));
    return `<section class="d-stack">
      <div class="d-between">
        <h2>Driver orders</h2>
        <div class="d-wrap">${tabs.map(([id,text,data]) => button(id,`${text} · ${data.length}`,filter === id ? "d-primary" : "")).join("")}</div>
      </div>
      ${rows.map((o,index) => `
        ${rows[index-1]?.date !== o.date ? `<h3>${dateLabel(o.date)} · ${esc(formatDay(o.date))}</h3>` : ""}
        <article class="d-card d-stack" data-order="${esc(o.id)}">
          <div class="d-between">
            <h3>${esc(o.shop)}</h3>
            <div class="d-wrap">${tag(title(o),o.completedAt ? "ok" : "")}
            ${pending(o) ? tag(o.departedAt ? "Late edit" : "Order updated",o.departedAt ? "urgent" : "attention") : ""}
            ${dirty(o) ? tag("Unsaved entry", "attention") : ""}</div>
          </div>
          <div class="d-small">Order ${esc(o.id)} · Revision ${o.revision} · ${at(o.createdAt)}</div>
          <div class="d-between">
            <div>${tally(o)}</div>
            ${button("order", o.completedAt ? "View delivery" : "Open order", "d-primary")}
          </div>
        </article>`).join("") || `<div class="d-card">No ${filter === "done" ? "completed deliveries" : "open orders"}. This list refreshes automatically.</div>`}
    </section>`;
  }

  function corrections(o) {
    const changes = o.events.filter(e => e.type === "correct" && e.revision > o.ackRevision);
    const byId = new Map();
    for (const e of changes) {
      for (const c of e.changes) {
        const prior = byId.get(c.id);
        byId.set(c.id, { ...c, from: prior?.from ?? c.from, at: e.at, late: prior?.late || e.late });
      }
    }
    return byId;
  }

  // The net before/after values are relative to the last acknowledged revision.
  // Keep every individual addition, including its time, in the event history.
  function changeAction(o,c) {
    const l = o.lines.find(item => item.id === c.id);
    if (!l) return "";
    const left = l.qty - actual(l);
    if (o.departedAt) return `Already left with ${actual(l)} · verify the drop`;
    if (left < 0) return `${actual(l)} picked · return ${-left} to the shelf`;
    if (!l.qty) return "Removed · skip this item";
    if (l.picked == null) return `Pick ${l.qty}`;
    if (!left) return `${l.picked} picked · none remaining`;
    return l.reason ? `${l.picked} picked · ${left} short · ${l.reason}`
      : `${l.picked} picked · grab ${left} more or record a shortage`;
  }

  function updatePanel(o, changes) {
    const late = o.events.some(e => e.type === "correct" && e.late);
    const lateInfo = late ? `<div class="d-note d-late" role="alert">
      <strong>Late change · driver already left</strong>
      <p>Departure was ${at(o.departedAt)}. ${o.completedAt ? "This delivery includes a request made after departure. Compare the recorded quantities below." : "Items added later may not be on the vehicle. Check the load and record only what reached the shop."}</p>
      ${o.lines.filter(l => l.lateQty > 0).map(l => `<div><b>${esc(l.name)} +${l.lateQty}</b> · ${at(l.changedAt || l.addedAt)}</div>`).join("")}
    </div>` : "";
    if (!pending(o)) return lateInfo;
    return `${lateInfo}<section class="d-note d-warning d-stack" id="d-updates" role="status">
      <h3>Order updated · Revision ${o.revision}</h3>
      <div>Changes since revision ${o.ackRevision}. Saved picks stay the same.</div>
      ${Array.from(changes.values()).map(c => `<div class="d-between">
        <div><button type="button" class="d-jump" data-action="jump" data-jump="${lineAnchor(c)}">${!c.to ? `<del>${esc(c.name)}</del>` : esc(c.name)}</button> · ${delta(c.from,c.to)}
        <div><b>${esc(changeAction(o,c))}</b></div>
        <div class="d-small">${c.from === c.to ? "No net change · " : ""}${at(c.at)}${c.late ? " · After departure" : ""}</div></div>
      </div>`).join("")}
      <div class="d-actions">${button("ack","Acknowledge changes","d-primary",locked())}</div>
      <small>This tells the shop you saw revision ${o.revision}. Quantities stay unchanged.</small>
    </section>`;
  }

  function eventLog(o) {
    const info = {create:"Order placed", correct:"Order corrected", pick:"Pick recorded", depart:"Left warehouse",
      deliver:"Drop recorded", ack:"Changes acknowledged", finish:"Delivery finished"};
    return `<details class="d-card d-log" id="d-history">
      <summary>Change history · ${o.events.length} entries</summary>
      ${o.events.slice().reverse().map(e => {
        const product = o.lines.find(l => l.id === e.productId);
        return `<div class="d-history">
          <div><b>${esc(info[e.type] || e.type)}</b> · Revision ${e.revision} ${e.late && e.type === "correct" ? tag("Late change","urgent") : ""}</div>
          <div class="d-small">${at(e.at)} · ${esc(e.actor || "Staff")}</div>
          ${(e.changes || []).map(c => `<div>${!c.to ? `<del>${esc(c.name)}</del>` : esc(c.name)} · ${e.type === "create" ? `<b>${c.to}</b>` : delta(c.from,c.to)}${c.from===0 ? " added" : ""}</div>`).join("")}
          ${product ? `<div>${esc(product.name)} · ${number(e.from)} → <b>${number(e.to)}</b> ${esc(e.reason || "")}</div>` : ""}
        </div>`;
      }).join("")}
    </details>`;
  }

  function editor(o,line,draft) {
    const drop = !!o.departedAt;
    const limit = drop ? actual(line) : line.qty;
    const changed = fingerprint(line) !== draft.base;
    return `<div class="d-controls d-note">
      ${changed ? `<div class="d-wide d-issue" role="alert">This line changed while you were editing. Check the saved values above before replacing them.
        ${button("accept","I reviewed the saved count","",locked())}</div>` : ""}
      <label class="d-field">${drop ? "Delivered" : "Picked"}
        <input data-field="qty" type="number" min="0" max="${limit}" step="1" inputmode="numeric" value="${esc(draft.qty)}">
      </label>
      <label class="d-field">${drop ? "If different, explain" : "If short, why?"}
        ${drop ? `<input data-field="reason" maxlength="180" value="${esc(draft.reason)}" placeholder="e.g. damaged">`
          : `<select data-field="reason"><option value="">Choose reason</option>${reasons.map(r => `<option ${r === draft.reason ? "selected" : ""}>${r}</option>`).join("")}</select>`}
      </label>
      <div class="d-actions d-wide">
        ${button("cancel","Cancel")}
        ${button("save",drop ? "Save delivery" : "Save pick","d-primary",locked() || changed)}
      </div>
      ${draft.problem ? `<div class="d-issue d-wide" role="alert">${esc(draft.problem)}</div>` : ""}
    </div>`;
  }

  function controls(o,line) {
    if (o.completedAt) return "";
    const draft = drafts.get(key(o,line));
    if (draft) return editor(o,line,draft);
    if (!needDrop(line)) return "";
    const hold = locked();
    if (o.departedAt) {
      return `<div class="d-actions">${line.delivered !== actual(line) ? button("drop", `Delivered · ${actual(line)}`, "d-primary",hold) : ""}
        ${actual(line) ? button("different",line.delivered == null ? "Different amount" : "Edit delivery","",hold) : ""}</div>`;
    }
    if (!line.qty) return `<div class="d-actions">${button("return","Confirm returned · 0 picked","d-danger",hold)}</div>`;
    return `<div class="d-actions">
      ${button("full",`Full · ${line.qty}`,"d-primary",hold || line.picked === line.qty)}
      ${button("partial","Partial","d-alt",hold)}
      ${button("unavailable","Unavailable","d-danger",hold)}
    </div>`;
  }

  function lineView(o,l,change) {
    const delivered = l.delivered != null;
    const picked = l.picked != null;
    const remaining = l.qty - actual(l);
    const late = l.lateQty || 0;
    const short = Math.max(0, remaining - late);
    const modified = l.changedRevision > 1 || !!change;
    const previous = change?.from ?? l.previous;
    const name = !l.qty ? `<del>${esc(l.name)}</del>` : esc(l.name);
    const description = [...new Set([l.brand,l.variant,l.unit,l.pack]
      .filter(x => x && x !== "1" && !l.name.toLowerCase().includes(String(x).toLowerCase())))].join(" · ");
    const update = !modified ? "" : `<div class="d-edit">
      ${tag(!l.qty ? "Removed" : previous === 0 ? "Added" : "Updated", late ? "urgent" : "attention")}
      <span>${delta(previous,l.qty)}</span>
      ${l.original && previous !== l.original ? `<span class="d-small">Original <del>${l.original}</del></span>` : ""}
      <span class="d-small">${at(change?.at || l.changedAt || l.addedAt)}</span>
    </div>`;
    let action = "";
    if (!l.qty && !actual(l)) action = "Canceled · no pull needed";
    else if (o.departedAt && delivered) action = "Delivery saved";
    else if (o.departedAt) action = "Delivery pending";
    else if (remaining < 0) action = `Return ${-remaining} to shelf`;
    else if (!picked) action = `Pick ${remaining}`;
    else if (!remaining) action = "Pulled · 0 remaining";
    else if (l.reason) action = `${!actual(l) ? "Unavailable" : "Partial"} · ${remaining} short`;
    else action = `Grab ${remaining} more`;
    const state = (l.qty === 0 && !actual(l)) ? "" : o.departedAt ? delivered ? "ok" : ""
      : !remaining ? "ok" : remaining < 0 || (picked && !actual(l)) ? "urgent" : "attention";
    return `<article id="${lineAnchor(l)}" data-line="${esc(l.id)}" class="d-item${change ? " changed" : ""}">
      <div class="d-between">
        <h4>${name}</h4> ${tag(action,state)}
      </div>
      <div class="d-small">${esc(description)}${description ? " · " : ""}Item ${esc(l.id)} · Added ${at(l.addedAt || o.createdAt)}</div>
      ${update}
      <div class="d-metrics">
        <span>Requested <b>${l.qty}</b></span>
        <span>Picked <b>${number(l.picked)}</b></span>
        ${o.departedAt ? `<span>Delivered <b>${number(l.delivered)}</b></span>` : ""}
      </div>
      ${remaining < 0 && !o.departedAt ? `<div class="d-issue">Confirm the new count after returning the excess.</div>` : ""}
      ${remaining > 0 && picked && short > 0 ?
        `<div class="d-issue">${esc(l.reason || "Additional units needed")} · ${short} ${l.reason ? "short at warehouse" : "remaining"}${!l.reason && !o.departedAt ? ". Update the count or record a reason." : ""}</div>` : ""}
      ${late > 0 ? `<div class="d-issue">+${late} requested after departure${o.completedAt ? "" : " · check the load"}</div>` : ""}
      ${delivered && l.delivered !== actual(l) ?
        `<div class="d-issue">Delivery difference · ${actual(l)-l.delivered} fewer than picked · ${esc(l.deliveryReason)}</div>` : ""}
      ${delivered && l.qty !== l.delivered ? `<div><b>${Math.abs(l.qty-l.delivered)} ${l.qty > l.delivered ? "short of" : "above"} final request</b></div>` : ""}
      ${controls(o,l)}
    </article>`;
  }

  function closeStage(o) {
    const drop = !!o.departedAt;
    if (o.completedAt) {
      return `<div class="d-card d-stack"><h3>Delivery recorded · ${at(o.completedAt)}</h3>
        <p>These are driver counts. Shop receipt is unconfirmed.</p></div>`;
    }
    const remaining = outstanding(o);
    const message = pending(o) ? "Acknowledge the latest changes first." : dirty(o) ?
      "Save or cancel your open entries first." : remaining.length ?
      `Check ${remaining.length} remaining ${remaining.length === 1 ? "line" : "lines"} before ${drop ? "finishing" : "departure"}.` : "";
    const action = drop ? "finish" : "depart";
    const shortageCount = o.lines.filter(l => l.qty > (drop ? l.delivered ?? l.picked ?? l.qty : l.picked ?? l.qty)).length;
    return `<div class="d-card d-stack d-close">
      <div class="d-between">
        <h3>${drop ? "Confirm drop" : "Check the load"}</h3>
        ${tag(`${shortageCount} short line${shortageCount === 1 ? "" : "s"}`, shortageCount ? "attention" : "")}
      </div>
      <div>${label(o)} · Revision ${o.revision} · ${relevant(o).length} lines</div>
      ${message ? `<p class="d-small">${message}</p>` : ""}
      ${confirming && !message ? `<div class="d-stack d-note d-warning">
        <strong>${drop ? "Finish this delivery?" : "Leave the warehouse?"}</strong>
        <p>${drop ? "Check the shop, quantities and discrepancy reasons. Finishing locks all driver counts." :
          "Check the destination, item counts, labels, sizes and variants. Departure locks your picks. The shop will see a warning on later additions."}</p>
        <div class="d-actions">${button("back","Go back")}${button(action,drop ? "Confirm delivery" : "Confirm departure","d-primary",locked())}</div>
      </div>` : `<div class="d-actions">${button("review",drop ? "Finish delivery" : "Leave warehouse","d-primary",locked() || !!message)}</div>`}
    </div>`;
  }

  function detail(o) {
    const changes = corrections(o);
    const groups = new Map();
    for (const line of o.lines) {
      const category = line.category || "Other items";
      if (!groups.has(category)) groups.set(category,[]);
      groups.get(category).push(line);
    }
    const total = relevant(o).length;
    const ready = total-outstanding(o).length;
    return `<div class="d-stack">
      <div class="d-sticky">
        <div class="d-between">
          <h3>${label(o)}</h3>
          ${pending(o) ? button("changes",o.departedAt ? "Late change ↓" : "Order updated ↓",o.departedAt ? "d-danger" : "d-alt") : tag(title(o),"ok")}
        </div>
        <div class="d-between d-small"><span>Revision ${o.revision} · ${tally(o)}</span>
          ${saving ? "<b>Saving…</b>" : stale ? '<b class="d-issue">Offline or stale · editing paused</b>' : ""}
        </div>
        <progress class="d-progress" max="${total || 1}" value="${ready}" aria-label="Checked lines"></progress>
      </div>
      ${updatePanel(o,changes)}
      <div class="d-card d-stack">
        <div class="d-between"><h2>${o.completedAt ? "Delivery summary" : o.departedAt ? "Record delivery" : "Pick list"}</h2>
          ${button("history","Change history","d-light")}</div>
        <div class="d-small"><b>Order ${esc(o.id)}</b><br>${esc(o.staff)} · Placed ${at(o.createdAt)}
          ${o.departedAt ? ` · Left warehouse ${at(o.departedAt)}` : ""}</div>
        ${o.notes ? `<div class="d-note"><b>Shop note</b> · ${esc(o.notes)}</div>` : ""}
        ${o.completedAt ? "" : o.departedAt ?
          "<p>Confirm the destination and record each amount actually delivered. A zero is an explicit count.</p>" :
          "<p>Tap Full, enter a partial count or mark an item unavailable. A finished pick can still have shortages.</p>"}
      </div>
      ${[...groups.entries()].map(([category,lines]) => `<section class="d-stack">
        <h3 class="d-group">${esc(category)} <small>${lines.length}</small></h3>
        <div class="d-checklist">${lines.map(l => lineView(o,l,changes.get(l.id))).join("")}</div>
      </section>`).join("")}
      ${closeStage(o)}
      ${eventLog(o)}
    </div>`;
  }

  function paint({reset = false} = {}) {
    const o = current();
    const focus = document.activeElement;
    const lineId = focus?.closest("[data-line]")?.dataset.line;
    const fieldName = focus?.dataset?.field;
    const position = fieldName && focus.selectionStart != null ? [focus.selectionStart,focus.selectionEnd] : null;
    const historyOpen = document.getElementById("d-history")?.open;
    const anchor = [...app.querySelectorAll(".d-item")].find(row => row.getBoundingClientRect().bottom > 130);
    const anchorOffset = anchor?.getBoundingClientRect().top;
    app.innerHTML = `<div class="d-flow d-stack">
      <div class="d-between d-tools">
        ${o ? button("list","← All orders","",saving) : tag("Dispatch")}
        <div class="d-wrap"><span class="d-small" id="d-sync">${syncedAt ? "Synced " + at(syncedAt) + " AK" : "Anchorage time"}</span>
          ${button("refresh","Refresh","",saving)} ${o ? button("print","Print") : ""}</div>
      </div>
      ${error ? `<div class="d-note d-late" role="alert">${esc(error)}</div>` : ""}
      ${notice ? `<div class="d-note d-warning d-between" role="status">${esc(notice)}${button("dismiss","Dismiss","d-light")}</div>` : ""}
      ${o ? detail(o) : syncedAt ? dispatch() : "<p>Waiting for the order list…</p>"}
    </div>`;
    if (reset) {
      window.scrollTo(0,0);
      return;
    }
    if (historyOpen && document.getElementById("d-history")) document.getElementById("d-history").open = true;
    if ((window.scrollY > 128 || fieldName) && anchor && document.getElementById(anchor.id)) window.scrollBy(0,document.getElementById(anchor.id).getBoundingClientRect().top-anchorOffset);
    if (fieldName && lineId) {
      const row = document.getElementById(lineAnchor({id:lineId}));
      const input = row?.querySelector(`[data-field="${fieldName}"]`);
      input?.focus({preventScroll:true});
      if (position && input?.setSelectionRange) input.setSelectionRange(...position);
    }
  }

  async function refresh(manual = false) {
    if (reading || saving) return;
    if (!navigator.onLine) {
      stale = true;
      error = "Offline. Your entries remain on this page. Reconnect to verify the order before saving.";
      paint();
      return;
    }
    const tick = ++lastRead;
    reading = true;
    try {
      const data = await Portal.read();
      if (tick !== lastRead) return;
      const old = current();
      const wasStale = stale;
      const changed = JSON.stringify(data.orders.map(o => [o.id,o.version])) !== JSON.stringify(orders.map(o => [o.id,o.version]));
      orders = data.orders;
      if (selected === undefined) {
        const open = orders.filter(o => !o.completedAt);
        if (open.length === 1) selected = open[0].id;
        else if (open.length > 1) selected = null;
      }
      syncedAt = new Date().toISOString();
      stale = false;
      error = "";
      const updated = current();
      if (old && updated && old.version !== updated.version) {
        confirming = false;
        const msg = updated.revision !== old.revision
          ? updated.departedAt ? "Late order change. The driver has already left." : "Order updated. Check the highlighted lines."
          : "Another device updated this order. Check the latest counts.";
        if (!notice && updated.revision === old.revision) notice = msg;
        Portal.toast(msg);
      }
      if (manual || changed || wasStale) paint();
      else {
        const sync = document.getElementById("d-sync");
        if (sync) sync.textContent = "Synced " + time(syncedAt) + " AK";
      }
      if (manual && !changed) Portal.toast("Latest orders loaded.");
    } catch (err) {
      if (tick !== lastRead) return;
      stale = true;
      error = `Could not refresh. Editing is paused. ${err.message}`;
      paint();
    } finally {
      reading = false;
    }
  }

  async function save(o, action, line, qty, reason = "") {
    if (locked()) return;
    const payload = {orderId:o.id,version:o.version};
    if (line) Object.assign(payload,{productId:line.id,qty,reason});
    const signature = JSON.stringify([action,payload]);
    let requestId = requests.get(signature);
    if (!requestId) {
      requestId = Portal.id();
      requests.set(signature,requestId);
    }
    ++lastRead;
    saving = true;
    error = notice = "";
    paint();
    let reload = false;
    try {
      const order = await Portal.send(action,{...payload,requestId});
      orders = orders.map(existing => existing.id === order.id ? order : existing);
      if (line) drafts.delete(key(o,line));
      requests.delete(signature);
      confirming = false;
      syncedAt = new Date().toISOString();
      Portal.toast(({ack:"Changes acknowledged.",pick:"Pick saved.",deliver:"Delivered quantity saved.",
        depart:"Departure recorded. Picks are locked.",finish:"Delivery recorded."})[action]);
    } catch (err) {
      confirming = false;
      reload = !err.status || err.status === 409 || err.status >= 500;
      if (reload) {
        stale = true;
        notice = err.status === 409 ? "Another change was saved first. Review the latest values before retrying."
          : "Save unconfirmed. Check the refreshed order before retrying.";
      } else notice = err.message;
      Portal.toast(notice);
    } finally {
      saving = false;
      paint({reset: !notice && (action === "depart" || action === "finish")});
      if (reload) await refresh();
    }
  }

  function submitDraft(o,line,draft) {
    const drop = !!o.departedAt;
    const max = drop ? actual(line) : line.qty;
    const qty = Number(draft.qty);
    const reason = draft.reason.trim();
    if (fingerprint(line) !== draft.base) return;
    if (String(draft.qty).trim() === "" || !Number.isInteger(qty) || qty < 0 || qty > max) {
      draft.problem = `Enter a whole number from 0 to ${max}.`;
    } else if (qty < max && !reason) {
      draft.problem = drop ? "Explain the delivery difference." : "Choose a shortage reason. Use Unknown if you are unsure.";
    } else {
      save(o,drop ? "deliver" : "pick",line,qty,qty < max ? reason : "");
      return;
    }
    paint();
  }

  app.addEventListener("input",event => {
    const field = event.target.dataset.field;
    if (!field) return;
    const o = current();
    const id = event.target.closest("[data-line]").dataset.line;
    const draft = drafts.get(key(o,{id}));
    if (draft) draft[field] = event.target.value;
  });

  app.addEventListener("click",event => {
    const target = event.target.closest("[data-action]");
    if (!target || saving || target.disabled) return;
    const action = target.dataset.action;
    const o = current();
    if (action === "refresh") return refresh(true);
    if (action === "print") return window.print();
    if (action === "dismiss") {notice = "";return paint();}
    if (action === "open" || action === "done") {filter = action;return paint();}
    if (action === "list" || action === "order") {
      selected = action === "order" ? target.closest("[data-order]").dataset.order : null;
      confirming = false;
      notice = "";
      return paint({reset:true});
    }
    if (!o) return;
    if (action === "history" || action === "changes" || action === "jump") {
      const destination = document.getElementById(action === "jump" ? target.dataset.jump : action === "history" ? "d-history" : "d-updates");
      if (action === "history") destination.open = true;
      destination?.scrollIntoView({block:"start"});
      return;
    }
    if (action === "review" || action === "back") {
      confirming = action === "review";
      paint();
      document.querySelector(".d-close")?.scrollIntoView({block:"nearest"});
      return;
    }
    if (["ack","depart","finish"].includes(action)) return save(o,action);
    const id = target.closest("[data-line]")?.dataset.line;
    const line = o.lines.find(l => l.id === id);
    if (!line) return;
    const draftId = key(o,line);
    const draft = drafts.get(draftId);
    confirming = false;
    if (action === "save" && draft) return submitDraft(o,line,draft);
    if (action === "full") return save(o,"pick",line,line.qty);
    if (action === "return") return save(o,"pick",line,0);
    if (action === "drop") return save(o,"deliver",line,actual(line));
    if (action === "cancel") drafts.delete(draftId);
    if (action === "accept" && draft) draft.base = fingerprint(line);
    const editing = ["partial","unavailable","different"].includes(action);
    if (editing) {
      drafts.set(draftId, {
        qty: action === "unavailable" ? 0 : (o.departedAt ? line.delivered : line.picked) ?? "",
        reason: (o.departedAt ? line.deliveryReason : line.reason) || "",
        base: fingerprint(line)
      });
    }
    paint();
    if (editing) {
      const field = action === "unavailable" ? "reason" : "qty";
      const input = document.getElementById(lineAnchor(line)).querySelector(`[data-field="${field}"]`);
      input.focus();
      input.select?.();
    }
  });

  window.addEventListener("online",() => refresh());
  window.addEventListener("offline",() => {
    ++lastRead;
    stale = true;
    error = "Offline. Editing is paused until this page can refresh.";
    paint();
  });
  document.addEventListener("visibilitychange",() => { if (!document.hidden) refresh(); });
  setInterval(() => { if (!document.hidden && navigator.onLine) refresh(); },4000);
  paint();
  refresh();
})();
