// Keep accounting files local. Only an exact full path in the imported
// company lists can become a CustomerRef or ItemRef.
const SalesFiles = (() => {
  'use strict';
  const path = name => name.trim().normalize('NFC').replace(/\s*:\s*/g,':');
  const key = name => path(name).toLowerCase();
  const keyFor = l => JSON.stringify([l.id,l.name,l.brand,l.pack,l.unit]);
  const label = id => id.replace(/^([A-Z]+)-TEST-/, '$1-');
  const ref = o => {
    const id = label(o.id).replace(/[^A-Za-z0-9]/g,'');
    return id.length>11 ? id.slice(0,2)+id.slice(-9) : id;
  };
  const short = l => l.delivered == null ? null : Math.max(l.qty-l.delivered,0);
  const sell = l => l.delivered > 0;
  function index(names) {
    const map = new Map();
    for (const name of names) {
      const k = key(name);
      map.set(k,map.has(k) ? null : name);
    }
    return map;
  }
  function match(o,lists,picks,orders) {
    const customer = lists.customers.get(key(picks.customers.get(o.shop) ?? o.shop)) || '';
    const items = o.lines.map(l => lists.items.get(key(picks.items.get(keyFor(l)) ?? (l.itemHint || l.name))) || '');
    const open = !o.completedAt || o.lines.some(l=>!Number.isInteger(l.delivered) || l.delivered<0);
    const over = o.lines.some(l=>l.delivered>l.qty);
    const missing = o.lines.filter((l,i)=>sell(l) && !items[i]).length;
    const filled = items.filter((_,i)=>sell(o.lines[i]));
    const duplicate = new Set(filled).size !== filled.length;
    const conflict = orders.some(other=>o.id!==other.id && ref(o)===ref(other));
    let issue = '';
    if (open) issue='Waiting for the driver to finish delivery.';
    else if (over) issue='More delivered than ordered. Review the difference before entry.';
    else if (!filled.length) issue='Nothing delivered. Keep the review CSV for shortages.';
    else if (conflict) issue='Duplicate Sales Order number. Review both orders with the office.';
    else if (!lists.customers.size || !lists.items.size) issue='Import customer and item lists to prepare a Sales Order.';
    else if (!customer) issue='Choose the QuickBooks customer for this store.';
    else if (missing) issue='Match '+missing+' more item'+(missing===1?'':'s')+' to continue.';
    else if (duplicate) issue='Two products use the same QuickBooks item. Check their units and matches.';
    return {customer,items,issue,filled:filled.length};
  }

  function csv(rows) {
    const field = value => {
      let s = String(value ?? '').replace(/[\u0000-\u001f\u007f-\u009f]/g,' ');
      if (/^[\s\p{Cf}]*[=+@-]/u.test(s.normalize('NFKC'))) s="'"+s;
      return '"'+s.replace(/"/g,'""')+'"';
    };
    return rows.map(r=>r.map(field).join(',')).join('\r\n')+'\r\n';
  }
  function review(o,m) {
    return '\uFEFF'+csv([
      ['Store','Order','RefNumber','Revision','Date','Delivery','Product ID','Product','Brand','Unit','Pack','Requested',
       'Picked','Delivered','Short','Reason','Customer match','Item match'],
      ...o.lines.map((l,i)=>[o.shop,label(o.id),ref(o),o.revision,o.date,o.completedAt?'Complete':'Open',l.id,
        l.name,l.brand,l.unit,l.pack,l.qty,l.picked??'Pending',l.delivered??'Pending',short(l)??'Pending',
        l.reason,m.customer,m.items[i]])
    ]);
  }
  function sales(o,m,format) {
    if (m.issue || !o.completedAt || !m.customer || !o.lines.some(sell) ||
        o.lines.some((l,i)=>!Number.isInteger(l.delivered)||l.delivered<0||l.delivered>l.qty||(sell(l)&&!m.items[i]))) {
      throw Error(m.issue || 'Check this delivery and its matches first.');
    }
    const date=o.date, number=ref(o), customer=path(m.customer);
    const shortages=o.lines.filter(l=>short(l)>0).map(l=>l.name+' '+l.delivered+'/'+l.qty);
    const prefix=o.shop+' · '+label(o.id)+' · Rev '+o.revision;
    let memo=prefix+(shortages.length?' · Filled/requested '+shortages.join(', '):'');
    if (memo.length>400) memo=prefix+' · '+shortages.length+' shortages. See review CSV.';
    const lines=o.lines.flatMap((l,i)=>sell(l)?[{item:path(m.items[i]),qty:l.delivered}]:[]);
    if (format==='csv') {
      const [year,month,day]=date.split('-');
      return csv([['RefNumber','Customer','TxnDate','Item','Quantity','Memo'],
        ...lines.map(l=>[number,customer,[month,day,year].join('/'),l.item,l.qty,memo])]);
    }
    if (format!=='xml') throw Error('Select a Sales Order format.');
    const xml = value=>String(value).replace(/[^\x20-\x7e]|[&<>"']/gu,c=>'&#'+c.codePointAt(0)+';');
    return ['<?xml version="1.0" encoding="utf-8"?>','<?qbxml version="13.0"?>',
      '<QBXML><QBXMLMsgsRq onError="stopOnError">',
      '<SalesOrderAddRq requestID="1"><SalesOrderAdd>',
      '<CustomerRef><FullName>'+xml(customer)+'</FullName></CustomerRef>',
      '<TxnDate>'+xml(date)+'</TxnDate><RefNumber>'+xml(number)+'</RefNumber>',
      '<Memo>'+xml(memo)+'</Memo>',
      ...lines.map(l=>'<SalesOrderLineAdd><ItemRef><FullName>'+xml(l.item)+'</FullName></ItemRef>'+
        '<Quantity>'+l.qty+'</Quantity></SalesOrderLineAdd>'),
      '</SalesOrderAdd></SalesOrderAddRq>','</QBXMLMsgsRq></QBXML>',''].join('\r\n');
  }
  return {match,index,key,keyFor,label,ref,short,review,sales};
})();
