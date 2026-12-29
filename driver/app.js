(() => {
  "use strict";
  if (!window.Portal) return;
  const { el, esc, time } = Portal;
  const app = el;
  const reasons = ["Out of stock", "Could not locate", "Other", "Unknown"];
  const drafts = Portal.driverDrafts || new Map();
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
  const dirty = o => !o.completedAt && o.lines.some(line => drafts.has(key(o,line)));
  const number = value => value == null ? "—" : Number(value);
  const at = iso => iso ? esc(time(iso)) : "";
  const tag = (label, cls = "") => `<span class="d-tag ${cls}">${esc(label)}</span>`;
  const title = o => !planned(o) ? (o.completedAt ? "Closed · no items" : "All items removed")
    : o.completedAt ? (o.lines.some(l=>l.delivered>0) ? "Delivered" : "None delivered") : o.departedAt ? "On route"
    : !outstanding(o).length ? "Picking complete" : o.lines.some(l => l.picked != null) ? "In progress" : "Not started";
  const delta = (from, to) => `<span class="d-change-count"><del>${number(from)}</del> → <strong>${number(to)}</strong></span>`;
  const formatDay = date => new Intl.DateTimeFormat("en-US", {weekday:"short", month:"short", day:"numeric", timeZone:"UTC"})
    .format(new Date(date + "T12:00Z"));
  const lineAnchor = line => "d-product-" + encodeURIComponent(line.id);
  let scope = "all", query = "", lastSpot = 0, listSpot = 0, refreshAgain = false;
  let lastSaved = "", savedAt = 0, lastTap, feedback = "", feedbackAt = 0;
  const iconPaths = {
    back: "M14.5 5 7.5 12l7 7", next:"M9 5l7 7-7 7", down:"M5 9l7 7 7-7",
    check:"M4 12l5 5L20 6", reload:"M20 10a8 8 0 1 0 .1 4M20 4v6h-6",
    note:"M5 4h14v12l-4 4H5zM9 9h6M9 13h4M15 20v-4h4",
    print:"M6 9V3h12v6M6 17H3V9h18v8h-3M6 14h12v7H6zM17 11h1",
    box:"M3 7l9-4 9 4v10l-9 4-9-4zM3 7l9 4 9-4M12 11v10M8 5l9 4v4",
    truck:"M2 17h2M8 17h8M20 17h2v-5l-4-5h-4M2 17V5h12v12M14 12h8M8 17a2 2 0 1 1-4 0 2 2 0 1 1 4 0M20 17a2 2 0 1 1-4 0 2 2 0 1 1 4 0",
    search:"M17 10a7 7 0 1 1-14 0 7 7 0 0 1 14 0M15 15l6 6", clear:"M6 6l12 12M18 6 6 18",
    edit:"M4 16 16 4l4 4L8 20H4zM13 7l4 4", alert:"M12 4 2 20h20zM12 10v4M12 17v.1",
    time:"M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M12 7v5l3 2"
  };
  const icon = name => `<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round"><path d="${iconPaths[name]}"/></svg>`;
  const button = (action, text, css = "", disabled = false, symbol = "", attributes = "") =>
    `<button type="button" class="${css}" data-action="${action}" data-testid="driver-${action}" ${disabled ? "disabled" : ""} ${attributes}>${symbol ? icon(symbol) : ""}${esc(text)}</button>`;
  const iconButton = (action, name, glyph, disabled = false) =>
    button(action,"","d-icon",disabled,glyph,`aria-label="${esc(name)}" title="${esc(name)}"`);
  const locked = () => saving || stale;
  const count = n => n + (n === 1 ? " item" : " items");
  const day = date => (date === Portal.day() ? "Today · " : "") + formatDay(date);
  const clock = iso => new Date(iso).toLocaleTimeString("en-US",{hour:"numeric",minute:"2-digit",timeZone:"America/Anchorage"});
  function isIssue(o,l) {
    return (l.picked != null && l.picked !== l.qty) || (l.delivered != null &&
      (l.delivered !== l.qty || l.delivered !== l.picked)) || !!l.lateQty;
  }
  function isTodo(o,l) {
    return o.departedAt ? needDrop(l) && l.delivered == null : needPick(l);
  }
  const issues = o => o.lines.filter(l => isIssue(o,l));
  const planned = o => relevant(o).length;
  const done = o => planned(o) - outstanding(o).length;
  const clean = s => String(s || "").toLowerCase().replace(/(\d)\s+(oz|lb|ml)/g,"$1$2").replace(/[^a-z0-9]+/g," ").trim();
  const matches = (o,l) => {
    if (scope === "todo" && !isTodo(o,l) && !drafts.has(key(o,l))) return false;
    if (scope === "issues" && !isIssue(o,l)) return false;
    const text = clean([l.name,l.id,l.category,l.unit,l.pack,l.brand,l.variant].join(" "));
    return clean(query).split(" ").every(term=>text.includes(term));
  };
  const product = l => {
    const split = l.name.indexOf(": ");
    const name = split < 0 ? l.name : l.name.slice(split+2);
    const detail = [...new Set([split < 0 ? l.brand : l.name.slice(0,split),l.variant,l.unit,l.pack]
      .filter(v => v && !/^(unit|1)$/i.test(v) && !name.toLowerCase().includes(String(v).toLowerCase())))].join(" · ");
    return `<div class="d-name"><h4>${!l.qty ? "<del>"+esc(name)+"</del>" : esc(name)}</h4>${detail ? "<small>"+esc(detail)+"</small>" : ""}</div>`;
  };
  function progress(o) {
    return `<div class="d-track" role="progressbar" aria-label="${o.departedAt ? "Delivery counts" : "Picks checked"}" aria-valuenow="${done(o)}" aria-valuemin="0" aria-valuemax="${planned(o)||1}"><span style="width:${100*done(o)/(planned(o)||1)}%"></span></div>`;
  }
  function tabs(options, value, label) {
    return `<div class="d-tabs" role="group" aria-label="${esc(label)}" style="--tabs:${options.length};--tab:${options.findIndex(t=>t[0]===value)}">${options.map(([id,text,n]) =>
      `<button type="button" data-action="${id}" aria-pressed="${value===id}">${text} <span>${n}</span></button>`).join("")}</div>`;
  }
  function dispatch() {
    const open=orders.filter(o=>!o.completedAt);
    const closed=orders.filter(o=>o.completedAt);
    const rows=(filter==="open" ? open : closed).sort((a,b) =>
      (filter === "open" ? 1 : -1) * (a.date.localeCompare(b.date) || a.createdAt.localeCompare(b.createdAt)));
    return `<section class="d-stack">
      <div class="d-between"><h1 tabindex="-1">Driver orders</h1>${refreshControl()}</div>
      ${tabs([["open","Open",open.length],["done","Completed",closed.length]],filter,"Order status")}
      ${rows.map((o,i) => `
        ${rows[i-1]?.date !== o.date ? `<h3 class="d-date">${esc(day(o.date))}</h3>` : ""}
        <article class="d-card d-stack" data-order="${esc(o.id)}">
          <div class="d-between"><h2>${esc(o.shop)}</h2>${tag(title(o),o.completedAt ? "ok" : "")}</div>
          <div class="d-small">${esc(o.staff)} · ${esc(clock(o.createdAt))} · ${count(planned(o))}</div>
          ${!o.completedAt ? progress(o) : ""}
          ${pending(o) ? tag(o.departedAt ? "Late change" : "Order updated","attention") : ""}
          ${dirty(o) ? tag("Unsaved count", "attention") : ""}
          <div class="d-between"><span class="d-small">${o.completedAt ? "Closed "+esc(clock(o.completedAt)) : outstanding(o).length + " left"}${issues(o).length ? " · "+issues(o).length+" flagged" : ""}</span>
            ${button("order",o.completedAt ? "View summary" : o.departedAt ? "Delivery" : "Pick list","d-primary",false,o.departedAt ? "truck" : "box")}</div>
          <small class="d-id">${esc(o.id)} · Rev ${o.revision}</small>
        </article>`).join("") || `<div class="d-card d-empty">
          ${icon(filter==="done"?"check":"box")}<h2>${filter==="done" ? "No deliveries yet" : "No open orders"}</h2>
          <p>${filter==="done" ? "Finished deliveries will appear here." : Portal.temporary ? "Create a practice order in Barista or try a sample." : "New orders will appear here automatically."}</p>
          ${filter==="open" && Portal.sampleOrder && !orders.length ? button("sample","Try a six-item order","d-primary") : ""}</div>`}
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
    if (o.departedAt) return `Loaded ${actual(l)} · ${l.delivered == null ? "check the actual delivery" : l.delivered+" recorded as delivered"}`;
    if (left < 0) return `${actual(l)} picked · return ${-left} to the shelf`;
    if (!l.qty) return "Removed · skip this item";
    if (l.picked == null) return `Pick ${l.qty}`;
    if (!left) return `${l.picked} picked · none remaining`;
    return l.reason ? `${l.picked} picked · ${left} short · ${l.reason}`
      : `${l.picked} picked · grab ${left} more or record a shortage`;
  }

  function updatePanel(o, changes) {
    if (!pending(o)) return "";
    return `<section class="d-callout d-warning d-stack" id="d-updates" role="status" tabindex="-1">
      <h3>${o.departedAt ? "Changed after departure" : "The shop updated this order"}</h3>
      ${Array.from(changes.values()).map(c => `<button type="button" class="d-jump" data-action="jump" data-jump="${lineAnchor(c)}">
        <span class="d-between"><b>${esc(c.name)}</b>${delta(c.from,c.to)}</span>
        <span>${c.from===c.to ? "No net change · " : ""}${esc(changeAction(o,c))}</span>
        <small>${esc(clock(c.at))} · View item</small></button>`).join("")}
      <p>Acknowledging tells the shop you saw revision ${o.revision}. Your saved counts stay the same.</p>
      ${button("ack","Acknowledge changes","d-primary",locked(),"check")}
    </section>`;
  }

  function eventLog(o) {
    const info = {create:"Order placed", correct:"Order corrected", pick:"Pick recorded", depart:"Left warehouse",
      deliver:"Drop recorded", ack:"Changes acknowledged", finish:"Delivery finished"};
    return `<details class="d-card d-log" id="d-history">
      <summary>History · ${o.events.length} ${o.events.length===1?"entry":"entries"} ${icon("down")}</summary>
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
    const name = drop ? "Delivered" : "Picked";
    return `<div class="d-editor">
      ${changed ? `<div class="d-callout d-warning" role="alert">This item changed. Check the saved count above before replacing it.
        ${button("accept","I reviewed the count","",locked())}</div>` : ""}
      <div class="d-between">
        <label for="qty-${lineAnchor(line)}">${name} <small>Max ${limit}</small></label>
        <div class="d-step">
          ${button("minus","−","",false,"",'aria-label="Decrease count"')}
          <input id="qty-${lineAnchor(line)}" data-field="qty" type="number" min="0" max="${limit}" step="1" inputmode="numeric" enterkeyhint="done" placeholder="–" value="${esc(draft.qty)}">
          ${button("plus","+","",false,"",'aria-label="Increase count"')}
        </div>
      </div>
      <label class="d-field">${drop ? "Reason if fewer were delivered" : "Reason if short"}
        ${drop ? `<input data-field="reason" maxlength="180" value="${esc(draft.reason)}" placeholder="e.g. Damaged in transit">` :
          `<select data-field="reason"><option value="">Choose a reason</option>${reasons.map(r => `<option ${r===draft.reason ? "selected" : ""}>${r}</option>`).join("")}</select>`}
      </label>
      ${drop ? `<div class="d-actions d-reasons" role="group" aria-label="Quick reasons">
        ${["Damaged","Shop declined"].map(reason=>button("reason",reason,"",false,"",`data-reason="${reason}" aria-pressed="${draft.reason===reason}"`)).join("")}
      </div>` : ""}
      <div class="d-issue d-validation" role="alert">${esc(draft.problem || "")}</div>
      <div class="d-actions">${button("cancel","Cancel")}${button("save",drop ? "Save delivery" : "Save pick","d-primary",locked() || changed)}</div>
    </div>`;
  }

  function controls(o,l) {
    if (o.completedAt) return "";
    const draft = drafts.get(key(o,l));
    if (draft) return editor(o,l,draft);
    if (!needDrop(l)) return "";
    if (o.departedAt) {
      if (l.delivered != null) return actual(l) ? button("different","Edit","d-link",locked(),"edit") : "";
      if (actual(l) > l.qty) return button("different","Enter actual delivery","d-primary",locked());
      return `<div class="d-actions">
        ${button("drop",actual(l) ? "Delivered "+actual(l) : "Confirm 0 delivered","d-primary",locked(),"check")}
        ${actual(l) ? button("different","Different amount","",locked()) : ""}</div>`;
    }
    if (!l.qty) return button("return","Confirm all returned","d-primary",locked(),"check");
    if (!needPick(l)) return button("partial","Edit","d-link",locked(),"edit");
    const excess = actual(l)>l.qty;
    return `<div class="d-actions d-picks">
      ${button("full",excess ? "Kept "+l.qty : actual(l)>0 ? "Add "+(l.qty-l.picked) : "Pick "+l.qty,"d-primary",locked(),"check")}
      ${button("partial","Partial","",locked())}
      ${button("unavailable","None","d-none",locked(),"",'aria-label="None available"')}
    </div>`;
  }

  function issueText(o,l) {
    const result = [];
    const remaining = l.qty - actual(l);
    const warehouse = Math.max(0,remaining-(l.lateQty || 0));
    if (remaining < 0) {
      if (!o.departedAt) result.push("Return "+(-remaining)+" to the shelf. Confirm the count you kept.");
      else if (l.delivered == null) result.push((-remaining)+" extra loaded. Check delivery.");
    } else if (warehouse && l.picked != null) {
      if (l.reason) result.push(warehouse+" short at warehouse · "+l.reason);
      else if (!o.departedAt) result.push(remaining+" more needed. Confirm the new total.");
    }
    if (l.lateQty) result.push("+"+l.lateQty+" requested after departure");
    if (l.delivered != null && l.delivered !== actual(l))
      result.push((actual(l)-l.delivered)+" fewer than loaded · "+l.deliveryReason);
    if (l.delivered != null && l.delivered > l.qty) result.push((l.delivered-l.qty)+" above final request");
    return result.map(message=>`<div class="d-issue">${esc(message)}</div>`).join("");
  }

  function lineView(o,l,change) {
    const draft = drafts.has(key(o,l));
    const checked = !isTodo(o,l);
    const drop = !!o.departedAt;
    const canceled = !needDrop(l);
    const modified = l.changedRevision > 1 || !!change;
    const previous = change?.from ?? l.previous;
    const update = modified ? `<div class="d-edit">
      ${tag(!l.qty ? "Removed" : previous===0 ? "Added" : "Updated","attention")}${delta(previous,l.qty)}
      <small>${esc(clock(change?.at || l.changedAt || l.addedAt || o.createdAt))}</small></div>` : "";
    const status = canceled ? "Canceled" : drop ? l.delivered==null ? "Loaded "+actual(l) : "Delivered "+l.delivered :
      l.picked==null ? "" : "Picked "+l.picked;
    const details = status ? `<span class="d-status ${checked && !canceled ? "done" : ""}">
      ${checked && !canceled ? icon("check") : ""}${status}${modified && !drop && !canceled && l.picked === l.qty ? " · 0 remaining" : ""}
      ${drop && l.delivered!=null ? " of "+actual(l)+" loaded" : ""}</span>` : "";
    const action = controls(o,l);
    const saved = lastSaved===l.id && Date.now()-savedAt<580;
    return `<article id="${lineAnchor(l)}" tabindex="-1" data-line="${esc(l.id)}" aria-label="${esc(l.name)}" class="d-item${change ? " changed" : ""}${saved ? " d-saved" : ""}${draft ? " editing" : ""}">
      <div class="d-product">
        ${product(l)}
        <div class="d-quantity"><small>Requested</small><b>${l.qty}</b></div>
      </div>
      ${update}
      ${issueText(o,l)}
      ${checked && !draft ? `<div class="d-between d-checked">${details}${action}</div>` : details+action}
      <div class="d-print">Item ${esc(l.id)} · Picked ${number(l.picked)} · Delivered ${number(l.delivered)}</div>
    </article>`;
  }

  function itemList(o, changes) {
    const groups = new Map();
    for (const l of o.lines) {
      const category = l.category || "Other items";
      if (!groups.has(category)) groups.set(category,[]);
      groups.get(category).push(l);
    }
    return `<div id="d-products" class="d-stack">${[...groups].map(([category,lines]) =>
      `<section class="d-checklist"><h3 class="d-group">${esc(category)}</h3>
       ${lines.map(l=>lineView(o,l,changes.get(l.id))).join("")}</section>`).join("")}
      <div id="d-empty" class="d-card d-empty" hidden><h3></h3>${button("show-all","Show all items","d-link")}</div>
    </div>`;
  }
  function applyFilter(o) {
    const list=document.getElementById("d-products");
    if (!list) return;
    let any=false;
    for (const l of o.lines) {
      const row=document.getElementById(lineAnchor(l));
      row.hidden=!matches(o,l);
      if (!row.hidden) any=true;
    }
    for (const group of list.querySelectorAll(".d-checklist")) group.hidden=!group.querySelector(".d-item:not([hidden])");
    const empty=document.getElementById("d-empty");
    empty.hidden=any;
    if (!any) empty.querySelector("h3").textContent=query ? "No matching items" : scope==="issues" ? "No issues" : "All items checked";
    const clear=app.querySelector('[data-action="clear"]');
    if (clear) clear.hidden=!query;
  }
  function showLine(o,id) {
    let target=document.getElementById(id);
    if (!target) return;
    if (confirming || target.hidden || !target.dataset?.line) {
      confirming=false;
      scope="all"; query="";
      paint();
      target=document.getElementById(id);
    }
    target?.focus?.({preventScroll:true});
    const group=target?.closest?.(".d-checklist");
    const first=group?.querySelector(".d-item:not([hidden])");
    (first && first===target ? group : target)?.scrollIntoView?.({block:"start",behavior:movement()});
    target?.classList?.remove("d-highlight");
    if (target) void target.offsetWidth;
    target?.classList?.add("d-highlight");
  }
  function movement() {
    return window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth";
  }
  function filters(o) {
    return `<div class="d-filter">
      ${tabs([["all","All",o.lines.length],["todo","To do",outstanding(o).length],["issues","Issues",issues(o).length]],scope,"Filter items")}
      ${o.lines.length>7 ? `<div class="d-search">${icon("search")}<input type="search" data-field="search" placeholder="Find a product" aria-label="Find a product" autocomplete="off" value="${esc(query)}">${iconButton("clear","Clear search","clear")}</div>` : ""}
    </div>`;
  }

  function readyToClose(o) {
    return !o.completedAt && !pending(o) && !dirty(o) && !outstanding(o).length;
  }
  function closeStage(o) {
    const left=outstanding(o).length, drop=!!o.departedAt;
    let text=left+" left", action=button("next","Next item","d-primary",false,"down");
    if (stale) {text="Saving paused";action=button("refresh","Refresh","d-primary",false,"reload");}
    else if (pending(o)) {text=drop?"Late change":"Order updated";action=button("changes","See changes","d-primary");}
    else if (dirty(o)) {text="Unsaved count";action=button("resume","Go to entry","d-primary");}
    else if (!left) {
      text=!planned(o) ? "No items" : issues(o).length ? issues(o).length+" flagged" : "All checked";
      action=button("review",!planned(o) ? "Review order" : drop ? "Review delivery" : "Review load","d-primary",locked(),drop ? "check" : "truck");
    }
    return `<div class="d-dock d-between"><b aria-live="polite">${text}</b>${action}</div>`;
  }
  function orderDetails(o) {
    return `<div class="d-print">${esc(o.id)} · Revision ${o.revision} · ${esc(o.staff)} · ${at(o.createdAt)}</div>
    <details class="d-info d-card" id="d-details">
      <summary>Order details ${icon("down")}</summary>
      <div class="d-stack">
        <div>${esc(o.staff)} · ${at(o.createdAt)}<small class="d-id">${esc(o.id)} · Revision ${o.revision}</small></div>
        ${o.departedAt ? "<p>Left warehouse · "+at(o.departedAt)+"</p>" : ""}
        <div class="d-actions">${button("history","History","",false,"time")}${button("print","Print","",false,"print")}</div>
      </div></details>`;
  }
  function report(o) {
    const drop=!!o.departedAt, closed=!!o.completedAt;
    const flagged=issues(o).length;
    const empty=!planned(o);
    const title=empty ? closed ? "Order closed" : "Review order" : closed ? "Delivery summary" : drop ? "Review delivery" : "Review load";
    const summary = empty ? closed ? "Nothing was delivered." : drop ? "Confirm that nothing was delivered to close this order." :
      "There is nothing to load. Confirm an empty load, then close the order with zero delivered." :
      closed ? "Driver counts recorded. Shop receipt is unconfirmed." :
      drop ? "Confirm what reached the shop. Finishing locks these delivery counts." :
        "Check the load before leaving. Departure locks the picked quantities.";
    return `<section class="d-stack d-report">
      ${closed ? `<div class="d-complete">${icon("check")} ${o.lines.some(l=>l.delivered>0) ? "Delivered" : "None delivered"} · ${at(o.completedAt)}</div>` : ""}
      <div class="d-title"><h1 tabindex="-1">${title}</h1><p>${esc(o.shop)} · ${esc(day(o.date))} · ${count(planned(o))}</p></div>
      <div class="d-card d-stack">
        <div class="d-between"><h3>${empty ? "All items removed" : flagged ? closed ? "Recorded differences" : "Check differences" : "All counts match"}</h3>
          ${flagged ? tag(flagged+" flagged","attention") : icon("check")}</div>
        <p>${summary}</p>
      </div>
      ${o.notes ? shopNote(o) : ""}
      <div class="d-review-table${drop ? " d-delivery" : ""}">
        <div class="d-grid d-head"><span>Item</span><span>Order</span><span>Picked</span>${drop?"<span>Drop</span>":""}</div>
        ${o.lines.slice().sort((a,b)=>Number(isIssue(o,b))-Number(isIssue(o,a))).map(l=>{
          const gap=l.qty-(drop ? l.delivered ?? 0 : actual(l));
          return `<div class="d-report-row${isIssue(o,l) ? " has-issue" : ""}">
            <div class="d-grid">${product(l)}<span>${l.qty}</span><span>${number(l.picked)}</span>${drop ? `<b>${number(l.delivered)}</b>` : ""}</div>
            ${issueText(o,l)}
            ${drop && gap>0 ? `<b class="d-short">${gap} short of final request</b>` : ""}
            ${!closed && needDrop(l) && (!drop || actual(l)>0) ? button("revise","Edit","d-link",locked(),"edit",`data-jump="${lineAnchor(l)}" aria-label="Edit ${esc(l.name)}"`) : ""}
          </div>`;
        }).join("")}
      </div>
      ${orderDetails(o)}
      ${eventLog(o)}
      ${closed ? button("list","All orders","d-primary") :
        `<div class="d-dock d-actions">${button("back","Go back","d-link")}
         ${button(drop?"finish":"depart",empty ? drop ? "Close order" : "Confirm empty load" : drop?"Confirm delivery":"Confirm departure","d-primary",locked() || !readyToClose(o))}</div>`}
    </section>`;
  }
  function shopNote(o) {
    return `<div class="d-shop-note">${icon("note")}<span><b>Shop note</b> ${esc(o.notes)}</span></div>`;
  }
  function detail(o) {
    if (confirming || o.completedAt) return report(o);
    const changes=corrections(o);
    return `<section class="d-stack d-work">
      <div class="d-sticky">
        <div class="d-between">
          <div class="d-title"><p>${esc(o.shop)} · ${esc(day(o.date))}</p><h1 tabindex="-1">${!planned(o) ? "All items removed" : o.departedAt ? "Record delivery" : "Pick list"}</h1></div>
          ${planned(o) ? `<div class="d-score"><b>${done(o)} <span>/ ${planned(o)}</span></b><small>${o.departedAt ? "recorded" : "checked"}</small></div>` : ""}
        </div>
        ${progress(o)}
        ${filters(o)}
      </div>
      ${updatePanel(o,changes)}
      ${o.notes ? shopNote(o) : ""}
      ${orderDetails(o)}
      ${itemList(o,changes)}
      ${eventLog(o)}
      ${closeStage(o)}
    </section>`;
  }
  function refreshControl() {
    return `<div class="d-sync"><span id="d-sync" role="status">${syncText()}</span>${iconButton("refresh","Refresh orders","reload",saving)}</div>`;
  }
  function syncText() {
    if (stale && error) return navigator.onLine ? "Sync paused" : "Offline";
    if (feedback && Date.now()-feedbackAt < 2400) return feedback;
    return syncedAt ? esc(clock(syncedAt))+" AK" : "";
  }
  function syncFeedback(text) {
    feedback=text; feedbackAt=Date.now();
    const stamp=document.getElementById("d-sync");
    if (stamp) stamp.textContent=text;
    window.setTimeout?.(()=>{
      const stamp=document.getElementById("d-sync");
      if (stamp) stamp.textContent=syncText();
    },2500);
  }
  // Capture the visible item and editing position across remote updates.
  function paint({reset = false, anchorId = ""} = {}) {
    const o = current();
    const focus = document.activeElement;
    const lineId = focus?.closest?.("[data-line]")?.dataset.line;
    const fieldName = focus?.dataset?.field;
    const position = fieldName && focus.selectionStart != null ? [focus.selectionStart,focus.selectionEnd] : null;
    const disclosures = ["d-history","d-details"].filter(id=>document.getElementById(id)?.open);
    const anchor = (anchorId && document.getElementById(anchorId)) ||
      [...app.querySelectorAll(".d-item")].find(row => !row.hidden && row.getBoundingClientRect().bottom>160);
    const offset = anchor?.getBoundingClientRect?.().top;
    const previous = app.querySelector?.(".d-track span")?.style.width;
    const previousTab = app.querySelector?.(".d-tabs")?.style.getPropertyValue("--tab");
    app.innerHTML = `<div class="d-flow d-stack${reset ? " d-enter" : ""}">
      ${o ? `<div class="d-between d-tools">${button(confirming ? "back":"list",confirming ? "Back" : "Orders","d-link",saving,"back")}${refreshControl()}</div>` : ""}
      ${error ? `<div class="d-callout d-error" role="alert">${esc(error)}</div>` : ""}
      ${notice ? `<div class="d-callout d-warning d-between" role="status">${esc(notice)}${button("dismiss","Dismiss","d-link")}</div>` : ""}
      ${o ? detail(o) : syncedAt || error ? dispatch() : '<p role="status">Loading driver orders…</p>'}
      <div class="d-busy" role="status" hidden>Saving…</div>
    </div>`;
    if (o && !confirming && !o.completedAt) applyFilter(o);
    if (reset) {
      window.scrollTo(0,0);
      app.querySelector?.("h1")?.focus({preventScroll:true});
      return;
    }
    for (const id of disclosures) {
      const section=document.getElementById(id);
      if (section) section.open=true;
    }
    const target=anchor && document.getElementById(anchor.id);
    if (window.scrollY>90 && target && !target.hidden && offset!=null)
      window.scrollBy(0,target.getBoundingClientRect().top-offset);
    if (fieldName && (lineId || fieldName==="search")) {
      const row = lineId ? document.getElementById(lineAnchor({id:lineId})) : app;
      const input = row?.querySelector(`[data-field="${fieldName}"]`);
      input?.focus({preventScroll:true});
      if (position && input?.setSelectionRange) input.setSelectionRange(...position);
    }
    if (o && previous) {
      const bar=app.querySelector(".d-track span");
      if (bar && bar.style.width!==previous) {
        const to=bar.style.width;
        bar.style.width=previous; void bar.offsetWidth; bar.style.width=to;
      }
    }
    if (previousTab) {
      const tab=app.querySelector(".d-tabs");
      const next=tab?.style.getPropertyValue("--tab");
      if (tab && next!==previousTab) {
        tab.style.setProperty("--tab",previousTab); void tab.offsetWidth; tab.style.setProperty("--tab",next);
      }
    }
  }

  async function refresh(manual = false) {
    if (saving) return;
    if (reading) { if (manual || stale) refreshAgain=true; return; }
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
      if (old && !updated) {
        selected=null; confirming=false; notice="This order is no longer available.";
      }
      if (old && updated && (old.departedAt !== updated.departedAt || old.completedAt !== updated.completedAt)) {
        if (dirty(old)) notice="The order advanced on another device. Your unsaved counts were not applied.";
        for (const line of old.lines) drafts.delete(key(old,line));
        scope="all"; query="";
      }
      if (old && updated && old.version !== updated.version) {
        confirming = false;
        const msg = updated.revision !== old.revision
          ? updated.departedAt ? "Late order change. The driver has already left." : "Order updated. Check the highlighted lines."
          : "Another device updated this order. Check the latest counts.";
        if (!notice && updated.revision === old.revision) notice = msg;
        Portal.toast(msg);
      }
      if (manual || changed || wasStale) paint({reset:!!old && (!updated || old.departedAt!==updated.departedAt || old.completedAt!==updated.completedAt)});
      else {
        const sync = document.getElementById("d-sync");
        if (sync) sync.textContent = syncText();
      }
      if (manual && !changed) syncFeedback("Up to date");
    } catch (err) {
      if (tick !== lastRead) return;
      stale = true;
      error = `Could not refresh. Editing is paused. ${err.message}`;
      paint();
    } finally {
      reading = false;
      if (refreshAgain) { refreshAgain=false; await refresh(); }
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
    const pendingStatus=app.querySelector?.(".d-busy");
    if (pendingStatus) pendingStatus.hidden=false;
    app.setAttribute?.("aria-busy","true");
    for (const input of app.querySelectorAll("[data-field]")) input.disabled=true;
    let reload = false;
    try {
      const order = await Portal.send(action,{...payload,requestId});
      orders = orders.map(existing => existing.id === order.id ? order : existing);
      if (line) drafts.delete(key(o,line));
      requests.delete(signature);
      confirming = false;
      syncedAt = new Date().toISOString();
      if (line) { lastSaved=line.id; savedAt=Date.now(); }
      else if (action==="ack") syncFeedback("Changes seen");
      if (action==="depart" || action==="finish") { scope="all"; query=""; }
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
      app.removeAttribute?.("aria-busy");
      paint({reset: !notice && (action === "depart" || action === "finish"),anchorId:line && lineAnchor(line)});
      if (line && !notice) {
        const row=document.getElementById(lineAnchor(line));
        if (row && !row.hidden) row.focus?.({preventScroll:true});
        else app.querySelector?.(".d-dock button")?.focus({preventScroll:true});
      }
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
    paint({anchorId:lineAnchor(line)});
    const row=document.getElementById(lineAnchor(line));
    row?.querySelector(draft.problem.includes("whole") ? '[data-field="qty"]' : '[data-field="reason"]')?.focus();
  }

  app.addEventListener("input",event => {
    const field = event.target.dataset.field;
    if (!field) return;
    const o = current();
    if (field==="search") { query=event.target.value; applyFilter(o); showTop(); return; }
    const id = event.target.closest("[data-line]").dataset.line;
    const draft = drafts.get(key(o,{id}));
    if (draft) {
      draft[field] = event.target.value;
      draft.problem="";
      const problem=event.target.closest("[data-line]").querySelector(".d-validation");
      if (problem) problem.textContent="";
      if (field==="reason" && o.departedAt) syncReasons(event.target.closest("[data-line]"),draft);
    }
  });

  function syncReasons(row,draft) {
    for (const chip of row.querySelectorAll?.("[data-reason]") || [])
      chip.setAttribute("aria-pressed",String(draft.reason===chip.dataset.reason));
  }
  function showTop() {
    const work=app.querySelector?.(".d-work");
    if (work && work.getBoundingClientRect().top < -1) work.scrollIntoView({block:"start"});
  }
  app.addEventListener("keydown",event=>{
    if (event.key==="Enter" && event.target.dataset.field) {
      event.preventDefault();
      event.target.blur();
    }
  });
  app.addEventListener("click",event => {
    const target = event.target.closest("[data-action]");
    if (!target || saving || target.disabled) return;
    const action = target.dataset.action;
    const o = current();
    if (action === "refresh") return refresh(true);
    if (action === "print") return window.print();
    if (action === "sample" && Portal.sampleOrder && !orders.length) {
      Portal.sampleOrder(); selected=undefined; return refresh();
    }
    if (action === "dismiss") {notice = "";return paint();}
    if (action === "open" || action === "done") {
      filter=action; paint(); app.querySelector?.(".d-tabs [aria-pressed=true]")?.focus({preventScroll:true});return;
    }
    if (action === "list" || action === "order") {
      if (action === "order") listSpot=window.scrollY;
      else filter=o?.completedAt ? "done" : "open";
      selected = action === "order" ? target.closest("[data-order]").dataset.order : null;
      confirming=false; notice=""; scope="all"; query=""; lastSaved="";
      paint({reset:true});
      if (!selected) window.scrollTo(0,listSpot);
      return;
    }
    if (!o) return;
    if (["all","todo","issues","show-all","clear"].includes(action)) {
      if (action==="clear" || action==="show-all") query="";
      if (action!=="clear") scope=action==="show-all"?"all":action;
      paint();showTop();
      app.querySelector?.(action==="clear"?'[data-field="search"]':".d-tabs [aria-pressed=true]")?.focus({preventScroll:true});
      return;
    }
    if (action==="jump") return showLine(o,target.dataset.jump);
    if (action==="next" || action==="resume") {
      const line = action==="resume" ? o.lines.find(l=>drafts.has(key(o,l))) : outstanding(o)[0];
      if (line) showLine(o,lineAnchor(line));
      return;
    }
    if (action==="history" || action==="changes") {
      const destination=document.getElementById(action==="history"?"d-history":"d-updates");
      if (destination) {
        if (action==="history") destination.open=true;
        destination.scrollIntoView({block:"start",behavior:movement()});
        (destination.querySelector("summary") || destination).focus({preventScroll:true});
      }
      return;
    }
    if (action==="review" || action==="back") {
      if (action==="review" && (locked() || !readyToClose(o))) return;
      if (action==="review") lastSpot=window.scrollY;
      confirming=action==="review";paint({reset:true});
      if (!confirming) window.scrollTo(0,lastSpot);
      return;
    }
    if (action==="ack" && pending(o)) return save(o,action);
    if (action==="depart" || action==="finish") {
      if (confirming && readyToClose(o) && !!o.departedAt===(action==="finish")) return save(o,action);
      return;
    }
    const revise=action==="revise";
    const rowId=target.closest("[data-line]")?.dataset.line;
    const line=o.lines.find(l=>revise ? lineAnchor(l)===target.dataset.jump : l.id===rowId);
    if (!line || o.completedAt) return;
    if (revise) { scope="all"; query=""; }
    const draftId=key(o,line);
    const draft=drafts.get(draftId);
    confirming=false;
    if (action==="save" && draft) return submitDraft(o,line,draft);
    if (["full","drop","return"].includes(action) && event.detail>0) {
      // Catch a double tap when a filtered row disappears under the pointer.
      // Distinct intentional taps may arrive only milliseconds apart.
      if (event.detail>1 && lastTap && Date.now()-lastTap.at<350 &&
          Math.hypot(event.clientX-lastTap.x,event.clientY-lastTap.y)<10) return;
      lastTap={at:Date.now(),x:event.clientX,y:event.clientY};
    }
    if (action==="full") return save(o,"pick",line,line.qty);
    if (action==="return") return save(o,"pick",line,0);
    if (action==="drop") return save(o,"deliver",line,actual(line));
    if (action==="reason" && draft) {
      const row=target.closest("[data-line]");
      draft.reason=draft.reason===target.dataset.reason ? "" : target.dataset.reason;
      draft.problem="";
      row.querySelector('[data-field="reason"]').value=draft.reason;
      row.querySelector(".d-validation").textContent="";
      syncReasons(row,draft);
      return;
    }
    if ((action==="minus" || action==="plus") && draft) {
      const max=o.departedAt ? actual(line) : line.qty;
      const current=Number(draft.qty)||0;
      draft.qty=Math.max(0,Math.min(max,Math.trunc(current)+(action==="plus"?1:-1)));
      draft.problem="";
      const row=target.closest("[data-line]");
      row.querySelector('[data-field="qty"]').value=draft.qty;
      row.querySelector(".d-validation").textContent="";
      return;
    }
    if (action==="cancel") drafts.delete(draftId);
    if (action==="accept" && draft) draft.base=fingerprint(line);
    const editing=revise || ["partial","unavailable","different"].includes(action);
    if (editing) {
      drafts.set(draftId, {
        qty:action==="unavailable" ? 0 : (o.departedAt ? line.delivered : line.picked) ?? "",
        reason:(o.departedAt ? line.deliveryReason : line.reason) || "",
        base:fingerprint(line)
      });
    }
    paint({anchorId:lineAnchor(line)});
    const row=document.getElementById(lineAnchor(line));
    if (editing || action==="accept") {
      const field=action==="unavailable" ? "reason" : "qty";
      const input=row.querySelector(`[data-field="${field}"]`);
      if (revise || (row.getBoundingClientRect && row.getBoundingClientRect().bottom > window.innerHeight-90)) {
        row.scrollIntoView({block:"start"});
        row.querySelector(".d-editor")?.scrollIntoView({block:"nearest"});
      }
      input.focus({preventScroll:true});
      input.select?.();
    } else row?.focus?.({preventScroll:true});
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
