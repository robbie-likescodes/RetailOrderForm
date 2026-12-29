// The order date is an Anchorage calendar key. Do date-only arithmetic in UTC
// so a clock change in March or November cannot shift an order into another week.
function managerReportTools() {
  const utc=s=>new Date(s+'T12:00:00Z');
  const iso=d=>d.toISOString().slice(0,10);
  const shift=(s,n)=>iso(new Date(+utc(s)+86400000*n));
  const days=(a,b)=>Math.round((utc(b)-utc(a))/86400000)+1;
  const valid=s=>/^\d{4}-\d\d-\d\d$/.test(s) && +s.slice(0,4)>1 && Number.isFinite(+utc(s)) && iso(utc(s))===s;
  const move=(kind,start,step)=>{
    const d=utc(start);
    if(kind==='week') return shift(start,step*7);
    if(kind==='year') d.setUTCFullYear(d.getUTCFullYear()+step,0,1);
    else d.setUTCMonth(d.getUTCMonth()+step,1);
    return iso(d);
  };
  function period(kind,anchor,today,from,to) {
    if(kind==='custom') {
      if(!valid(from)||!valid(to)||to<from) return null;
      return {from,to,priorFrom:shift(from,-days(from,to)),priorTo:shift(from,-1)};
    }
    if(!valid(anchor)) return null;
    from=kind==='year'?anchor.slice(0,4)+'-01-01':kind==='week'?
      shift(anchor,-((utc(anchor).getUTCDay()+6)%7)):anchor.slice(0,7)+'-01';
    if(from>today) return null;
    const end=shift(move(kind,from,1),-1);
    const priorFrom=move(kind,from,-1), priorEnd=shift(from,-1);
    to=end>today?today:end;
    let priorTo=priorEnd;
    if(to!==end) {
      priorTo=kind==='year'?priorFrom.slice(0,4)+to.slice(4):shift(priorFrom,days(from,to)-1);
      if(!valid(priorTo)) priorTo=priorFrom.slice(0,4)+'-02-28';
      if(priorTo>priorEnd) priorTo=priorEnd;
    }
    return {from,to,priorFrom,priorTo};
  }
  function score(values,minimum=3) {
    const ns=values.filter(Number.isFinite).sort((a,b)=>a-b), n=ns.length;
    const median=n?(ns[Math.floor((n-1)/2)]+ns[Math.floor(n/2)])/2:null;
    const mean=n?ns.reduce((a,b)=>a+b,0)/n:null;
    const flags=values.map(v=>n>=3 && Number.isFinite(v) &&
      Math.abs(v-median)>=Math.max(minimum,median*0.4)-1e-9 ? Math.sign(v-median) : 0);
    return {mean,median,flags};
  }
  function total(lines,metric) {
    let value=0;
    for(const l of lines) {
      if(metric!=='qty' && !l.qty && !l.picked) continue;
      if(metric==='picked' && l.picked==null && l.lateQty===l.qty) continue;
      if(l[metric]==null) return null;
      value+=l[metric];
    }
    return value;
  }
  const clean=s=>s.toLowerCase().replace(/[^a-z0-9]+/g,' ').trim();
  function matches(p,q) {
    const text=clean([p.id,p.name,p.brand,p.variant,p.category,p.unit,p.pack].join(' '));
    return clean(q).split(' ').every(t=>text.includes(t));
  }
  // Roll up like order units. A syrup pump belongs to its own row. A bottle
  // counts once at either size and its size is retained in the product detail.
  function measure(p) {
    const u=[p.unit,p.pack].filter(Boolean).join(' · ')||'unit';
    if(p.category==='Syrups' && /\bpump\b/i.test(p.name))return 'pump';
    if(p.category==='Syrups' && !p.pack && /^(?:1\s*l(?:iter)?|750\s*ml|bottle)$/i.test(u)) return 'bottle';
    return u;
  }
  const key=p=>JSON.stringify([p.category,measure(p)]);
  return {utc,iso,shift,days,valid,move,period,score,total,matches,measure,key};
}

(() => {
  'use strict';
  if (!window.Portal) return;
  const {el,esc,time,day}=Portal, T=managerReportTools();
  const $=id=>document.getElementById(id);
  const orderLabel=Portal.orderLabel || (id=>id);
  const metrics={qty:'Ordered',picked:'Picked',delivered:'Delivered'};
  const sections=['Compare','Discrepancies','Par review'];
  const rates={sum:'Total',order:'Per order',week:'Per week'};
  const fmt=n=>n==null?'Pending':n.toLocaleString('en-US',{maximumFractionDigits:2});
  const plural=(n,noun)=>fmt(n)+' '+noun+(n===1?'':'s');
  const stamp=value=>value?esc(time(value)):'Time unrecorded';
  const unit=p=>[p.unit,p.pack].filter(Boolean).join(' · ')||'Unit unknown';
  const product=p=>[p.name,p.brand,p.variant].filter((v,i)=>v && (i===0||!p.name.toLowerCase().includes(v.toLowerCase()))).join(' · ');
  const subtitle=p=>[unit(p),p.category,'#'+p.id].filter(Boolean).join(' · ');
  const quantity=(value,p)=>fmt(value)+' × '+esc(unit(p));
  const eventName={create:'Order placed',correct:'Order corrected',ack:'Driver acknowledged',pick:'Pick recorded',depart:'Left warehouse',deliver:'Drop recorded',finish:'Run closed'};
  const names={unit:'units',bottle:'bottles',pump:'pumps',bag:'bags',jug:'jugs',sheet:'sheets',roll:'rolls',box:'boxes',pack:'packs',pair:'pairs',container:'containers',set:'sets','5 lb bag':'5 lb bags','1 lb bag':'1 lb bags','4 lb bag':'4 lb bags'};
  const labelUnit=(u,n)=>n===1?u:(names[u]||u);
  const paths={
    prev:'M15 5l-7 7 7 7',next:'M9 5l7 7-7 7',down:'M5 9l7 7 7-7',close:'M6 6l12 12M6 18L18 6',
    search:'M19 19l-4.5-4.5M16 10a6 6 0 1 1-12 0 6 6 0 1 1 12 0',
    check:'M4 12l5 5L20 6',info:'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M12 11v5M12 7.7v.3',
    refresh:'M20 9a8 8 0 1 0-.7 8M20 4v6h-6',
  };
  const icon=k=>`<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="${paths[k]}"/></svg>`;
  const btn=(attr,label,cls='')=>`<button type="button" class="${cls}" ${attr}>${label}</button>`;
  const tool=(id,name,k)=>btn(`id="${id}" aria-label="${name}" title="${name}"`,icon(k),'mg-icon');
  const segmented=(key,dict,selected,name)=>`<div class="mg-seg" role="group" aria-label="${name}" style="--n:${Object.keys(dict).length};--i:${Object.keys(dict).indexOf(selected)}">${Object.entries(dict).map(([v,t])=>btn(`data-${key}="${v}" aria-pressed="${v===selected}"`,t)).join('')}</div>`;
  let data, practice, demo, index, model, loading=false, mode=0, metric='qty', rate='sum', sort='volume', catSort='volume', page=1;
  let sample=false, range='month', anchor=day(), customFrom=day(), customTo=day(), shops=[], category='', item='', groupKey='';
  let modalBack=null, dialogPage=1, traceScope;
  const initial=Portal.managerExample && Portal.startManagerExample;
  const dateLabel=(s,opts={month:'short',day:'numeric'})=>T.utc(s).toLocaleDateString('en-US',{timeZone:'UTC',...opts});
  function span(a,b,year=true) {
    if(!a||!b) return 'All dates';
    if(a===b) return dateLabel(a)+(year?' '+a.slice(0,4):'');
    const y=a.slice(0,4)!==b.slice(0,4);
    return dateLabel(a)+(y?' '+a.slice(0,4):'')+'–'+(a.slice(0,7)===b.slice(0,7)?Number(b.slice(8)):dateLabel(b))+(year||y?' '+b.slice(0,4):'');
  }
  const labelPeriod=p=>range==='month'?dateLabel(p.from,{month:'long',year:'numeric'}):range==='year'?p.from.slice(0,4):
    range==='All dates'?'All dates':span(p.from,p.to);
  const rangeOptions={week:'Week',month:'Month',year:'Year',custom:'Custom','All dates':'All dates'};
  const stampDate=s=>dateLabel(s,{month:'short',day:'numeric',year:'numeric'});
  const interval=()=>range==='All dates'?{from:index.start,to:index.end}:T.period(range,anchor,day(),customFrom,customTo);
  const display=(value,n)=>n?fmt(value):'—';

  el.innerHTML=`<section class="mg-shell">
    <div class="mg-hd"><h1>Order insights</h1><div class="mg-actions">
      <div id="mg-source"></div>${tool('mg-refresh','Refresh orders','refresh')}</div></div>
    <nav class="mg-tabs" aria-label="Manager reports" id="mg-tabs" hidden>
      ${sections.map((s,i)=>btn(`data-mode="${i}" data-testid="manager-${['compare','discrepancies','par'][i]}"`,s+'<span></span>')).join('')}
    </nav>
    <div id="mg-controls" hidden></div>
    <div id="mg-body" aria-busy="true"><p role="status">Loading orders…</p></div>
    <div id="mg-foot" hidden>
      <div class="mg-downloads"><b>Export CSV</b>
      ${btn('id="export-current"','Line totals')}${btn('id="export-changes"','Change log')}</div>
      <p class="mg-muted">Exports use the selected dates, shops and products. Line totals count each item once. The change log includes its history.</p>
    </div>
    <div class="mg-end"><span id="mg-fresh" role="status"></span>${btn('id="mg-reset"','Reset filters','mg-link')}</div>
    <dialog class="mg-dialog" id="mg-dialog" aria-labelledby="mg-title">
      <div class="mg-dialog-hd">${tool('mg-back','Back','prev')}<h2 id="mg-title"></h2>${tool('mg-close','Close','close')}</div>
      <div id="mg-detail"></div>
    </dialog>
  </section>`;
  $('mg-refresh').dataset.testid='manager-refresh';

  // Index once per read. Every report and trace refers to the same current
  // line. Replayed events never contribute additional ordered units.
  function buildIndex(result) {
    const products=new Map(result.products.map(p=>[p.id,p]));
    const orders=result.orders.slice().sort((a,b)=>b.date.localeCompare(a.date)||b.createdAt.localeCompare(a.createdAt));
    const indexed=orders.map(order=>{
      const picks=new Map(),drops=new Map(),changes=new Map();
      for(const e of result.sample?[]:order.events) {
        if(e.type==='pick') picks.set(e.productId,e);
        if(e.type==='deliver') drops.set(e.productId,e);
        if(e.type==='correct') for(const c of e.changes) changes.set(c.id,e);
      }
      const rows=order.lines.map(line=>{
        products.set(line.id,line);
        const pick=picks.get(line.id) || (result.sample && line.stockShort ? {actor:'Sample driver',at:line.pickedAt}:null);
        const drop=drops.get(line.id), correction=changes.get(line.id);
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
        return {order,line,pick,drop,correction,stock,late,differences,key:T.key(line)};
      });
      return {order,rows};
    });
    const cats=[...new Set([...products.values()].map(p=>p.category))].filter(Boolean).sort();
    const activeShops=result.shops.filter(s=>!result.shop || result.shop===s || orders.some(o=>o.shop===s));
    return {indexed,products,cats,activeShops,start:result.coverageStart||orders.at(-1)?.date||day(),end:result.coverageEnd||orders[0]?.date||day()};
  }
  function analyse() {
    const p=interval(), selected=index.activeShops.filter(s=>shops.includes(s));
    const list=index.indexed.filter(x=>selected.includes(x.order.shop));
    const current=list.filter(x=>x.order.date>=p.from && x.order.date<=p.to);
    const prior=p.priorFrom&&(!sample||p.priorFrom>=index.start)?list.filter(x=>x.order.date>=p.priorFrom && x.order.date<=p.priorTo):[];
    const entries=[...index.products.values()].filter(l=>(!category||l.category===category)&&(!item||l.id===item));
    const buckets=new Map();
    for(const l of entries) if(!buckets.has(T.key(l))) buckets.set(T.key(l),{key:T.key(l),u:T.measure(l),cat:l.category,n:0});
    if(category && !item) {
      for(const x of current) for(const r of x.rows) if(buckets.has(r.key)) buckets.get(r.key).n+=r.line.qty;
      if(!buckets.has(groupKey)) groupKey=[...buckets.values()].sort((a,b)=>b.n-a.n)[0]?.key||'';
    } else groupKey='';
    const keep=r=>item?r.line.id===item:category?r.key===groupKey:true;
    const rows=current.flatMap(x=>x.rows.filter(keep)), old=prior.flatMap(x=>x.rows.filter(keep));
    const byShop=new Map(selected.map(shop=>[shop,current.filter(x=>x.order.shop===shop).map(x=>x.order)]));
    const groups=new Map(),rollups=new Map();
    function add(map,k,row) {
      if(!map.has(k)) map.set(k,{item:row.line,rows:[],key:k});
      map.get(k).rows.push(row);
    }
    for(const r of rows) {add(groups,r.line.id,r);add(rollups,r.key,r);}
    const orderedUnit=item?T.key(index.products.get(item)):'';
    const allLike=xs=>item?xs.flatMap(x=>x.rows.filter(r=>r.key===orderedUnit)):[];
    const categoryRows=allLike(current), categoryBefore=allLike(prior);
    const sharePossible=!!item && [...index.products.values()].some(l=>l.id!==item && T.key(l)===orderedUnit);
    if(!sharePossible && rate==='share')rate='sum';
    const stats=selected.map(shop=>{
      const orders=byShop.get(shop), was=prior.filter(x=>x.order.shop===shop).length;
      const own=rows.filter(r=>r.order.shop===shop);
      const t=orders.length?sum(own):null, before=was?sum(old.filter(r=>r.order.shop===shop)):null;
      const catQty=item?sum(categoryRows.filter(r=>r.order.shop===shop)):null;
      const catPrev=item?sum(categoryBefore.filter(r=>r.order.shop===shop)):null;
      const scale=rate==='sum'?1:rate==='share'?catQty/100:rate==='order'?orders.length:T.days(p.from,p.to)/7;
      const prevScale=rate==='sum'?1:rate==='share'?catPrev/100:rate==='order'?was:p.priorFrom?T.days(p.priorFrom,p.priorTo)/7:1;
      return {shop,orders,own,n:orders.length,t,before,was,scale,catQty,
        value:t==null||!scale?null:t/scale,prev:before==null||!prevScale?null:before/prevScale};
    });
    const scored=T.score(stats.map(s=>s.value),0);
    stats.forEach((s,i)=>{
      s.flag=scored.flags[i] && Math.abs(s.value-scored.median)*s.scale>=3-1e-9 ? scored.flags[i] : 0;
    });
    const compareTitle=item?product(index.products.get(item)):category||'All categories';
    const unitKey=item?T.measure(index.products.get(item)):buckets.get(groupKey)?.u||'unit';
    return {p,stats,scored,shops:selected,byShop,rows,sharePossible,catQty:item?sum(categoryRows):null,groups:[...groups.values()],rollups:[...rollups.values()],
      buckets:[...buckets.values()],gaps:rows.filter(r=>r.differences.length),par:[...groups.values()].filter(g=>g.rows.some(r=>r.stock>0)),
      u:unitKey,title:compareTitle,orders:current.map(x=>x.order)};
  }
  const sum=(rows,m=metric)=>T.total(rows.map(r=>r.line),m);
  const compareShop=(a,b)=>(b.value??-1)-(a.value??-1)||a.shop.localeCompare(b.shop);
  const priorText=p=>p.priorFrom?span(p.priorFrom,p.priorTo):'';
  const pct=value=>fmt(Math.round(value*10)/10)+'%';
  const measureValue=(v,n)=>rate==='share'?(v==null?'—':pct(v)):display(v,n);
  const shareTitle=()=>category==='Syrups'&&model.u==='bottle'?'syrup bottles':esc(labelUnit(model.u,2))+' in '+esc(category);
  const diff=(v,w)=>{
    if(v==null||w==null)return '—';
    if(rate==='share'){
      const points=Math.round(Math.abs(v-w)*10)/10;
      return (points?(v>w?'+':'−'):'')+fmt(points)+' pt';
    }
    if(w===0) return v>0?'New':'0%';
    const delta=(v/w-1)*100;
    if(Math.abs(delta)<0.05)return '0%';
    return (delta>0?'+':'−')+fmt(Math.round(Math.abs(delta)*10)/10)+'%';
  };
  const mixed=()=>category&&!item&&model.buckets.length>1;
  function measureButton(){
    const label=(mode===0?metrics[metric]:'')+(mixed()?(mode===0?' · ':'')+labelUnit(model.u,2):'');
    return btn('data-act="measure" aria-label="Choose quantity, '+esc(label)+'"',esc(label)+icon('down'),'mg-measure');
  }
  function quantityPanel(){
    const choice=(attr,title,active)=>btn(attr+' aria-pressed="'+active+'"',esc(title)+(active?icon('check'):''),'mg-option');
    openPanel('measure','Compare quantities',`
      ${mode===0?'<h3>Order stage</h3>'+Object.entries(metrics).map(([v,label])=>choice('data-metric="'+v+'"',label,metric===v)).join(''):''}
      ${mixed()?'<h3>Order unit</h3>'+model.buckets.map(b=>choice('data-unit="'+esc(b.key)+'"',labelUnit(b.u,2),groupKey===b.key)).join(''):''}
      ${category==='Syrups'?'<p class="mg-muted">Each 750 mL or 1 liter bottle counts once. Pumps are separate.</p>':''}
    `);
  }
  function controls(){
    const {p,title}=model;
    const regular=!['custom','All dates'].includes(range);
    const shopText=shops.length===1?shops[0]:shops.length===index.activeShops.length?'All '+shops.length+' stores':shops.length===2?shops.join(' & '):shops.length+' stores';
    const info=sample?'Five-shop sample':'My test orders';
    $('mg-source').innerHTML=Portal.managerExample?
      btn('data-act="source" aria-label="Order source, '+esc(info)+'"',(sample?'<span class="mg-wide">Five-shop sample</span><span class="mg-short">Sample</span>':esc(info))+icon('down'),'mg-badge'):'';
    $('mg-controls').innerHTML=`<div class="mg-period">
      ${segmented('range',rangeOptions,range,'Requested date range')}
      <div class="mg-step">
        ${regular?btn('data-step="-1" aria-label="Previous '+range+'" '+(sample&&p.from<=index.start?'disabled':''),icon('prev'),'mg-icon'):''}
        ${btn('data-act="dates"','<span>'+labelPeriod(p)+'</span>'+icon('down'),'mg-calendar')}
        ${regular?btn('data-step="1" aria-label="Next '+range+'" '+(T.move(range,p.from,1)>day()?'disabled':''),icon('next'),'mg-icon'):''}
      </div>
    </div>
    <div class="mg-filters">
      ${btn('data-act="find" aria-label="Find a category or product, '+esc(title)+'"','<span>'+esc(title)+'</span>'+icon('down'),'mg-field')}
      ${btn('data-act="shops" aria-haspopup="dialog" aria-label="Select stores, '+esc(shopText)+'"','<span>'+esc(shopText)+'</span>'+icon('down'),'mg-field')}
      ${mode===0&&!category?segmented('metric',metrics,metric,'Quantity stage'):mode!==0&&mixed()?measureButton():''}
    </div>
    ${item?`<div class="mg-trail">${btn('data-roll="'+esc(T.key(index.products.get(item)))+'"',icon('prev')+esc(category),'mg-link')}<span>${esc(unit(index.products.get(item)))} · #${esc(item)}</span></div>`:''}
    ${sample && p.from<index.start?'<p class="mg-message">Sample orders begin '+stampDate(index.start)+'. Earlier dates are unavailable.</p>':''}`;
  }
  function headline() {
    const {stats,p,u,scored}=model;
    const filled=stats.filter(s=>s.t!=null), reported=filled.length;
    const n=stats.filter(s=>s.value!=null).length;
    const quantity=reported?filled.reduce((v,s)=>v+s.t,0):null;
    const hasPrior=!!p.priorFrom && stats.some(s=>s.prev!=null);
    const max=Math.max(1,...stats.flatMap(s=>[s.value||0,s.prev||0]));
    const sorted=stats.slice().sort(compareShop);
    const low=sorted[n-1],high=sorted[0];
    const suffix=rate==='order'?' per order':rate==='week'?' per week':'';
    const noun=esc(labelUnit(u,quantity));
    const countOrders=model.orders.length;
    const partial=filled.length<stats.length;
    const gap=n===2 && Math.abs(high.value-low.value)>=(rate==='share'?0.05:0.005) ? rate==='share'?
      esc(high.shop)+' is '+fmt(Math.round((high.value-low.value)*10)/10)+' percentage points above '+esc(low.shop)+'.':
      esc(high.shop)+' '+metrics[metric].toLowerCase()+' '+fmt(high.value-low.value)+' more '+esc(labelUnit(u,high.value-low.value))+suffix+' than '+esc(low.shop)+'.' : '';
    const flags=sorted.filter(s=>s.flag);
    const hasCoverage=sample && p.priorFrom && p.priorFrom<index.start;
    const statusText=n===2?gap||'Both shops have the same '+(rate==='sum'?'total.':rate==='share'?'share.':'average.'):
      n>=3?flags.length?flags.map(s=>esc(s.shop)+' '+(s.flag>0?'high':'low')+' ('+
        (s.flag>0?'+':'−')+fmt(Math.round(Math.abs(s.value-scored.median)*100)/100)+(rate==='share'?' pt':'')+')').join(' · '):'No high or low flags.':'';
    const pool=filled.reduce((a,s)=>a+s.n,0);
    const chip=(s)=>s.flag?`<span class="mg-flagtag ${s.flag<0?'low':''}">${s.flag>0?'High':'Low'}</span>`:'';
    return `<section class="mg-card mg-comparison">
      <div class="mg-section-hd"><h2>${esc(model.title)}</h2>${measureButton()}</div>
      <small>${span(p.from,p.to)} · ${plural(countOrders,'order')}</small>
      <div class="mg-summary">
        <div><small>${partial?'Subtotal · '+reported+'/'+stats.length+' shops':metrics[metric]}</small><strong>${reported?fmt(quantity):'—'}</strong> <span>${noun}</span></div>
        <div><small>Avg / shop</small><strong>${reported?fmt(quantity/reported):'—'}</strong></div>
        <div><small>Avg / order</small><strong>${pool?fmt(quantity/pool):'—'}</strong></div>
      </div>
      <div class="mg-chart-hd"><h3>By shop</h3>${segmented('rate',model.sharePossible?{...rates,share:'Share'}:rates,rate,'Compare shop quantities')}</div>
      ${rate==='share'?'<p class="mg-share-label">Share of '+shareTitle()+' '+metrics[metric].toLowerCase()+' at each shop. Changes are in percentage points.</p>':''}
      ${hasPrior?`<div class="mg-key"><span><i></i> ${span(p.from,p.to,false)}</span><span><i></i> ${priorText(p)}</span><span>Change</span></div>`:''}
      <div class="mg-bars">${sorted.map(s=>btn('data-drill="'+esc(s.shop)+'"',
        `<span class="mg-shopname"><b>${esc(s.shop)}</b> ${chip(s)}<small>${s.n?plural(s.n,'order'):'No orders'}</small></span>
         <span class="mg-plot" aria-hidden="true">${s.value!=null?'<i style="width:'+s.value/max*100+'%"></i>':''}${s.prev!=null?'<em style="left:'+s.prev/max*100+'%"></em>':''}</span>
         <span class="mg-amount">${measureValue(s.value,s.n)}</span>
         ${hasPrior?`<span class="mg-diff" title="Previous ${measureValue(s.prev,s.was)}">${diff(s.value,s.prev)}</span>`:''}${icon('next')}`,'mg-bar'+(hasPrior?' prior':''))
      ).join('')}</div>
      ${partial?'<p class="mg-message">A dash means no orders. Pending counts and shops without orders are excluded from the averages and flags.</p>':''}
      ${rate==='share'&&n<reported?'<small>A share needs a complete category count above zero.</small>':''}
      ${hasCoverage?'<p class="mg-message">Previous dates fall outside the sample. No change is calculated.</p>':''}
      ${rate==='week'&&T.days(p.from,p.to)<7?'<small>Seven-day rate based on '+plural(T.days(p.from,p.to),'day')+' so far.</small>':''}
      <div class="mg-readout"><span>${n>=3?'<b>Median '+measureValue(scored.median,n)+'</b> · ':''}${statusText}</span>${btn('data-act="about"','How it works','mg-link')}</div>
      ${metric==='delivered'?'<small>Delivery counts come from the driver. Shop receipt is unverified.</small>':''}
    </section>`;
  }

  function matrix(grouped) {
    const ordering=grouped?catSort:sort;
    const {shops,byShop,groups,rollups}=model;
    const label=grouped?'Category':'Product';
    const list=(grouped?rollups:groups).map(g=>{
      const vals=shops.map(s=>byShop.get(s).length?sum(g.rows.filter(r=>r.order.shop===s)):null);
      const ns=vals.filter(Number.isFinite);
      const total=sum(g.rows);
      return {g,vals,spread:ns.length>=2?Math.max(...ns)-Math.min(...ns):null,total,
        name:grouped?g.item.category:product(g.item)};
    }).sort((a,b)=>(ordering==='gap'?(b.spread??-1)-(a.spread??-1):ordering==='az'?0:(b.total??-1)-(a.total??-1))||a.name.localeCompare(b.name));
    const table=list.map(({g,vals,name,total,spread})=>{
      const id=esc(g.item.id);
      const cell=(v,s,i)=>{
        const submitted=s?byShop.get(s).length:model.orders.length;
        const rows=s?g.rows.filter(r=>r.order.shop===s):g.rows;
        const attrs=grouped?'data-roll="'+esc(g.key)+'"':'data-item="'+id+'"';
        const flagged=rows.some(r=>r.differences.length);
        const link=rows.length ? btn(attrs+(s?' data-shop="'+esc(s)+'"':' data-total')+
          ' aria-label="'+esc(name+' · '+(s||'Total')+' · '+metrics[metric]+' '+fmt(v))+'"',fmt(v),
          'mg-value'+(flagged?' mg-flag':'')+(v==null?' mg-pending':'')) : '<span class="mg-none">'+display(v,submitted)+'</span>';
        return '<td'+(!s?' class="mg-total"':'')+'>'+link+'</td>';
      };
      const detail=grouped?labelUnit(T.measure(g.item),2):unit(g.item);
      const jump=grouped?'data-roll="'+esc(g.key)+'"':'data-sku="'+id+'"';
      return `<tr ${grouped?'data-group':'data-product="'+id+'"'}><th scope="row">${btn(jump,'<span>'+esc(name)+
        '<small>'+esc(detail)+(ordering==='gap' && spread!=null?' · Gap '+fmt(spread):'')+'</small></span>'+icon('next'),'mg-rowname')}</th>
        ${shops.map((s,i)=>cell(vals[i],s,i)).join('')}${shops.length>1?cell(total):''}</tr>`;
    }).join('');
    const cols=shops.length+(shops.length>1?1:0);
    return `<section class="mg-card mg-grid">
      <div class="mg-section-hd"><div><h2>${grouped?'Categories':'Product totals'}</h2>
        <small>${grouped?'Compare each order unit separately.':span(model.p.from,model.p.to)+' · '+metrics[metric]}</small></div>
        ${list.length>1?`<select aria-label="Sort ${label.toLowerCase()} totals" id="${grouped?'mg-category-sort':'mg-sort'}">
          ${Object.entries({volume:'Most '+metrics[metric].toLowerCase(),...(shops.length>1?{gap:'Biggest gap'}:{}),az:'A to Z'}).map(([key,l])=>'<option value="'+key+'" '+(key===ordering?'selected':'')+'>'+l+'</option>').join('')}
          </select>`:''}</div>
      <div class="mg-scroll" tabindex="0" role="region" aria-label="${label} totals by shop">
      <table class="mg-n${shops.length}" style="--floor:${shops.length===1?248:132+cols*90}px" data-testid="manager-grid" aria-label="${metrics[metric]} by shop">
      <thead><tr><th scope="col">${label}</th>${shops.map(s=>'<th scope="col">'+esc(s)+'<small>'+plural(byShop.get(s).length,'order')+'</small></th>').join('')}
        ${shops.length>1?'<th class="mg-total" scope="col">Total</th>':''}</tr></thead>
      <tbody>${table}</tbody></table></div>
      <div class="mg-caption">${grouped?'Select a category to see products.':'Tap a product to compare it or a count to see the orders.'}
      ${shops.length>1?' A dash means no orders.':''}${ordering==='gap'?' Gap is the highest shop total minus the lowest.':''}
      ${model.gaps.length?'<span class="mg-dot"></span> Needs review.':''}</div></section>`;
  }
  function emptyOrders(){
    const hasOrders=data.orders.length>0;
    const otherStores=shops.length<index.activeShops.length &&
      data.orders.some(o=>o.date>=model.p.from && o.date<=model.p.to);
    const message=!hasOrders?'Submitted orders will appear here.':
      otherStores?'Other stores have orders for these dates.':
      sample?'The five-shop sample covers '+span(index.start,index.end)+'.':
      range==='All dates'?'Choose another store to see its orders.':'Try a different date range.';
    return `<div class="mg-card mg-empty"><h2>${!hasOrders?'No orders yet':otherStores||range==='All dates'?'No orders for this selection':'No orders in this period'}</h2>
      <p>${message}</p>
      ${hasOrders&&(otherStores||range==='All dates')?btn('data-act="show-all-stores"','Show all stores','mg-primary'):
        hasOrders?btn('data-range="All dates"','Show all dates','mg-primary'):''}
      ${Portal.managerExample&&!sample?btn('data-source="sample"','Try five sample shops','mg-link'):''}</div>`;
  }
  function compare(){
    if(!category && !item) return matrix(true)+matrix(false);
    return headline()+(model.groups.length?matrix(false):'<p class="mg-empty">No matching lines in the submitted orders.</p>');
  }

  function openPanel(kind,title,body,back=null) {
    const box=$('mg-dialog');
    $('mg-title').textContent=title;
    $('mg-detail').innerHTML=body;
    modalBack=back; $('mg-back').hidden=!back;
    if(!box.open) box.showModal();
    box.scrollTop=0;
    const focus=kind==='find'?$('mg-search'):$('mg-close');
    focus.focus({preventScroll:true});
  }
  const close=()=>$('mg-dialog').close();
  function showSource() {
    openPanel('source','Choose orders',`<p class="mg-muted">Both views use fictional data. Your practice orders stay separate.</p>
      ${[['sample','Five-shop sample','Compare all five shops across three calendar years.'],['practice','My test orders','Review orders you created in this tab.']].map(([k,n,descr])=>
        btn('data-source="'+k+'"','<span><b>'+n+'</b><small>'+descr+'</small></span>'+icon((k==='sample')===sample?'check':'next'),'mg-option')).join('')}`);
  }
  function showShops() {
    if(index.activeShops.length===1) {
      openPanel('shops','Stores',`<p>Showing orders for ${esc(index.activeShops[0])}.</p>
        ${Portal.managerExample?btn('data-source="sample"','Try the five-shop sample','mg-primary'):''}`);return;
    }
    openPanel('shops','Select stores',`<div class="mg-between">${btn('data-act="all-shops"','Select all','mg-link')}
      ${btn('data-act="clear-shops"','Clear','mg-link')}</div>
      <div id="mg-shop-list">${index.activeShops.map(s=>`<label><input type="checkbox" value="${esc(s)}" ${shops.includes(s)?'checked':''}>${esc(s)}</label>`).join('')}</div>
      <div class="mg-apply">${btn('id="mg-apply" data-act="apply-shops"','Compare','mg-primary')}</div>`);
    shopCount();
  }
  const checked=()=>[...$('mg-shop-list').querySelectorAll('input:checked')].map(i=>i.value);
  function shopCount(){
    const count=checked().length;
    $('mg-apply').disabled=!count;
    $('mg-apply').textContent=count===0?'Select at least one store':count===1?'View '+checked()[0]:'Compare '+plural(count,'store');
  }
  function showDates(kind=range){
    const p=model.p;
    openPanel('dates',kind==='custom'?'Custom dates':'Jump to a date',`
      <div class="mg-form">
      ${kind==='custom'?`<label>From<input id="mg-from" type="date" value="${p.from}"></label><label>Through<input id="mg-to" type="date" value="${p.to}" max="${day()}"></label>`:
      `<label>${kind==='year'?'Year':kind==='month'?'Month':'Choose any day in the week'}
       <input id="mg-anchor" type="${kind==='year'?'number':kind==='month'?'month':'date'}" value="${p.from.slice(0,kind==='year'?4:kind==='month'?7:10)}" ${kind==='year'?'min="1900" inputmode="numeric"':''}></label>`}
      <div class="mg-error" role="alert" id="mg-date-err"></div>
      ${btn('data-dates="'+kind+'"','Apply dates','mg-primary')}
      ${btn('data-act="current" data-period="'+(kind==='custom'?'month':kind)+'"','Return to this '+(kind==='custom'?'month':kind),'mg-link')}</div>`);
  }
  function setDates(kind) {
    const x=$('mg-anchor')?.value;
    const date=kind==='year'?x+'-01-01':kind==='month'?x+'-01':x;
    const p=T.period(kind,date,day(),$('mg-from')?.value,$('mg-to')?.value);
    if(!p || p.to>day() || p.from<'1900-01-01') {
      $('mg-date-err').textContent='Choose valid dates from 1900 through today, with the start first.';return;
    }
    range=kind;anchor=p.from;customFrom=p.from;customTo=p.to;
    close();render();
  }
  function showFinder(){
    openPanel('find','Categories & products',`<div class="mg-find">${icon('search')}<input type="search" placeholder="Try vanilla syrup or #376" aria-label="Search products and categories" id="mg-search"></div><div id="mg-results"></div>`);
    find('');
  }
  function find(q) {
    const text=q.trim().toLowerCase();
    const categories=index.cats.filter(c=>c.toLowerCase().includes(text));
    const skuList=[...index.products.values()].filter(p=>T.matches(p,text))
      .sort((a,b)=>Number(b.variant?.toLowerCase()==='vanilla')-Number(a.variant?.toLowerCase()==='vanilla')||a.name.localeCompare(b.name));
    const top=skuList.filter(p=>model.groups.some(g=>g.item.id===p.id)).sort((a,b)=>{
      const count=p=>sum(model.groups.find(g=>g.item.id===p.id).rows,'qty');
      return count(b)-count(a);
    }).slice(0,4);
    const skuBtn=p=>btn('data-sku="'+esc(p.id)+'"','<span><b>'+esc(product(p))+'</b><small>'+esc(subtitle(p))+'</small></span>'+icon(item===p.id?'check':'next'),'mg-option');
    const catBtn=c=>btn('data-cat="'+esc(c)+'"',esc(c||'All categories')+icon(!item&&category===c?'check':'next'),'mg-option');
    $('mg-results').innerHTML=`${text?'':catBtn('')}
      ${!text&&top.length?'<h3>Top products in view</h3>'+top.map(skuBtn).join(''):''}
      ${categories.length?'<h3>Categories</h3>'+categories.sort((a,b)=>Number(b==='Syrups')-Number(a==='Syrups')).map(catBtn).join(''):''}
      ${text && skuList.length?'<h3>'+plural(skuList.length,'product')+'</h3>'+skuList.map(skuBtn).join(''):''}
      ${!categories.length&&!skuList.length?'<p class="mg-empty">No matches. Try a flavor, brand or product number.</p>':''}`;
    $('mg-dialog').scrollTop=0;
  }

  function about() {
    const {p}=model;
    openPanel('about','How to read this',`
      <div class="mg-guide">
      <h3>Dates and orders</h3>
      <p>Requested dates in Anchorage, Monday through Sunday for weeks. Each product uses the latest corrected quantity per order.</p>
      ${sample?'<p>These are fictional orders for testing. Shop differences in this sample are invented.</p>':''}
      ${p.priorFrom?'<h3>Previous period</h3><p>'+span(p.from,p.to)+' compared with '+priorText(p)+'. The mark on each bar shows the previous value. New means an increase from zero. A dash means a comparison is unavailable.</p>':''}
      <h3>Averages</h3>
      <p>Per shop uses shops with reported counts. Per order divides by all their orders, including those without this product. Per week shows a seven-day rate using the selected calendar days, including partial weeks.</p>
      <p>Share divides the selected product by all products with the same category and order unit at that shop. Moving from 20% to 25% is a change of five percentage points.</p>
      <p>Zero means the shop submitted orders with no matching quantity. A missing pick or delivery stays pending. The table always shows totals.</p>
      <h3>High and low</h3>
      <p>With at least three reporting shops, a flag means a difference from the median of at least 40% and at least three units over the period. For rates the gap is scaled to that shop’s orders or weeks. When the median is zero the three-unit rule applies.</p>
      <p>Flags are prompts to review order volume. Sales and store traffic are outside this comparison.</p>
      <h3>Pack sizes</h3>
      <p>Each syrup bottle counts once, whether 750 mL or 1 liter. Pumps are separate. Other products are grouped by their catalog unit and pack. A unit is one ordering unit.</p></div>`);
  }
  function breakdown(s) {
    const {from,to}=model.p;
    const n=T.days(from,to);
    if(n<=7 || s.n<2) return '';
    const kind=n<=60?'week':n<=366?'month':'year';
    const chunks=[];
    for(let start=from;start<=to;){
      const p=T.period(kind,start,to);
      if(!p)break;
      const has=s.orders.some(o=>o.date>=start&&o.date<=p.to);
      const value=has?sum(s.own.filter(r=>r.order.date>=start&&r.order.date<=p.to)):null;
      const label=kind==='week'?span(start,p.to,false):kind==='month'?dateLabel(start,{month:'short',year:'numeric'}):start.slice(0,4);
      chunks.push({label,value,has});
      start=T.shift(p.to,1);
    }
    const top=Math.max(1,...chunks.map(c=>c.value||0));
    return `<h3>Totals by ${kind}</h3><div class="mg-history">${chunks.map(c=>`
      <div><span>${c.label}</span><div class="mg-plot"><i style="width:${(c.value||0)/top*100}%"></i></div><b>${display(c.value,c.has)}</b></div>`).join('')}</div>`;
  }
  function drill(shop) {
    const s=model.stats.find(r=>r.shop===shop),p=model.p;
    const rows=model.groups.map(g=>({item:g.item,own:g.rows.filter(r=>r.order.shop===shop)})).filter(g=>g.own.length);
    const before=s.prev==null?'':`<p>${priorText(p)} · <b>${measureValue(s.prev,s.was)}</b> ${rate==='order'?'per order':rate==='week'?'per week':rate==='share'?'share':'total'} · ${diff(s.value,s.prev)}</p>`;
    const share=item && s.t!=null && s.catQty>0 ?
      `<div class="mg-share"><b>${pct(100*s.t/s.catQty)}</b> of ${shareTitle()} ${metrics[metric].toLowerCase()} here
       <small>${fmt(s.t)} of ${fmt(s.catQty)} ${esc(labelUnit(model.u,s.catQty))}${shops.length>1 && model.catQty>0?' · '+pct(100*sum(model.rows)/model.catQty)+' across selected shops':''}</small></div>`:'';
    const sizes=new Map();
    for(const r of s.own) {
      const size=unit(r.line);
      if(!sizes.has(size))sizes.set(size,[]);
      sizes.get(size).push(r);
    }
    openPanel('drill',shop,`<div class="mg-drill"><h3>${esc(model.title)}</h3>
      <small>${span(p.from,p.to)} · ${plural(s.n,'order')}</small>
      <div class="mg-highlight-count">${display(s.t,s.n)} ${esc(labelUnit(model.u,s.t))} ${metrics[metric].toLowerCase()}</div>
      ${s.t!=null?'<p>'+fmt(s.t/s.n)+' per order · '+fmt(s.t*7/T.days(p.from,p.to))+' per week</p>':''}${before}
      ${sizes.size>1?'<small>'+[...sizes].map(([k,v])=>esc(k)+' × '+fmt(sum(v))).join(' · ')+'</small>':''}
      ${share}${breakdown(s)}
      <h3>Products</h3>${rows.sort((a,b)=>(sum(b.own)||0)-(sum(a.own)||0)).map(g=>btn('data-item="'+esc(g.item.id)+'" data-shop="'+esc(shop)+'" data-parent="drill"',
        '<span>'+esc(product(g.item))+'<small>'+esc(unit(g.item))+' · View orders</small></span><b>'+fmt(sum(g.own))+'</b>'+icon('next'),'mg-option')).join('')||'<p>No matching lines in these orders.</p>'}</div>`);
  }

  function traceButton(row) {
    return `<button data-item="${esc(row.line.id)}" data-order="${esc(row.order.id)}">View order</button>`;
  }

  function flags(r) {
    return r.differences.map(([label,reason,at]) =>
      `<div class="mg-reason"><b>${esc(label)}</b><span>${esc(reason)}</span><small>${stamp(at)}</small></div>`).join('');
  }

  function discrepancies() {
    const list = model.gaps.slice(0,page*25).map(r => `<article class="mg-gap">
      <div><h3>${esc(product(r.line))}</h3><div>${esc(r.order.shop)} · ${esc(r.order.date)} · Rev ${r.order.revision}</div>
        <small>${esc(subtitle(r.line))}</small></div>
      <div class="mg-facts">${facts(r.line)}</div>
      <div>${flags(r)}</div>${traceButton(r)}
    </article>`).join('');
    return `<section class="card mg-list"><h2>Discrepancies</h2>
      <p class="muted">Check the pick, late request and drop separately. Each row represents one order line.</p>
      ${list || '<p class="mg-empty">No discrepancies in this selection.</p>'}${model.gaps.length>page*25?btn('data-act="more"','Show more','mg-primary'):''}</section>`;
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

  // Render only validated points. The server returns these records solely
  // in the authenticated manager response, separate from order events.
  function signaturePath(strokes) {
    if (!Array.isArray(strokes) || !strokes.length || strokes.length>24) return '';
    let path='', count=0;
    for (const stroke of strokes) {
      if (!Array.isArray(stroke) || !stroke.length || (count+=stroke.length)>400) return '';
      for (const [index,point] of stroke.entries()) {
        if (!Array.isArray(point) || point.length!==2) return '';
        const [x,y]=point;
        if (!Number.isInteger(x) || x<0 || x>600 || !Number.isInteger(y) || y<0 || y>180) return '';
        path+=(index?'L':'M')+x+' '+y;
      }
      if (stroke.length===1) path+='h0';
    }
    return count>=3 ? path : '';
  }
  function signatures(order) {
    if (sample || !Array.isArray(order.signatures) || !order.signatures.length) return '';
    const signed=order.signatures.map(s=>{
      const path=signaturePath(s?.signature);
      if (!path || !Number.isSafeInteger(s.revision) || s.revision<1 ||
          typeof s.firstName!=='string' || typeof s.lastName!=='string') {
        return '<p class="mg-muted">Signature unavailable</p>';
      }
      const name=esc(s.firstName+' '+s.lastName);
      const title=s.revision===1?'Original order':'Correction · Rev '+s.revision;
      const at=typeof s.at==='string' && Number.isFinite(Date.parse(s.at)) ? s.at : null;
      return `<figure><figcaption><b>${name}</b><small>${title} · ${stamp(at)}</small></figcaption>
        <svg viewBox="0 0 600 180" role="img" aria-label="Signature of ${name}">
          <path d="${path}" fill="none" stroke="currentColor" stroke-width="3.5" stroke-linecap="round" stroke-linejoin="round"/>
        </svg></figure>`;
    });
    return `<details class="mg-signatures"><summary>${plural(signed.length,'signature')}</summary>${signed.join('')}</details>`;
  }

  function trace({item,shop,order:orderId,parent},pageNumber=1) {
    const group = model.groups.find(g => g.item.id === item);
    if (!group) return;
    const rows = group.rows.filter(r => (!shop || r.order.shop === shop) && (!orderId || r.order.id === orderId));
    if(!rows.length) return;
    dialogPage=pageNumber;
    traceScope={item,shop,order:orderId,parent};
    const content = `<div class="mg-trace-intro">
      <b>${esc(shop || (orderId ? rows[0].order.shop : 'Selected shops'))} · ${plural(rows.length,'order')}</b>
      <small>${esc(subtitle(group.item))} · Anchorage time</small></div>` + rows.slice((dialogPage-1)*6,dialogPage*6).map(({order,line,...rest}) =>
      `<article class="mg-record">
        <h3>${esc(order.shop)} · ${esc(order.date)} · Rev ${order.revision}</h3>
        <small>${esc(orderLabel(order.id))}</small>
        <p>Placed by ${esc(order.staff)} · ${stamp(order.createdAt)}</p>
        ${order.notes ? '<p class="mg-note">'+esc(order.notes)+'</p>' : ''}
        <div class="mg-facts"><span>Original <b>${fmt(line.original)}</b></span>${facts(line)}</div>
        <small>${esc(product(line))} · ${esc(subtitle(line))}${line.qty === 0 ? ' · Canceled' : ''}</small>
        ${flags(rest)}
        ${signatures(order)}
        <details ${rows.length===1?"open":""}><summary>Order timeline</summary><ol class="mg-timeline">${timeline(order,line)}</ol></details>
      </article>`).join('');
    const controls=rows.length>6?`<div class="mg-between">
      ${btn('data-trace="-1" '+(dialogPage===1?'disabled':''),'Previous')}
      ${dialogPage} / ${Math.ceil(rows.length/6)}
      ${btn('data-trace="1" '+(dialogPage*6>=rows.length?'disabled':''),'Next')}</div>`:'';
    openPanel('trace',product(group.item),content+controls,parent==='drill'?()=>drill(shop):null);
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
      const base=[orderLabel(o.id),o.shop,o.date,l.id,l.name,l.category,l.unit];
      if(!history)rows.push(base.concat([o.revision,l.original,l.qty,l.picked,l.delivered,l.finalShort,l.overDelivered,l.stockShort,l.lateQty,l.reason,l.deliveryGap,l.deliveryReason,l.addedAt,l.changedAt,o.departedAt,l.deliveredAt,o.completedAt]));
      if(!relevant.has(o.id))relevant.set(o.id,{o,items:new Map()});
      relevant.get(o.id).items.set(l.id,base);
    }
    if(history)for(const {o,items} of relevant.values())for(const e of o.events){
      const each=e.changes.length?e.changes:[{id:e.productId,from:e.from,to:e.to}];
      for(const c of each){
        if(c.id&&!items.has(c.id))continue;
        const base=c.id?items.get(c.id):[orderLabel(o.id),o.shop,o.date,'','','',''];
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
    a.download=(sample?'sample-':'')+'retail-'+kind+'-'+model.p.from+'-'+model.p.to+'.csv';
    a.click();
    setTimeout(()=>URL.revokeObjectURL(a.href),2000);
  }

  function draw() {
    $('mg-tabs').querySelectorAll('button').forEach((b,i)=>{
      b.setAttribute('aria-pressed',String(mode===i));
      const n=i===1?model.gaps.length:i===2?model.par.length:0;
      b.querySelector('span').textContent=n?fmt(n):'';
    });
    $('mg-body').innerHTML=model.orders.length?[compare,discrepancies,parReview][mode]():emptyOrders();
    $('mg-foot').hidden=!model.rows.length;
  }
  function render(){
    page=1;model=analyse();controls();draw();
  }
  function reset(){
    mode=0;metric='qty';rate='sum';sort=catSort='volume';
    range='month';anchor=day();category=sample?'Syrups':'';item=groupKey='';
    if(sample&&data.orders[0]?.date<anchor.slice(0,7)+'-01')anchor=data.orders[0].date;
    shops=index.activeShops.slice();
  }
  function useSource(useDemo,keep=false){
    sample=!!(useDemo && Portal.managerExample);
    data=sample?(demo||(demo=Portal.managerExample())):practice;
    index=buildIndex(data);
    if(!keep)reset();
    else {
      shops=index.activeShops.filter(s=>shops.includes(s));
      if(!shops.length) shops=index.activeShops.slice();
      if(item&&!index.products.has(item))item='';
      if(!index.cats.includes(category))category=groupKey='';
    }
    $('mg-controls').hidden=$('mg-tabs').hidden=false;
    $('mg-fresh').textContent=sample?'Fictional orders · Anchorage dates':'Updated '+time(new Date().toISOString())+' · Anchorage';
    render();
  }
  async function refresh() {
    if(loading)return;
    loading=true;
    $('mg-refresh').disabled=true;
    $('mg-body').setAttribute('aria-busy','true');
    $('mg-fresh').textContent='Refreshing…';
    try {
      const result=await Portal.read();
      if(![result.orders,result.shops,result.products].every(Array.isArray))throw Error('Incomplete response.');
      const again=!!data;
      practice=result;
      useSource(again?sample:initial||!result.orders.length,again);
    } catch(err) {
      data=model=null;
      close();
      $('mg-controls').hidden=$('mg-tabs').hidden=$('mg-foot').hidden=true;
      $('mg-source').innerHTML='';
      $('mg-fresh').textContent='Refresh failed';
      $('mg-body').innerHTML='<div class="alert" role="alert">Data unavailable. '+esc(err.message)+' Select Refresh to try again.</div>';
    } finally {
      loading=false;
      $('mg-refresh').disabled=false;
      $('mg-body').setAttribute('aria-busy','false');
    }
  }
  function choose(c,id='',k=''){
    item=id;category=c;groupKey=k;
    close();render();
    if($('mg-controls').getBoundingClientRect().top<0) $('mg-controls').scrollIntoView({block:'start',behavior:window.matchMedia?.('(prefers-reduced-motion: reduce)').matches?'auto':'smooth'});
    el.querySelector('[data-act="find"]').focus({preventScroll:true});
  }
  $('mg-dialog').addEventListener('close',()=>{modalBack=null;$('mg-detail').innerHTML='';});
  $('mg-dialog').addEventListener('click',e=>{
    if(e.target===$('mg-dialog')){
      const r=e.target.getBoundingClientRect();
      if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)close();
    }
  });
  el.addEventListener('input',e=>{
    if(e.target.id==='mg-search')find(e.target.value);
  });
  el.addEventListener('change',e=>{
    if(e.target.closest('#mg-shop-list'))shopCount();
    const id=e.target.id;
    if(id==='mg-sort'||id==='mg-category-sort'){
      if(id==='mg-sort')sort=e.target.value;else catSort=e.target.value;
      const y=e.target.getBoundingClientRect().top;
      draw();
      $(id).focus({preventScroll:true});
      window.scrollBy(0,$(id).getBoundingClientRect().top-y);
    }
  });
  el.addEventListener('click',e=>{
    const b=e.target.closest('button');
    if(!b||b.disabled)return;
    const d=b.dataset,a=d.act;
    if(b.id==='mg-refresh')return refresh();
    if(b.id==='mg-close')return close();
    if(b.id==='mg-back')return modalBack?.();
    if(!data)return;
    if(b.id==='export-current'||b.id==='export-changes')return downloadLog(b.id==='export-current'?'lines':'changes');
    if(d.item)return trace(d);
    if(d.trace)return trace(traceScope,dialogPage+Number(d.trace));
    if(d.drill)return drill(d.drill);
    if(d.sku)return choose(index.products.get(d.sku).category,d.sku);
    if(d.cat!=null)return choose(d.cat);
    if(d.roll)return choose(JSON.parse(d.roll)[0],'',d.roll);
    if(d.dates)return setDates(d.dates);
    if(a==='about')return about();
    if(a==='measure')return quantityPanel();
    if(a==='more'){page++;draw();return;}
    if(a==='source'&&Portal.managerExample)return showSource();
    if(d.source&&Portal.managerExample){close();return useSource(d.source==='sample');}
    if(a==='find')return showFinder();
    if(a==='shops')return showShops();
    if(a==='clear-shops'||a==='all-shops'){
      $('mg-shop-list').querySelectorAll('input').forEach(i=>{i.checked=a==='all-shops';});return shopCount();
    }
    if(a==='show-all-stores'){
      shops=index.activeShops.slice();
    } else if(a==='apply-shops'){
      if(!checked().length)return;
      shops=checked();
      if(shops.length<2&&sort==='gap')sort='volume';
      if(shops.length<2&&catSort==='gap')catSort='volume';
      close();
    } else if(a==='dates')return showDates(range==='All dates'?'custom':range);
    else if(a==='current'){close();anchor=day();range=d.period||'month';}
    else if(b.id==='mg-reset'){reset();window.scrollTo(0,0);}
    else if(d.range){
      if(d.range==='custom')return showDates('custom');
      if(d.range===range && range!=='All dates')return showDates();
      const was=model.p;
      anchor=range==='All dates'||was.to===day()?day():was.from;
      range=d.range;
    } else if(d.step)anchor=T.move(range,model.p.from,Number(d.step));
    else if(d.metric){metric=d.metric;close();}
    else if(d.unit){groupKey=d.unit;close();}
    else if(d.rate)rate=d.rate;
    else if(d.mode!=null){mode=Number(d.mode);page=1;controls();draw();return;}
    else return;
    const activeKey=['step','metric','unit','range','rate'].find(k=>d[k]);
    render();
    if(activeKey){
      const next=[...el.querySelectorAll('[data-'+activeKey+']')].find(x=>x.dataset[activeKey]===d[activeKey]);
      if(next&&!next.disabled)next.focus({preventScroll:true});
    }else if(a==='apply-shops'||a==='show-all-stores')el.querySelector('[data-act="shops"]').focus({preventScroll:true});
  });
  refresh();
})();
