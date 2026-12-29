const test = require('node:test');
const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const {resolve} = require('node:path');
const {randomUUID} = require('node:crypto');
const {gzipSync, gunzipSync} = require('node:zlib');
const vm = require('node:vm');
const read = file => readFileSync(resolve(__dirname,'../..',file),'utf8');
const base = JSON.parse(read('pilot/catalog.json')).products;
const code = read('bound-script/Pilot.gs') + '\n' + read('shared-pilot/AdminCatalog.gs');
const blob = b => ({getBytes:()=>Buffer.from(b),getDataAsString:()=>Buffer.from(b).toString()});
const now = '2027-03-13T21:00:00Z';
const syrup = {name:'Winter Pear', category:'Syrups', unit:'bottle', pack:'750 mL', brand:'Test'};
const pause = (row, reason='Seasonal') => ({id:row.id,version:row.version,active:false,reason});
const product = (result, id=result.changedId) => result.products.find(p=>p.id===id);

function fixture() {
  const data = new Map([['lake.shared.v1.head','unrelated']]);
  const flags = {};
  const ctx = vm.createContext({Utilities:{
    getUuid:randomUUID,newBlob:blob,gzip:b=>blob(flags.full?Buffer.alloc(33000):gzipSync(b.getBytes())),
    ungzip:b=>blob(gunzipSync(b.getBytes())),base64Encode:b=>Buffer.from(b).toString('base64'),
    base64Decode:s=>Buffer.from(s,'base64')
  }});
  vm.runInContext(code,ctx);
  const props = {
    getProperty:key=>data.get(key) ?? null,
    getProperties:()=>Object.fromEntries(data),
    setProperty(key,value) {
      assert(key.startsWith('lake.shared.catalog.v1.'));
      assert(Buffer.byteLength(value) <= 8000);
      data.set(key, value);
    },
    setProperties(chunks,clear) {
      assert.equal(clear,false);
      for (const [key,value] of Object.entries(chunks)) this.setProperty(key,flags.drop ? '' : value);
    }
  };
  const run = (action='read', p={}, date=now) => {
    const payload = action==='read' ? p : {requestId:randomUUID(),...p};
    return ctx.adminCatalog_(props,base,action,payload,new Date(date));
  };
  return {run,data,flags};
}

test('seed products have no new badge, adding a syrup and a powder preserves the catalog and unrelated keys',()=>{
  const {run,data}=fixture();
  const initial=run();
  assert.equal(initial.products.length,base.length);
  assert(initial.products.every(p=>p.active && !p.reason && !p.newSince));
  assert.equal(data.size,1);
  const row=product(run('add',{...syrup,name:' Winter   Pear  '}));
  const powder=product(run('add',{name:'Seasonal cocoa',category:'Misc Powders',unit:'bag'}));
  assert.equal(row.name,syrup.name);
  assert.notEqual(row.id,powder.id);
  assert.deepEqual(product(run(),row.id),row);
  assert.equal(product(run(),powder.id).unit,'bag');
  assert.equal(data.get('lake.shared.v1.head'),'unrelated');
});

test('duplicate checks include inactive products, ignore spacing and recognize existing brand prefixes',()=>{
  const {run}=fixture();
  const egg=product(run(),'380');
  const inactive=product(run('availability',pause(egg)));
  assert.equal(inactive.active,false);
  assert.equal(inactive.reason,'Seasonal');
  assert.throws(()=>run('add',{category:'Dairy',name:'eggNOG',unit:'bottle'}),{status:409,matchId:egg.id});
  assert.throws(()=>run('add',{category:'Syrups',name:'lemon',brand:'SHOTT',unit:'bottle'}),{status:409,matchId:'353'});
  const first=product(run('add',syrup));
  assert.throws(()=>run('add',{...syrup,pack:'750ml'}),{status:409,matchId:first.id});
  const other=product(run('add',{...syrup,brand:'Different'}));
  assert.throws(()=>run('edit',{id:other.id,version:other.version,...syrup}),{status:409,matchId:first.id});
  assert.notEqual(first.id,product(run('add',{...syrup,pack:'1 L'})).id);
});

test('returning products retain identity with seven Anchorage dates, including spring and fall time changes',()=>{
  for (const [start,day,through,expired] of [
    [now,'2027-03-13','2027-03-20T07:59:59Z','2027-03-20T08:00:00Z'],
    ['2027-11-06T21:00:00Z','2027-11-06','2027-11-13T08:59:59Z','2027-11-13T09:00:00Z']
  ]) {
    const {run}=fixture();
    const egg=product(run(),'380');
    const inactive=product(run('availability',pause(egg)));
    const back=product(run('availability',{id:egg.id,version:inactive.version,active:true,reason:''},start));
    assert.equal(back.id,egg.id);
    assert.equal(back.reason,'');
    assert.equal(back.newSince,day);
    const added=product(run('add',syrup,start));
    const edit=product(run('edit',{...syrup,name:'Ripe Pear',version:added.version,id:added.id},through));
    assert.equal(edit.newSince,day);
    assert.equal(edit.variant,'Ripe Pear');
    for(const id of [back.id,added.id]){
      assert.equal(product(run('read',{},through),id).newSince,day);
      const after=product(run('read',{},expired),id);
      assert(after.active && !after.newSince);
      assert.throws(()=>run('availability',{id,version:after.version,active:true},expired),{status:409});
    }
  }
});

test('lost confirmations and stale screens cannot duplicate, roll back edits or silently reactivate products',()=>{
  const {run}=fixture();
  const create={requestId:randomUUID(),...syrup};
  const row=product(run('add',create));
  assert.deepEqual(product(run('add',Object.fromEntries(Object.entries(create).reverse()))),row);
  assert.throws(()=>run('add',{...create,name:'Changed'}),{status:409});
  const request={requestId:randomUUID(),...pause(row,'No longer available')};
  const inactive=product(run('availability',request));
  assert.throws(()=>run('edit',{...syrup,id:row.id,version:row.version}),{status:409});
  const edited=product(run('edit',{...syrup,id:row.id,version:inactive.version,unit:'case'}));
  assert.equal(edited.active,false);
  assert.equal(edited.reason,request.reason);
  assert.deepEqual(product(run('availability',request)),edited);
  assert.deepEqual(product(run('add',create)),edited);
  assert.equal(run().products.length,base.length+1);
});

test('unknown categories, control characters, unexpected fields, forged IDs and invalid reasons never write',()=>{
  const {run,data}=fixture();
  for(const changes of [{name:''},{name:'<tag>'},{name:'=1+1'},{unit:'box\nitem'},{brand:'@item'},{unit:0},
    {category:'Unknown'},{requestId:'short'},{id:'__proto__'},{active:true},{pack:'a'.repeat(61)},
    {version:'v0'},{actor:'other'},JSON.parse('{"__proto__":"x"}')]){
    assert.throws(()=>run('add',{...syrup,...changes}),{status:400});
  }
  const egg=product(run(),'380');
  assert.throws(()=>run('availability',{...pause(egg),active:'false'}),{status:400});
  assert.throws(()=>run('availability',pause(egg,'unknown')),{status:400});
  assert.throws(()=>run('availability',{...pause(egg),id:'constructor'}),{status:409});
  assert.throws(()=>run('delete',pause(egg)),{status:400});
  assert.equal(data.size,1);
});

test('interrupted and oversized writes keep the published catalog intact and allow safe retries',()=>{
  const {run,flags}=fixture();
  const row=product(run('add',syrup));
  const request={requestId:randomUUID(),...pause(row)};
  for(const flag of ['drop','full']) {
    flags[flag]=true;
    assert.throws(()=>run('availability',request),{status:flag==='full'?507:503});
    flags[flag]=false;
    assert.deepEqual(product(run(),row.id),row);
  }
  assert.equal(product(run('availability',request)).active,false);
});
