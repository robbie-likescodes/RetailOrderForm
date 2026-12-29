const test = require('node:test');
const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const {randomUUID} = require('node:crypto');
const {gzipSync,gunzipSync} = require('node:zlib');
const catalog = require('../../pilot/catalog.json');

function fixture() {
  const props = new Map([['other.setting','preserve']]), logs = [];
  const flags = {owner:true, match:true, lock:true, fail:false, locked:false, copied:false};
  flags.now = '2026-12-28T15:00:00Z';
  const store = {
    getKeys:()=>[...props.keys()], getProperties:()=>Object.fromEntries(props),
    getProperty:k=>props.get(k) ?? null, setProperty:(k,v)=>props.set(k,v),
    setProperties(obj,clear) {
      assert.equal(clear,false);
      for (const [k,v] of Object.entries(obj)) {
        assert(v.length <= 8000);
        props.set(k,v);
        if (flags.fail) throw Error('internal data');
      }
    },
    deleteProperty:k=>props.delete(k)
  };
  const tabs = {
    Categories:[['category','sort','active'], ...catalog.categories.map((name,i)=>[name,String(i+1),'TRUE'])],
    Products:[['item_no','sku','Item Name','category','unit','pack_size','active','sort'],
      ...catalog.products.map(p=>[p.id,'SKU'+p.id,p.name,p.category,p.unit,p.pack,'TRUE',''])]
  };
  const book = {
    getId:()=>flags.copied?'copy':'test',
    getOwner:()=>({getEmail:()=>flags.match?'a@example.test':'other@example.test'}),
    getViewers:()=>[book.getOwner()],
    getSheetByName(name) {
      assert(['Categories','Products'].includes(name));
      return {getLastRow:()=>tabs[name].length,
        getRange:(r,c,n,width)=>({getDisplayValues:()=>tabs[name].map(row=>row.slice(0,width))})};
    }
  };
  const blob = bytes=>({getBytes:()=>Buffer.from(bytes),getDataAsString:()=>Buffer.from(bytes).toString()});
  const ctx = vm.createContext({
    Date:class extends Date {
      constructor(...args) { super(...(args.length ? args : [flags.now])); }
      static now() { return Date.parse(flags.now); }
    },
    CONFIG:{ownerEmail:'a@example.test', spreadsheetId:'test', store:'Lake Otis',
      sheets:{categories:'Categories',products:'Products'}},
    SpreadsheetApp:{getActiveSpreadsheet:()=>book}, isOwner_:()=>flags.owner,
    LockService:{getUserLock:()=>({tryLock(){return flags.locked=flags.lock},releaseLock(){flags.locked=false}})},
    PropertiesService:{getUserProperties:()=>store},
    Utilities:{getUuid:randomUUID,formatDate:(instant,timeZone,pattern)=>{
      assert.equal(timeZone,'America/Anchorage');
      assert.equal(pattern,'yyyy-MM-dd');
      return new Intl.DateTimeFormat('sv-SE',{timeZone}).format(instant);
    },
      base64Encode:b=>b.toString('base64'),base64Decode:s=>Buffer.from(s,'base64'),
      newBlob:blob, gzip:b=>blob(gzipSync(b.getBytes())), ungzip:b=>blob(gunzipSync(b.getBytes()))},
    console:{log:s=>logs.push(s),warn:s=>logs.push(s)}
  });
  for (const file of ['PilotEvents.gs','Pilot.gs','PilotCheck.gs']) {
    vm.runInContext(readFileSync(path.join(__dirname,'../../bound-script',file),'utf8'),ctx,{filename:file});
  }
  const call=(role,action='read',payload={})=>ctx.retailPilot(role,action,payload);
  const create={staff:'Test Barista',date:'2026-12-28',requestId:randomUUID(),items:[{id:'7',qty:6}]};
  return {call,create,flags,props,logs,tabs,ctx};
}

function newProducts(call, role='barista'){
  return Array.from(call(role).data.products).filter(p=>p.newSince).map(p=>[p.id,p.newSince]);
}
test('first catalog read establishes a quiet baseline and tracks only newly approved IDs',()=>{
  const {call,props,tabs,flags,create}=fixture();
  assert.deepEqual(newProducts(call),[]);
  const before=[...props];
  const old=tabs.Products.splice(1,1)[0];
  old[2]='Revised label';
  old[7]='300';
  tabs.Products.push(old, ['990','SKU990','Seasonal muffin','Dairy','bag','','FALSE','10'],
    ['991','SKU991','Eggnog','Seasonal','carton','','TRUE','11']);
  tabs.Categories.push(['Seasonal','99','FALSE']);
  assert.deepEqual(newProducts(call),[]);
  assert.deepEqual([...props],before);
  tabs.Products.at(-2)[6]='TRUE';
  tabs.Categories.at(-1)[2]='TRUE';
  assert.deepEqual(newProducts(call,'manager'),[]);
  assert.deepEqual(newProducts(call,'driver'),[]);
  assert.deepEqual([...props],before);
  flags.now='2026-12-29T08:59:59Z';
  assert.deepEqual(newProducts(call),[['990','2026-12-28'],['991','2026-12-28']]);
  flags.now='2026-12-29T09:00:00Z';
  const order=call('barista','create',{...create,date:'2026-12-29',items:[{id:'991',qty:1}]});
  assert.equal(order.data.lines[0].id,'991');
  assert.doesNotMatch(JSON.stringify(order),/newSince/);
  tabs.Categories.at(-1)[2]='FALSE';
  assert.deepEqual(newProducts(call),[['990','2026-12-28']]);
  tabs.Categories.at(-1)[2]='TRUE';
  assert.deepEqual(newProducts(call),[['990','2026-12-28'],['991','2026-12-29']]);
  flags.now='2027-01-04T08:59:59Z';
  assert.deepEqual(newProducts(call),[['990','2026-12-28'],['991','2026-12-29']]);
  flags.now='2027-01-04T09:00:00Z';
  assert.deepEqual(newProducts(call),[['991','2026-12-29']]);
  flags.now='2027-01-05T09:00:00Z';
  assert.deepEqual(newProducts(call),[]);
  assert(call('barista').data.products.find(p=>p.id==='991'));
});
test('bound editor seed checks ownership and lock, preserves orders and handles returning products',()=>{
  const {ctx,flags,props,call,create,tabs}=fixture();
  assert(call('barista','create',create).ok);
  const before=[...props];
  for(const [key,value] of Object.entries({owner:false,match:false,copied:true,lock:false})){
    flags[key]=value;
    assert.throws(ctx.primeLakeOtisCatalog);
    flags[key]=!value;
  }
  assert.deepEqual([...props],before);
  const ice=tabs.Products.find(p=>p[0]==='7');
  ice[6]='FALSE';
  assert.match(ctx.primeLakeOtisCatalog(),/430 active, 0 new/);
  ice[6]='TRUE';
  assert.match(ctx.primeLakeOtisCatalog(),/431 active, 1 new/);
  flags.now='2026-12-30T12:00:00Z';
  assert.match(ctx.primeLakeOtisCatalog(),/431 active, 1 new/);
  assert.deepEqual(newProducts(call),[['7','2026-12-28']]);
  assert.equal(flags.locked,false);
  assert(props.get('lake.catalog.v1').length<8000);
  props.delete('lake.catalog.v1');
  assert.deepEqual([...props],before);
});
test('reminder storage errors never expose unapproved items or block ordering',()=>{
  const {call,props,logs,flags,tabs}=fixture();
  props.set('lake.catalog.v1','corrupt');
  tabs.Products.find(p=>p[0]==='7')[6]='FALSE';
  const data=call('barista').data;
  assert.equal(data.products.length,430);
  assert(data.products.every(p=>p.id!=='7' && !p.newSince));
  assert.equal(flags.locked,false);
  assert.match(logs[0],/reminders unavailable/);
  assert.equal(props.get('lake.catalog.v1'),'corrupt');
});

test('owner-only Google rehearsal verifies the full handoff and removes only its temporary state',()=>{
  const {ctx,call,create,props,logs}=fixture();
  assert(call('barista','create',create).ok);
  const before=[...props];
  assert.match(ctx.runLakeOtisRehearsal(),/PASS Lake Otis .*431 products .*30 categories/);
  assert.match(logs[0],/Non-owner or unidentified: 0/);
  assert.deepEqual([...props],before);
  assert.equal(call('manager').data.orders.length,1);
});
test('the server assigns the Anchorage delivery date and rejects other dates, including stale requests',()=>{
  const {flags,call,create,props}=fixture();
  flags.now='2026-12-29T08:59:59Z'; // Dec 28, 11:59:59 PM AKST.
  assert.equal(call('barista','create',{...create,date:'2026-12-29'}).status,400);
  flags.now='2026-12-29T09:00:00Z'; // Start of the next local day.
  for(const date of ['2026-12-28','2026-12-30','not-a-date',null]){
    const response=call('barista','create',{...create,date});
    assert.equal(response.status,400);
    assert.match(response.error,/today only/);
  }
  assert.equal(props.size,1);
  const {date,...withoutDate}=create;
  const result=call('barista','create',withoutDate);
  assert.equal(result.data.date,'2026-12-29');
  assert.equal(result.data.createdAt,'2026-12-29T09:00:00.000Z');
  assert.equal(call('barista','create',withoutDate).data.id,result.data.id);
});
test('the Apps Script fallback requests the local date and 24-hour clock when Intl is absent',()=>{
  const {ctx,flags,call,create}=fixture();
  ctx.Intl=undefined;
  ctx.Utilities.formatDate=(instant,zone,pattern)=>{
    assert.equal(zone,'America/Anchorage');
    assert.equal(pattern,'yyyy-MM-dd HH');
    assert.equal(instant.toISOString(),flags.now);
    return flags.now==='2026-12-28T23:59:59.000Z' ? '2026-12-28 14' : '2026-12-28 15';
  };
  flags.now='2026-12-28T23:59:59.000Z';
  assert.equal(call('barista','create',create).ok,true);
  flags.now='2026-12-29T00:00:00.000Z';
  const result=call('barista','create',{...create,requestId:randomUUID()});
  assert.equal(result.data.draftSaved,true);
  assert.equal(result.data.morningDraft.forDate,'2026-12-29');
  assert.equal(call('driver').data.orders.length,1);
});
test('a draft accepts notes alone and validates current Lake Otis products without staff attribution',()=>{
  const {ctx,call,flags,tabs,create}=fixture();
  flags.now='2026-12-29T01:00:00Z';
  const save=payload=>call('barista','saveDraft',payload);
  const payload={requestId:randomUUID(),items:[],notes:'Check milk count',draftVersion:null};
  const first=save(payload).data;
  assert.equal(first.draftSaved,true);
  assert.equal(first.morningDraft.items.length,0);
  assert.equal(first.morningDraft.notes,payload.notes);
  assert.equal(first.morningDraft.forDate,'2026-12-29');
  assert.deepEqual(save(payload).data,first);
  const next={...payload,requestId:randomUUID(),items:create.items,draftVersion:payload.requestId};
  for (const extra of [
    {staff:'Shift Lead'},{date:'2026-12-29'},{notes:42},{notes:'x'.repeat(401)},
    {items:null},{items:[{id:'7',qty:1,name:'Forged'}]},{items:[...create.items,...create.items]},
    ...[0,-1,0.5,10000,'2'].map(qty=>({items:[{id:'7',qty}]}))
  ]) assert.equal(save({...next,...extra}).status,400);
  assert.equal(save({...next,shop:'Boniface'}).status,403);
  assert.equal(save({...next,items:[{id:'unknown',qty:1}]}).status,409);
  assert.equal(call('barista','create',{...create,draftVersion:payload.requestId,items:[]}).status,400);
  const current=save(next).data.morningDraft;
  assert.equal(current.items[0].name,'Ice');
  assert.equal(current.items[0].qty,6);
  assert.equal(current.items[0].picked,undefined);
  tabs.Products.find(r=>r[0]==='7')[6]='FALSE';
  flags.now='2026-12-29T16:00:00Z';
  assert.equal(call('barista','create',{...create,date:'2026-12-29',draftVersion:current.version}).status,409);
  assert.deepEqual(call('barista').data.morningDraft,current);
  assert.equal(call('driver').data.orders.length,0);
  const storage=ctx.pilotStorage_(ctx.PropertiesService.getUserProperties(),'lake.rehearsal.v1.');
  assert.equal(storage.load().receipts.length,1);
});
test('autosaves replace the latest receipt, stale writes and retries cannot restore a cleared draft',()=>{
  const {ctx,call,flags}=fixture();
  flags.now='2026-12-29T02:00:00Z';
  const save=p=>call('barista','saveDraft',p);
  const edits=[];
  for (let qty=1;qty<=10;qty++) {
    const p={requestId:randomUUID(),draftVersion:edits.at(-1)?.requestId || null,items:[{id:'7',qty}]};
    edits.push(p);
    const result=save(p).data;
    assert.equal(result.morningDraft.version,p.requestId);
    assert.deepEqual(save(p).data,result);
    assert.equal(save({...p,notes:'reused'}).status,409);
  }
  const storage=ctx.pilotStorage_(ctx.PropertiesService.getUserProperties(),'lake.rehearsal.v1.');
  assert.equal(storage.load().receipts.length,1);
  const clear={requestId:randomUUID(),draftVersion:edits.at(-1).requestId,items:[],notes:' '};
  assert.equal(save({...clear,draftVersion:null}).status,409);
  assert.equal(save({...clear,draftVersion:edits[3].requestId}).status,409);
  assert.equal(save(clear).data.morningDraft,null);
  assert.equal(save(clear).data.morningDraft,null);
  flags.now='2026-12-29T16:00:00Z';
  for (const p of edits) assert.equal(save(p).status,409);
  assert.equal(call('barista').data.morningDraft,null);
  const newDraft={...edits[0],requestId:randomUUID()};
  assert.equal(save(newDraft).data.draftSaved,true);
  assert.equal(save(clear).status,409);
  assert.equal(call('barista').data.morningDraft.version,newDraft.requestId);
});
test('access, catalog validation, role and shop restrictions precede changes',()=>{
  const {call,flags,create,tabs,props}=fixture();
  for(const [key,value] of Object.entries({owner:false,match:false,copied:true,lock:false})){
    flags[key]=value;
    assert.equal(call('barista','create',create).status,key==='lock'?503:403);
    flags[key]=!value;
  }
  for (const role of ['manager','driver','constructor','__proto__']) assert.equal(call(role,'create',create).status,403);
  assert.equal(call('barista','create',{...create,shop:'Huffman'}).status,403);
  tabs.Products.find(r=>r[0]==='7')[6]='FALSE';
  assert.equal(call('barista','create',create).status,409);
  tabs.Products.push(tabs.Products[1]);
  assert.equal(call('barista').status,409);
  assert.equal(flags.locked,false);
  assert.equal(props.size,1);
});
test('lost responses are safe, stale requests cannot replace newer changes, interrupted writes preserve old slot',()=>{
  const {call,create,flags}=fixture();
  const order=call('barista','create',create).data;
  assert.equal(call('barista','create',Object.fromEntries(Object.entries(create).reverse())).data.id,order.id);
  assert.equal(call('barista','create',{...create,notes:'changed'}).status,409);
  const p={requestId:randomUUID(),orderId:order.id,version:1,productId:'7',qty:4,reason:'Out of stock'};
  flags.fail=true;
  assert.equal(call('driver','pick',p).status,500);
  assert.equal(call('manager').data.orders[0].version,1);
  flags.fail=false;
  assert.equal(call('driver','pick',p).data.lines[0].picked,4);
  assert.equal(call('driver','pick',p).data.version,2);
  assert.equal(call('driver','pick',{...p,requestId:randomUUID()}).status,409);
  assert.equal(call('barista','create',{...create,requestId:randomUUID()}).ok,true);
  assert.equal(call('barista','correct',{staff:'Shift Lead',items:create.items,requestId:randomUUID(),
    orderId:order.id,version:2}).status,409);
  assert.equal(flags.locked,false);
});
test('multi-part orders keep all lines and a missing chunk fails closed',()=>{
  const {call,create,props}=fixture();
  for(let i=0;i<4;i++){
    const items=catalog.products.slice(i*100,i*100+100).map(p=>({id:p.id,qty:2}));
    const result=call('barista','create',{...create,requestId:randomUUID(),items});
    assert.equal(result.data.lines.length,100);
  }
  const pointer=JSON.parse(props.get('lake.rehearsal.v1.head'));
  assert(pointer.count>1);
  assert.equal(call('manager').data.orders.length,4);
  props.delete('lake.rehearsal.v1.'+pointer.slot+'1');
  assert.equal(call('driver').status,503);
});
