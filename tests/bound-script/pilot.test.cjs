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
    CONFIG:{ownerEmail:'a@example.test', spreadsheetId:'test', store:'Lake Otis',
      sheets:{categories:'Categories',products:'Products'}},
    SpreadsheetApp:{getActiveSpreadsheet:()=>book}, isOwner_:()=>flags.owner,
    LockService:{getUserLock:()=>({tryLock(){return flags.locked=flags.lock},releaseLock(){flags.locked=false}})},
    PropertiesService:{getUserProperties:()=>store},
    Utilities:{getUuid:randomUUID,formatDate:()=> '2026-12-28',
      base64Encode:b=>b.toString('base64'),base64Decode:s=>Buffer.from(s,'base64'),
      newBlob:blob, gzip:b=>blob(gzipSync(b.getBytes())), ungzip:b=>blob(gunzipSync(b.getBytes()))},
    console:{log:s=>logs.push(s)}
  });
  for (const file of ['PilotEvents.gs','Pilot.gs','PilotCheck.gs']) {
    vm.runInContext(readFileSync(path.join(__dirname,'../../bound-script',file),'utf8'),ctx,{filename:file});
  }
  const call=(role,action='read',payload={})=>ctx.retailPilot(role,action,payload);
  const create={staff:'Test Barista',date:'2026-12-28',requestId:randomUUID(),items:[{id:'7',qty:6}]};
  return {call,create,flags,props,logs,tabs,ctx};
}

test('owner-only Google rehearsal verifies the full handoff and removes only its temporary state',()=>{
  const {ctx,call,create,props,logs}=fixture();
  assert(call('barista','create',create).ok);
  const before=[...props];
  assert.match(ctx.runLakeOtisRehearsal(),/PASS Lake Otis .*427 products .*30 categories/);
  assert.match(logs[0],/Non-owner or unidentified: 0/);
  assert.deepEqual([...props],before);
  assert.equal(call('manager').data.orders.length,1);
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
