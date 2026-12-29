// Read names in this tab only. Never send a list file, addresses, prices or
// other QuickBooks fields to the order service.
const QuickLists = (() => {
  'use strict';
  const max = 12 * 1024 * 1024;
  function check(ok,message) { if (!ok) throw Error(message); }
  function decode(buffer) {
    check(buffer?.byteLength > 0, 'Choose a list file that isn’t empty.');
    check(buffer.byteLength <= max, 'Choose a list file no larger than 12 MB.');
    const b = new Uint8Array(buffer);
    const encoding = b[0]===255 && b[1]===254 ? 'utf-16le' :
      b[0]===254 && b[1]===255 ? 'utf-16be' : 'utf-8';
    try {
      return new TextDecoder(encoding,{fatal:true}).decode(b);
    } catch {
      check(encoding==='utf-8' && !(b[0]===239 && b[1]===187 && b[2]===191),
        'Check the file encoding or export the lists again.');
      return new TextDecoder('windows-1252').decode(b);
    }
  }

  // Stream one record at a time. Quoted notes can span physical lines.
  function* records(text,separator) {
    let row=[], start=0, quoted=false, closed=false, value='', count=0;
    for (let i=0;i<=text.length;i++) {
      const c=text[i];
      if (quoted) {
        if (c!=='"') continue;
        if (text[i+1]==='"') { i++; continue; }
        value=text.slice(start,i).replace(/""/g,'"');
        quoted=false; closed=true;
      } else if (c===separator || c==='\n' || c==='\r' || c===undefined) {
        check(row.length<512,'Choose a list with fewer columns.');
        row.push(closed ? value : text.slice(start,i));
        closed=false;
        if (c!==separator) {
          check(++count<=100000,'Split this list into smaller files.');
          if (row.some(v=>v.trim())) yield row;
          row=[];
          if (c==='\r' && text[i+1]==='\n') i++;
        }
        start=i+1;
      } else if (closed) {
        check(c===' ','Check the characters after a quoted field in the list.');
      } else if (c==='"' && start===i) {
        quoted=true; start++;
      }
    }
    check(!quoted,'A quoted field is missing its closing quote. Export the list again.');
  }

  function parse(text,spreadsheet=false) {
    check(typeof text==='string' && text.trim(),'Choose a list file that isn’t empty.');
    check(text.length<=max,'Choose a list file no larger than 12 MB.');
    check(!text.includes('\0'),'Choose a QuickBooks list in IIF or CSV format.');
    text=text.replace(/^\uFEFF/,'');
    const iif=/^\s*"?[!]/.test(text);
    const result={customers:new Map(),items:new Map()};
    const kinds=new Map([['CUST','customers'],['CUSTOMER','customers'],['INVITEM','items'],['ITEM','items']]);
    const sections=new Map();
    const headerKey=s=>s.trim().toUpperCase().replace(/[ _-]/g,'');
    function header(row,kind) {
      const keys=row.map(headerKey);
      function find(...choices) {
        const hits=keys.flatMap((key,i)=>choices.includes(key)?[i]:[]);
        check(hits.length<2,'Keep just one column for each name and activity flag.');
        return hits[0];
      }
      const hidden=find('HIDDEN','ISHIDDEN','INACTIVE','ISINACTIVE','ACTIVE','ISACTIVE','STATUS','ACTIVESTATUS');
      const invert=['ACTIVE','ISACTIVE','STATUS','ACTIVESTATUS'].includes(keys[hidden]);
      let names=[];
      if (kind) {
        const index=find('NAME','FULLNAME');
        check(index!==undefined,'A QuickBooks list is missing its NAME column.');
        names.push([kind,index]);
      } else {
        check(!keys.some(k=>['REFNUMBER','TXNDATE','TRNSTYPE','INVOICENUMBER','SALESORDERNUMBER'].includes(k)),
          'Choose a customer or item list instead of an order file.');
        const customer=find('CUSTOMER','CUSTOMERFULLNAME','CUSTOMERNAME');
        const item=find('ITEM','ITEMFULLNAME','ITEMNAME');
        if (customer!==undefined) names.push(['customers',customer]);
        if (item!==undefined) names.push(['items',item]);
        const full=find('FULLNAME'), type=find('TYPE');
        if (full!==undefined && type!==undefined) {
          check(!names.length,'Use either Type and Full Name or separate Customer and Item columns.');
          names.push([null,full,type]);
        }
        check(names.length,'Use a Customer or Item column, or Type and Full Name columns.');
      }
      return fields=>{
        if (!kind) check(fields.length===keys.length,'Each CSV row needs the same number of columns as its header.');
        if (hidden!==undefined) {
          const flag=fields[hidden]?.trim().toUpperCase();
          check(flag!==undefined && /^(?:Y|YES|TRUE|1|N|NO|FALSE|0|X|ACTIVE|INACTIVE|)$/.test(flag),'Check the active or hidden column in the list.');
          if (flag==='INACTIVE' || (flag!=='ACTIVE' && /^(Y|YES|TRUE|1|X)$/.test(flag)!==invert)) return;
        }
        for (const [group,index,type] of names) {
          const target=group || kinds.get(headerKey(fields[type]));
          check(target,'Use Customer or Item in the Type column.');
          const raw=fields[index], name=raw?.trim();
          if (!name && names.length>1) continue;
          check(name && name.length<=(target==='items'?159:209) && name.split(':').every(p=>p.trim()) &&
            !/[\p{Cc}\p{Cf}\p{Cs}\uFFFD\uFFFE\uFFFF]/u.test(raw) && !/^[=+@-]/.test(name.normalize('NFKC')),
            'Check the list for blank, invalid or formula-like names.');
          const key=name.normalize('NFC').toLowerCase().replace(/\s*:\s*/g,':');
          const prev=result[target].get(key);
          check(!prev || prev===name,'Two names are too similar. Check capitalization and spaces in the list.');
          result[target].set(key,name);
        }
      };
    }
    let read;
    const tabular=iif || /^[^\r\n]*\t/.test(text) || (spreadsheet && !/^[^\r\n]*,/.test(text.trimStart()));
    for (const row of records(text,tabular?'\t':',')) {
      if (!iif) {
        if (read) read(row);
        else read=header(row);
        continue;
      }
      const tag=row[0].trim().toUpperCase();
      check(!/^!?(TRNS|SPL|ENDTRNS)$/.test(tag),'Choose customer or item lists, without transactions.');
      if (/^!(CUST|INVITEM)$/.test(tag)) {
        sections.set(tag.slice(1),header(row,kinds.get(tag.slice(1))));
      } else if (tag==='CUST' || tag==='INVITEM') {
        check(sections.has(tag),'A QuickBooks list header is missing. Export the list again.');
        sections.get(tag)(row);
      }
    }
    check(result.customers.size || result.items.size,'No active customers or items found. Check the exported lists.');
    const sort=new Intl.Collator('en',{numeric:true,sensitivity:'base'}).compare;
    return {customers:[...result.customers.values()].sort(sort),items:[...result.items.values()].sort(sort)};
  }
  function extendItems(existing,text) {
    check(typeof text==='string' && text.length<=80000,'Use a list file for larger updates.');
    const rows=text.split(/\r\n?|\n/).filter(s=>s.trim());
    check(rows.length && rows.length<=500,'Paste between 1 and 500 names, one per line.');
    check(!/^(item|item name|item full name|customer|full name|name)$/i.test(rows[0].trim()) &&
      rows.every(s=>!s.includes('\t') && !/^!(HDR|CUST|INVITEM|TRNS)\b/i.test(s.trim())),
      'Paste just the names in one column, without headers.');
    // Parse one literal name per line, preserving commas and inch marks.
    const next=parse('Item\n'+rows.map(r=>'"'+r.replace(/"/g,'""')+'"').join('\n')).items;
    const key=s=>s.normalize('NFC').toLowerCase().replace(/\s*:\s*/g,':');
    const known=new Map(existing.map(s=>[key(s),s]));
    for(const s of next) {
      const k=key(s);
      check(!known.has(k)||known.get(k)===s,'A similar name is already loaded. Verify its spelling and parent names.');
      known.set(k,s);
    }
    check(known.size<=100000,'Use a fresh Item List before adding more names.');
    const added=known.size-existing.length;
    const items=[...known.values()].sort(new Intl.Collator('en',{numeric:true,sensitivity:'base'}).compare);
    return {items,added,first:next[0]};
  }
  return {parse,decode,extendItems};
})();
